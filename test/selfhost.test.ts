// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  readlink,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ArtifactEnvironmentError,
  validateArtifactManifest,
} from '@sublang/playbook/artifact-environment';
import {
  type AdapterFactory,
  createConfiguredCompiledFactory,
  createConfiguredExecutor,
} from '../src/config.js';
import {
  controllerContractEvidencePath,
  readControllerContractReceipt,
  serializeControllerContractEvidence,
  writeControllerContractReceipt,
} from '../src/controller-contract-evidence.js';
import { checkAdapterAvailability } from '../src/cligent-agent.js';
import * as checker from '../src/isolated-check.js';
import { emitEntryModule } from '../src/entry-module.js';
import * as entryOptions from '../src/entry-options.js';
import { CompilerEnvironmentError } from '../src/errors.js';
import { managedCompilation } from '../src/managed-compilation.js';
import { createReviewingAgent } from '../src/reviewing-agent.js';
import {
  createInterpretedExecutor,
  type AgentClient,
} from '../src/interpreter.js';
import { resolvesToPlaybook } from '../src/phase-runner.js';
import { loadPipeline } from '../src/pipeline.js';
import {
  createPipelineResolver,
  defaultPlaybookLinkTarget,
  reservedSlcPipelineDir,
  withReservedPipelines,
} from '../src/resolver.js';
import { runSlc, type SlcDeps, type SlcResult } from '../src/runner.js';
import {
  HISTORICAL_DECLARATION,
  openLinked,
  requiredOptionLinked,
  requiredOptionSchema1Linked,
  rolelessFsm,
  rolelessGears,
  rolelessLinked,
  rolelessSource,
  runRolelessEntry,
  schema1Linked,
  withoutCompat,
  withPrivateValidator,
  withUncallableValidator,
} from './fixtures/roleless-script-artifact.js';

const execFileAsync = promisify(execFile);
const { isolatedCheck } = checker;
const repoRoot = fileURLToPath(new URL('..', import.meta.url));

/** A compiled artifact that resolves to the `playbook` format (DR-005). */
const PLAYBOOK_MODULE =
  'export default function createPlaybookRuntime(_options?: unknown) {\n  return { init: async () => {}, handleBossInput: async () => {}, dispose: async () => {} };\n}\n';

// A linked module with the historical direct-Captain composer surface. The
// full-link provenance tests use this instead of activating schema-3 entry
// emission, while still exercising prompt-contract schema plumbing.
const DIRECT_CAPTAIN_PLAYBOOK_MODULE = `const CONTINUATION_PREAMBLE =
  'You previously paused this task to ask Boss a question; Boss has now replied. Continue the same task using the reply below.';

const composeCaptainPrompt = (input: {prompt: string; pendingBossQuestion?: {question: string}; bossReply?: string}) => {
  const blocks = [];
  if (input.pendingBossQuestion !== undefined && input.bossReply !== undefined) {
    blocks.push(
      CONTINUATION_PREAMBLE,
      \`Boss question:\\n\${input.pendingBossQuestion.question}\`,
      \`Boss reply:\\n\${input.bossReply}\`,
    );
  }
  blocks.push(input.prompt);
  return blocks.join('\\n\\n');
};

export const _internal = { composeCaptainPrompt };
export default function createPlaybookRuntime(_options?: unknown) {
  return { init: async () => {}, handleBossInput: async () => {}, dispose: async () => {} };
}
`;

const SCHEMA_3_DIRECT_CAPTAIN_PLAYBOOK_MODULE = `${DIRECT_CAPTAIN_PLAYBOOK_MODULE}
Object.defineProperty(createPlaybookRuntime, 'compat', {
  value: Object.freeze({ artifactSchema: 3, runtimeAbi: 1 }),
  enumerable: true,
  writable: false,
  configurable: false,
});
`;

const formats = (sf: string, se: string, tf: string, te: string): string =>
  `## Formats\n\n| Role | Format | Extension |\n| --- | --- | --- |\n| source | ${sf} | ${se} |\n| target | ${tf} | ${te} |\n`;

// The reserved slc link phase: fsm .ts -> playbook .ts (DR-005).
const playbookLink = `## Formats\n\n| Role | Format | Extension |\n| --- | --- | --- |\n| source | fsm | .ts |\n| target | playbook | .ts |\n\n## Link Targets\n\n| Target form | Meaning |\n| --- | --- |\n| <path>.ts | A runtime module. |\n`;

// A conformant gears+fsm artifact pair in the meta-pipeline output shapes, so
// a faked full run exercises every verification emission (verification-8): the fsm
// carries the FLOW-1 binding verbatim plus the gears2fsm Boss surfaces. The
// `Players:` block feeds entry-module `requiredRoleIds` derivation
// (self-hosting-16).
const GEARS_ARTIFACT = `# Flow

Players:

- Writer

## Behaviors

### FLOW-1

When Boss starts the flow, Captain shall prompt Writer:
> Do the work.
`;

const FSM_TYPES = `
type ActorOutput = { guard: 'ok' } | { guard: 'needsBossReply'; question: string };
type ActorInput = { sourceItem: string; prompt: string; result: Record<string, string>; player?: string; role?: string; pendingBossQuestion?: PendingQuestion; bossReply?: string };
type PendingQuestion = { resumeStateId: string; sourceItem: string; question: string; player?: string; questionId?: string; asker?: { kind: string; roleId: string } };
type Context = { pendingBossQuestion?: PendingQuestion; bossReply?: string };
type Events = { type: 'GO' } | { type: 'BOSS_INTERRUPT'; targetId: string } | { type: 'BOSS_REPLY'; answer: string };
`;

const FSM_ARTIFACT = `import { assign, fromPromise, setup } from 'xstate';

${FSM_TYPES}
export const machine = setup({
  types: { context: {} as Context, events: {} as Events },
  actors: {
    captain: fromPromise<ActorOutput, ActorInput>(async () => {
      throw new Error('captain actor must be provided by the runner');
    }),
  },
}).createMachine({
  id: 'flow',
  initial: 'ready',
  context: {},
  on: {
    BOSS_INTERRUPT: [
      {
        target: '#work',
        reenter: true,
        guard: ({ event }) => event.targetId === 'work',
      },
    ],
  },
  states: {
    ready: { id: 'ready', on: { GO: { target: 'work' } } },
    work: {
      id: 'work',
      invoke: {
        src: 'captain',
        input: ({ context }) => ({
          player: 'Writer',
          sourceItem: 'FLOW-1',
          prompt: 'Do the work.',
          result: {
            ok: 'The work is done.',
            needsBossReply:
              'The player asks Boss. Output shall include \`question: <text>\`.',
          },
          pendingBossQuestion: context.pendingBossQuestion,
          bossReply: context.bossReply,
        }),
        onDone: [
          { target: '#done', guard: ({ event }) => event.output.guard === 'ok' },
          {
            target: '#awaitBossReply',
            guard: ({ event }) =>
              event.output.guard === 'needsBossReply' &&
              typeof event.output.question === 'string',
            actions: assign({
              pendingBossQuestion: ({ event }) => ({
                resumeStateId: 'work',
                sourceItem: 'FLOW-1',
                player: 'Writer',
                question: event.output.guard === 'needsBossReply' ? event.output.question : '',
              }),
            }),
          },
        ],
        onError: { target: '#failed' },
      },
    },
    awaitBossReply: {
      id: 'awaitBossReply',
      on: {
        BOSS_REPLY: [
          {
            target: '#work',
            reenter: true,
            guard: ({ context, event }) =>
              context.pendingBossQuestion?.resumeStateId === 'work' &&
              typeof event.answer === 'string' &&
              event.answer.trim() !== '',
            actions: assign({ bossReply: ({ event }) => event.answer }),
          },
          { target: '#failed' },
        ],
      },
    },
    failed: { id: 'failed', on: { GO: { target: 'work' } } },
    done: { id: 'done', type: 'final' },
  },
});
`;

// The Playbook 10 (schema-3) form of the same workflow: the source declares
// canonical `Roles:`, the machine invokes the `player` actor with the canonical
// lowercase local role id, and the delegated state repeats that id in
// `state.meta.playbook.role` (DR-024). A bare `playbook` run links against the
// installed `@sublang/playbook`, whose engine declares schema 3 (DR-028), so
// only this pair lets the emitted verification settle on one artifact schema.
const DIRECT_CAPTAIN_GEARS_ARTIFACT = GEARS_ARTIFACT.replace(
  'Players:\n\n- Writer\n\n',
  '',
).replace('Captain shall prompt Writer:', 'Captain shall do:');

const SCHEMA_3_GEARS_ARTIFACT = `# Flow

Roles:

- Writer

## Behaviors

### FLOW-1

When Boss starts the flow, Captain shall prompt Writer:
> Do the work.
`;

const SCHEMA_3_FSM_ARTIFACT = `import { assign, fromPromise, setup } from 'xstate';

// The workflow declares no parallel group, so the cohort declaration is empty.
export const concurrentRoleSets: readonly (readonly string[])[] = [];

${FSM_TYPES}
export const machine = setup({
  types: { context: {} as Context, events: {} as Events },
  actors: {
    player: fromPromise<ActorOutput, ActorInput>(async () => {
      throw new Error('player actor must be provided by the runner');
    }),
  },
}).createMachine({
  id: 'flow',
  initial: 'ready',
  context: {},
  on: {
    BOSS_INTERRUPT: [
      {
        target: '#work',
        reenter: true,
        guard: ({ event }) => event.targetId === 'work',
      },
    ],
  },
  states: {
    ready: { id: 'ready', on: { GO: { target: 'work' } } },
    work: {
      id: 'work',
      meta: { playbook: { stateId: 'work', role: 'writer' } },
      invoke: {
        src: 'player',
        input: ({ context }) => ({
          stateId: 'work',
          role: 'writer',
          sourceItem: 'FLOW-1',
          prompt: 'Do the work.',
          result: {
            ok: 'The work is done.',
            needsBossReply:
              'The role asks Boss. Output shall include \`question: <text>\`.',
          },
          pendingBossQuestion: context.pendingBossQuestion,
          bossReply: context.bossReply,
        }),
        onDone: [
          { target: '#done', guard: ({ event }) => event.output.guard === 'ok' },
          {
            target: '#awaitBossReply',
            guard: ({ event }) =>
              event.output.guard === 'needsBossReply' &&
              typeof event.output.question === 'string',
            actions: assign({
              pendingBossQuestion: ({ event }) => ({
                asker: { kind: 'role', roleId: 'writer' },
                questionId: 'work',
                resumeStateId: 'work',
                sourceItem: 'FLOW-1',
                question: event.output.guard === 'needsBossReply' ? event.output.question : '',
              }),
            }),
          },
        ],
        onError: { target: '#failed' },
      },
    },
    awaitBossReply: {
      id: 'awaitBossReply',
      on: {
        BOSS_REPLY: [
          {
            target: '#work',
            reenter: true,
            guard: ({ context, event }) =>
              context.pendingBossQuestion?.resumeStateId === 'work' &&
              typeof event.answer === 'string' &&
              event.answer.trim() !== '',
            actions: assign({ bossReply: ({ event }) => event.answer }),
          },
          { target: '#failed' },
        ],
      },
    },
    failed: { id: 'failed', on: { GO: { target: 'work' } } },
    done: { id: 'done', type: 'final' },
  },
});
`;

// The schema-3 linked artifact a Playbook 10 link emits: a shared factory
// carrying the exact immutable compatibility record (DR-024).
const SCHEMA_3_PLAYBOOK_MODULE = `${PLAYBOOK_MODULE.replace('createPlaybookRuntime(_options?: unknown)', 'createPlaybookRuntime(_input: {configuredOptions: Record<string, never>; hostCapabilities: unknown})')}
createPlaybookRuntime.compat = Object.freeze({ artifactSchema: 3 as const, runtimeAbi: 1 as const });
export function validateOptions(value: unknown): Record<string, never> {
  const options = value === undefined ? {} : value;
  if (options === null || typeof options !== 'object' || Array.isArray(options) || Object.keys(options).length !== 0) throw new TypeError('no options are declared');
  return {};
}

Object.defineProperty(createPlaybookRuntime, 'compat', {
  value: Object.freeze({ artifactSchema: 3, runtimeAbi: 1 }),
  enumerable: true,
  writable: false,
  configurable: false,
});
`;

// An agent that writes the prompt's declared target, emitting realistic
// artifacts per target kind — a gears package, a conformant machine, and a
// real createPlaybookRuntime module — so verification emission runs end to end
// (self-hosting-3, verification-8).
const writingAgent = (
  opts: {
    prompts?: string[];
    gears?: string;
    fsm?: string;
    playbook?: string;
  } = {},
): AgentClient => ({
  run: async ({ prompt }) => {
    opts.prompts?.push(prompt);
    const match = /artifact to write: (.+)/.exec(prompt);
    if (match) {
      const target = match[1].trim();
      const content = target.endsWith('.playbook.ts')
        ? (opts.playbook ?? SCHEMA_3_PLAYBOOK_MODULE)
        : target.endsWith('.fsm.ts')
          ? (opts.fsm ?? SCHEMA_3_FSM_ARTIFACT)
          : target.endsWith('.md')
            ? (opts.gears ?? SCHEMA_3_GEARS_ARTIFACT)
            : 'export default 1;\n';
      await writeFile(target, content);
    }
    return { status: 'success', text: 'wrote the artifact' };
  },
});

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

// The reserved `slc` meta-pipeline run through the generic pipeline/link
// machinery, emitting the `playbook` linked format (self-hosting-4).
describe('reserved slc pipeline and playbook format (self-hosting-4)', () => {
  let root: string;
  let slcDir: string;
  let work: string;
  let source: string;
  let artDir: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'slc-selfhost-'));
    await symlink(join(repoRoot, 'node_modules'), join(root, 'node_modules'));
    // The reserved `slc` pipeline: text -> gears -> fsm, plus a `playbook` link.
    slcDir = join(root, 'slc');
    await mkdir(slcDir);
    await writeFile(
      join(slcDir, 'text2gears.md'),
      formats('text', '.md', 'gears', '.md'),
    );
    await writeFile(
      join(slcDir, 'gears2fsm.md'),
      formats('gears', '.md', 'fsm', '.ts'),
    );
    await writeFile(join(slcDir, 'link.md'), playbookLink);

    work = join(root, 'work');
    await mkdir(work);
    // A domain phase definition is the meta-pipeline's source.
    source = join(work, 'text2gears.md');
    await writeFile(source, '# A phase definition\n');
    await writeFile(
      join(work, 'runtime.ts'),
      await readFile(defaultPlaybookLinkTarget(), 'utf8'),
    );
    artDir = join(work, 'text2gears.slc');
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const deps = (): SlcDeps => ({
    resolver: (reference) => (reference === 'slc' ? [slcDir] : []),
    executor: createInterpretedExecutor({ agent: writingAgent() }),
    cwd: work,
  });

  it('compiles a definition to the fsm object under the invocation cwd (DR-014); `slc` supplies no default link target', async () => {
    const result = await runSlc(['slc', source], deps());
    expect(result.ok, result.diagnostics.join('\n')).toBe(true);
    // text -> gears -> fsm; the reserved `slc` full run stops at the fsm
    // object: only the `playbook` pipeline defaults a link target
    // (self-hosting-13).
    expect(await exists(join(artDir, 'text2gears.gears.md'))).toBe(true);
    expect(await exists(join(artDir, 'text2gears.fsm.ts'))).toBe(true);
    expect(await exists(join(artDir, 'text2gears.playbook.ts'))).toBe(false);
  });

  it('places the artifact directory under a cwd that differs from the source directory (DR-014, pipeline-38)', async () => {
    const out = join(root, 'out');
    await mkdir(out);
    const result = await runSlc(['slc', source], { ...deps(), cwd: out });
    expect(result.ok, result.diagnostics.join('\n')).toBe(true);
    // Outputs follow the invocation cwd; the source's directory stays clean.
    expect(await exists(join(out, 'text2gears.slc', 'text2gears.fsm.ts'))).toBe(
      true,
    );
    expect(await exists(artDir)).toBe(false);
  });

  it('links the fsm object to a playbook artifact that resolves to a createPlaybookRuntime factory', async () => {
    const result = await runSlc(
      ['slc', source, '--link', join(root, 'work', 'runtime.ts')],
      deps(),
    );
    expect(result.ok, result.diagnostics.join('\n')).toBe(true);
    const playbookArtifact = join(artDir, 'text2gears.playbook.ts');
    expect(result.outputs).toContain(playbookArtifact);
    expect(resolvesToPlaybook(await readFile(playbookArtifact, 'utf8'))).toBe(
      true,
    );
  });

  it('reserves `slc` with no built-in default: an unresolved `slc` fails', async () => {
    const result = await runSlc(['slc', source], {
      resolver: () => [],
      executor: createInterpretedExecutor({ agent: writingAgent() }),
    });
    expect(result.ok).toBe(false);
    expect(result.diagnostics.join('\n')).toMatch(/did not resolve/);
  });

  it('reports an unavailable injected adapter on a custom pipeline (compiler-11, verification-83)', async () => {
    const isAvailable = vi.fn(async () => false);
    const run = vi.fn(() => {
      throw new Error('SDK preflight must prevent an Agent call');
    });
    const result = await runSlc(['custom', source], {
      cwd: work,
      resolver: (reference) => (reference === 'custom' ? [slcDir] : []),
      executor: createConfiguredExecutor(
        { agent: 'codex' },
        { cwd: work, adapterFactory: (agent) => ({ agent, isAvailable, run }) },
      ),
    });

    expect(isAvailable).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      ok: false,
      outputs: [],
      cause: { category: 'environment', source: 'compiler-diagnostic' },
      diagnostics: [
        expect.stringContaining(
          `slc: phase "text2gears" failed at "${join(work, 'text2gears.custom', 'text2gears.gears.md')}"\n  - executor threw: environment: selected codex adapter is unavailable`,
        ),
      ],
    });
    expect(result.diagnostics[0]).toContain(
      'check the supplied adapter installation',
    );
  });
});

// The reserved `slc` pipeline consumes the meta-pipeline definitions
// `@sublang/playbook` ships, rather than a duplicate authored here (self-hosting-2).
describe('reserved slc pipeline consumes Playbook definitions (self-hosting-2)', () => {
  it('locates Playbook-provided text2gears, gears2fsm, and link definitions', async () => {
    const dir = reservedSlcPipelineDir();
    for (const file of ['text2gears.md', 'gears2fsm.md', 'link.md']) {
      expect(await exists(join(dir, file))).toBe(true);
    }
  });

  it('chains and infers the Playbook meta-pipeline through slc', async () => {
    const pipeline = await loadPipeline(reservedSlcPipelineDir());
    expect(pipeline.phases.map((phase) => phase.name)).toEqual([
      'text2gears',
      'gears2fsm',
    ]);
    expect(pipeline.linkFile).not.toBeNull();
  });

  // Playbook ships its reserved `link` as a phase definition with no
  // `## Link Targets`; the reserved `slc` link relaxes that requirement
  // (pipeline-42), so `slc slc <src> --link <tgt>` links end to end to a
  // `.playbook.ts` runtime. The agent is faked, so this exercises the SLC link
  // path, not Playbook's link-compiler behavior (PROVISIONAL: the interpreted
  // link follows Playbook's `link.md` prose, validated by a real artifact).
  it('links the reserved slc pipeline through target-less Playbook definitions (pipeline-42)', async () => {
    const root = await mkdtemp(join(tmpdir(), 'slc-reserved-link-'));
    try {
      const work = join(root, 'work');
      await mkdir(work, { recursive: true });
      await symlink(
        join(repoRoot, 'node_modules'),
        join(work, 'node_modules'),
        'dir',
      );
      const source = join(work, 'text2gears.md');
      await writeFile(source, '# A phase definition\n');
      await writeFile(
        join(work, 'runtime.ts'),
        await readFile(defaultPlaybookLinkTarget(), 'utf8'),
      );

      const result = await runSlc(
        ['slc', source, '--link', join(work, 'runtime.ts')],
        {
          resolver: (reference) =>
            reference === 'slc' ? [reservedSlcPipelineDir()] : [],
          executor: createInterpretedExecutor({ agent: writingAgent() }),
          cwd: work,
        },
      );

      expect(result.ok, result.diagnostics.join('\n')).toBe(true);
      const playbookArtifact = join(
        work,
        'text2gears.slc',
        'text2gears.playbook.ts',
      );
      expect(result.outputs).toContain(playbookArtifact);
      expect(resolvesToPlaybook(await readFile(playbookArtifact, 'utf8'))).toBe(
        true,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('routes the reserved `slc` and `playbook` references to the shared definitions, delegating others (self-hosting-10)', async () => {
    // No search root provides a `playbook` directory: both reserved references
    // fall back to the installed definitions.
    const fallback = withReservedPipelines((reference) =>
      reference === 'domain' ? ['/configured/domain'] : [],
    );
    expect(await fallback('slc')).toEqual([reservedSlcPipelineDir()]);
    expect(await fallback('playbook')).toEqual([reservedSlcPipelineDir()]);
    expect(await fallback('domain')).toEqual(['/configured/domain']);
  });

  it('prefers a search-root `playbook` vendor of the shared definitions for both references (self-hosting-10)', async () => {
    const wrapped = withReservedPipelines((reference) =>
      reference === 'playbook' ? ['/roots/playbook'] : [],
    );
    // The vendored directory carries the shared definition set and the pin
    // index, so `slc` and `playbook` stay one definition set (self-hosting-9).
    expect(await wrapped('slc')).toEqual(['/roots/playbook']);
    expect(await wrapped('playbook')).toEqual(['/roots/playbook']);
  });

  it('resolves the vendored pipelines/playbook directory through real search roots (self-hosting-10)', async () => {
    const repoRoot = fileURLToPath(new URL('..', import.meta.url));
    const resolver = withReservedPipelines(
      createPipelineResolver([join(repoRoot, 'pipelines')]),
    );
    const vendored = join(repoRoot, 'pipelines', 'playbook');
    expect(await resolver('slc')).toEqual([vendored]);
    expect(await resolver('playbook')).toEqual([vendored]);
  });
});

// The `playbook` domain pipeline resolves to the same Playbook-provided
// definitions as the reserved `slc`, and its target-less `link.md` loads under
// the same relaxation, so `slc playbook <src> --link <tgt>` links to a
// `.playbook.ts` runtime under `<basename>.playbook/` (self-hosting-6, self-hosting-7,
// pipeline-42). The agent is faked, so this exercises SLC's resolution and link
// loading, not Playbook's link-compiler behavior.
describe('playbook pipeline shares Playbook definitions (self-hosting-6, self-hosting-7)', () => {
  it('resolves `playbook` and loads its target-less link (pipeline-42)', async () => {
    const root = await mkdtemp(join(tmpdir(), 'slc-playbook-link-'));
    try {
      const work = join(root, 'work');
      await mkdir(work, { recursive: true });
      await symlink(
        join(repoRoot, 'node_modules'),
        join(work, 'node_modules'),
        'dir',
      );
      const source = join(work, 'flow.md');
      await writeFile(source, '# A workflow\n');
      await writeFile(
        join(work, 'runtime.ts'),
        await readFile(defaultPlaybookLinkTarget(), 'utf8'),
      );

      const result = await runSlc(
        ['playbook', source, '--link', join(work, 'runtime.ts')],
        {
          resolver: withReservedPipelines(() => []),
          executor: createInterpretedExecutor({ agent: writingAgent() }),
          cwd: work,
        },
      );

      expect(result.ok, result.diagnostics.join('\n')).toBe(true);
      const playbookArtifact = join(work, 'flow.playbook', 'flow.playbook.ts');
      expect(result.outputs).toContain(playbookArtifact);
      expect(resolvesToPlaybook(await readFile(playbookArtifact, 'utf8'))).toBe(
        true,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  // The ## Link Targets relaxation keys on the `playbook` linked format, not the
  // reference name, so an injected resolver mapping `playbook` to a directory
  // whose link emits a different format and omits ## Link Targets is refused
  // (pipeline-42, DR-009).
  it('refuses a non-playbook link without ## Link Targets (pipeline-42)', async () => {
    const root = await mkdtemp(join(tmpdir(), 'slc-playbook-badlink-'));
    try {
      const dir = join(root, 'custom');
      await mkdir(dir, { recursive: true });
      await writeFile(
        join(dir, 'text2gears.md'),
        formats('text', '.md', 'gears', '.md'),
      );
      await writeFile(
        join(dir, 'gears2fsm.md'),
        formats('gears', '.md', 'fsm', '.ts'),
      );
      // A non-`playbook` linked format (run) with no ## Link Targets section.
      await writeFile(
        join(dir, 'link.md'),
        formats('fsm', '.ts', 'run', '.ts'),
      );

      const work = join(root, 'work');
      await mkdir(work, { recursive: true });
      await symlink(
        join(repoRoot, 'node_modules'),
        join(work, 'node_modules'),
        'dir',
      );
      const source = join(work, 'flow.md');
      await writeFile(source, '# A workflow\n');
      await writeFile(
        join(work, 'runtime.ts'),
        await readFile(defaultPlaybookLinkTarget(), 'utf8'),
      );

      const result = await runSlc(
        ['playbook', source, '--link', join(work, 'runtime.ts')],
        {
          resolver: (reference) => (reference === 'playbook' ? [dir] : []),
          executor: createInterpretedExecutor({ agent: writingAgent() }),
          cwd: work,
        },
      );

      expect(result.ok).toBe(false);
      expect(result.diagnostics.join('\n')).toMatch(/Link Targets/i);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

// `slc playbook code.md` compiles a domain workflow through the playbook pipeline
// (text2gears -> optimize -> prefix -> gears2fsm) and, with no `--link`, defaults the
// link target to the installed `@sublang/playbook` runtime and emits the entry
// module, each artifact at its canonical location under the invocation cwd
// (compiler-1, compiler-2, self-hosting-8, self-hosting-13, self-hosting-16; DR-014). The
// agent is faked, so this exercises the pipeline mechanics, not compilation
// quality.
describe('playbook pipeline interpreted end to end (self-hosting-8, self-hosting-16)', () => {
  let root: string;
  let work: string;
  let source: string;
  let runtime: string;
  let artDir: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'slc-playbook-e2e-'));
    await symlink(join(repoRoot, 'node_modules'), join(root, 'node_modules'));
    work = join(root, 'work');
    await mkdir(work, { recursive: true });
    source = join(work, 'code.md');
    await writeFile(
      source,
      '# Code\n\nPlayers:\n\n- Coder\n- Reviewer\n\n## Coder\n\nWhen Boss gives a coding intent, Captain shall relay it to Coder.\n',
    );
    runtime = join(work, 'runtime.ts');
    await writeFile(
      runtime,
      await readFile(defaultPlaybookLinkTarget(), 'utf8'),
    );
    artDir = join(work, 'code.playbook');
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const deps = (): SlcDeps => ({
    resolver: withReservedPipelines(() => []),
    executor: createInterpretedExecutor({ agent: writingAgent() }),
    cwd: work,
  });

  const onlyAttempt = async () => {
    const attempts = join(artDir, '.slc', 'attempts');
    const ids = await readdir(attempts);
    expect(ids).toHaveLength(1);
    return join(attempts, ids[0]);
  };

  const expectRecorded = async (result: SlcResult) => {
    const path = join(await onlyAttempt(), 'result.json');
    expect(JSON.parse(await readFile(path, 'utf8'))).toStrictEqual(result);
  };

  const refusingAdapter =
    (message: string): AdapterFactory =>
    (agent) => ({
      agent,
      async isAvailable() {
        return true;
      },
      async *run() {
        yield {
          type: 'error',
          agent,
          timestamp: 1,
          sessionId: 'provider-refusal',
          payload: { message, recoverable: false },
        };
        yield {
          type: 'done',
          agent,
          timestamp: 2,
          sessionId: 'provider-refusal',
          payload: {
            status: 'error',
            usage: { inputTokens: 0, outputTokens: 0, toolUses: 0 },
            durationMs: 1,
          },
        };
      },
    });

  it.each([
    'runtime-root',
    'runtime-version',
    'runtime-content',
    'compiler-build',
    'entry',
    'helper',
  ])(
    'rechecks accepted managed bytes after recorded identity or executable drift: %s',
    async (mutation) => {
      await mkdir(artDir, { recursive: true });
      const helper = join(artDir, 'managed-helper.ts');
      await writeFile(helper, 'export const revision = 1;\n');
      const prompts: string[] = [];
      const executor = createInterpretedExecutor({
        agent: writingAgent({
          prompts,
          playbook: `import './managed-helper.ts';\n${SCHEMA_3_PLAYBOOK_MODULE}`,
        }),
      });
      const selected = { ...deps(), executor };
      const initial = await runSlc(['playbook', source], selected);
      expect(initial.ok, initial.diagnostics.join('\n')).toBe(true);
      const entry = join(work, 'code.mjs');
      const manifestPath = join(artDir, 'build-manifest.json');
      expect(
        (await validateArtifactManifest(entry))?.files.some(
          (file) => file.path === 'managed-helper.ts',
        ),
      ).toBe(true);
      prompts.length = 0;
      const unchanged = await runSlc(['playbook', source], selected);
      expect(unchanged).toMatchObject({ ok: true, outcome: 'up-to-date' });
      expect(prompts).toEqual([]);
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
      if (mutation === 'runtime-root')
        manifest.runtime.playbook.root = join(root, 'different-runtime-root');
      if (mutation === 'runtime-version')
        manifest.runtime.playbook.version = '0.0.0-test';
      if (mutation === 'runtime-content')
        manifest.runtime.playbook.contentHash = '0'.repeat(64);
      if (mutation === 'compiler-build')
        manifest.compiler.buildIdentity = 'different-compiler-build';
      if (mutation === 'entry')
        await writeFile(
          entry,
          (await readFile(entry, 'utf8')) + '\n// changed entry revision\n',
        );
      if (mutation === 'helper')
        await writeFile(helper, 'throw new Error("changed managed helper");\n');
      if (!['entry', 'helper'].includes(mutation))
        await writeFile(manifestPath, JSON.stringify(manifest));
      const before = new Set(await readdir(join(artDir, '.slc/attempts')));
      const sourceBytes = await readFile(source);
      const result = await runSlc(['playbook', source], selected);
      const added = (await readdir(join(artDir, '.slc/attempts'))).filter(
        (id) => !before.has(id),
      );
      expect(added).toHaveLength(1);
      const events = (
        await readFile(
          join(artDir, '.slc/attempts', added[0], 'events.jsonl'),
          'utf8',
        )
      )
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
      const jobs = events
        .filter((event) => event.kind === 'checker-start')
        .map((event) => event.data.job);
      expect(jobs).toContain('fsm');
      expect(jobs).toContain('linked');
      expect(await readFile(source)).toEqual(sourceBytes);
      expect(prompts).toEqual([]);
      if (mutation === 'helper') {
        expect(result.ok).toBe(false);
        expect(result.diagnostics.join('\n')).toContain(
          'changed managed helper',
        );
      } else {
        expect(result.ok, result.diagnostics.join('\n')).toBe(true);
        expect(jobs).toContain('lifecycle');
        await expect(validateArtifactManifest(entry)).resolves.toBeDefined();
      }
    },
    120000,
  );

  it('runs the bare playbook invocation as a full-link against the default runtime target (self-hosting-13)', async () => {
    const result = await runSlc(['playbook', source], deps());
    expect(result.ok, result.diagnostics.join('\n')).toBe(true);
    // The discovered optimize and prefix passes run by default: the producing
    // phase writes the `.raw` intermediate, the first pass the `.opt1`
    // intermediate, and the last pass the canonical gears (DR-014,
    // pipeline-35).
    expect(await exists(join(artDir, 'code.gears.raw.md'))).toBe(true);
    expect(await exists(join(artDir, 'code.gears.opt1.md'))).toBe(true);
    expect(await exists(join(artDir, 'code.gears.md'))).toBe(true);
    expect(await exists(join(artDir, 'code.fsm.ts'))).toBe(true);
    // No `--link`: the run continues into the link phase against the installed
    // @sublang/playbook runtime and emits the entry module beside the bundle.
    const playbookArtifact = join(artDir, 'code.playbook.ts');
    expect(result.outputs).toContain(playbookArtifact);
    expect(resolvesToPlaybook(await readFile(playbookArtifact, 'utf8'))).toBe(
      true,
    );
    expect(await exists(join(work, 'code.mjs'))).toBe(true);
    // Every verification test is emitted beside the artifacts (verification-8): the
    // faked agents produced a conformant gears+fsm pair, so conformance,
    // introspection, prompt-contract, and coverage all derive and emit.
    for (const test of [
      'code.gears-fsm.test.ts',
      'code.fsm.introspect.test.ts',
      'code.prompt-contract.test.ts',
      'code.fsm.coverage.test.ts',
    ]) {
      expect(await exists(join(artDir, test))).toBe(true);
      expect(result.outputs).toContain(join(artDir, test));
    }
    for (const support of [
      'controller-contract-value.js',
      'controller-contract-value.d.ts',
      'hash.js',
      'hash.d.ts',
      'verify.js',
      'verify.d.ts',
      'verify-coverage.js',
      'verify-coverage.d.ts',
      'verify-literal-child.js',
      'verify-literal-child.d.ts',
    ]) {
      const path = join(artDir, '.slc-verify', support);
      expect(await exists(path)).toBe(true);
      expect(result.outputs).toContain(path);
    }
    expect(
      await readFile(join(artDir, 'code.gears-fsm.test.ts'), 'utf8'),
    ).toContain('from "./.slc-verify/verify.js"');
  });

  it('compiles a raw .ts source without replacing it with the deterministic entry (phase-execution-44)', async () => {
    const rawSource = join(work, 'raw.ts');
    const rawBytes =
      'export const workflowIntent = "compile this raw workflow";\n';
    await writeFile(rawSource, rawBytes);

    const result = await runSlc(['playbook', rawSource], deps());

    expect(result.ok, result.diagnostics.join('\n')).toBe(true);
    expect(await readFile(rawSource, 'utf8')).toBe(rawBytes);
    expect(await exists(join(work, 'raw.playbook', 'raw.playbook.ts'))).toBe(
      true,
    );
    expect(result.outputs).not.toContain(rawSource);
    expect(result.outputs).toContain(join(work, 'raw.mjs'));
    expect(await readFile(rawSource, 'utf8')).toBe(rawBytes);
  });

  it('refuses an entry that aliases the link target before any phase executes (phase-execution-43)', async () => {
    const entryAndLinkTarget = join(work, 'code.mjs');
    const original = await readFile(defaultPlaybookLinkTarget(), 'utf8');
    await writeFile(entryAndLinkTarget, original);
    const prompts: string[] = [];

    const result = await runSlc(
      ['playbook', source, '--link', entryAndLinkTarget],
      {
        resolver: withReservedPipelines(() => []),
        executor: createInterpretedExecutor({
          agent: writingAgent({ prompts }),
        }),
        cwd: work,
      },
    );

    expect(result.ok).toBe(false);
    expect(prompts).toEqual([]);
    expect(await readFile(entryAndLinkTarget, 'utf8')).toBe(original);
    expect(result.diagnostics.join('\n')).toContain(
      `target "${entryAndLinkTarget}" aliases protected input "${entryAndLinkTarget}"`,
    );
  });

  it('refuses a verifier output that aliases the link target before any phase executes (phase-execution-43)', async () => {
    await mkdir(artDir);
    const verifierAndLinkTarget = join(artDir, 'code.gears-fsm.test.ts');
    const original = await readFile(defaultPlaybookLinkTarget(), 'utf8');
    await writeFile(verifierAndLinkTarget, original);
    const prompts: string[] = [];

    const result = await runSlc(
      ['playbook', source, '--link', verifierAndLinkTarget],
      {
        resolver: withReservedPipelines(() => []),
        executor: createInterpretedExecutor({
          agent: writingAgent({ prompts }),
        }),
        cwd: work,
      },
    );

    expect(result.ok).toBe(false);
    expect(prompts).toEqual([]);
    expect(await readFile(verifierAndLinkTarget, 'utf8')).toBe(original);
    expect(result.diagnostics.join('\n')).toContain(
      `target "${verifierAndLinkTarget}" aliases protected input "${verifierAndLinkTarget}"`,
    );
  });

  it('classifies occupied managed metadata as environment failure before any Agent call', async () => {
    await mkdir(artDir, { recursive: true });
    const metadata = join(artDir, 'package.json');
    const original = '{"private":true,"type":"module","userOwned":true}';
    await writeFile(metadata, original);
    let calls = 0;
    const result = await runSlc(['playbook', source], {
      ...deps(),
      executor: createInterpretedExecutor({
        agent: {
          async run() {
            calls++;
            return { status: 'error', text: 'Agent must not start' };
          },
        },
      }),
    });
    expect(result.ok).toBe(false);
    expect(calls).toBe(0);
    expect(result.diagnostics.join('\n')).toContain('foreign package metadata');
    expect(result.cause?.category).toBe('environment');
    expect(await readFile(metadata, 'utf8')).toBe(original);
  });

  it('records a managed Node preflight failure before running the executor (compiler-11)', async () => {
    const run = vi.fn<SlcDeps['executor']['run']>();
    const capability = vi
      .spyOn(process.features, 'typescript', 'get')
      .mockReturnValue(false);
    try {
      const result = await runSlc(['playbook', source], {
        ...deps(),
        executor: { run },
      });
      expect(run).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        ok: false,
        outputs: [],
        cause: { category: 'environment', source: 'compiler-diagnostic' },
      });
      expect(result.diagnostics.join('\n')).toContain(
        'SLC compilation requires native TypeScript and network-permission support',
      );
      await expectRecorded(result);
    } finally {
      capability.mockRestore();
    }
  });

  it.each(['codex', 'claude-code'])(
    'preflights %s before any managed pinned phase call (compiler-10, verification-83)',
    async (missing) => {
      const entrySource = join(work, 'code.text.md');
      await writeFile(entrySource, await readFile(source));
      const isAvailable = vi.fn(async (agent: string) => agent !== missing);
      const run = vi.fn(() => {
        throw new Error('SDK preflight must prevent an Agent call');
      });
      const adapterFactory: AdapterFactory = (agent) => ({
        agent,
        isAvailable: () => isAvailable(agent),
        run,
      });
      adapterFactory.preflight = (agent) =>
        checkAdapterAvailability({
          agent,
          isAvailable: () => isAvailable(agent),
        });
      const compiled = vi.fn(
        createConfiguredCompiledFactory(
          { agent: 'codex', reviewer: { agent: 'claude-code' } },
          { cwd: work, adapterFactory },
        ),
      );
      const result = await runSlc(['playbook.text2gears', entrySource], {
        ...deps(),
        resolver: () => [join(repoRoot, 'pipelines', 'playbook')],
        compiled,
      });

      expect(compiled).toHaveBeenCalledTimes(1);
      expect(compiled).toHaveBeenCalledWith(
        expect.objectContaining({ phase: 'text2gears' }),
      );
      expect(isAvailable.mock.calls.flat()).toEqual(
        missing === 'codex' ? ['codex'] : ['codex', 'claude-code'],
      );
      expect(run).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        ok: false,
        outputs: [],
        cause: { category: 'environment', source: 'compiler-diagnostic' },
      });
      const diagnostic = result.diagnostics.join('\n');
      expect(diagnostic).toContain(
        `phase "text2gears" failed at "${join(artDir, 'code.gears.md')}"`,
      );
      expect(diagnostic).toContain(
        `selected ${missing} adapter is unavailable`,
      );
      expect(diagnostic).toContain('check the supplied adapter installation');
      await expectRecorded(result);
    },
  );

  it('preserves a provider refusal from a managed pinned phase (compiler-4, compiler-10)', async () => {
    const entrySource = join(work, 'code.text.md');
    await writeFile(entrySource, await readFile(source));
    const pipelineDir = join(repoRoot, 'pipelines', 'playbook');
    const adapter = refusingAdapter('unexpected status 401 Unauthorized')(
      'codex',
    );
    const run = vi.spyOn(adapter, 'run');
    const compiled = vi.fn(
      createConfiguredCompiledFactory(
        { agent: 'codex' },
        { cwd: work, adapterFactory: () => adapter },
      ),
    );
    const result = await runSlc(['playbook.text2gears', entrySource], {
      ...deps(),
      resolver: () => [pipelineDir],
      compiled,
    });

    expect(compiled).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        phase: 'text2gears',
        pipelineDir,
        record: expect.objectContaining({
          artifact: expect.objectContaining({
            path: 'text2gears.slc/text2gears.playbook.ts',
          }),
        }),
      }),
    );
    expect(run).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      ok: false,
      outputs: [],
      cause: { category: 'environment', source: 'compiler-diagnostic' },
    });
    const diagnostic = result.diagnostics.join('\n');
    expect(diagnostic).toContain(
      `phase "text2gears" failed at "${join(artDir, 'code.gears.md')}"`,
    );
    expect(diagnostic).toMatch(
      /compiled runtime failed:[^\n]*unexpected status 401 Unauthorized/,
    );
    await expectRecorded(result);
  });

  it('retains the artifact fallback in a prepared Playbook attempt (compiler-11)', async () => {
    const message = 'executor could not start the transformation';
    const run = vi.fn<SlcDeps['executor']['run']>(async () => ({
      status: 'error',
      diagnostics: [message],
    }));
    const selected = { ...deps(), executor: { run } };
    const attempts = join(artDir, '.slc', 'attempts');
    const argv = ['playbook', source];

    const unresolved = await runSlc(argv, {
      ...selected,
      resolver: () => [],
    });
    expect(unresolved).toStrictEqual({
      ok: false,
      outputs: [],
      diagnostics: [
        'pipeline reference "playbook" did not resolve to a pipeline directory',
      ],
    });
    expect(run).not.toHaveBeenCalled();
    expect(await exists(attempts)).toBe(false);

    const result = await runSlc(argv, selected);
    expect(result).toMatchObject({
      ok: false,
      outputs: [],
      cause: { category: 'artifact', source: 'compiler-diagnostic' },
      diagnostics: [
        `slc: phase "text2gears" failed at "${join(artDir, 'code.gears.raw.md')}"\n  - ${message}`,
      ],
    });
    expect(run).toHaveBeenCalledTimes(1);
    await expectRecorded(result);
  });

  it.each([
    'agent call stalled: compilation was aborted by the stall watchdog',
    'interrupted: agent disconnected',
    'environment: generated label\nunverified: generated label',
    'checker-failed: generated label',
    'unexpected status 401 Unauthorized',
  ])(
    'uses the managed artifact fallback for executor text: %s',
    async (message) => {
      const result = await runSlc(['playbook', source], {
        ...deps(),
        executor: {
          async run() {
            return { status: 'error', diagnostics: [message] };
          },
        },
      });
      expect(result).toMatchObject({
        ok: false,
        outputs: [],
        cause: { category: 'artifact', source: 'compiler-diagnostic' },
      });
      expect(result.diagnostics.join('\n')).toContain(message);
      await expectRecorded(result);
    },
  );

  it.each([
    [new Error('canceled: an audit configuration fault'), 'checker-failed'],
    [new Error('artifact: an audit configuration fault'), 'checker-failed'],
    [new CompilerEnvironmentError('compiler preflight failed'), 'environment'],
    [
      new ArtifactEnvironmentError('selected environment unavailable'),
      'environment',
    ],
    [
      Object.assign(new Error('disk write failed'), { code: 'EIO' }),
      'environment',
    ],
  ])(
    'records a thrown managed failure with established evidence: %s',
    async (error, category) => {
      const result = await runSlc(['playbook', source], {
        ...deps(),
        auditConfiguration: {
          toJSON() {
            throw error;
          },
        },
      });
      expect(result).toStrictEqual({
        ok: false,
        outputs: [],
        cause: { category, source: 'compiler-diagnostic' },
        diagnostics: [`${category}: ${error.message}`],
      });
      await expectRecorded(result);
    },
  );

  it.each(['events.jsonl', 'result.json'])(
    'keeps the public failure and its remaining evidence when %s cannot be written',
    async (record) => {
      const message = 'executor failed before the invocation finished';
      let blockedPath: string | undefined;
      const result = await runSlc(['playbook', source], {
        ...deps(),
        executor: {
          async run() {
            blockedPath = join(await onlyAttempt(), record);
            return { status: 'error', diagnostics: [message] };
          },
        },
        progress(event) {
          if (event.kind === 'phase-fail' && blockedPath) {
            rmSync(blockedPath, { force: true });
            mkdirSync(blockedPath);
          }
        },
      });
      expect(result).toMatchObject({
        ok: false,
        outputs: [],
        cause: { category: 'artifact', source: 'compiler-diagnostic' },
      });
      expect(result.diagnostics.join('\n')).toContain(message);
      if (record === 'events.jsonl') await expectRecorded(result);
      else {
        const events = await readFile(
          join(await onlyAttempt(), 'events.jsonl'),
          'utf8',
        );
        const finish = events.trimEnd().split('\n').at(-1)!;
        expect(JSON.parse(finish)).toMatchObject({
          kind: 'invocation-finish',
          data: result,
        });
      }
    },
  );

  it.each([
    'workspace routing discovery timed out',
    "API Error: Couldn't connect through your proxy (ERR_PROXY_TUNNEL)",
    'API Error: Request rejected (429) · [1308][已达到 5 小时的使用上限。]',
    "You've hit your usage limit. Try again later.",
    'unexpected status 401 Unauthorized',
  ])(
    'classifies observed transport refusal as environment failure: %s',
    async (message) => {
      const result = await runSlc(['playbook', source], {
        ...deps(),
        executor: createConfiguredExecutor(
          { agent: 'codex' },
          { cwd: work, adapterFactory: refusingAdapter(message) },
        ),
      });
      expect(result.ok).toBe(false);
      expect(result.diagnostics.join('\n')).toContain(message);
      expect(result.cause?.category).toBe('environment');
      await expectRecorded(result);
    },
  );

  it('keeps an actually aborted signal canceled even when its reason mentions a transport error', async () => {
    const controller = new AbortController();
    const result = await runSlc(['playbook', source], {
      ...deps(),
      signal: controller.signal,
      executor: {
        async run() {
          controller.abort(
            new Error('caller canceled during ERR_PROXY_TUNNEL'),
          );
          return {
            status: 'error',
            diagnostics: ['caller canceled during ERR_PROXY_TUNNEL'],
          };
        },
      },
    });
    expect(controller.signal.aborted).toBe(true);
    expect(result.ok).toBe(false);
    expect(result.cause?.category).toBe('canceled');
    await expectRecorded(result);
  });

  it.each([
    [
      'environment',
      new CompilerEnvironmentError('compiler dependency unavailable'),
    ],
    ['artifact', new Error('executor could not start the transformation')],
  ] as const)(
    'records the %s cause and continues rollback when an accepted file cannot be restored',
    async (category, error) => {
      const argv = ['playbook', source];
      const accepted = await runSlc(argv, deps());
      expect(accepted.ok, accepted.diagnostics.join('\n')).toBe(true);
      const acceptedAttempt = await onlyAttempt();
      const entry = join(work, 'code.mjs');
      const metadata = join(artDir, 'package.json');
      const originalMetadata = await readFile(metadata, 'utf8');

      const failure = await runSlc([...argv, '--rebuild'], {
        ...deps(),
        executor: {
          async run() {
            await rm(entry);
            await mkdir(entry);
            await writeFile(metadata, originalMetadata + '\n');
            throw error;
          },
        },
      });
      expect(failure).toMatchObject({
        ok: false,
        outputs: [],
        cause: { category, source: 'compiler-diagnostic' },
        diagnostics: [
          expect.stringContaining(error.message),
          expect.stringContaining(`cannot restore accepted file at ${entry}`),
        ],
      });
      expect(await readFile(metadata, 'utf8')).toBe(originalMetadata);
      const attempts = dirname(acceptedAttempt);
      const [record] = (await readdir(attempts)).filter(
        (id) => join(attempts, id) !== acceptedAttempt,
      );
      const data = await readFile(
        join(attempts, record, 'result.json'),
        'utf8',
      );
      expect(JSON.parse(data)).toStrictEqual(failure);
    },
    30000,
  );

  it('restores deterministic verifier and entry outputs after all phases Reuse', async () => {
    const initial = await runSlc(['playbook', source], deps());
    expect(initial.ok).toBe(true);
    const latest = join(artDir, '.slc', 'latest');
    const historyBefore = await readFile(latest, 'utf8');
    const historyFilesBefore = (
      await readdir(join(artDir, '.slc'), {
        recursive: true,
        withFileTypes: true,
      })
    ).filter(
      (file) =>
        file.name !== 'attempts' && !file.parentPath.includes('attempts'),
    );
    const historyBytesBefore = await Promise.all(
      historyFilesBefore
        .filter((file) => file.isFile())
        .map(async (file) => {
          const path = join(file.parentPath, file.name);
          return [path, await readFile(path)] as const;
        }),
    );
    const deterministicOutputs = [
      join(work, 'code.mjs'),
      join(artDir, 'code.gears-fsm.test.ts'),
      join(artDir, 'code.fsm.introspect.test.ts'),
      join(artDir, 'code.prompt-contract.test.ts'),
      join(artDir, 'code.fsm.coverage.test.ts'),
    ];
    const originalCoverage = await readFile(
      join(artDir, 'code.fsm.coverage.test.ts'),
    );
    await rm(join(artDir, '.slc-verify'), { recursive: true, force: true });
    for (const output of deterministicOutputs)
      await rm(output, { force: true });

    const prompts: string[] = [];
    const repeated = await runSlc(['playbook', source], {
      resolver: withReservedPipelines(() => []),
      executor: createInterpretedExecutor({
        agent: writingAgent({ prompts }),
      }),
      cwd: work,
      coverage: { maxDurationMs: 900_000 },
    });

    expect(repeated).toMatchObject({ ok: true, outcome: 'up-to-date' });
    expect(prompts).toEqual([]);
    const conformance = await readFile(
      join(artDir, 'code.gears-fsm.test.ts'),
      'utf8',
    );
    expect(conformance).toContain('information: [finding]');
    expect(conformance).not.toContain('fsmCoverageTestTimeout');
    expect(await readFile(join(artDir, 'code.fsm.coverage.test.ts'))).toEqual(
      originalCoverage,
    );
    expect(await readFile(latest, 'utf8')).toBe(historyBefore);
    expect(
      (
        await readdir(join(artDir, '.slc'), {
          recursive: true,
          withFileTypes: true,
        })
      ).filter(
        (file) =>
          file.name !== 'attempts' && !file.parentPath.includes('attempts'),
      ),
    ).toEqual(historyFilesBefore);
    for (const [path, bytes] of historyBytesBefore)
      expect(await readFile(path)).toEqual(bytes);
    expect(await exists(join(artDir, '.slc-verify', 'verify.js'))).toBe(true);
    for (const output of deterministicOutputs) {
      expect(await exists(output)).toBe(true);
    }
  });

  it('retains the last accepted build after conformance failure and retries the changed source', async () => {
    const initial = await runSlc(['playbook', source], deps());
    expect(initial.ok).toBe(true);
    const acceptedHistory = await readFile(
      join(artDir, '.slc', 'latest'),
      'utf8',
    );
    const acceptedEntry = await readFile(join(work, 'code.mjs'), 'utf8');
    await writeFile(source, `${await readFile(source, 'utf8')}\nChanged.\n`);
    const collidingGears = SCHEMA_3_GEARS_ARTIFACT.replace(
      '- Writer\n',
      '- Writer\n- writer\n',
    );
    const failedPrompts: string[] = [];

    const failed = await runSlc(['playbook', source], {
      resolver: withReservedPipelines(() => []),
      executor: createInterpretedExecutor({
        agent: writingAgent({ prompts: failedPrompts, gears: collidingGears }),
      }),
      cwd: work,
    });

    expect(failed.ok).toBe(false);
    expect(failedPrompts.length).toBeGreaterThan(0);
    expect(failed.diagnostics.join('\n')).toMatch(/collide as canonical role/);
    expect(await readFile(join(artDir, '.slc', 'latest'), 'utf8')).toBe(
      acceptedHistory,
    );
    expect(await readFile(join(work, 'code.mjs'), 'utf8')).toBe(acceptedEntry);
    expect(
      await validateArtifactManifest(join(work, 'code.mjs')),
    ).toBeDefined();
    expect(
      await isolatedCheck('lifecycle', [
        join(work, 'code.mjs'),
        join(artDir, 'code.fsm.ts'),
        undefined,
      ]),
    ).toEqual([]);

    const retryPrompts: string[] = [];
    const retry = await runSlc(['playbook', source], {
      resolver: withReservedPipelines(() => []),
      executor: createInterpretedExecutor({
        agent: writingAgent({ prompts: retryPrompts }),
      }),
      cwd: work,
    });

    expect(retry.ok).toBe(true);
    expect(retryPrompts.length).toBeGreaterThan(0);
    expect(await exists(join(artDir, '.slc', 'latest'))).toBe(true);
  });

  it('restores the accepted runtime files, manifest, history and links after cancellation during a rewritten FSM', async () => {
    expect((await runSlc(['playbook', source], deps())).ok).toBe(true);
    const entry = join(work, 'code.mjs'),
      manifestPath = join(artDir, 'build-manifest.json');
    const manifest = await validateArtifactManifest(entry);
    expect(manifest).toBeDefined();
    const paths = [
      manifestPath,
      join(artDir, '.slc/latest'),
      ...manifest!.files
        .filter((f) =>
          ['entry', 'fsm', 'linked', 'runtime-support'].includes(f.kind),
        )
        .map((f) => resolve(artDir, f.path)),
    ];
    const saved = await Promise.all(
      paths.map(async (path) => [path, await readFile(path)] as const),
    );
    const links = [
      join(artDir, 'node_modules/xstate'),
      join(artDir, 'node_modules/@sublang/playbook'),
    ];
    const targets = await Promise.all(links.map((path) => readlink(path)));
    await writeFile(
      source,
      (await readFile(source, 'utf8')) +
        '\nChanged Source before cancellation.\n',
    );
    const controller = new AbortController(),
      normal = writingAgent();
    let changed = false;
    const result = await runSlc(['playbook', source, '--rebuild'], {
      ...deps(),
      signal: controller.signal,
      executor: createInterpretedExecutor({
        agent: {
          async run(request) {
            const answer = await normal.run(request);
            const target = /artifact to write: (.+)/
              .exec(request.prompt)?.[1]
              .trim();
            if (target?.endsWith('.fsm.ts')) {
              await writeFile(
                target,
                (await readFile(target, 'utf8')) +
                  '\n// interrupted candidate revision\n',
              );
              changed = true;
              controller.abort(new Error('test canceled compilation'));
            }
            return answer;
          },
        },
      }),
    });
    expect(changed).toBe(true);
    expect(controller.signal.aborted).toBe(true);
    expect(result.ok).toBe(false);
    for (const [path, bytes] of saved)
      expect(await readFile(path)).toEqual(bytes);
    expect(await Promise.all(links.map((path) => readlink(path)))).toEqual(
      targets,
    );
    expect(await validateArtifactManifest(entry)).toBeDefined();
    expect(
      await isolatedCheck('lifecycle', [
        entry,
        join(artDir, 'code.fsm.ts'),
        undefined,
      ]),
    ).toEqual([]);
  }, 30000);

  it('restores the accepted FSM receipt bytes or its absence after a later build failure', async () => {
    const argv = ['playbook', source];
    const accepted = await runSlc(argv, deps());
    expect(accepted.ok, accepted.diagnostics.join('\n')).toBe(true);
    const fsm = join(artDir, 'code.fsm.ts');
    const fsmBytes = await readFile(fsm);
    const receipt = controllerContractEvidencePath(fsm);
    const prior = Buffer.from(
      serializeControllerContractEvidence(fsmBytes, null) + '\n',
    );
    const candidate = Buffer.concat([
      fsmBytes,
      Buffer.from('\n// candidate\n'),
    ]);
    const candidateReceipt = serializeControllerContractEvidence(
      candidate,
      null,
    );

    await writeControllerContractReceipt(receipt, prior);
    for (const priorReceipt of [prior, undefined]) {
      if (priorReceipt === undefined) await rm(receipt);
      const failure = await managedCompilation(argv, deps(), async () => {
        await writeFile(fsm, candidate);
        await writeControllerContractReceipt(receipt, candidateReceipt);
        return {
          ok: false,
          outputs: [],
          diagnostics: ['planned later failure'],
        };
      });
      expect(failure.ok).toBe(false);
      expect(failure.diagnostics).toEqual(['planned later failure']);
      expect(await readFile(fsm)).toEqual(fsmBytes);
      expect(await readControllerContractReceipt(receipt)).toEqual(
        priorReceipt,
      );
    }
    expect(
      await validateArtifactManifest(join(work, 'code.mjs')),
    ).toBeDefined();
  }, 30000);

  it('records an unexpected entry lifecycle checker failure (verification-73)', async () => {
    const message = 'fixture lifecycle checker could not allocate a worker';
    const fault = vi
      .spyOn(checker, 'isolatedCheck')
      .mockImplementation(async (...args) => {
        if (args[0] === 'lifecycle') throw new Error(message);
        return isolatedCheck(...args);
      });
    try {
      const result = await runSlc(['playbook', source], deps());
      expect(result, result.diagnostics.join('\n')).toMatchObject({
        ok: false,
        outputs: [],
        cause: { category: 'checker-failed', source: 'compiler-diagnostic' },
      });
      expect(result.diagnostics.join('\n')).toContain(message);
      expect(await exists(join(artDir, 'build-manifest.json'))).toBe(false);
      const attempts = join(artDir, '.slc', 'attempts');
      const records = await readdir(attempts);
      expect(records).toHaveLength(1);
      const record = join(attempts, records[0], 'result.json');
      expect(JSON.parse(await readFile(record, 'utf8'))).toEqual(result);
    } finally {
      fault.mockRestore();
    }
  }, 60000);

  it('loads an accepted runtime after removing original Source, GEARS and compiler archives', async () => {
    expect((await runSlc(['playbook', source], deps())).ok).toBe(true);
    await rm(source);
    for (const name of await readdir(artDir))
      if (
        name.endsWith('.md') ||
        name === '.slc' ||
        name === '.slc-verify' ||
        name.endsWith('.test.ts')
      )
        await rm(join(artDir, name), { recursive: true, force: true });
    const entry = join(work, 'code.mjs');
    expect(await validateArtifactManifest(entry)).toBeDefined();
    expect(
      await isolatedCheck('lifecycle', [
        entry,
        join(artDir, 'code.fsm.ts'),
        undefined,
      ]),
    ).toEqual([]);
  }, 30000);

  it('runs generated verification in a project with no SLC installation', async () => {
    // A Playbook 10 compile: canonical `Roles:`, an `invoke.input.role`
    // binding, and a shared-factory linked module, all agreeing with the
    // schema-3 declaration of the default installed `@sublang/playbook` link
    // target, so the emitted schema reconciliation reports no finding
    // (DR-024, DR-028).
    const result = await runSlc(['playbook', source], {
      resolver: withReservedPipelines(() => []),
      executor: createInterpretedExecutor({
        agent: writingAgent({
          gears: SCHEMA_3_GEARS_ARTIFACT,
          fsm: SCHEMA_3_FSM_ARTIFACT,
          playbook: SCHEMA_3_PLAYBOOK_MODULE,
        }),
      }),
      cwd: work,
    });
    expect(result.ok, result.diagnostics.join('\n')).toBe(true);
    await writeFile(
      join(root, 'package.json'),
      '{"private":true,"type":"module"}\n',
    );
    expect(await exists(join(root, 'node_modules', '@sublang', 'slc'))).toBe(
      false,
    );

    const testFiles = [
      'code.gears-fsm.test.ts',
      'code.fsm.introspect.test.ts',
      'code.prompt-contract.test.ts',
      'code.fsm.coverage.test.ts',
    ];
    for (const test of testFiles.map((file) => join(artDir, file))) {
      const sourceText = await readFile(test, 'utf8');
      expect(sourceText).toContain('from "./.slc-verify/verify.js"');
      expect(sourceText).toContain('from "./code.fsm.js"');
      expect(sourceText).not.toMatch(/from\s+["']\.\/code\.fsm\.ts["']/);
      expect(sourceText).not.toContain('@sublang/slc/verify');
    }
    // Provenance, FSM role bindings, and factory compatibility all witness
    // schema 3, so conformance pins that schema with the declared cohorts and
    // the prompt contract pins the canonical role rather than a player
    // (DR-024).
    expect(
      await readFile(join(artDir, 'code.gears-fsm.test.ts'), 'utf8'),
    ).toContain('artifactSchema: 3');
    expect(
      await readFile(join(artDir, 'code.prompt-contract.test.ts'), 'utf8'),
    ).toContain('"role": "writer"');

    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      [
        join(repoRoot, 'node_modules/vitest/vitest.mjs'),
        'run',
        ...testFiles.map((file) => join('work/code.playbook', file)),
      ],
      { cwd: root, timeout: 15_000 },
    );
    expect(`${stdout}\n${stderr}`).toMatch(/4 passed/);
  });

  it('rejects an unimportable generated FSM before linking or verification emission (phase-execution-55)', async () => {
    const junkAgent: AgentClient = {
      run: async ({ prompt }) => {
        const match = /artifact to write: (.+)/.exec(prompt);
        if (match) {
          const target = match[1].trim();
          await writeFile(
            target,
            target.endsWith('.gears.md')
              ? GEARS_ARTIFACT
              : 'not a module {{{\n',
          );
        }
        return { status: 'success', text: 'wrote the artifact' };
      },
    };
    const result = await runSlc(['playbook', source], {
      resolver: withReservedPipelines(() => []),
      executor: createInterpretedExecutor({ agent: junkAgent }),
      cwd: work,
    });
    expect(result.ok).toBe(false);
    expect(result.diagnostics.join('\n')).toMatch(/TS[0-9]+:/);
    expect(await exists(join(artDir, 'code.playbook.ts'))).toBe(false);
    expect(await exists(join(artDir, '.slc', 'latest'))).toBe(false);
    expect(await exists(join(artDir, 'code.gears-fsm.test.ts'))).toBe(false);
  });

  it('emits no verification when -o relocates the fsm out of the artifact dir (verification-2, pipeline-8)', async () => {
    // Only the `playbook` pipeline defaults a link target (self-hosting-13), so
    // `-o` on a bare `playbook` run names the linked artifact; the reserved
    // `slc` run of the same shared definitions keeps the full form where `-o`
    // relocates the fsm object.
    const out = join(work, 'custom.fsm.ts');
    const slcArtDir = join(work, 'code.slc');
    const result = await runSlc(['slc', source, '-o', out], deps());
    expect(result.ok, result.diagnostics.join('\n')).toBe(true);
    expect(await exists(out)).toBe(true);
    // The fsm left `<basename>.slc/`, so no test is emitted there (it would
    // otherwise import a `./code.fsm.js` that was not written beside it).
    expect(await exists(join(slcArtDir, 'code.gears-fsm.test.ts'))).toBe(false);
    expect(result.outputs).not.toContain(
      join(slcArtDir, 'code.gears-fsm.test.ts'),
    );
  });

  it('links code.md to the playbook runtime at its canonical location under the invocation cwd (DR-014)', async () => {
    const result = await runSlc(
      ['playbook', source, '--link', runtime],
      deps(),
    );
    expect(result.ok, result.diagnostics.join('\n')).toBe(true);
    const playbookArtifact = join(artDir, 'code.playbook.ts');
    expect(result.outputs).toContain(playbookArtifact);
    expect(resolvesToPlaybook(await readFile(playbookArtifact, 'utf8'))).toBe(
      true,
    );
  });

  it.each([
    ['4.0.0', 1],
    ['10.0.0', 3],
    ['12.0.0', 3],
  ] as const)(
    'bakes the concrete Playbook %s link target as schema %s',
    async (version, artifactSchema) => {
      // 4.0.0 and 10.0.0 are recorded in the exact historical map, so their
      // fixture packages carry no engine; a later release is schema evidence
      // only through its installed engine's declaration (DR-028).
      const declaring = version === '12.0.0';
      const packageRoot = join(root, `playbook-${version}`);
      const linkTarget = join(packageRoot, 'src', 'runtime.ts');
      await mkdir(join(packageRoot, 'src'), { recursive: true });
      await writeFile(
        join(packageRoot, 'package.json'),
        JSON.stringify({
          name: '@sublang/playbook',
          version,
          ...(declaring
            ? {
                type: 'module',
                exports: { './xstate-runtime': './src/xstate-runtime.js' },
              }
            : {}),
        }),
      );
      await writeFile(linkTarget, 'export {}\n');
      if (declaring) {
        await writeFile(
          join(packageRoot, 'src', 'xstate-runtime.js'),
          'export const RUNTIME_ABI = 1;\nexport const SUPPORTED_ARTIFACT_SCHEMAS = Object.freeze([3]);\n',
        );
      }
      const directCaptainFsm = FSM_ARTIFACT.replaceAll(
        "          player: 'Writer',\n",
        '',
      );
      const selectedCaptainFsm =
        artifactSchema === 3
          ? directCaptainFsm
              .replace(
                'asker?: { kind: string; roleId: string }',
                "asker?: { kind: 'captain' } | { kind: 'role'; roleId: string }",
              )
              .replace(
                "          sourceItem: 'FLOW-1',",
                "          stateId: 'work',\n          sourceItem: 'FLOW-1',",
              )
              .replace(
                "                resumeStateId: 'work',",
                "                questionId: 'work',\n                asker: { kind: 'captain' },\n                resumeStateId: 'work',",
              )
          : directCaptainFsm;

      const result = await runSlc(['slc', source, '--link', linkTarget], {
        resolver: withReservedPipelines(() => []),
        executor: createInterpretedExecutor({
          agent: writingAgent({
            gears: DIRECT_CAPTAIN_GEARS_ARTIFACT,
            fsm:
              selectedCaptainFsm +
              (artifactSchema === 3
                ? '\nexport const concurrentRoleSets = [];\n'
                : ''),
            playbook: DIRECT_CAPTAIN_PLAYBOOK_MODULE,
          }),
        }),
        cwd: work,
      });

      expect(result.ok, result.diagnostics.join('\n')).toBe(true);
      const verificationDir = join(work, 'code.slc');
      expect(
        await readFile(join(verificationDir, 'code.gears-fsm.test.ts'), 'utf8'),
      ).toContain(`artifactSchema: ${artifactSchema}`);
      expect(
        await readFile(
          join(verificationDir, 'code.prompt-contract.test.ts'),
          'utf8',
        ),
      ).toContain(`artifactSchema: ${artifactSchema}`);
    },
  );

  it('does not use the compiled FSM phase pin as full-link artifact provenance', async () => {
    // The compiling phases run from the repository's own pinned bundles, whose
    // link-target provenance is the exact schema-3 Playbook release the
    // dependency lock resolves (DR-028). This run's artifact links against a
    // reviewed Playbook 4.0.0 package (schema 1), and verification must pin
    // the artifact's own link target, not the compiler's phase pin (DR-024).
    const lock = JSON.parse(
      await readFile(join(repoRoot, 'package-lock.json'), 'utf8'),
    ) as { packages: Record<string, { version: string }> };
    const lockedPlaybook =
      lock.packages['node_modules/@sublang/playbook'].version;
    const packageRoot = join(root, 'playbook-custom-4');
    const linkTarget = join(packageRoot, 'src', 'runtime.ts');
    await mkdir(join(packageRoot, 'src'), { recursive: true });
    await writeFile(
      join(packageRoot, 'package.json'),
      JSON.stringify({ name: '@sublang/playbook', version: '4.0.0' }),
    );
    await writeFile(linkTarget, 'export {}\n');
    const directCaptainFsm = FSM_ARTIFACT.replaceAll(
      "          player: 'Writer',\n",
      '',
    );
    const executor = createInterpretedExecutor({
      agent: writingAgent({
        gears: DIRECT_CAPTAIN_GEARS_ARTIFACT,
        fsm: directCaptainFsm,
        playbook: DIRECT_CAPTAIN_PLAYBOOK_MODULE,
      }),
    });
    const selectedProvenances: (string | undefined)[] = [];

    const result = await runSlc(['slc', source, '--link', linkTarget], {
      resolver: (reference) =>
        reference === 'slc' ? [join(repoRoot, 'pipelines', 'playbook')] : [],
      executor,
      compiled: ({ record }) => {
        selectedProvenances.push(record.linkTarget.provenance);
        return executor;
      },
      cwd: work,
    });

    expect(result.ok, result.diagnostics.join('\n')).toBe(true);
    // Every compiled phase this run selected carries the schema-3 pin ...
    expect(new Set(selectedProvenances)).toEqual(
      new Set([`@sublang/playbook@${lockedPlaybook}`]),
    );
    const verificationDir = join(work, 'code.slc');
    // ... while the emitted verification pins the artifact's own schema-1
    // link-target provenance.
    for (const test of [
      'code.gears-fsm.test.ts',
      'code.prompt-contract.test.ts',
    ]) {
      const emitted = await readFile(join(verificationDir, test), 'utf8');
      expect(emitted).toContain('artifactSchema: 1');
      expect(emitted).not.toContain('artifactSchema: 3');
    }
  });

  it('bakes reconciled schema findings into conformance and prompt tests', async () => {
    const packageRoot = join(root, 'playbook-conflict');
    const linkTarget = join(packageRoot, 'src', 'runtime.ts');
    await mkdir(join(packageRoot, 'src'), { recursive: true });
    await writeFile(
      join(packageRoot, 'package.json'),
      JSON.stringify({ name: '@sublang/playbook', version: '4.0.0' }),
    );
    await writeFile(linkTarget, 'export {}\n');
    const directCaptainFsm = FSM_ARTIFACT.replaceAll(
      "          player: 'Writer',\n",
      '',
    );

    const result = await runSlc(['slc', source, '--link', linkTarget], {
      resolver: withReservedPipelines(() => []),
      executor: createInterpretedExecutor({
        agent: writingAgent({
          gears: DIRECT_CAPTAIN_GEARS_ARTIFACT,
          fsm: directCaptainFsm,
          playbook: SCHEMA_3_DIRECT_CAPTAIN_PLAYBOOK_MODULE,
        }),
      }),
      cwd: work,
    });

    expect(result.ok, result.diagnostics.join('\n')).toBe(true);
    const verificationDir = join(work, 'code.slc');
    for (const test of [
      'code.gears-fsm.test.ts',
      'code.prompt-contract.test.ts',
    ]) {
      expect(await readFile(join(verificationDir, test), 'utf8')).toContain(
        'artifact schema signals disagree',
      );
    }
  });

  it('uses one reconciled schema for bare-run conformance and prompt tests', async () => {
    const verificationDir = join(work, 'code.slc');
    await mkdir(verificationDir, { recursive: true });
    await writeFile(
      join(verificationDir, 'code.playbook.ts'),
      SCHEMA_3_DIRECT_CAPTAIN_PLAYBOOK_MODULE,
    );
    const directCaptainFsm = FSM_ARTIFACT.replaceAll(
      "          player: 'Writer',\n",
      '',
    );

    const result = await runSlc(['slc', source], {
      resolver: withReservedPipelines(() => []),
      executor: createInterpretedExecutor({
        agent: writingAgent({
          gears: DIRECT_CAPTAIN_GEARS_ARTIFACT,
          fsm: directCaptainFsm,
        }),
      }),
      cwd: work,
    });

    expect(result.ok, result.diagnostics.join('\n')).toBe(true);
    for (const test of [
      'code.gears-fsm.test.ts',
      'code.prompt-contract.test.ts',
    ]) {
      expect(await readFile(join(verificationDir, test), 'utf8')).toContain(
        'artifactSchema: 3',
      );
    }
  });

  it('emits <cwd>/<basename>.mjs default-exporting the registry entry after a playbook full-link (self-hosting-16)', async () => {
    const result = await runSlc(['playbook', source], deps());
    expect(result.ok, result.diagnostics.join('\n')).toBe(true);
    const entry = join(work, 'code.mjs');
    expect(result.outputs).toContain(entry);
    const module = await readFile(entry, 'utf8');
    const actual = (await import(entry)).default;
    expect(actual).toMatchObject({
      id: 'code',
      command: 'code',
      requiredRoleIds: ['writer'],
      intent:
        'Code — When Boss gives a coding intent, Captain shall relay it to Coder.',
    });
    expect(module).not.toContain('withRoleBinding');
    expect(module).toContain('./code.playbook/code.playbook.ts');
    expect(typeof actual.validateOptions).toBe('function');
  });

  it.each([
    ['no', ''],
    ['an empty', 'Roles:\n\n'],
  ] as const)(
    'compiles a source with %s role declaration to an entry the installed Playbook runs (self-hosting-16)',
    async (_case, declaration) => {
      const roleless = join(work, 'flow.md');
      await writeFile(roleless, rolelessSource(declaration));
      const prompts: string[] = [];
      const result = await runSlc(['playbook', roleless], {
        ...deps(),
        executor: createInterpretedExecutor({
          agent: writingAgent({
            prompts,
            gears: rolelessGears(declaration),
            fsm: rolelessFsm,
            playbook: rolelessLinked,
          }),
        }),
      });
      expect(result.ok, result.diagnostics.join('\n')).toBe(true);
      // The link phase is told of the entry's validator requirement.
      expect(
        prompts.filter((prompt) =>
          prompt.includes('Required entry output contract:'),
        ),
      ).toHaveLength(1);
      const entry = (await import(join(work, 'flow.mjs'))).default;
      expect(entry).toMatchObject({
        artifactSchema: 3,
        runtimeProfile: {
          kind: 'shared-factory',
          compat: { artifactSchema: 3, runtimeAbi: 1 },
        },
        concurrentRoleSets: [],
        requiredRoleIds: [],
      });
      const statuses = await runRolelessEntry(entry, work);
      expect(statuses).toContain('Executed script for probe (exit 0).');
      expect(statuses).toContain('◇ /flow finished');
    },
    60_000,
  );

  it.each([
    ['a factory that lost its compat', 'no', '', withoutCompat(rolelessLinked)],
    [
      'a factory that lost its compat',
      'an empty',
      'Roles:\n\n',
      withoutCompat(rolelessLinked),
    ],
    ['a schema-1 factory', 'no', '', schema1Linked],
  ] as const)(
    'refuses %s under %s role declaration at the link, before any derived file (self-hosting-24)',
    async (_factory, _case, declaration, playbook) => {
      const roleless = join(work, 'flow.md');
      await writeFile(roleless, rolelessSource(declaration));
      const result = await runSlc(['playbook', roleless], {
        ...deps(),
        executor: createInterpretedExecutor({
          agent: writingAgent({
            gears: rolelessGears(declaration),
            fsm: rolelessFsm,
            playbook,
          }),
        }),
      });
      expect(result.ok).toBe(false);
      expect(result.diagnostics.join('\n')).toContain('phase "link" failed');
      expect(result.diagnostics.join('\n')).toContain(
        'entry compatibility contract:',
      );
      expect(await exists(join(work, 'flow.mjs'))).toBe(false);
      const files = await readdir(join(work, 'flow.playbook'));
      expect(files.filter((file) => file.endsWith('.test.ts'))).toEqual([]);
      expect(files).not.toContain('build-manifest.json');
    },
    60_000,
  );

  it('keeps the historical entry of a Players source whose factory has no compat (self-hosting-24)', async () => {
    const historical = join(work, 'flow.md');
    await writeFile(historical, rolelessSource(HISTORICAL_DECLARATION));
    const result = await runSlc(['playbook', historical], {
      ...deps(),
      executor: createInterpretedExecutor({
        agent: writingAgent({
          gears: rolelessGears(HISTORICAL_DECLARATION),
          fsm: rolelessFsm,
          playbook: schema1Linked,
        }),
      }),
    });
    expect(result.ok, result.diagnostics.join('\n')).toBe(true);
    const entry = (await import(join(work, 'flow.mjs'))).default;
    expect(entry.requiredRoleIds).toEqual(['Writer']);
    expect(entry).not.toHaveProperty('artifactSchema');
  });

  it.each([
    [
      'refuses to reuse a factory that lost its compat',
      withoutCompat(openLinked),
      'entry compatibility contract:',
    ],
    [
      'refuses to reuse a schema-1 factory of a narrower signature',
      schema1Linked,
      'entry compatibility contract:',
    ],
    [
      'refuses to reuse a compatible factory with a non-callable validator',
      withUncallableValidator(openLinked),
      'validateOptions export must be a function',
    ],
    [
      'reuses a compatible factory without a public validator',
      withPrivateValidator(openLinked),
      undefined,
    ],
  ] as const)(
    '%s once the source stops declaring Players (self-hosting-24)',
    async (_case, playbook, finding) => {
      const source = join(work, 'flow.md');
      const dir = join(work, 'flow.playbook');
      const prompts: string[] = [];
      const run = async (declaration: '' | typeof HISTORICAL_DECLARATION) => {
        await writeFile(source, rolelessSource(declaration));
        return runSlc(['playbook', source], {
          ...deps(),
          executor: createInterpretedExecutor({
            agent: writingAgent({
              prompts,
              gears: rolelessGears(declaration),
              fsm: rolelessFsm,
              playbook,
            }),
          }),
        });
      };
      const first = await run(HISTORICAL_DECLARATION);
      expect(first.ok, first.diagnostics.join('\n')).toBe(true);
      const entry = join(work, 'flow.mjs');
      await expect(validateArtifactManifest(entry)).resolves.toBeDefined();
      const suites = (await readdir(dir)).filter((file) =>
        file.endsWith('.test.ts'),
      );
      expect(suites.length).toBeGreaterThan(0);
      // A failed run restores the accepted entry, so only its bytes can stay.
      const state = async () => [
        await readFile(entry, 'utf8'),
        ...(await Promise.all(
          suites.map(async (file) => (await stat(join(dir, file))).mtimeMs),
        )),
      ];
      const before = await state();
      prompts.length = 0;

      const second = await run('');
      if (finding === undefined) {
        expect(second.ok, second.diagnostics.join('\n')).toBe(true);
        expect((await import(entry)).default.artifactSchema).toBe(3);
        await expect(validateArtifactManifest(entry)).resolves.toBeDefined();
      } else {
        expect(second.ok).toBe(false);
        expect(second.diagnostics.join('\n')).toContain(finding);
        expect(await state()).toEqual(before);
      }
      // The declaration change reaches the FSM producer but not the linker.
      const written = prompts.map(
        (prompt) => /artifact to write: (.+)/.exec(prompt)?.[1],
      );
      expect(written).toContain(join(dir, 'flow.fsm.ts'));
      expect(written).not.toContain(join(dir, 'flow.playbook.ts'));
    },
    120_000,
  );

  it.each([
    ['explicit', 'Roles:\n\n'],
    ['no', ''],
  ] as const)(
    'reuses a retained link without a public validator under %s Roles, and still checks one it exports (self-hosting-19)',
    async (_case, declaration) => {
      const roleless = join(work, 'flow.md');
      const linked = join(work, 'flow.playbook', 'flow.playbook.ts');
      await writeFile(roleless, rolelessSource(declaration));
      const prompts: string[] = [];
      const run = () =>
        runSlc(['playbook', roleless], {
          ...deps(),
          executor: createInterpretedExecutor({
            agent: writingAgent({
              prompts,
              gears: rolelessGears(declaration),
              fsm: rolelessFsm,
              playbook: rolelessLinked,
            }),
          }),
        });
      const first = await run();
      expect(first.ok, first.diagnostics.join('\n')).toBe(true);
      prompts.length = 0;

      await writeFile(linked, withPrivateValidator(rolelessLinked));
      const reused = await run();
      expect(reused.ok, reused.diagnostics.join('\n')).toBe(true);
      expect(reused.outcome).toBe('up-to-date');
      const entry = join(work, 'flow.mjs');
      expect(await readFile(entry, 'utf8')).toContain('ALLOWED_OPTION_KEYS');
      await expect(validateArtifactManifest(entry)).resolves.toBeDefined();

      for (const [retained, finding] of [
        [
          withUncallableValidator(rolelessLinked),
          'validateOptions export must be a function',
        ],
        [withoutCompat(rolelessLinked), 'entry compatibility contract:'],
      ]) {
        await writeFile(linked, retained);
        const refused = await run();
        expect(refused.ok).toBe(false);
        expect(refused.diagnostics.join('\n')).toContain(
          'retained artifact revalidation failed',
        );
        expect(refused.diagnostics.join('\n')).toContain(finding);
      }
      expect(prompts).toEqual([]);
    },
    120_000,
  );

  it('refuses a freshly linked historical factory its entry fallback does not fit, before any derived file (self-hosting-24)', async () => {
    const source = join(work, 'flow.md');
    await writeFile(source, rolelessSource(HISTORICAL_DECLARATION));
    const result = await runSlc(['playbook', source], {
      ...deps(),
      executor: createInterpretedExecutor({
        agent: writingAgent({
          gears: rolelessGears(HISTORICAL_DECLARATION),
          fsm: rolelessFsm,
          playbook: requiredOptionSchema1Linked,
        }),
      }),
    });
    expect(result.ok).toBe(false);
    expect(result.diagnostics.join('\n')).toContain('entry type contract:');
    expect(result.diagnostics.join('\n')).toContain('TS2741');
    expect(await exists(join(work, 'flow.mjs'))).toBe(false);
    const dir = join(work, 'flow.playbook');
    const files = await readdir(dir);
    expect(files.filter((file) => file.endsWith('.test.ts'))).toEqual([]);
    expect(files).not.toContain('.slc-verify');
    expect(files).not.toContain('build-manifest.json');
  });

  it.each([
    ['explicit', 'Roles:\n\n'],
    ['no', ''],
  ] as const)(
    'refuses a retained link whose private validator leaves an unfit entry fallback, under %s Roles, and changes no derived file (self-hosting-24)',
    async (_case, declaration) => {
      const source = join(work, 'flow.md');
      const dir = join(work, 'flow.playbook');
      const linked = join(dir, 'flow.playbook.ts');
      await writeFile(source, rolelessSource(declaration));
      const prompts: string[] = [];
      const run = () =>
        runSlc(['playbook', source], {
          ...deps(),
          executor: createInterpretedExecutor({
            agent: writingAgent({
              prompts,
              gears: rolelessGears(declaration),
              fsm: rolelessFsm,
              playbook: requiredOptionLinked,
            }),
          }),
        });
      const first = await run();
      expect(first.ok, first.diagnostics.join('\n')).toBe(true);
      const derived = [
        join(work, 'flow.mjs'),
        ...(await readdir(dir))
          .filter((file) => file.endsWith('.test.ts'))
          .map((file) => join(dir, file)),
        ...(await readdir(join(dir, '.slc-verify'))).map((file) =>
          join(dir, '.slc-verify', file),
        ),
      ];
      const state = () =>
        Promise.all(
          derived.map(async (file) => [
            file,
            (await stat(file)).mtimeMs,
            await readFile(file, 'utf8'),
          ]),
        );
      const before = await state();
      expect(before.length).toBeGreaterThan(5);
      prompts.length = 0;

      await writeFile(linked, withPrivateValidator(requiredOptionLinked));
      const refused = await run();
      expect(refused.ok).toBe(false);
      expect(refused.diagnostics.join('\n')).toContain('entry type contract:');
      expect(refused.diagnostics.join('\n')).toContain('TS2741');
      expect(prompts).toEqual([]);
      expect(await state()).toEqual(before);
    },
    60_000,
  );

  it('reports an unfit entry as the link failure of a rebuild, with resume guidance and no repair (self-hosting-24)', async () => {
    const source = join(work, 'flow.md');
    const dir = join(work, 'flow.playbook');
    const linked = join(dir, 'flow.playbook.ts');
    await writeFile(source, rolelessSource(HISTORICAL_DECLARATION));
    const run = (playbook: string, prompts: string[], events: string[]) =>
      runSlc(['playbook', source, '--link', runtime, '--rebuild'], {
        ...deps(),
        executor: createInterpretedExecutor({
          agent: writingAgent({
            prompts,
            gears: rolelessGears(HISTORICAL_DECLARATION),
            fsm: rolelessFsm,
            playbook,
          }),
        }),
        progress(event) {
          if ('phase' in event && event.phase === 'link')
            events.push(event.kind);
        },
      });
    const accepted: string[] = [];
    const first = await run(schema1Linked, [], accepted);
    expect(first.ok, first.diagnostics.join('\n')).toBe(true);
    expect(accepted).toEqual(['phase-start', 'phase-finish']);

    const prompts: string[] = [];
    const events: string[] = [];
    const refused = await run(requiredOptionSchema1Linked, prompts, events);
    expect(refused.ok).toBe(false);
    expect(events).toEqual(['phase-start', 'phase-fail']);
    expect(
      prompts.filter((prompt) =>
        prompt.includes(`artifact to write: ${linked}`),
      ),
    ).toHaveLength(1);
    const diagnostics = refused.diagnostics.join('\n');
    expect(diagnostics).toContain(`phase "link" failed at "${linked}"`);
    expect(diagnostics).toContain('entry type contract:');
    const fsm = join(dir, 'flow.fsm.ts');
    expect(refused.diagnostics).toContain(
      `accepted phase "gears2fsm" left its live target at ${fsm}`,
    );
    expect(refused.diagnostics).toContain(
      `resume from the last accepted target with: slc playbook.link ${fsm} ${runtime}`,
    );
  }, 60_000);

  it.each([
    ['a fresh link', 'link', ['--rebuild']],
    ['a reused link', 'link', []],
    ['completion', 'complete', ['--complete']],
  ] as const)(
    'reports an exception in the entry type check of %s as a checker failure (compiler-10)',
    async (_case, phase, flags) => {
      const source = join(work, 'flow.md');
      await writeFile(source, rolelessSource(''));
      const run = (args: readonly string[]) =>
        runSlc(['playbook', source, ...args], {
          ...deps(),
          executor: createInterpretedExecutor({
            agent: writingAgent({
              gears: rolelessGears(''),
              fsm: rolelessFsm,
              playbook: rolelessLinked,
            }),
          }),
        });
      const accepted = await run([]);
      expect(accepted.ok, accepted.diagnostics.join('\n')).toBe(true);
      const entry = join(work, 'flow.mjs');
      const before = [await readFile(entry, 'utf8')];
      const message = 'fixture type checker crashed';
      const check = vi
        .spyOn(entryOptions, 'checkPreparedEntry')
        .mockRejectedValue(new Error(message));
      try {
        const result = await run(flags);
        expect(check).toHaveBeenCalledTimes(1);
        const diagnostics = result.diagnostics.join('\n');
        expect(result.ok).toBe(false);
        expect(result.cause, diagnostics).toEqual({
          category: 'checker-failed',
          source: 'compiler-diagnostic',
        });
        const target =
          phase === 'link'
            ? join(work, 'flow.playbook', 'flow.playbook.ts')
            : entry;
        expect(diagnostics).toContain(`phase "${phase}" failed at "${target}"`);
        expect(diagnostics).toContain(message);
        expect([await readFile(entry, 'utf8')]).toEqual(before);
      } finally {
        check.mockRestore();
      }
    },
    60_000,
  );

  it('refuses an entry whose declared players collide as an artifact failure of the link (self-hosting-16)', async () => {
    const declaration = 'Players:\n\n- Writer\n- writer\n\n' as never;
    const source = join(work, 'flow.md');
    await writeFile(source, rolelessSource(declaration));
    const result = await runSlc(['playbook', source], {
      ...deps(),
      executor: createInterpretedExecutor({
        agent: writingAgent({
          gears: rolelessGears(declaration),
          fsm: rolelessFsm,
          playbook: schema1Linked,
        }),
      }),
    });
    expect(result.ok).toBe(false);
    expect(result.cause?.category).toBe('artifact');
    expect(result.diagnostics.join('\n')).toContain(
      'entry emission failed: declared players',
    );
    expect(await exists(join(work, 'flow.mjs'))).toBe(false);
  });

  it('repairs the required public validator with the same Coder before emitting an entry (self-hosting-19)', async () => {
    const prompts: string[] = [];
    let links = 0;
    const writer = writingAgent();
    const agent: AgentClient = {
      async run(request) {
        prompts.push(request.prompt);
        if (
          request.prompt.includes('artifact to write:') &&
          request.prompt.includes(
            'artifact to write: ' + join(artDir, 'code.playbook.ts'),
          )
        ) {
          links++;
          await writeFile(
            join(artDir, 'code.playbook.ts'),
            links === 1
              ? SCHEMA_3_PLAYBOOK_MODULE.replace(
                  'export function validateOptions',
                  'function validateOptions',
                ).replace(
                  'function validateOptions',
                  'export function privateValidateOptions',
                )
              : SCHEMA_3_PLAYBOOK_MODULE,
          );
          return {
            status: 'success',
            text:
              links === 1
                ? 'written'
                : JSON.stringify({
                    dispositions: [
                      {
                        finding: 1,
                        decision: 'accept',
                        reason: 'export the same pure validator',
                      },
                    ],
                    result: 'repaired',
                  }),
          };
        }
        return writer.run(request);
      },
    };
    const result = await runSlc(['playbook', source], {
      ...deps(),
      executor: createInterpretedExecutor({
        agent: createReviewingAgent({ coder: agent }),
      }),
    });
    expect(result, result.diagnostics.join('\n')).toMatchObject({ ok: true });
    expect(links).toBe(2);
    expect(
      prompts.filter((prompt) =>
        prompt.includes('Required entry output contract:'),
      ),
    ).toHaveLength(2);
    expect(
      prompts.some((prompt) =>
        prompt.includes(
          'entry options contract: export public validateOptions',
        ),
      ),
    ).toBe(true);
    expect(await readFile(join(work, 'code.mjs'), 'utf8')).toContain(
      'validateOptions',
    );
  }, 20000);

  it('writes no entry module when -o relocates the linked artifact (self-hosting-16)', async () => {
    const out = join(work, 'custom.playbook.ts');
    const result = await runSlc(['playbook', source, '-o', out], deps());
    expect(result.ok, result.diagnostics.join('\n')).toBe(true);
    expect(await exists(out)).toBe(true);
    expect(await exists(join(work, 'code.mjs'))).toBe(false);
    expect(result.outputs).not.toContain(join(work, 'code.mjs'));
  });

  /** Emits an entry module for one gears declaration in a scratch directory. */
  const withEmittedEntry = async (
    files: { gears: string; linked?: string; text?: string },
    assertion: (entryPath: string, module: string) => Promise<void> | void,
  ): Promise<void> => {
    const dir = await mkdtemp(join(tmpdir(), 'slc-entry-'));
    try {
      if (files.linked !== undefined) {
        await mkdir(join(dir, 'flow.playbook'), { recursive: true });
        await writeFile(
          join(dir, 'flow.playbook', 'flow.playbook.ts'),
          files.linked,
        );
      }
      await writeFile(join(dir, 'flow.gears.md'), files.gears);
      await writeFile(
        join(dir, 'flow.text.md'),
        files.text ?? '# Flow\n\nLead line.\n',
      );
      const entryPath = await emitEntryModule({
        cwd: dir,
        basename: 'flow',
        pipeline: 'playbook',
        gearsPath: join(dir, 'flow.gears.md'),
        textPath: join(dir, 'flow.text.md'),
      });
      await assertion(entryPath, await readFile(entryPath, 'utf8'));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };

  it.each([
    {
      text: '# Skill Catalog\n\nRoles:\n- Planner\n\nPlan the skill catalog.\n',
      intent: 'Skill Catalog — Plan the skill catalog.',
    },
    {
      text: 'Roles:\n- 规划者\n\n规划内部规约索引。\n',
      intent: '规划内部规约索引。',
    },
    { text: '# Skill Catalog\n\nRoles:\n- Planner\n', intent: 'Skill Catalog' },
    { text: 'Roles:\n- Planner\n', intent: 'flow' },
    {
      text: '# Legacy\n\nPlayers:\n- Writer\n\nWrite the proposal.\n',
      intent: 'Legacy — Write the proposal.',
    },
    {
      text: '# Wrapped\n\nRoles:\n- Planner\n\n1. Count the open items; the tally drops to\n   -1 when none remain, then\n   report it.\n2. Archive the report.\n',
      intent:
        'Wrapped — 1. Count the open items; the tally drops to -1 when none remain, then report it.',
    },
    {
      text: 'Roles:\n- Planner\n\nPlan the skill\ncatalog.\n## Steps\n\nList the skills.\n',
      intent: 'Plan the skill catalog.',
    },
    {
      text: '# Release\n\nRoles:\n- Planner\n\nResolve issue\n#123 before release.\n',
      intent: 'Release — Resolve issue #123 before release.',
    },
    {
      text: '# Release\n\nRoles:\n- Planner\n\n#123 must be resolved\nbefore release.\n',
      intent: 'Release — #123 must be resolved before release.',
    },
    {
      text: '# Tally\n\nRoles:\n- Planner\n\n-1 is the sentinel\nfor an empty tally.\n',
      intent: 'Tally — -1 is the sentinel for an empty tally.',
    },
  ])(
    'emits prose intent after structural role declarations: $intent (self-hosting-16)',
    async ({ text, intent }) => {
      await withEmittedEntry(
        {
          text,
          gears: 'Roles:\n- Planner\n',
          linked: SCHEMA_3_DIRECT_CAPTAIN_PLAYBOOK_MODULE,
        },
        async (entryPath, module) => {
          expect(module).toContain(`intent: '${intent}'`);
          const entry = (await import(entryPath)).default as { intent: string };
          expect(entry.intent).toBe(intent);
        },
      );
    },
  );

  it('derives requiredRoleIds from the gears Players block, excluding alias declarations (self-hosting-16)', async () => {
    await withEmittedEntry(
      {
        gears:
          'Players:\n\n- Writer\n- `Reviewer`\n- `Editor` = `Writer` | `Reviewer`\n\n## Behaviors\n',
      },
      (_entryPath, module) => {
        expect(module).toContain(
          "const REQUIRED_ROLE_IDS = ['Writer', 'Reviewer']",
        );
      },
    );
  });

  it('reads the markdown-heading form of the Players declaration (self-hosting-15)', async () => {
    // A real interpreted compile rendered the declaration as `## Players`
    // with a bare bullet; the emitter must not declare an empty role list
    // for a workflow that plainly names its player.
    await withEmittedEntry(
      { gears: '## Players\n\n- Worker\n\n## Items\n' },
      (_entryPath, module) => {
        expect(module).toContain("const REQUIRED_ROLE_IDS = ['Worker']");
      },
    );
  });

  it('declares a Roles source by canonical role id and hands it to callPlayer unchanged (self-hosting-16, DR-024)', async () => {
    // A schema-3 machine delegates by the canonical lowercase local role id,
    // and the Playbook host binds its configured roles by the very ids
    // `requiredRoleIds` names — so a display-named `Roles:` source must
    // declare `coder`, not `Coder`, and the entry must not translate the port.
    const linked = [
      'interface Ports {',
      '  callPlayer(roleId: string, prompt: string): Promise<unknown>;',
      '}',
      '',
      'export const inputs: unknown[] = [];',
      'export const runtimes: unknown[] = [];',
      '',
      'export function createPlaybookRuntime(input: unknown) {',
      '  inputs.push(input);',
      '  let ports: Ports | undefined;',
      '  const runtime = {',
      '    async init(session: { ports: Ports }) {',
      '      ports = session.ports;',
      '    },',
      '    async handleBossInput() {',
      "      await ports?.callPlayer('coder', 'p');",
      "      await ports?.callPlayer('reviewer', 'p');",
      "      return { outcome: 'quiescent' };",
      '    },',
      '    async dispose() {},',
      '  };',
      '  runtimes.push(runtime);',
      '  return runtime;',
      '}',
      '',
      // The shared engine publishes its validated artifact compatibility as
      // the factory's own immutable data property; the entry's manifest
      // profile must carry that very record, so the stub exposes it the same
      // way rather than letting the emitted reference resolve to undefined.
      "Object.defineProperty(createPlaybookRuntime, 'compat', {",
      '  value: Object.freeze({ artifactSchema: 3, runtimeAbi: 1 }),',
      '  enumerable: true,',
      '});',
      '',
      'export default createPlaybookRuntime;',
      '',
    ].join('\n');
    await withEmittedEntry(
      { gears: 'Roles:\n\n- Coder\n- `Reviewer`\n\n## Behaviors\n', linked },
      async (entryPath, module) => {
        expect(module).toContain(
          "const REQUIRED_ROLE_IDS = ['coder', 'reviewer']",
        );
        expect(module).toContain('artifactSchema: 3');
        // The host reads `runtimeProfile` as the implementation declaration
        // it must validate, not as a marker string: a shared-factory entry
        // declares exactly `kind` and the linked factory's own `compat`.
        expect(module).toContain(
          [
            '    runtimeProfile: Object.freeze({',
            "        kind: 'shared-factory',",
            '        compat: createPlaybookRuntime.compat,',
            '    }),',
          ].join('\n'),
        );
        expect(module).not.toContain("runtimeProfile: 'composed-v3'");
        // The schema-3 entry keeps no role-binding boundary at all.
        expect(module).not.toContain('withRoleBinding');
        const entry = (await import(entryPath)).default as {
          requiredRoleIds: string[];
          runtimeProfile: { kind: string; compat: unknown };
          createRuntime(
            configuredOptions: unknown,
            hostCapabilities: unknown,
          ): {
            init(session: unknown): Promise<void>;
            handleBossInput(): Promise<unknown>;
          };
        };
        expect(entry.requiredRoleIds).toEqual(['coder', 'reviewer']);
        const capabilities = { authority: {} };
        const runtime = entry.createRuntime({}, capabilities);
        const linkedModule = (await import(
          join(dirname(entryPath), 'flow.playbook', 'flow.playbook.ts')
        )) as {
          inputs: { hostCapabilities?: unknown }[];
          runtimes: unknown[];
          createPlaybookRuntime: { compat: unknown };
        };
        expect(entry.runtimeProfile).toEqual({
          kind: 'shared-factory',
          compat: { artifactSchema: 3, runtimeAbi: 1 },
        });
        expect(entry.runtimeProfile.compat).toBe(
          linkedModule.createPlaybookRuntime.compat,
        );
        // The factory is called once with the composed argument and its
        // runtime is returned unchanged — no wrapper stands between them.
        expect(linkedModule.inputs).toHaveLength(1);
        expect(linkedModule.inputs[0].hostCapabilities).toBe(capabilities);
        expect(runtime).toBe(linkedModule.runtimes[0]);
        const seen: string[] = [];
        await runtime.init({
          sessionId: 's',
          playbookId: 'flow',
          ports: {
            callPlayer: async (roleId: string) => {
              seen.push(roleId);
            },
          },
        });
        await runtime.handleBossInput();
        expect(seen).toEqual(entry.requiredRoleIds);
      },
    );
  });

  it('binds runtime-resolved player ids back to declared role ids at callPlayer (self-hosting-16, DR-017)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'slc-entry-binding-'));
    try {
      const bundle = join(dir, 'flow.playbook');
      await mkdir(bundle, { recursive: true });
      // A stand-in linked runtime resolving players the link.md default way:
      // lowercased for cased names, identity for caseless ones. It offers no
      // restore, so the boundary must not invent the capability.
      await writeFile(
        join(bundle, 'flow.playbook.ts'),
        [
          'interface Ports {',
          '  callPlayer(playerId: string, prompt: string): Promise<unknown>;',
          '}',
          '',
          'export default function createPlaybookRuntime(_options?: unknown) {',
          '  let ports: Ports | undefined;',
          '  return {',
          '    async init(session: { ports: Ports }) {',
          '      ports = session.ports;',
          '    },',
          '    async handleBossInput() {',
          "      await ports?.callPlayer('writer', 'p');",
          "      await ports?.callPlayer('审查者', 'p');",
          "      await ports?.callPlayer('stray', 'p');",
          "      return { outcome: 'quiescent' };",
          '    },',
          '    async dispose() {},',
          '  };',
          '}',
          '',
        ].join('\n'),
      );
      await writeFile(
        join(dir, 'flow.gears.md'),
        'Players:\n\n- Writer\n- `审查者`\n\n## Behaviors\n',
      );
      await writeFile(join(dir, 'flow.text.md'), '# Flow\n\nLead line.\n');
      const entryPath = await emitEntryModule({
        cwd: dir,
        basename: 'flow',
        pipeline: 'playbook',
        gearsPath: join(dir, 'flow.gears.md'),
        textPath: join(dir, 'flow.text.md'),
      });
      const entry = (await import(entryPath)).default as {
        requiredRoleIds: string[];
        createRuntime(options: { captainOptions?: unknown }): {
          init(session: unknown): Promise<void>;
          handleBossInput(): Promise<unknown>;
        };
      };
      expect(entry.requiredRoleIds).toEqual(['Writer', '审查者']);
      const runtime = entry.createRuntime({});
      expect('restore' in runtime).toBe(false);
      const seen: string[] = [];
      await runtime.init({
        sessionId: 's',
        playbookId: 'flow',
        ports: {
          callPlayer: async (playerId: string) => {
            seen.push(playerId);
          },
        },
      });
      await runtime.handleBossInput();
      // Lowercased declared id maps back to its declared form, a caseless
      // declared id is identity, and an unknown id passes through.
      expect(seen).toEqual(['Writer', '审查者', 'stray']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('fails entry emission when declared players collide case-insensitively (self-hosting-16, DR-017)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'slc-entry-collision-'));
    try {
      await writeFile(
        join(dir, 'flow.gears.md'),
        'Players:\n\n- Writer\n- `writer`\n\n## Behaviors\n',
      );
      await writeFile(join(dir, 'flow.text.md'), '# Flow\n\nLead line.\n');
      await expect(
        emitEntryModule({
          cwd: dir,
          basename: 'flow',
          pipeline: 'playbook',
          gearsPath: join(dir, 'flow.gears.md'),
          textPath: join(dir, 'flow.text.md'),
        }),
      ).rejects.toThrow(/collide case-insensitively/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
