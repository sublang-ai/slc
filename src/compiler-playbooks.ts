// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadLaunchPlan,
  openSessionHost,
  type SessionRecord,
} from '@sublang/playbook/session-host';
import type {
  PlaybookRunResult,
  PlaybookRuntime,
  PlaybookPendingBossQuestion,
} from '@sublang/playbook/runtime';
import { parse } from 'yaml';
import { artifactDir, parseSource } from './artifacts.js';
import {
  formatClarificationReport,
  type ClarificationReport,
} from './clarification.js';
import { ArtifactEnvironmentError } from '@sublang/playbook/artifact-environment';
import { isTransportRefusal } from './check-report.js';
import { CompilerEnvironmentError, errorCode, messageOf } from './errors.js';
import { pathsAlias } from './execution.js';
import { prepareManagedEnvironment } from './managed-compilation.js';
import { parseInvocation } from './invocation.js';
import { withReservedPipelines } from './resolver.js';
import {
  runSlc as runDirectory,
  type SlcDeps,
  type SlcResult,
} from './runner.js';

const phases = {
  normalize: 'text.md',
  text2gears: 'gears.md',
  prefix: 'gears.opt.md',
  gears2fsm: 'fsm.ts',
  link: 'playbook.ts',
};
const pipeline = 'slc-compile';
const ids = [pipeline, ...Object.keys(phases).map((name) => 'slc-' + name)];

/** Ordinary registry modules for a host supplying its own bindings and session. */
export const compilerModules: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(
    ids.map((id) => [
      id,
      new URL(
        `../dist/packages/${id}/playbooks/${id}/${id}.registry.mjs`,
        import.meta.url,
      ).href,
    ]),
  ),
);

export type CompilerOptions = Pick<SlcDeps, 'cwd' | 'signal' | 'progress'>;

// Use Playbook's own merge, player and skill resolution. Its primary file can
// be seeded or migrated, so use private role defaults there and load the real
// files as read-only layers. Only the requested workflows enter the catalog.
export async function compilerPlan(
  rootId: string,
  cwd: string,
  withPaths: readonly string[] = [],
  env = process.env,
) {
  const config = resolve(
    cwd,
    env.SPEX_HOME || join(env.HOME || homedir(), '.spex'),
    'config/playbook.config.yaml',
  );
  const overlayPaths = [config, ...withPaths.map((path) => resolve(cwd, path))];
  const playbookIds = rootId === pipeline ? ids : [rootId];
  const defaults = Object.fromEntries(
    playbookIds.map((id) => [
      id,
      {
        roles:
          id === pipeline
            ? {}
            : { coder: 'dev.coder', reviewer: 'dev.reviewer' },
      },
    ]),
  );
  const dir = await mkdtemp(join(tmpdir(), 'slc-config-'));
  try {
    const playerIds = new Set<string>();
    for (const path of overlayPaths) {
      const layer = parse(await readFile(path, 'utf8'));
      for (const id of Object.keys(layer?.players ?? {})) playerIds.add(id);
    }
    const userConfigPath = join(dir, 'playbook.config.yaml');
    await writeFile(userConfigPath, JSON.stringify({ playbooks: defaults }));
    const plan = await loadLaunchPlan({
      userConfigPath,
      overlayPaths,
      env,
      modules: Object.fromEntries(
        playbookIds.map((id) => [id, compilerModules[id]]),
      ),
      selectedMembers: { playbookIds, playerIds: [...playerIds] },
    });
    for (const id of playbookIds) {
      const { options, roles, command } = plan.catalog[id];
      if (command !== id)
        throw new Error(`Use the default /${id} command for ${id}`);
      if (options.review && roles.coder.playerId === roles.reviewer.playerId)
        throw new Error(
          `${id} review requires distinct coder and reviewer players`,
        );
    }
    return plan;
  } catch (error) {
    throw new Error(
      `${messageOf(error)}. Configure captain and players for coder and reviewer in ${config}. Use --with <path> for overrides.`,
      { cause: error },
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function isPublicInvocation(argv: readonly string[]) {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (
      [
        '--with',
        '--config',
        '-o',
        '--upstream',
        '--link',
        '--link-option',
        '--original',
      ].includes(arg)
    )
      i++;
    else if (!arg.startsWith('-'))
      return arg === 'playbook' || arg.startsWith('playbook.');
  }
  return false;
}

async function command(argv: readonly string[], cwd: string) {
  const args: string[] = [];
  const withPaths: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--config' || arg.startsWith('--config='))
      throw new Error(
        'playbook reads playbook.config.yaml. Replace --config with --with <path>.',
      );
    if (arg === '--rebuild')
      throw new Error('Remove --rebuild. Public playbooks always run afresh.');
    if (arg === '--with' || arg.startsWith('--with=')) {
      const path = arg === '--with' ? argv[++i] : arg.slice(7);
      if (!path || path.startsWith('--'))
        throw new Error('missing value for --with <path>');
      withPaths.push(path);
    } else args.push(arg);
  }
  const invocation = parseInvocation(args);
  if (invocation.kind === 'complete')
    throw new Error('--complete does not take --with');
  if (invocation.kind === 'link' && invocation.objects.length !== 1)
    throw new Error('playbook.link requires one FSM and a runtime');
  const input =
    invocation.kind === 'link' ? invocation.objects[0] : invocation.source;
  const source = resolve(cwd, input);
  const lines = ['Source: ' + source];
  let id = pipeline;
  if (invocation.kind === 'phase' || invocation.kind === 'link') {
    const phase = invocation.kind === 'link' ? 'link' : invocation.phase;
    if (!Object.hasOwn(phases, phase))
      throw new Error(`unknown playbook phase "${phase}"`);
    id = 'slc-' + phase;
    const upstream = invocation.kind === 'phase' ? invocation.upstream : null;
    if (phase === 'prefix' && !upstream)
      throw new Error('playbook.prefix requires --upstream <Source>');
    if (upstream && phase !== 'prefix')
      throw new Error('--upstream is only valid for playbook.prefix');
    const entry = phase === 'normalize' || phase === 'text2gears';
    const { basename, raw } = parseSource({
      path: source,
      sourceFormat: entry ? 'text' : phase === 'link' ? 'fsm' : 'gears',
      ext: phase === 'link' ? '.ts' : '.md',
      entry,
      staged: phase === 'prefix',
    });
    if (phase === 'text2gears' && raw)
      throw new Error(
        `source "${input}" is a raw input; run the full pipeline to normalize it`,
      );
    const target = join(
      artifactDir(cwd, basename, 'playbook'),
      basename + '.' + phases[phase as keyof typeof phases],
    );
    lines.push('Target: ' + resolve(cwd, invocation.output ?? target));
    if (upstream) {
      const path = resolve(cwd, upstream);
      if (!(await stat(path)).isFile() || (await pathsAlias(source, path)))
        throw new Error(`--upstream requires a separate Source file: ${path}`);
      lines.push('Upstream: ' + path);
    }
  } else {
    if (invocation.output !== null)
      lines.push('Target: ' + resolve(cwd, invocation.output));
    if (invocation.normalize) lines.push('Normalize: yes');
    if (invocation.noOptimize) lines.push('Optimize: no');
  }
  if ('linkTarget' in invocation) {
    lines.push('Runtime: ' + resolve(cwd, invocation.linkTarget));
    for (const { name, value } of invocation.options)
      lines.push(`Link option: ${name}=${value}`);
  }
  if (
    !input ||
    argv.some((value) => !value || /[\r\n]/.test(value)) ||
    /[\r\n]/.test(cwd)
  )
    throw new Error('playbook arguments must be nonempty single-line values');
  return { id, source, withPaths, text: '/' + id + ' ' + lines.join('\n') };
}

function failure(
  message: string,
  category?: 'environment' | 'canceled',
): SlcResult {
  return {
    ok: false,
    outputs: [],
    diagnostics: ['slc: ' + message],
    ...(category && {
      cause: { category, source: 'compiler-diagnostic' },
    }),
  };
}

// Observe the actual runtime results, including a parent resumed after a
// suspended child. A Captain reply or an existing file cannot prove success.
function observe(rootId: string, progress: CompilerOptions['progress']) {
  let active: { phase: string; target: string; start: number } | undefined;
  let root: PlaybookRunResult | undefined;
  const outputs: string[] = [];
  let stopped: typeof active;
  // Only adapter errors on a failed call establish a transport refusal.
  // A player's prose, including an authored refusal, can quote those errors.
  let transport: string | undefined;
  const errors = new Map<string, string>();
  function onRecord(record: SessionRecord) {
    if (record.type === 'player_event' || record.type === 'captain_event') {
      const key = record.type === 'player_event' ? record.playerId : '';
      if (record.event.type === 'error') {
        const { message } = record.event.payload;
        if (!errors.has(key) && message.split('\n').some(isTransportRefusal))
          errors.set(key, message);
      }
    } else if (
      record.type === 'player_finished' ||
      record.type === 'captain_finished'
    ) {
      const key = record.type === 'player_finished' ? record.playerId : '';
      if (record.result.status === 'error') transport ??= errors.get(key);
      errors.delete(key);
    }
  }
  function withTarget(message: string) {
    const step = stopped ?? active;
    return step ? `${message} (${step.phase} target: ${step.target})` : message;
  }
  function failed(reason: string) {
    return failure(
      withTarget(transport ?? reason),
      transport ? 'environment' : undefined,
    );
  }

  function finish(success: boolean) {
    if (!active) return;
    const { phase, target, start } = active;
    if (!success) stopped = active;
    active = undefined;
    progress?.({
      kind: success ? 'phase-finish' : 'phase-fail',
      phase,
      target,
      elapsedMs: Date.now() - start,
    });
    if (success) outputs.push(target);
  }
  async function loadModule(specifier: string) {
    const mod = await import(specifier);
    const entry = mod.default;
    if (compilerModules[entry?.id] !== specifier) return mod;
    const id = entry.id;
    function result(run: PlaybookRunResult) {
      if (rootId === id) root = run;
      if (id !== pipeline && run.outcome === 'terminal')
        finish(run.terminal?.kind === 'success');
      return run;
    }
    function createRuntime(options: unknown): PlaybookRuntime {
      const runtime: PlaybookRuntime = entry.createRuntime(options);
      return {
        ...runtime,
        async handleBossInput(turn) {
          if (id !== pipeline && !active) {
            const phase = id.slice(4);
            const target = /^Target: (.*)$/m.exec(turn.text)?.[1] ?? '';
            active = { phase, target, start: Date.now() };
            progress?.({ kind: 'phase-start', phase, target });
          }
          return result(await runtime.handleBossInput(turn));
        },
        async resumePlaybookCall(input) {
          return result(await runtime.resumePlaybookCall(input));
        },
      };
    }
    return { ...mod, default: { ...entry, createRuntime } };
  }
  return {
    loadModule,
    onRecord,
    withTarget,
    failed,
    finish,
    outputs,
    get root() {
      return root;
    },
    get active() {
      return active;
    },
  };
}

async function launch(
  argv: readonly string[],
  options: CompilerOptions,
  env: NodeJS.ProcessEnv,
): Promise<SlcResult> {
  const cwd = resolve(options.cwd ?? process.cwd());
  const { signal, progress } = options;
  signal?.throwIfAborted();
  const request = await command(argv, cwd);
  await prepareManagedEnvironment(undefined);
  const plan = await compilerPlan(request.id, cwd, request.withPaths, env);
  const observer = observe(request.id, progress);
  const dir = await mkdtemp(join(tmpdir(), 'slc-playbook-'));
  try {
    // Script steps use POSIX sh and its inherited PATH. Always launch this
    // installation, even for a library caller with a different global slc.
    const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'";
    const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
    await writeFile(
      join(dir, 'slc'),
      `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(cli)} "$@"\n`,
      { mode: 0o700 },
    );
    process.env.PATH = dir + delimiter + (process.env.PATH ?? '');
    signal?.throwIfAborted();
    const controller = await openSessionHost({
      plan,
      cwd,
      mode: 'new',
      sessionsDir: join(dir, 'sessions'),
      mayAdoptFrom: () => false,
      signal,
      loadModule: observer.loadModule,
      observers: [observer],
    });
    const abort = () => controller.host.abortActiveTurn('canceled');
    signal?.addEventListener('abort', abort, { once: true });
    try {
      signal?.throwIfAborted();
      const { snapshot } = await controller.handleBossTurn(request.text);
      signal?.throwIfAborted();
      const frame = snapshot.frames?.at(-1);
      const pending: readonly PlaybookPendingBossQuestion[] | undefined =
        frame?.runtime.pendingBossQuestions;
      if (pending?.length && observer.active) {
        const { phase, target } = observer.active;
        const clarification: ClarificationReport = {
          schema: 'sublang.slc.clarification.v1',
          phase,
          target,
          sources: [request.source],
          questions: pending.map(
            ({ questionId, question, asker, sourceItem }) => ({
              id: questionId,
              question,
              reason: `The ${phase} phase needs an answer before writing ${target}.`,
              evidence: [
                request.source,
                phase,
                asker.kind === 'role' ? asker.roleId : asker.kind,
                sourceItem,
              ]
                .filter(Boolean)
                .join(' · '),
            }),
          ),
        };
        return {
          ok: false,
          outputs: [],
          outcome: 'clarification-required',
          clarification,
          diagnostics: [formatClarificationReport(clarification)],
        };
      }
      const root = observer.root;
      if (root?.outcome !== 'terminal') {
        const error = root && 'error' in root ? root.error : undefined;
        return observer.failed(
          snapshot.lastError?.message ??
            error?.message ??
            `${request.id} did not finish`,
        );
      }
      const output = root.output;
      if (!output || typeof output !== 'object' || !('status' in output))
        return observer.failed(`${request.id} returned no result`);
      // A failed closing Captain reply cannot supersede an authored refusal.
      if (output.status === 'refused')
        return failure(
          observer.withTarget(`${output.phase}: ${output.reason}`),
        );
      if (
        root.terminal?.kind !== 'success' ||
        output.status !== 'compiled' ||
        snapshot.mode !== 'chat' ||
        snapshot.lastSettlementStatus !== 'ok'
      )
        return observer.failed(
          snapshot.lastError?.message ??
            `${request.id} did not complete successfully`,
        );
      const outputs = observer.outputs;
      if (typeof output.entry === 'string') outputs.push(output.entry);
      if (typeof output.manifest === 'string') outputs.push(output.manifest);
      return { ok: true, outputs, diagnostics: [] };
    } finally {
      signal?.removeEventListener('abort', abort);
      await controller.dispose();
    }
  } finally {
    if (process.env.PATH !== undefined)
      process.env.PATH = process.env.PATH.split(delimiter)
        .filter((p) => p !== dir)
        .join(delimiter);
    await rm(dir, { recursive: true, force: true });
    observer.finish(false);
  }
}

/** Public playbooks use Playbook configuration. Directory runs retain their injected dependencies. */
export async function runSlc(
  argv: readonly string[],
  options: CompilerOptions | SlcDeps = {},
): Promise<SlcResult> {
  return runWithEnvironment(argv, options, process.env);
}

export async function runWithEnvironment(
  argv: readonly string[],
  options: CompilerOptions | SlcDeps,
  env: NodeJS.ProcessEnv,
): Promise<SlcResult> {
  try {
    const injected =
      'executor' in options || 'resolver' in options || 'compiled' in options;
    if (!isPublicInvocation(argv)) {
      if ('executor' in options) return runDirectory(argv, options);
      return failure('directory pipelines require buildSlcDeps');
    }
    if (
      argv.includes('--complete') &&
      parseInvocation(argv).kind === 'complete'
    ) {
      return runDirectory(
        argv,
        'executor' in options
          ? options
          : {
              ...options,
              resolver: withReservedPipelines(() => []),
              executor: {
                async run() {
                  throw new Error('completion cannot execute a compiler phase');
                },
              },
            },
      );
    }
    if (injected)
      return failure('cannot inject directory executors into public playbooks');
    return await launch(argv, options, env);
  } catch (error) {
    if (options.signal?.aborted) return failure('canceled', 'canceled');
    const cause = error instanceof Error && error.cause ? error.cause : error;
    const environment =
      error instanceof CompilerEnvironmentError ||
      error instanceof ArtifactEnvironmentError ||
      [
        'EACCES',
        'EPERM',
        'EROFS',
        'ENOSPC',
        'EIO',
        'ERR_MODULE_NOT_FOUND',
        'MODULE_NOT_FOUND',
      ].includes(errorCode(cause));
    return failure(messageOf(error), environment ? 'environment' : undefined);
  }
}
