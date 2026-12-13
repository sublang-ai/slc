// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

/**
 * Cligent-backed {@link AgentClient} (DR-004).
 *
 * Backs the interpreter's agent transport with Cligent (npm `@sublang/cligent`),
 * draining its event stream into a normalized {@link AgentRunResult}. The host
 * supplies the concrete `AgentAdapter` (e.g. Claude Code, Codex) and any write
 * permissions, keeping agent selection a configuration concern (phase-execution-13); the
 * DR-003 write-scope sandbox would be configured here via `permissions`.
 *
 * The transport also owns the host half of control-call tool isolation
 * (phase-execution-31): a call requesting the empty allowlist that expresses
 * "no tools" gets it forwarded only to an adapter that can enforce one, and
 * omitted for an adapter Cligent gives no provider-enforced tool-restriction
 * surface, whose isolation then rests on the call's authored prompt envelope.
 *
 * The transport also owns native skill isolation (DR-059, phase-execution-71):
 * every call it makes turns its runtime's own skill discovery off where
 * Cligent reports the adapter can, so skills installed in project or user
 * skill folders never become compiler inputs no pin records; any other
 * adapter keeps its native skills, a documented reduction.
 *
 * The transport also owns the agent-stall watchdog (DR-019, phase-execution-36): with a
 * positive `stallTimeoutMs`, an in-flight call that observes no adapter event
 * for that window is aborted through a call-local controller — the caller's
 * signal is composed in, never mutated — and reported as an error carrying the
 * inactivity duration. Cligent's abort drain guarantees the event loop then
 * terminates promptly with a terminal event, so a tripped watchdog cannot
 * itself hang. No retry occurs at this seam (phase-execution-12, phase-execution-23).
 *
 * This transport is exercised by integration runs and by tests that fake the
 * adapter's event stream. See specs/packages/phase-execution.md.
 */

import {
  Cligent,
  getNativeSkillSupport,
  locateAgentExecutable,
  describeRuntimeReadiness,
  getAgentRuntimeReadiness,
} from '@sublang/cligent';
import type {
  AgentAdapter,
  AgentEvent,
  AgentRuntimeName,
  PermissionPolicy,
} from '@sublang/cligent';

import { isTransportRefusal } from './check-report.js';
import { CompilerEnvironmentError, messageOf } from './errors.js';
import type { AgentClient, AgentRunResult } from './interpreter.js';
import { formatElapsed } from './progress.js';
import {
  auditEvent,
  compilationAudit,
  auditAgentRevision,
} from './compilation-audit.js';
import { ultracodeOptionsFor } from './ultracode.js';

/**
 * Cligent adapters with no provider-enforced tool-restriction surface
 * (phase-execution-31). Each rejects any `allowedTools` or `disallowedTools`
 * value — including the empty list a control call uses to *express* tool-free
 * — because its supported provider surface cannot constrain the tool
 * registry, so requesting isolation from one fails the call before the model
 * is reached. Cligent publishes effort and fast-mode capability metadata but
 * none for tool restriction, so this stays host knowledge, kept to the
 * adapters it names: an adapter outside this set keeps receiving the empty
 * list and fails closed if it cannot honor it.
 */
const PROMPT_ONLY_TOOL_ISOLATION: ReadonlySet<string> = new Set([
  'codex',
  'opencode',
]);

/**
 * The tool half of one call's Cligent options (phase-execution-31).
 *
 * An empty allowlist means "no tools available" and is distinct from
 * omission, which grants the adapter's full native tool surface — so the
 * empty list is dropped only where it would be refused outright, degrading
 * that call's isolation to its authored prompt-level restriction rather than
 * failing it. A non-empty list is a real restriction, never the host's way of
 * saying tool-free, so it always crosses unchanged and fails closed on an
 * adapter that cannot enforce it.
 */
function toolOptionsFor(
  agent: string,
  allowedTools: readonly string[] | undefined,
): { allowedTools?: string[] } {
  if (allowedTools === undefined) return {};
  if (allowedTools.length === 0 && PROMPT_ONLY_TOOL_ISOLATION.has(agent)) {
    return {};
  }
  return { allowedTools: [...allowedTools] };
}

/**
 * The native-skill half of every call's Cligent options (phase-execution-71).
 *
 * Request `false` only where Cligent reports the adapter can honor it.
 * Other adapters keep their runtime's own skill discovery (DR-059).
 */
function nativeSkillOptionsFor(agent: string): { nativeSkills?: false } {
  return getNativeSkillSupport(agent)?.disableSupported === true
    ? { nativeSkills: false }
    : {};
}

/** Timer seams for the stall watchdog; injected in tests. */
export interface WatchdogTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/**
 * The production watchdog timers. Exported so a test can assert the ref
 * behavior the watchdog's correctness depends on, which an injected fake
 * would bypass.
 */
export const defaultWatchdogTimers: WatchdogTimers = {
  // Deliberately referenced: the watchdog is the only thing guaranteed to end
  // a stalled call, so it must hold the event loop open for its window. An
  // unref'd timer lets Node exit the moment a dead agent transport stops
  // holding I/O, killing the run before the stall is ever diagnosed. The
  // timer is cleared on every event and in `dispose`, so it cannot outlive
  // the call it guards.
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
};

/** A supplied adapter may expose only its own availability signal. */
export async function checkAdapterAvailability(
  adapter: Pick<AgentAdapter, 'agent' | 'isAvailable'>,
): Promise<void> {
  if (!(await adapter.isAvailable())) {
    throw new CompilerEnvironmentError(
      `environment: selected ${adapter.agent} adapter is unavailable; check the supplied adapter installation`,
    );
  }
}

/** Check a built-in by name without constructing a Reviewer transport. */
export async function checkAgentRuntime(
  agent: string,
  runtime: AgentRuntimeName,
): Promise<void> {
  // Cligent probes the actual SDK and native components in its own tree.
  // A newer (untested) or unreadable version can still be usable.
  const readiness = await getAgentRuntimeReadiness(runtime).catch((error) => {
    throw new CompilerEnvironmentError(
      `environment: cannot check ${agent} runtime: ${messageOf(error)}`,
    );
  });
  const failures = readiness.filter(
    ({ state }) => state === 'missing' || state === 'unsupported',
  );
  if (compilationAudit.getStore()) {
    await auditEvent('agent-preflight', {
      agent,
      available: failures.length === 0,
      native:
        runtime === 'opencode' ? undefined : locateAgentExecutable(runtime),
      readiness,
    });
  }
  if (failures.length) {
    throw new CompilerEnvironmentError(
      `environment: selected ${agent} adapter is unavailable: ${failures.map(describeRuntimeReadiness).join('\n')}`,
    );
  }
}

/** Wraps a Cligent adapter as an {@link AgentClient} for the interpreter. */
export function createCligentAgent(opts: {
  /** Any Cligent adapter; effort is validated adapter-scoped upstream (cli-12). */
  adapter: AgentAdapter<string, boolean, string>;
  /** Detached role check, when available. Other transports check their adapter. */
  preflight?: () => Promise<void>;
  maxTurns?: number;
  permissions?: PermissionPolicy;
  /** Adapter-scoped reasoning effort, validated by the configuration layer. */
  effort?: string;
  subagentModel?: string;
  /**
   * Literal adapter-scoped fast-mode request (`false` asks for it off), its
   * adapter support validated by the configuration layer; absent leaves the
   * agent CLI's default.
   */
  fastMode?: boolean;
  ultracode?: boolean;
  /**
   * Milliseconds of adapter-event inactivity after which the in-flight call is
   * aborted and reported as an error (DR-019, phase-execution-36). Zero or absent
   * disables the watchdog.
   */
  stallTimeoutMs?: number;
  /** Watchdog timer seams; defaults to real timers. Injected in tests. */
  watchdogTimers?: WatchdogTimers;
}): AgentClient {
  const cligent = new Cligent(opts.adapter, {
    maxTurns: opts.maxTurns,
    permissions: opts.permissions,
    // Both validated adapter-scoped by the configuration layer (cli-7, cli-12).
    ...(opts.effort !== undefined ? { effort: opts.effort } : {}),
    ...(opts.fastMode !== undefined ? { fastMode: opts.fastMode } : {}),
    ...ultracodeOptionsFor(opts.adapter.agent, opts.ultracode),
    // No call overrides it, so this instance default reaches every run.
    ...nativeSkillOptionsFor(opts.adapter.agent),
  });
  const stallMs = opts.stallTimeoutMs ?? 0;
  const timers = opts.watchdogTimers ?? defaultWatchdogTimers;

  let ready: Promise<void> | undefined;
  const preflight = () =>
    (ready ??= opts.preflight
      ? opts.preflight()
      : checkAdapterAvailability(opts.adapter));
  return {
    preflight,
    async run({
      prompt,
      cwd,
      model,
      resume,
      allowedTools,
      signal,
    }): Promise<AgentRunResult> {
      await preflight();
      await auditEvent('agent-call', {
        agent: opts.adapter.agent,
        cwd,
        model,
        prompt,
        resume,
        allowedTools,
      });
      const watchdog = createWatchdog(signal, stallMs, timers);
      const texts: string[] = [];
      let resultText = '';
      let refusal: string | undefined;
      let status: AgentRunResult['status'] = 'incomplete';
      let resumeToken: string | undefined;

      try {
        for await (const raw of cligent.run(prompt, {
          abortSignal: watchdog.signal,
          cwd,
          model,
          ...(resume !== undefined ? { resume } : {}),
          // A tool-free control call cannot delegate, even on an adapter
          // whose tool restriction is expressed only by the authored prompt.
          ...(opts.subagentModel !== undefined && allowedTools?.length !== 0
            ? { subagentModel: opts.subagentModel }
            : {}),
          ...toolOptionsFor(opts.adapter.agent, allowedTools),
        })) {
          // Any adapter event is activity, regardless of type: the reliable
          // event subset differs per adapter, so the watchdog resets on every
          // iteration (DR-019).
          watchdog.touch();
          const event: AgentEvent = raw;
          await auditEvent('agent-event', event);
          if (event.type === 'text') {
            texts.push(event.payload.content);
          } else if (event.type === 'error') {
            status = 'error';
            const message = event.payload.message;
            if (
              refusal === undefined &&
              message.split('\n').some(isTransportRefusal)
            ) {
              refusal = message;
            }
            texts.push(message);
          } else if (event.type === 'done') {
            status =
              event.payload.status === 'success'
                ? 'success'
                : event.payload.status === 'error'
                  ? 'error'
                  : 'incomplete';
            if (event.payload.result) resultText = event.payload.result;
            resumeToken = event.payload.resumeToken;
          }
        }
      } finally {
        watchdog.dispose();
        await auditAgentRevision(opts.adapter.agent);
      }

      // A real success that lands inside Cligent's post-abort drain wins over
      // the stall verdict: the call did complete, and reporting a hang would
      // discard a finished phase — the expensive false negative this watchdog
      // exists to avoid causing. A genuine stall drains to `interrupted`, so
      // this never softens a real hang.
      if (watchdog.tripped && status !== 'success') {
        return {
          status: 'error',
          stalled: true,
          text:
            `agent call stalled: no agent activity for ${formatElapsed(stallMs)}; ` +
            'aborted by the stall watchdog (SLC_STALL_TIMEOUT / stallTimeout)',
          ...(resumeToken !== undefined ? { resumeToken } : {}),
        };
      }
      const text = (resultText || texts.join('\n')).trim();
      const transportRefusal = status === 'error' ? refusal : undefined;
      return {
        status,
        text:
          transportRefusal && !text.includes(transportRefusal)
            ? [text, transportRefusal].filter(Boolean).join('\n')
            : text,
        ...(transportRefusal ? { failureCategory: 'environment' } : {}),
        ...(resumeToken !== undefined ? { resumeToken } : {}),
      };
    },
  };
}

/** The per-call inactivity watchdog over the composed abort signal. */
interface Watchdog {
  /** The signal to hand the transport: caller aborts and stalls both fire it. */
  signal: AbortSignal;
  /** Resets the inactivity window; called on every adapter event. */
  touch(): void;
  /** True once the watchdog aborted the call for inactivity. */
  readonly tripped: boolean;
  /** Clears the pending timer and the caller-signal listener. */
  dispose(): void;
}

/**
 * Builds the watchdog for one call: a call-local controller composed with the
 * caller's signal, plus a single reset-on-activity timeout (DR-019). With a
 * non-positive window the caller's signal passes through untouched.
 */
function createWatchdog(
  signal: AbortSignal,
  stallMs: number,
  timers: WatchdogTimers,
): Watchdog {
  if (stallMs <= 0) {
    return {
      signal,
      touch: () => {},
      tripped: false,
      dispose: () => {},
    };
  }

  const controller = new AbortController();
  let tripped = false;
  let handle: unknown;

  const onCallerAbort = (): void => controller.abort(signal.reason);
  if (signal.aborted) {
    controller.abort(signal.reason);
  } else {
    signal.addEventListener('abort', onCallerAbort, { once: true });
  }

  const arm = (): unknown =>
    timers.setTimeout(() => {
      tripped = true;
      controller.abort(
        new Error(`agent call stalled for ${formatElapsed(stallMs)}`),
      );
    }, stallMs);
  handle = arm();

  return {
    signal: controller.signal,
    touch: () => {
      timers.clearTimeout(handle);
      if (!tripped && !controller.signal.aborted) handle = arm();
    },
    get tripped() {
      return tripped;
    },
    dispose: () => {
      timers.clearTimeout(handle);
      signal.removeEventListener('abort', onCallerAbort);
    },
  };
}
