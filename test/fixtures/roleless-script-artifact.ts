// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { join } from 'node:path';

import { createPlaybookCaptainShell } from '@sublang/playbook/playbook-captain';
import { emptyPlaybookEffectLedger } from '@sublang/playbook/xstate-runtime';

/** A Source or GEARS role declaration: none at all, or an explicitly empty one. */
export type RolelessDeclaration = '' | 'Roles:\n\n';

/** The historical declaration over the same work, which delegates to nobody. */
export const HISTORICAL_DECLARATION = 'Players:\n\n- Writer\n\n';
type Declaration = RolelessDeclaration | typeof HISTORICAL_DECLARATION;

export const rolelessSource = (declaration: Declaration) =>
  `# Probe\n\n${declaration}Run the probe command, then finish.\n`;

export const rolelessGears = (declaration: Declaration) => `# Probe

${declaration}### FLOW-1

When Boss starts the flow, Captain shall run:

> exit 0

Results:
- \`ok\`: The command exited with status zero.
- \`failed\`: The command exited with a nonzero status.
`;

export const rolelessFsm = `import { fromPromise, setup } from 'xstate';

type ScriptOutput = { guard: 'ok' | 'failed'; exitStatus: number };
type ScriptInput = { stateId: string; sourceItem: string; command: string; result: Record<string, string> };

export const concurrentRoleSets: readonly (readonly string[])[] = [];

export const flowMachine = setup({
  types: {
    context: {} as Record<string, never>,
    events: {} as { type: 'START'; task: string } | { type: 'BOSS_REPLY'; answer: string },
    input: {} as Record<string, never>,
  },
  actors: {
    script: fromPromise<ScriptOutput, ScriptInput>(async () => {
      throw new Error('script actor must be provided by the runner');
    }),
  },
}).createMachine({
  id: 'flow',
  initial: 'ready',
  context: {},
  states: {
    ready: {
      tags: ['playbook.parked'],
      meta: { playbook: { stateId: 'ready' } },
      on: { START: 'probe' },
    },
    probe: {
      id: 'probe',
      tags: ['playbook.busy'],
      meta: { playbook: { stateId: 'probe' } },
      invoke: {
        src: 'script',
        input: () => ({
          stateId: 'probe',
          sourceItem: 'FLOW-1',
          command: 'exit 0',
          result: {
            ok: 'The command exited with status zero.',
            failed: 'The command exited with a nonzero status.',
          },
        }),
        onDone: [
          { guard: ({ event }) => event.output.guard === 'ok', target: 'done' },
          { target: 'failed' },
        ],
        onError: 'failed',
      },
    },
    done: {
      type: 'final',
      description: 'The probe command succeeded.',
      meta: { playbook: { stateId: 'done', terminal: 'success' } },
    },
    failed: {
      tags: ['playbook.parked'],
      meta: { playbook: { stateId: 'failed' } },
      on: { START: 'probe' },
    },
    awaitBossReply: {
      tags: ['playbook.parked'],
      meta: { playbook: { stateId: 'awaitBossReply' } },
      on: { BOSS_REPLY: 'ready' },
    },
  },
});
`;

/** A linked module over the installed engine, whose factory takes only schema-3 input. */
export const rolelessLinked = `import { createXStatePlaybookRuntime } from '@sublang/playbook/xstate-runtime';
import { flowMachine } from './flow.fsm.ts';

export function validateOptions(options: unknown): { cwd?: string } {
  if (options === undefined) return {};
  if (options === null || typeof options !== 'object' || Array.isArray(options) ||
      Object.entries(options).some(([key, value]) => key !== 'cwd' || typeof value !== 'string'))
    throw new TypeError('flow declares only cwd');
  return { ...options };
}
export default createXStatePlaybookRuntime(flowMachine, {
  label: 'flow',
  compat: { artifactSchema: 3, runtimeAbi: 1 },
  snapshotOptions: validateOptions,
  machineInput: () => ({}),
  entryEvent: { type: 'START', textField: 'task' },
  roleStates: {},
  outcomeAuthority: { governedPlayerStates: {} },
});
`;

/** The same module with its validator private: still used, no longer exported. */
export const withPrivateValidator = (linked: string) =>
  linked.replace('export function validateOptions', 'function validateOptions');

/**
 * The same module whose factory needs `cwd`, which its validator defaults. An
 * entry without that validator offers an option slice the factory does not take.
 */
export const requiredOptionLinked = rolelessLinked
  .replace('): { cwd?: string } {', '): { cwd: string } {')
  .replace('return {};', "return { cwd: '.' };")
  .replace('return { ...options };', "return { cwd: '.', ...options };");

/** The same module exporting a `validateOptions` that is no function. */
export const withUncallableValidator = (linked: string) =>
  `${linked
    .replace('export function validateOptions', 'function snapshotOptions')
    .replace('snapshotOptions: validateOptions', 'snapshotOptions')
    .replace('unknown = validateOptions', 'unknown = snapshotOptions')}
export const validateOptions = 1;
`;

/** The same callable factory and signature, without its own `compat` record. */
export const withoutCompat = (linked: string) =>
  `${linked.replace('export default ', 'const factory = ')}export default factory.bind(undefined);
`;

/** A historical module: a schema-1 factory over its flat options, no validator. */
export const schema1Linked = `import { flowMachine } from './flow.fsm.ts';

export default function createPlaybookRuntime(options: { cwd?: string } = {}) {
  void options;
  void flowMachine;
  return {
    init: async () => {},
    handleBossInput: async () => ({ outcome: 'quiescent' }),
    dispose: async () => {},
  };
}
`;

/** The historical module whose factory needs `cwd`. */
export const requiredOptionSchema1Linked = schema1Linked.replace(
  '{ cwd?: string } = {}',
  "{ cwd: string } = { cwd: '.' }",
);

/**
 * A compatible module either generation's entry can import and type, because
 * its factory takes any options; `withoutCompat` keeps that type.
 */
export const openLinked = `import { flowMachine } from './flow.fsm.ts';

export function validateOptions(options: unknown): { cwd?: string } {
  if (options === undefined) return {};
  if (options === null || typeof options !== 'object' || Array.isArray(options) ||
      Object.entries(options).some(([key, value]) => key !== 'cwd' || typeof value !== 'string'))
    throw new TypeError('flow declares only cwd');
  return { ...options };
}
const snapshot: (value: unknown) => unknown = validateOptions;
export default Object.freeze(Object.assign(
  (options: any = {}) => {
    snapshot(options.configuredOptions);
    void flowMachine;
    return {
      init: async () => {},
      handleBossInput: async () => ({ outcome: 'quiescent' }),
      dispose: async () => {},
    };
  },
  { compat: Object.freeze({ artifactSchema: 3, runtimeAbi: 1 }) },
));
`;

/**
 * Loads one emitted `flow` entry through the installed Captain shell and
 * starts it by its command; returns every status the run emitted.
 */
export async function runRolelessEntry(
  entry: unknown,
  cwd: string,
): Promise<string[]> {
  const refuse = async (): Promise<never> => {
    throw new Error('unexpected player call or repository effect');
  };
  const identity = { worktree: cwd, gitDir: join(cwd, '.git') };
  let ledger = emptyPlaybookEffectLedger();
  const statuses: string[] = [];
  const signal = new AbortController().signal;
  const shell = createPlaybookCaptainShell(
    {
      playbooks: {
        flow: { from: 'fixture:flow', roles: {}, options: { cwd } },
      },
      sessionAgents: {
        captain: {
          adapter: 'codex',
          model: { kind: 'provider-default' },
          effort: { kind: 'provider-default' },
        },
        players: {},
      },
      captainAdapter: 'codex',
    },
    {
      loadModule: async () => ({ default: entry }),
      hostCapabilities: {
        flow: {
          authority: {
            playbookId: 'flow',
            artifactSchema: 3 as const,
            cwd,
            sessionId: '10000000-0000-4000-8000-000000000001',
            leaseOwnerToken: 'fixture-lease',
            canonicalWorktree: identity,
            requiredRoleIds: [],
            concurrentRoleSets: [],
          },
          repository: {
            identity,
            observe: refuse,
            acquire: refuse,
            runExclusive: refuse,
            runCohort: refuse,
            runDeferred: refuse,
          },
          effectLedger: {
            snapshot: () => ledger,
            writeAhead: async (next: typeof ledger) => {
              ledger = next;
            },
          },
        },
      },
    } as unknown as Parameters<typeof createPlaybookCaptainShell>[1],
  );
  try {
    await shell.init!({
      signal,
      players: [],
      emitStatus: async (message: string) => void statuses.push(message),
      emitTelemetry: async () => {},
      setVisiblePlayers: async () => {},
    });
    await shell.handleBossTurn(
      { id: 1, prompt: '/flow go', timestamp: 1 },
      {
        signal,
        players: [],
        callPlayer: refuse,
        callCaptain: async () => ({
          status: 'ok' as const,
          turnId: 1,
          finalText: 'The probe finished.',
          resumeToken: 'fixture',
        }),
        emitReply: async (message: unknown) =>
          void statuses.push(`REPLY ${JSON.stringify(message)}`),
        setVisiblePlayers: async () => {},
      },
    );
  } finally {
    await shell.dispose!();
  }
  return statuses;
}
