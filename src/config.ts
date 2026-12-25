// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

/**
 * Agent/model configuration and executor construction for the `slc` bin (cli-7,
 * cli-8, cli-12, DR-004, DR-005).
 *
 * `resolveAgentSelection` reads the Coder and optional Reviewer selections from
 * the environment and refuses unset or unsupported required values (cli-12,
 * DR-022).
 * `createConfiguredExecutor` builds the interpreted executor and
 * `createConfiguredCompiledFactory` the compiled-execution factory pinned phases
 * select, both over Cligent-backed transports for the selected agent, binding
 * the optional model as configuration — not phase semantics (phase-execution-13);
 * credentials are left for the agent CLI to read from the inherited process
 * environment. The adapter factory is injectable so tests can fake adapter
 * construction. See specs/packages/cli.md.
 */

import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { ultracodeOptionsFor } from './ultracode.js';

import { ClaudeCodeAdapter } from '@sublang/cligent/adapters/claude-code';
import { CodexAdapter } from '@sublang/cligent/adapters/codex';
import { OpenCodeAdapter } from '@sublang/cligent/adapters/opencode';
import {
  assertFastModeSupported,
  defaultAgentModels,
  assertSubagentModelSupported,
  isEffortSupported,
  supportedEffortValues,
} from '@sublang/cligent';
import type { AgentAdapter, PermissionPolicy } from '@sublang/cligent';

import { checkAgentRuntime, createCligentAgent } from './cligent-agent.js';
import { createCompiledExecutor } from './compiled-executor.js';
import { messageOf } from './errors.js';
import type { PhaseExecutor } from './execution.js';
import type { AgentClient } from './interpreter.js';
import { createInterpretedExecutor } from './interpreter.js';
import type { RuntimeContractProfile } from './playbook-contract.js';
import { createReviewingAgent } from './reviewing-agent.js';
import type { CompiledSelection } from './runner.js';
import {
  ARTIFACT_SCHEMA,
  declaresCurrentContract,
  describeRuntimeDeclaration,
  PLAYBOOK_PACKAGE,
  readPlaybookRuntimeDeclaration,
} from './runtime-contract.js';

/** Agent CLI ids the executable registers (cli-7). */
export const SUPPORTED_AGENTS = ['claude-code', 'codex', 'opencode'] as const;

/** One of the registered agent CLI ids (cli-7). */
export type SupportedAgent = (typeof SUPPORTED_AGENTS)[number];

/**
 * Constructs the Cligent adapter for a supported agent id (cli-7). Cligent
 * types each adapter by its own effort vocabulary, fast-mode support, and
 * subagent-model support, so the factory is typed at the widest adapter
 * shape; the configuration layer validates effort against Cligent's
 * per-agent support metadata (cli-12).
 */
export interface AdapterFactory {
  (agent: SupportedAgent): AgentAdapter<string, boolean, string>;
  /** Optional installation check independent of constructing an adapter. */
  preflight?(agent: SupportedAgent): Promise<void>;
}

/** Default factory: Cligent's built-in adapters, constructed on demand (cli-7). */
export const defaultAdapterFactory: AdapterFactory = (agent) => {
  switch (agent) {
    case 'claude-code':
      return new ClaudeCodeAdapter();
    case 'codex':
      return new CodexAdapter();
    case 'opencode':
      return new OpenCodeAdapter();
  }
};

defaultAdapterFactory.preflight = (agent) =>
  checkAgentRuntime(agent, agent === 'claude-code' ? 'claude' : agent);

/** A resolved Coder and optional Reviewer selection (cli-7, DR-022). */
export interface AgentSelection {
  agent: SupportedAgent;
  /** Optional model; omitted so the agent CLI uses its own default. */
  model?: string;
  /** The user's chosen subagent model or `inherit`; omitted sends none (cli-50). */
  subagentModel?: string;
  /** Optional adapter-scoped reasoning effort; omitted for the default. */
  effort?: string;
  /**
   * Literal adapter-scoped fast-mode request: `false` asks for it off, and
   * omission leaves the agent CLI's own default. Validated against Cligent's
   * fast-mode capability contract, which slc does not duplicate (cli-7).
   */
  fastMode?: boolean;
  ultracode?: boolean;
  /** Optional independent Reviewer selection; presence enables DR-022. */
  reviewer?: Omit<AgentSelection, 'reviewer'>;
}

/** Machine-readable reason agent configuration was refused (cli-12). */
export type ConfigErrorCode =
  | 'ultracode-invalid'
  | 'ultracode-unsupported'
  | 'reviewer-ultracode-invalid'
  | 'reviewer-ultracode-unsupported'
  | 'subagent-model-unsupported'
  | 'reviewer-subagent-model-unsupported'
  | 'agent-unset'
  | 'agent-unsupported'
  | 'effort-unsupported'
  | 'fast-mode-invalid'
  | 'fast-mode-unsupported'
  | 'reviewer-agent-unset'
  | 'reviewer-agent-unsupported'
  | 'reviewer-effort-unsupported'
  | 'reviewer-fast-mode-invalid'
  | 'reviewer-fast-mode-unsupported';

/** Raised when a required Coder or Reviewer selection is invalid. */
export class ConfigError extends Error {
  readonly code: ConfigErrorCode;

  constructor(code: ConfigErrorCode, message: string) {
    super(message);
    this.name = 'ConfigError';
    this.code = code;
  }
}

/** Reports whether `agent` is one of the registered ids (cli-7). */
export function isSupportedAgent(agent: string): agent is SupportedAgent {
  return (SUPPORTED_AGENTS as readonly string[]).includes(agent);
}

/**
 * Resolves the Coder and optional Reviewer selections from environment configuration
 * (cli-7, cli-12): `SLC_AGENT` names a registered agent CLI, `SLC_MODEL`
 * optionally names a model, `SLC_EFFORT` optionally selects an
 * adapter-scoped reasoning effort validated against Cligent's support
 * metadata, and `SLC_FAST_MODE` — exactly `true` or `false` — optionally
 * requests adapter-scoped fast mode, accepted or refused by Cligent's
 * fast-mode capability contract before any agent call.
 *
 * @throws {ConfigError} when `SLC_AGENT` is unset/blank (`agent-unset`) or
 *   outside the registered set (`agent-unsupported`), when `SLC_EFFORT`
 *   names a value the selected agent does not support
 *   (`effort-unsupported`), when `SLC_FAST_MODE` is neither `true` nor
 *   `false` (`fast-mode-invalid`), or when it is set for an agent Cligent
 *   reports without fast-mode request support (`fast-mode-unsupported`); no
 *   implicit default agent is applied.
 */
export function resolveAgentSelection(
  env: Record<string, string | undefined>,
  options: { modelDefaults?: boolean } = {},
): AgentSelection {
  const useDefaults = options.modelDefaults === true;
  const selection = resolveOneSelection(env, {
    agent: 'SLC_AGENT',
    model: 'SLC_MODEL',
    subagentModel: 'SLC_SUBAGENT_MODEL',
    useDefaults,
    effort: 'SLC_EFFORT',
    ultracode: 'SLC_ULTRACODE',
    fastMode: 'SLC_FAST_MODE',
    unsetCode: 'agent-unset',
    unsupportedCode: 'agent-unsupported',
    effortCode: 'effort-unsupported',
    fastModeInvalidCode: 'fast-mode-invalid',
    fastModeCode: 'fast-mode-unsupported',
    required: true,
  });
  if (selection === undefined) {
    throw new Error('required Coder selection unexpectedly resolved empty');
  }
  const reviewer = resolveOneSelection(env, {
    agent: 'SLC_REVIEWER_AGENT',
    model: 'SLC_REVIEWER_MODEL',
    subagentModel: 'SLC_REVIEWER_SUBAGENT_MODEL',
    useDefaults,
    effort: 'SLC_REVIEWER_EFFORT',
    ultracode: 'SLC_REVIEWER_ULTRACODE',
    fastMode: 'SLC_REVIEWER_FAST_MODE',
    unsetCode: 'reviewer-agent-unset',
    unsupportedCode: 'reviewer-agent-unsupported',
    effortCode: 'reviewer-effort-unsupported',
    fastModeInvalidCode: 'reviewer-fast-mode-invalid',
    fastModeCode: 'reviewer-fast-mode-unsupported',
    required: false,
  });
  return reviewer === undefined ? selection : { ...selection, reviewer };
}

function resolveOneSelection(
  env: Record<string, string | undefined>,
  names: {
    agent: string;
    model: string;
    subagentModel: string;
    useDefaults: boolean;
    effort: string;
    fastMode: string;
    ultracode: string;
    unsetCode: ConfigErrorCode;
    unsupportedCode: ConfigErrorCode;
    effortCode: ConfigErrorCode;
    fastModeInvalidCode: ConfigErrorCode;
    fastModeCode: ConfigErrorCode;
    required: boolean;
  },
): Omit<AgentSelection, 'reviewer'> | undefined {
  const agent = (env[names.agent] ?? '').trim();
  const model = (env[names.model] ?? '').trim();
  const subagentModel = (env[names.subagentModel] ?? '').trim();
  const effort = (env[names.effort] ?? '').trim();
  const fastMode = (env[names.fastMode] ?? '').trim();
  const ultracode = (env[names.ultracode] ?? '').trim();
  if (agent === '') {
    if (
      !names.required &&
      model === '' &&
      subagentModel === '' &&
      effort === '' &&
      fastMode === '' &&
      ultracode === ''
    ) {
      return undefined;
    }
    throw new ConfigError(
      names.unsetCode,
      names.required
        ? `${names.agent} is not set; set it to one of: ${SUPPORTED_AGENTS.join(', ')}`
        : `${names.agent} is not set; ${names.model}, ${names.subagentModel}, ${names.effort}, ${names.fastMode}, and ${names.ultracode} require a reviewer agent; set ${names.agent} to one of: ${SUPPORTED_AGENTS.join(', ')}`,
    );
  }
  if (!isSupportedAgent(agent)) {
    throw new ConfigError(
      names.unsupportedCode,
      `${names.agent} "${agent}" is not a supported agent CLI; choose one of: ${SUPPORTED_AGENTS.join(', ')}`,
    );
  }
  if (effort !== '' && !isEffortSupported(agent, effort)) {
    throw new ConfigError(
      names.effortCode,
      `${names.effort} "${effort}" is not supported by ${agent}; choose one of: ${(supportedEffortValues(agent) ?? []).join(', ')}`,
    );
  }
  const ultracodePrefix = names.required ? '' : 'reviewer-';
  if (ultracode !== '' && ultracode !== 'true' && ultracode !== 'false') {
    throw new ConfigError(
      `${ultracodePrefix}ultracode-invalid`,
      `${names.ultracode} "${ultracode}" must be exactly true or false`,
    );
  }
  try {
    ultracodeOptionsFor(
      agent,
      ultracode === '' ? undefined : ultracode === 'true',
    );
  } catch (error) {
    throw new ConfigError(
      `${ultracodePrefix}ultracode-unsupported`,
      `${names.ultracode}: ${messageOf(error)}`,
    );
  }
  if (fastMode !== '' && fastMode !== 'true' && fastMode !== 'false') {
    throw new ConfigError(
      names.fastModeInvalidCode,
      `${names.fastMode} "${fastMode}" must be exactly true or false`,
    );
  }
  if (fastMode !== '') {
    // Cligent owns adapter capability: a literal request — `false` included —
    // is accepted or refused by its contract, naming the adapter (cli-7).
    try {
      assertFastModeSupported(agent, names.fastMode);
    } catch (error) {
      throw new ConfigError(names.fastModeCode, messageOf(error));
    }
  }
  if (subagentModel !== '' && subagentModel !== 'false') {
    try {
      assertSubagentModelSupported(agent, names.subagentModel);
    } catch (error) {
      throw new ConfigError(
        names.required
          ? 'subagent-model-unsupported'
          : 'reviewer-subagent-model-unsupported',
        messageOf(error),
      );
    }
  }
  // Only the primary model has a default: Cligent 0.41 also returns a subagent
  // model here, which the user never chose (cli-49, DR-074).
  const defaultModel = names.useDefaults
    ? defaultAgentModels(agent, env, env.HOME || env.USERPROFILE || homedir())
        .model
    : undefined;
  return {
    agent,
    model: model || defaultModel,
    ...(subagentModel !== '' && subagentModel !== 'false'
      ? { subagentModel }
      : {}),
    effort: effort === '' ? undefined : effort,
    fastMode: fastMode === '' ? undefined : fastMode === 'true',
    ultracode: ultracode === '' ? undefined : ultracode === 'true',
  };
}

/**
 * Builds the interpreted {@link PhaseExecutor} for a selection (cli-7, cli-8):
 * constructs the agent CLI's adapter, wraps it as a Cligent-backed transport,
 * and binds the optional model as configuration, not phase semantics
 * (phase-execution-13). The adapter factory is injectable so tests can fake adapter
 * construction; `permissions` is where a host configures the DR-003 write-scope
 * sandbox.
 */
export function createConfiguredExecutor(
  selection: AgentSelection,
  opts: {
    adapterFactory?: AdapterFactory;
    cwd?: string;
    maxTurns?: number;
    permissions?: PermissionPolicy;
    /** Agent-stall watchdog window in milliseconds; 0/absent disables (DR-019). */
    stallTimeoutMs?: number;
  } = {},
): PhaseExecutor {
  return createInterpretedExecutor({
    agent: configuredReviewingClient(selection, opts),
    config: { model: selection.model, cwd: opts.cwd },
  });
}

/**
 * Builds one Cligent-backed {@link AgentClient} for a selection (cli-7): a fresh
 * adapter wrapped as a transport. Each client is a single-flight Cligent
 * instance that resumes its own agent session across calls, so callers wanting
 * isolated sessions construct one client per role or player.
 */
export function createConfiguredAgentClient(
  selection: AgentSelection,
  opts: {
    adapterFactory?: AdapterFactory;
    maxTurns?: number;
    permissions?: PermissionPolicy;
    /** Shared readiness for roles participating in reviewed execution. */
    preflight?: () => Promise<void>;
    /** Agent-stall watchdog window in milliseconds; 0/absent disables (DR-019). */
    stallTimeoutMs?: number;
  } = {},
): AgentClient {
  const factory = opts.adapterFactory ?? defaultAdapterFactory;
  const check = factory.preflight;
  return createCligentAgent({
    adapter: factory(selection.agent),
    preflight: opts.preflight ?? (check && (() => check(selection.agent))),
    maxTurns: opts.maxTurns,
    permissions: opts.permissions,
    effort: selection.effort,
    subagentModel: selection.subagentModel,
    fastMode: selection.fastMode,
    ultracode: selection.ultracode,
    stallTimeoutMs: opts.stallTimeoutMs,
  });
}

/**
 * Builds the compiled-execution factory the bin injects as `SlcDeps.compiled`
 * (cli-8, phase-execution-27): for a current pinned phase it selects the
 * runtime contract profile ({@link runtimeContractForPin}) and drives the
 * pinned `playbook` artifact — resolved against its pipeline directory —
 * through the compiled executor, backing the runtime's player ports with one
 * agent transport per player id and its Captain/judge ports with one shared
 * transport; the roleless `current` path rejects its player port before that
 * lazy player transport is constructed (phase-execution-25). The factory
 * applies the selected model as the default per-player model
 * (phase-execution-13). A rejected selection rejects the returned promise
 * before any artifact loads or transport is built (phase-execution-30).
 */
export function createConfiguredCompiledFactory(
  selection: AgentSelection,
  opts: {
    adapterFactory?: AdapterFactory;
    cwd?: string;
    maxTurns?: number;
    permissions?: PermissionPolicy;
    /** Agent-stall watchdog window in milliseconds; 0/absent disables (DR-019). */
    stallTimeoutMs?: number;
    /** Live status sink streaming the runtime's non-trace status (DR-019, phase-execution-25). */
    onStatus?: (line: string) => void;
  } = {},
): (choice: CompiledSelection) => Promise<PhaseExecutor> {
  const client = () => configuredReviewingClient(selection, opts);
  return async (choice) => {
    const runtimeContract = await runtimeContractForPin(choice);
    return createCompiledExecutor({
      artifactPath: resolve(choice.pipelineDir, choice.record.artifact.path),
      runRoot: opts.cwd ?? process.cwd(),
      playbookId: choice.phase,
      runtimeContract,
      player: () => client(),
      judge: client(),
      defaultModel: selection.model,
      cwd: opts.cwd,
      onStatus: opts.onStatus,
    });
  };
}

function configuredReviewingClient(
  selection: AgentSelection,
  opts: Parameters<typeof createConfiguredAgentClient>[1],
): AgentClient {
  const reviewer = selection.reviewer;
  if (!reviewer)
    return createReviewingAgent({
      coder: createConfiguredAgentClient(selection, opts),
    });

  // The first transport call checks both installations before the Coder
  // can write. A fresh Reviewer session still waits for clean mechanical
  // checks. Unchanged reuse can finish without probing either role.
  const check = (opts?.adapterFactory ?? defaultAdapterFactory).preflight;
  let ready: Promise<void> | undefined;
  const preflight =
    check &&
    (() =>
      (ready ??= check(selection.agent).then(() => check(reviewer.agent))));
  return createReviewingAgent({
    coder: createConfiguredAgentClient(selection, { ...opts, preflight }),
    reviewer: () =>
      createConfiguredAgentClient(reviewer, {
        ...opts,
        preflight,
        permissions: {
          fileWrite: 'deny',
          shellExecute: 'deny',
          networkAccess: 'deny',
        },
      }),
    reviewerModel: reviewer.model,
  });
}

/**
 * The exact historical provenance maps, retained as recorded (DR-028):
 * absent or Playbook 0.9.0 provenance is the `legacy` contract, and the
 * reviewed six-port generation is `composed-v2`. Every other provenance is
 * decided by the installed engine's declaration instead.
 *
 * Playbook 0.10 ships the composed six-port contract (DR-011); 1.0.0 is the
 * published release of that same generation — 0.10.0 was cut locally and
 * superseded before it reached the registry. 2.0.0 keeps the six-port
 * boundary and structured results while moving Captain host failures onto
 * the resolved `failed` path and emitting thin linked modules (DR-017).
 * 3.1.0 ships runtime.ts byte-identical to 2.0.0 and only adds the additive
 * DR-022 compat self-report (DR-018), and 4.0.0 keeps runtime.ts and the
 * engine byte-identical to 3.1.0's — its major marks the SDK-topology break,
 * not a contract change (DR-020) — so all five select `composed-v2`.
 */
export function historicalRuntimeContract(
  provenance: string | undefined,
): 'legacy' | 'composed-v2' | undefined {
  if (provenance === undefined || provenance === '@sublang/playbook@0.9.0') {
    return 'legacy';
  }
  if (
    provenance === '@sublang/playbook@0.10.0' ||
    provenance === '@sublang/playbook@1.0.0' ||
    provenance === '@sublang/playbook@2.0.0' ||
    provenance === '@sublang/playbook@3.1.0' ||
    provenance === '@sublang/playbook@4.0.0'
  ) {
    return 'composed-v2';
  }
  return undefined;
}

/**
 * Selects the runtime contract profile a current pin runs under
 * (phase-execution-30; DR-010, DR-028). The historical exact maps decide
 * `legacy` and `composed-v2`; every other provenance selects `current`
 * exactly when the pin's link target resolves inside an installed
 * `@sublang/playbook` whose engine declares `RUNTIME_ABI` `1` and
 * `SUPPORTED_ARTIFACT_SCHEMAS` containing SLC's own schema, whatever its
 * release version (DR-077).
 *
 * @throws naming the declaration — or its absence — when the link target
 *   lies outside such a package, its engine cannot be read, or it declares
 *   another ABI or not SLC's schema; no profile is inferred from callable members
 *   and no other profile is retried.
 */
export async function runtimeContractForPin(
  choice: CompiledSelection,
): Promise<RuntimeContractProfile> {
  const provenance = choice.record.linkTarget.provenance;
  const historical = historicalRuntimeContract(provenance);
  if (historical !== undefined) return historical;
  const locator = choice.record.linkTarget.locator;
  const reject = (reason: string): never => {
    throw new Error(
      `unsupported pinned Playbook runtime contract: ${provenance} (${reason})`,
    );
  };
  let declaration;
  try {
    declaration = await readPlaybookRuntimeDeclaration(
      resolve(choice.pipelineDir, locator),
    );
  } catch (error) {
    return reject(messageOf(error));
  }
  if (declaration === undefined) {
    return reject(
      `link target ${locator} is not inside an installed ${PLAYBOOK_PACKAGE} package`,
    );
  }
  if (!declaresCurrentContract(declaration)) {
    return reject(
      `${describeRuntimeDeclaration(declaration)}; the current profile requires RUNTIME_ABI 1 and artifact schema ${ARTIFACT_SCHEMA}`,
    );
  }
  return 'current';
}
