// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { createActor, createMachine } from 'xstate';

import { normalizePlaybookSnapshot } from '@sublang/playbook/xstate-runtime';
import {
  defaultComposeCaptainPrompt,
  defaultComposePlayerPrompt,
} from '../node_modules/@sublang/playbook/src/xstate-playbook-runtime.js';
import { runSlc } from '../src/runner.js';
import { emitVerifierSupport } from '../src/verify-support.js';
import { checkGearsFsmConformanceAsync } from '../src/verify-coverage.js';

import {
  CONTROLLER_ACTION_GUARDS,
  CONTINUATION_PREAMBLE,
  artifactSchemaForPlaybookProvenance,
  capturePromptContract,
  checkFsmContinuationInputs,
  checkGearsFsmConformance,
  checkPromptComposition,
  deriveSubstitutions,
  emitFsmIntrospectionTest,
  emitGearsFsmConformanceTest,
  emitPromptContractTest,
  enumerateCaptainStates,
  enumeratePlaybookStates,
  findConcurrentRoleSets,
  findMachineConfig,
  generateFsmIntrospectionTest,
  generateGearsFsmConformanceTest,
  generatePromptContractTest,
  inspectGearsRoleContract,
  isControllerDecisionResult,
  isControllerMachine,
  normalizeArms,
  parseGearsItems,
  pinIntrospection,
  placeholdersIn,
  playbookProvenanceForLinkTarget,
  probeContextReads,
  resolveArtifactSchemaForVerification,
  type MachineConfigLike,
} from '../src/verify.js';

const execFileAsync = promisify(execFile);
const repoRoot = fileURLToPath(new URL('..', import.meta.url));

describe('standalone artifact review entry', () => {
  it('recognizes a symlinked script path as the CLI main module', async () => {
    const root = await mkdtemp(join(tmpdir(), 'slc-review-entry-'));
    try {
      const script = join(root, 'verify-artifacts.mjs');
      await symlink(join(repoRoot, 'scripts', 'verify-artifacts.mjs'), script);

      await expect(
        execFileAsync(process.execPath, [script]),
      ).rejects.toMatchObject({
        code: 2,
        stderr: expect.stringContaining(
          'usage: node scripts/verify-artifacts.mjs',
        ),
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('reviewed Playbook artifact schemas', () => {
  it.each([
    ['@sublang/playbook@0.10.0', 1],
    ['@sublang/playbook@1.0.0', 1],
    ['@sublang/playbook@2.0.0', 1],
    ['@sublang/playbook@3.1.0', 1],
    ['@sublang/playbook@4.0.0', 1],
    ['@sublang/playbook@10.0.0', 3],
  ] as const)(
    'maps exact reviewed provenance %s to schema %s',
    (value, schema) => {
      expect(artifactSchemaForPlaybookProvenance(value)).toBe(schema);
    },
  );

  it.each([
    undefined,
    '@sublang/playbook@0.9.0',
    '@sublang/playbook@4',
    '@sublang/playbook@5.0.0',
    '@sublang/playbook@9.0.0',
    '@sublang/playbook@10.0.1',
  ])('leaves unsupported provenance %s unmapped', (value) => {
    expect(artifactSchemaForPlaybookProvenance(value)).toBeUndefined();
  });

  it('reads provenance from the package that owns the concrete link target', async () => {
    const root = await mkdtemp(join(tmpdir(), 'slc-link-provenance-'));
    try {
      const packageRoot = join(root, 'node_modules', '@sublang', 'playbook');
      const linkTarget = join(packageRoot, 'src', 'runtime.ts');
      await mkdir(join(packageRoot, 'src'), { recursive: true });
      await writeFile(
        join(packageRoot, 'package.json'),
        JSON.stringify({ name: '@sublang/playbook', version: '10.0.0' }),
      );
      await writeFile(linkTarget, 'export {}\n');

      expect(await playbookProvenanceForLinkTarget(linkTarget)).toBe(
        '@sublang/playbook@10.0.0',
      );

      const localTarget = join(root, 'local', 'runtime.ts');
      await mkdir(join(root, 'local'));
      await writeFile(
        join(root, 'local', 'package.json'),
        JSON.stringify({ name: 'local-runtime', version: '10.0.0' }),
      );
      await writeFile(localTarget, 'export {}\n');
      expect(
        await playbookProvenanceForLinkTarget(localTarget),
      ).toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('admits a later release only through its installed engine declaration (DR-028)', () => {
    const schema3Factory = (): object => ({});
    Object.defineProperty(schema3Factory, 'compat', {
      value: Object.freeze({ artifactSchema: 3, runtimeAbi: 1 }),
      enumerable: true,
      writable: false,
      configurable: false,
    });
    const declaration = (
      runtimeAbi: unknown,
      supportedArtifactSchemas: unknown,
      version = '12.0.0',
    ) => ({
      provenance: `@sublang/playbook@${version}`,
      packageRoot: '/installed/@sublang/playbook',
      runtimeAbi,
      supportedArtifactSchemas,
    });

    // The exact historical map still records 10.0.0 as schema 3; a release
    // outside it is evidence only through RUNTIME_ABI 1 with schema 3.
    expect(
      artifactSchemaForPlaybookProvenance('@sublang/playbook@12.0.0'),
    ).toBe(undefined);
    expect(
      resolveArtifactSchemaForVerification({
        provenance: '@sublang/playbook@12.0.0',
        runtimeDeclaration: declaration(1, [3]),
        linked: { default: schema3Factory },
      }),
    ).toEqual({ artifactSchema: 3, findings: [] });
    // The declaration carries its own provenance when the caller has none.
    expect(
      resolveArtifactSchemaForVerification({
        runtimeDeclaration: declaration(1, [2, 3]),
        linked: { default: schema3Factory },
      }),
    ).toEqual({ artifactSchema: 3, findings: [] });
    // A historical provenance keeps its recorded schema whatever is declared.
    expect(
      resolveArtifactSchemaForVerification({
        provenance: '@sublang/playbook@4.0.0',
        runtimeDeclaration: declaration(1, [3], '4.0.0'),
        linked: { default: () => ({}) },
      }),
    ).toEqual({ artifactSchema: 1, findings: [] });

    for (const [abi, schemas, named] of [
      [2, [3], 'RUNTIME_ABI 2 and SUPPORTED_ARTIFACT_SCHEMAS [3]'],
      [1, [2], 'RUNTIME_ABI 1 and SUPPORTED_ARTIFACT_SCHEMAS [2]'],
      [
        undefined,
        undefined,
        'no RUNTIME_ABI and no SUPPORTED_ARTIFACT_SCHEMAS',
      ],
    ] as const) {
      expect(
        resolveArtifactSchemaForVerification({
          provenance: '@sublang/playbook@12.0.0',
          runtimeDeclaration: declaration(abi, schemas),
          linked: { default: schema3Factory },
        }),
      ).toEqual({
        findings: [
          `artifact schema has an unsupported link-target contract: @sublang/playbook@12.0.0 declares ${named}`,
        ],
      });
    }
    expect(
      resolveArtifactSchemaForVerification({
        provenance: '@sublang/playbook@12.0.0',
        linked: { default: schema3Factory },
      }),
    ).toEqual({
      findings: [
        'artifact schema has unsupported link-target provenance "@sublang/playbook@12.0.0"',
      ],
    });
  });

  it('requires strong schema signals to agree and otherwise preserves compat-less schema 1', () => {
    const schema3Factory = (): object => ({});
    Object.defineProperty(schema3Factory, 'compat', {
      value: Object.freeze({ artifactSchema: 3, runtimeAbi: 1 }),
      enumerable: true,
      writable: false,
      configurable: false,
    });

    expect(
      resolveArtifactSchemaForVerification({
        linked: { default: () => ({}) },
      }),
    ).toEqual({ artifactSchema: 1, findings: [] });
    expect(
      resolveArtifactSchemaForVerification({
        provenance: '@sublang/playbook@10.0.0',
        linked: { default: schema3Factory },
      }),
    ).toEqual({ artifactSchema: 3, findings: [] });

    const conflict = resolveArtifactSchemaForVerification({
      provenance: '@sublang/playbook@4.0.0',
      linked: { default: schema3Factory },
    });
    expect(conflict.artifactSchema).toBeUndefined();
    expect(conflict.findings.join('\n')).toMatch(
      /schema signals disagree.*provenance: 1.*compatibility: 3/,
    );
    const malformedFactory = (): object => ({});
    Object.defineProperty(malformedFactory, 'compat', {
      value: { artifactSchema: 3, runtimeAbi: 1 },
      enumerable: true,
      writable: false,
      configurable: false,
    });
    const malformedWithConflict = resolveArtifactSchemaForVerification({
      provenance: '@sublang/playbook@4.0.0',
      config: {
        states: {
          role: {
            invoke: {
              src: 'player',
              input: () => ({
                sourceItem: 'ROLE-1',
                role: 'coder',
                prompt: 'Code.',
                result: { done: 'Done.' },
              }),
            },
          },
        },
      },
      linked: { default: malformedFactory },
    });
    expect(malformedWithConflict.artifactSchema).toBeUndefined();
    expect(malformedWithConflict.findings).toEqual([
      'linked factory has an own compatibility declaration that is not exact immutable schema 3/runtime ABI 1',
    ]);
    const unsupported = resolveArtifactSchemaForVerification({
      provenance: '@sublang/playbook@5.0.0',
      linked: { default: () => ({}) },
    });
    expect(unsupported.artifactSchema).toBeUndefined();
    expect(unsupported.findings.join('\n')).toMatch(
      /unsupported link-target provenance.*5\.0\.0/,
    );
    expect(resolveArtifactSchemaForVerification({})).toEqual({
      findings: [],
    });
    const ambiguousCaptain = resolveArtifactSchemaForVerification({
      config: {
        states: {
          acting: {
            invoke: {
              src: 'captain',
              input: () => ({
                sourceItem: 'CAPTAIN-1',
                prompt: 'Decide.',
                result: { needsBossReply: 'Need Boss.' },
              }),
            },
          },
        },
      },
    });
    expect(ambiguousCaptain.artifactSchema).toBeUndefined();
    expect(ambiguousCaptain.findings.join('\n')).toMatch(
      /no reviewed provenance.*callable linked factory.*direct-Captain continuation/,
    );
  });

  it.each([
    [
      'role and historical player',
      {
        states: {
          role: {
            invoke: {
              src: 'player',
              input: () => ({
                sourceItem: 'ROLE-1',
                role: 'coder',
                prompt: 'Code.',
                result: { done: 'Done.' },
              }),
            },
          },
          player: {
            invoke: {
              src: 'player',
              input: () => ({
                sourceItem: 'PLAYER-1',
                player: 'Writer',
                prompt: 'Write.',
                result: { done: 'Done.' },
              }),
            },
          },
        },
      },
    ],
    [
      'controller and historical player',
      {
        states: {
          controller: {
            invoke: {
              src: 'captain',
              input: () => ({
                sourceItem: 'CONTROLLER-1',
                prompt: 'Choose.',
                result: Object.fromEntries(
                  CONTROLLER_ACTION_GUARDS.map((guard) => [guard, guard]),
                ),
              }),
            },
          },
          player: {
            invoke: {
              src: 'player',
              input: () => ({
                sourceItem: 'PLAYER-1',
                player: 'Writer',
                prompt: 'Write.',
                result: { done: 'Done.' },
              }),
            },
          },
        },
      },
    ],
  ] as const)(
    'rejects mixed %s actor-generation evidence',
    (_label, config) => {
      const resolution = resolveArtifactSchemaForVerification({
        config,
        linked: { default: () => ({}) },
      });
      expect(resolution.artifactSchema).toBeUndefined();
      expect(resolution.findings.join('\n')).toMatch(
        /schema signals disagree.*historical-player structure: 1.*role\/controller structure: 3/,
      );
    },
  );
});

// A `gears` artifact in the `text2gears` output form (as produced for the real
// greeter sample): `### <ID>`, a "Captain shall prompt <Player>" line, and a
// blockquoted prompt body.
const gears = `<!-- SPDX-License-Identifier: Apache-2.0 -->

# Greeter

## Behaviors

### GREETER-1

When Boss requests a greeting, Captain shall prompt Writer:
> Draft a short hello message for <audience>.

### GREETER-2

When Writer proposes a greeting, Captain shall prompt Reviewer:
> Check it is friendly and concise.
> Approve it or return concrete edits.
`;

// A machine config in the `gears2fsm` shape: captain-invoking states whose
// `invoke.input` carries player, sourceItem, the verbatim prompt, and the
// per-state result map with the mandated Boss-reply key.
const NEEDS_BOSS_REPLY_TEXT =
  "The player's prose surfaces a clarifying question for Boss that the player cannot answer alone. Output shall include `question: <verbatim question text from the player's prose>`.";

const captain = (
  player: string,
  sourceItem: string,
  prompt: string,
  result: Record<string, string> = {},
) => ({
  invoke: {
    input: () => ({
      player,
      sourceItem,
      prompt,
      result: {
        done: 'The player finished.',
        needsBossReply: NEEDS_BOSS_REPLY_TEXT,
        ...result,
      },
    }),
  },
});

const conformantConfig = (): MachineConfigLike => ({
  states: {
    ready: {},
    draft: captain(
      'Writer',
      'GREETER-1',
      'Draft a short hello message for <audience>.',
    ),
    review: captain(
      'Reviewer',
      'GREETER-2',
      'Check it is friendly and concise.\nApprove it or return concrete edits.',
    ),
    done: {},
  },
});

const structuredGears = `## Behaviors

### FLOW-1
Parallel group: initial-proposals

When Boss starts a flow, Captain shall prompt Host:
> Propose independently for <topic>.

### FLOW-2
Parallel group: initial-proposals

When Boss starts a flow, Captain shall prompt Participant:
> Challenge independently for <topic>.

### FLOW-3

When both proposals complete, Captain shall call playbook \`code-review\`:
> Review these changes:
> <changes>
`;

const dynamicGears = `## Behaviors

### CAPTAIN-2

When Captain selects a next call, Captain shall call playbook selected by \`nextPlaybookId\`:
> <nextPlaybookInput>
`;

const dynamicConfig = (): MachineConfigLike => ({
  states: {
    callNext: {
      invoke: {
        src: 'playbook',
        input: ({ context }) => ({
          stateId: 'callNext',
          sourceItem: 'CAPTAIN-2',
          playbookId: context.nextPlaybookId,
          text: context.nextPlaybookInput,
          playbookIdContext: 'nextPlaybookId',
          textContext: 'nextPlaybookInput',
        }),
      },
    },
  },
});

const directGears = `## Behaviors

### DIRECT-1

When Boss asks for a short answer, Captain shall answer directly:
> Answer <question> concisely.
`;

const directConfig = (): MachineConfigLike => ({
  states: {
    answer: {
      invoke: {
        src: 'captain',
        input: () => ({
          stateId: 'answer',
          sourceItem: 'DIRECT-1',
          prompt: 'Answer <question> concisely.',
          result: { needsBossReply: NEEDS_BOSS_REPLY_TEXT },
        }),
      },
    },
  },
});

const scriptGears = `## Behaviors

### SETUP-1

当工作流启动时，Captain shall run:
> git rev-parse --is-inside-work-tree 2>/dev/null || git init

Results:
- \`ok\`: The command exited with status zero.
- \`failed\`: The command exited with a nonzero status.
`;

const scriptConfig = (
  overrides: Partial<{
    command: string;
    result: Record<string, string>;
    src: string;
  }> = {},
): MachineConfigLike => ({
  states: {
    setupRepo: {
      invoke: {
        src: overrides.src ?? 'script',
        input: () => ({
          stateId: 'setupRepo',
          sourceItem: 'SETUP-1',
          ...(overrides.src === undefined || overrides.src === 'script'
            ? {
                command:
                  overrides.command ??
                  'git rev-parse --is-inside-work-tree 2>/dev/null || git init',
              }
            : {
                prompt:
                  'git rev-parse --is-inside-work-tree 2>/dev/null || git init',
              }),
          result: overrides.result ?? {
            ok: 'The command exited with status zero.',
            failed: 'The command exited with a nonzero status.',
          },
        }),
      },
    },
  },
});

const resultGears = `## Behaviors

### ROUTE-1

When Boss supplies an intent, Captain shall choose the next route:
> Decide whether one material routing question is needed or select a playbook.

Results:
- \`question\`: Captain needs one material routing answer from Boss.
- \`delegation\`: Captain selected a playbook and supplied its call input.
`;

const resultConfig = (
  result: Record<string, string> = {
    question: 'Captain needs one material routing answer from Boss.',
    delegation: 'Captain selected a playbook and supplied its call input.',
  },
): MachineConfigLike => ({
  states: {
    route: {
      invoke: {
        src: 'captain',
        input: () => ({
          stateId: 'route',
          sourceItem: 'ROUTE-1',
          prompt:
            'Decide whether one material routing question is needed or select a playbook.',
          result: {
            ...result,
            needsBossReply: NEEDS_BOSS_REPLY_TEXT,
          },
        }),
      },
    },
  },
});

const structuredCaptainInput =
  (stateId: string, player: string, sourceItem: string, prompt: string) =>
  ({ context }: { context: Record<string, unknown> }) => ({
    stateId,
    player,
    sourceItem,
    prompt,
    result: {
      done: 'The player finished.',
      needsBossReply: NEEDS_BOSS_REPLY_TEXT,
    },
    topic: context.topic,
  });

const stateIdentity = (stateId: string) => ({
  id: stateId,
  meta: { playbook: { stateId } },
});

const schema3Gears = `# Schema-3 fixture

Roles:

- Coder
- Reviewer

## Behaviors

### SCHEMA3-1
Parallel group: independent-review

When Boss starts the task, Captain shall prompt Coder:
> > Preserve this quoted context.
> Draft <topic> with <coder-llm>.

Results:
- \`done\`: Coder produced a draft.

### SCHEMA3-2
Parallel group: independent-review

When Boss starts the task, Captain shall prompt Reviewer:
> Review <topic> independently.

Results:
- \`done\`: Reviewer produced findings.

### SCHEMA3-3

When both roles finish, Captain shall summarize directly:
> Summarize <topic>.

Results:
- \`done\`: Captain produced the summary.
`;

const schema3Identity = (stateId: string, role?: string) => ({
  id: stateId,
  meta: { playbook: { stateId, ...(role === undefined ? {} : { role }) } },
});

const schema3PlayerInput =
  (
    stateId: string,
    role: string,
    sourceItem: string,
    prompt: string,
    description: string,
    stateKeyedContinuation = false,
  ) =>
  ({ context }: { context: Record<string, unknown> }) => {
    const keyedQuestions = context.pendingBossQuestions as
      Record<string, unknown> | undefined;
    const keyedReplies = context.bossReplies as
      Record<string, unknown> | undefined;
    return {
      stateId,
      role,
      sourceItem,
      prompt,
      result: {
        done: description,
        needsBossReply: NEEDS_BOSS_REPLY_TEXT,
      },
      topic: context.topic,
      pendingBossQuestion: stateKeyedContinuation
        ? keyedQuestions?.[stateId]
        : context.pendingBossQuestion,
      bossReply: stateKeyedContinuation
        ? keyedReplies?.[stateId]
        : context.bossReply,
    };
  };

const schema3Config = (): MachineConfigLike => ({
  initial: 'ready',
  states: {
    ready: { ...schema3Identity('ready') },
    independentReview: {
      ...schema3Identity('independentReview'),
      type: 'parallel',
      onDone: { target: '#summarize' },
      states: {
        coderRegion: {
          ...schema3Identity('coderRegion'),
          initial: 'working',
          states: {
            working: {
              ...schema3Identity('coderWork', 'coder'),
              tags: 'playbook.busy',
              invoke: {
                src: 'player',
                input: schema3PlayerInput(
                  'coderWork',
                  'coder',
                  'SCHEMA3-1',
                  '> Preserve this quoted context.\nDraft <topic> with <coder-llm>.',
                  'Coder produced a draft.',
                  true,
                ),
                onDone: { target: 'complete' },
                onError: { target: '#failed' },
              },
            },
            complete: {
              ...schema3Identity('coderComplete'),
              type: 'final',
            },
          },
        },
        reviewerRegion: {
          ...schema3Identity('reviewerRegion'),
          initial: 'working',
          states: {
            working: {
              ...schema3Identity('reviewerWork', 'reviewer'),
              tags: 'playbook.busy',
              invoke: {
                src: 'player',
                input: schema3PlayerInput(
                  'reviewerWork',
                  'reviewer',
                  'SCHEMA3-2',
                  'Review <topic> independently.',
                  'Reviewer produced findings.',
                  true,
                ),
                onDone: { target: 'complete' },
                onError: { target: '#failed' },
              },
            },
            complete: {
              ...schema3Identity('reviewerComplete'),
              type: 'final',
            },
          },
        },
      },
    },
    summarize: {
      ...schema3Identity('summarize'),
      invoke: {
        src: 'captain',
        input: ({ context }) => ({
          stateId: 'summarize',
          sourceItem: 'SCHEMA3-3',
          prompt: 'Summarize <topic>.',
          result: {
            done: 'Captain produced the summary.',
            needsBossReply: NEEDS_BOSS_REPLY_TEXT,
          },
          topic: context.topic,
        }),
      },
    },
    failed: { ...schema3Identity('failed') },
    done: { ...schema3Identity('done'), type: 'final' },
  },
});

const controllerGears = `# Controller fixture

### CONTROL-1

Where this source declares the session-scoped controller policy, when Boss sends a turn, Captain shall decide directly:
> Select exactly one controller action.

Results:
- \`respond\`: Reply without an engagement action.
- \`resume\`: Resume a retained generation.
- \`start\`: Start a fresh engagement.
- \`switch\`: Switch to another engagement.
- \`dismiss\`: Dismiss the current engagement.
- \`deliver\`: Deliver the retained result.
- \`runtime\`: Apply a runtime control action.
`;

const controllerConfig = (): MachineConfigLike => ({
  states: {
    decide: {
      invoke: {
        src: 'captain',
        input: () => ({
          stateId: 'decide',
          sourceItem: 'CONTROL-1',
          prompt: 'Select exactly one controller action.',
          result: {
            respond: 'Reply without an engagement action.',
            resume: 'Resume a retained generation.',
            start: 'Start a fresh engagement.',
            switch: 'Switch to another engagement.',
            dismiss: 'Dismiss the current engagement.',
            deliver: 'Deliver the retained result.',
            runtime: 'Apply a runtime control action.',
          },
        }),
      },
    },
  },
});

const structuredConfig = (): MachineConfigLike => ({
  initial: 'ready',
  states: {
    ready: { ...stateIdentity('ready') },
    proposalRound: {
      ...stateIdentity('proposalRound'),
      type: 'parallel',
      onDone: { target: '#reviewCall' },
      states: {
        host: {
          ...stateIdentity('hostBranch'),
          initial: 'working',
          states: {
            working: {
              ...stateIdentity('askHost'),
              tags: 'playbook.busy',
              invoke: [
                { src: 'observer' },
                {
                  src: 'captain',
                  input: structuredCaptainInput(
                    'askHost',
                    'Host',
                    'FLOW-1',
                    'Propose independently for <topic>.',
                  ),
                  onDone: { target: 'complete' },
                  onError: { target: '#failed' },
                },
              ],
            },
            complete: {
              ...stateIdentity('hostComplete'),
              type: 'final',
            },
          },
        },
        participant: {
          ...stateIdentity('participantBranch'),
          initial: 'working',
          states: {
            working: {
              ...stateIdentity('askParticipant'),
              tags: ['playbook.busy'],
              invoke: {
                src: 'captain',
                input: structuredCaptainInput(
                  'askParticipant',
                  'Participant',
                  'FLOW-2',
                  'Challenge independently for <topic>.',
                ),
                onDone: { target: 'complete' },
                onError: { target: '#failed' },
              },
            },
            complete: {
              ...stateIdentity('participantComplete'),
              type: 'final',
            },
          },
        },
      },
    },
    reviewCall: {
      ...stateIdentity('reviewCall'),
      tags: 'playbook.suspended',
      invoke: [
        { src: 'observer' },
        {
          src: 'playbook',
          input: () => ({
            stateId: 'reviewCall',
            playbookId: 'code-review',
            text: 'Review these changes:\n<changes>',
          }),
          onDone: { target: '#done' },
          onError: { target: '#failed' },
        },
      ],
    },
    failed: { ...stateIdentity('failed') },
    done: { ...stateIdentity('done'), type: 'final' },
  },
  on: {
    BOSS_INTERRUPT: [
      { target: '#askHost', guard: () => true },
      { target: '#askParticipant', guard: () => true },
      { target: '#reviewCall', guard: () => true },
    ],
  },
});

describe('parseGearsItems', () => {
  it('reads a CRLF package exactly as its LF form', () => {
    expect(parseGearsItems(gears.replaceAll('\n', '\r\n'))).toEqual(
      parseGearsItems(gears),
    );
  });

  it('parses each item id, player, and verbatim prompt body', () => {
    expect(parseGearsItems(gears)).toEqual([
      {
        id: 'GREETER-1',
        actor: 'player',
        player: 'Writer',
        prompt: 'Draft a short hello message for <audience>.',
      },
      {
        id: 'GREETER-2',
        actor: 'player',
        player: 'Reviewer',
        prompt:
          'Check it is friendly and concise.\nApprove it or return concrete edits.',
      },
    ]);
  });

  // Mirrors the real text2gears self-compile output: a Captain-acts item
  // ("Captain shall compose ...") with no delegated player and a multi-line
  // prompt body, so a clean checkout reproduces the real-format coverage. Its
  // player is Captain itself.
  it('parses quoted non-English player names (text2gears.md Players)', () => {
    const md = `## Behaviors

### DOC-1

When Boss requests a draft, Captain shall prompt "作者":
> 起草一段简短的问候。
`;
    expect(parseGearsItems(md)).toEqual([
      {
        id: 'DOC-1',
        actor: 'player',
        player: '作者',
        prompt: '起草一段简短的问候。',
      },
    ]);
  });

  it('treats a Captain-acts item (no delegated player) as player Captain', () => {
    const md = `## Behaviors

### T2G-10

When Boss provides a free-form procedure description as the Source, Captain shall compose the Target package of GEARS spec items:
> Recognize Boss (the human user) and Captain (the coordinating agent) as default players, together with any players declared in the Source's opening Players section.
> Address one state behavior in each spec item.
> Blockquote every prompt, one point per line.
> Write the Target in the same language as the Source.

## References
`;
    expect(parseGearsItems(md)).toEqual([
      {
        id: 'T2G-10',
        actor: 'captain',
        player: 'Captain',
        prompt: [
          "Recognize Boss (the human user) and Captain (the coordinating agent) as default players, together with any players declared in the Source's opening Players section.",
          'Address one state behavior in each spec item.',
          'Blockquote every prompt, one point per line.',
          'Write the Target in the same language as the Source.',
        ].join('\n'),
      },
    ]);
  });

  it('records a nested playbook target without changing the legacy item fields', () => {
    expect(parseGearsItems(structuredGears)[2]).toEqual({
      id: 'FLOW-3',
      player: 'Captain',
      prompt: 'Review these changes:\n<changes>',
      playbookId: 'code-review',
    });
  });

  it('records dynamic target and text context fields', () => {
    expect(parseGearsItems(dynamicGears)).toEqual([
      {
        id: 'CAPTAIN-2',
        player: 'Captain',
        prompt: '<nextPlaybookInput>',
        playbookIdContext: 'nextPlaybookId',
        textContext: 'nextPlaybookInput',
      },
    ]);
  });

  it('parses ordered Results metadata outside the acting prompt', () => {
    expect(parseGearsItems(resultGears)).toEqual([
      {
        id: 'ROUTE-1',
        actor: 'captain',
        player: 'Captain',
        prompt:
          'Decide whether one material routing question is needed or select a playbook.',
        result: {
          question: 'Captain needs one material routing answer from Boss.',
          delegation:
            'Captain selected a playbook and supplied its call input.',
        },
      },
    ]);
  });
});

describe('inspectGearsRoleContract', () => {
  it('derives canonical Roles and source-ordered concurrent role sets', () => {
    expect(inspectGearsRoleContract(schema3Gears)).toEqual({
      generation: 'schema-3',
      names: ['Coder', 'Reviewer'],
      roleIds: ['coder', 'reviewer'],
      concurrentRoleSets: [['coder', 'reviewer']],
      findings: [],
    });
  });

  it('rejects removed aliases and canonical role collisions', () => {
    const source = schema3Gears.replace(
      '- Coder\n- Reviewer',
      '- Coder = primary\n- Reviewer | reviewer-player\n- coder',
    );
    expect(inspectGearsRoleContract(source).findings.join('\n')).toMatch(
      /removed alias syntax[\s\S]*removed alias syntax[\s\S]*undeclared role "Reviewer"/,
    );

    const collision = schema3Gears.replace(
      '- Coder\n- Reviewer',
      '- Coder\n- coder\n- Reviewer',
    );
    expect(inspectGearsRoleContract(collision).findings.join('\n')).toMatch(
      /collide as canonical role "coder"/,
    );

    const invalid = schema3Gears.replace(
      '- Coder\n- Reviewer',
      '- Captain\n- Code Reviewer',
    );
    expect(inspectGearsRoleContract(invalid).findings.join('\n')).toMatch(
      /reserved local role "captain"[\s\S]*noncanonical local role "code reviewer"/,
    );

    // Playbook 10 admits non-English role names ("quote non-English names
    // (e.g., `作者`)"), and a script without case lowercases to itself, so a
    // Chinese name derives a canonical id and is accepted. The shipped Chinese
    // demo depends on this: an ASCII-only class would make it uncompilable.
    const nonAscii = schema3Gears.replace(
      '- Coder\n- Reviewer',
      '- 编码者\n- Reviewer',
    );
    const nonAsciiContract = inspectGearsRoleContract(nonAscii);
    expect(nonAsciiContract.findings.join('\n')).not.toMatch(
      /noncanonical local role/,
    );
    expect(nonAsciiContract.roleIds).toContain('编码者');

    // A name that is not canonical for a reason other than its script - here an
    // embedded separator - is still rejected.
    const spaced = schema3Gears.replace(
      '- Coder\n- Reviewer',
      '- Code Reviewer\n- Reviewer',
    );
    expect(inspectGearsRoleContract(spaced).findings.join('\n')).toMatch(
      /noncanonical local role "code reviewer"/,
    );

    const duplicateSet = `${schema3Gears}\n### SCHEMA3-4\nParallel group: duplicate-review\n\nCaptain shall prompt Coder:\n> Draft again.\n\n### SCHEMA3-5\nParallel group: duplicate-review\n\nCaptain shall prompt Reviewer:\n> Review again.\n`;
    expect(inspectGearsRoleContract(duplicateSet).findings.join('\n')).toMatch(
      /duplicate concurrent role set \["coder","reviewer"\]/,
    );
  });

  it('preserves historical quoted Players composites without treating aliases as bindings', () => {
    const historical = [
      'Players:',
      '',
      '- `编码者`',
      '- `提交者` = `编码者` | `审查者`',
      '',
    ].join('\n');
    expect(inspectGearsRoleContract(historical)).toEqual({
      generation: 'schema-1',
      names: ['编码者'],
      roleIds: ['编码者'],
      concurrentRoleSets: [],
      findings: [],
    });
  });

  it('detects duplicate concurrent sets regardless of source member order', () => {
    const reorderedDuplicate = `${schema3Gears}
### SCHEMA3-4

Parallel group: duplicate-review

Captain shall prompt Reviewer:
> Review again.

### SCHEMA3-5

Parallel group: duplicate-review

Captain shall prompt Coder:
> Draft again.
`;
    expect(
      inspectGearsRoleContract(reorderedDuplicate).findings.join('\n'),
    ).toMatch(/duplicate concurrent role set \["coder","reviewer"\]/);
  });
});

describe('controller machine discrimination', () => {
  const result = Object.fromEntries(
    CONTROLLER_ACTION_GUARDS.map((guard) => [guard, `${guard} action`]),
  );

  it('recognizes the exact controller domains with optional recovery', () => {
    expect(isControllerDecisionResult(result)).toBe(true);
    expect(
      isControllerDecisionResult({
        ...result,
        recover: 'prepare and continue',
      }),
    ).toBe(true);
    expect(
      isControllerDecisionResult({
        ...result,
        recover: 'prepare',
        unexpected: 'extra',
      }),
    ).toBe(false);
    expect(isControllerDecisionResult({ ...result, recover: 1 })).toBe(false);
    expect(
      isControllerDecisionResult({
        ...result,
        needsBossReply: NEEDS_BOSS_REPLY_TEXT,
      }),
    ).toBe(true);
    expect(
      isControllerDecisionResult({ ...result, unexpected: 'extra action' }),
    ).toBe(false);
    const missing = { ...result };
    delete missing.runtime;
    expect(isControllerDecisionResult(missing)).toBe(false);
    expect(isControllerDecisionResult({ ...result, runtime: 1 })).toBe(false);
  });

  it('grounds controller identity in an explicit Captain decision state', () => {
    expect(isControllerMachine(controllerConfig())).toBe(true);
    const ordinary = controllerConfig();
    const decide = ordinary.states!.decide as {
      invoke: { input: () => Record<string, unknown> };
    };
    decide.invoke.input = () => ({
      stateId: 'decide',
      sourceItem: 'CONTROL-1',
      prompt: 'This prose mentions session-scoped controller policy.',
      result: { respond: 'ordinary result' },
    });
    expect(isControllerMachine(ordinary)).toBe(false);

    const malformedSuperset = controllerConfig();
    const malformedDecision = malformedSuperset.states!.decide as {
      invoke: { input: () => Record<string, unknown> };
    };
    malformedDecision.invoke.input = () => ({
      stateId: 'decide',
      sourceItem: 'CONTROL-1',
      prompt: 'Choose the controller action.',
      result: { ...result, unexpected: 1 },
    });
    expect(isControllerMachine(malformedSuperset)).toBe(false);
  });

  it('retains controller identity while diagnosing an invented Boss wait', () => {
    const drifted = controllerConfig();
    const decision = drifted.states!.decide as {
      invoke: { input: () => Record<string, unknown> };
    };
    const input = decision.invoke.input();
    decision.invoke.input = () => ({
      ...input,
      result: {
        ...(input.result as Record<string, string>),
        needsBossReply: NEEDS_BOSS_REPLY_TEXT,
      },
    });
    expect(isControllerMachine(drifted)).toBe(true);
  });
});

describe('enumerateCaptainStates', () => {
  it('recovers captain states and skips non-invoking states', () => {
    const states = enumerateCaptainStates(conformantConfig());
    expect(states.map((s) => s.stateId)).toEqual(['draft', 'review']);
    expect(states[0]).toEqual({
      stateId: 'draft',
      sourceItem: 'GREETER-1',
      actor: 'player',
      player: 'Writer',
      prompt: 'Draft a short hello message for <audience>.',
      result: {
        done: 'The player finished.',
        needsBossReply: NEEDS_BOSS_REPLY_TEXT,
      },
    });
  });

  it('retains explicit captain invokes whose input cannot be introspected', () => {
    const config: MachineConfigLike = {
      states: {
        missingSource: {
          invoke: {
            src: 'captain',
            input: () => ({
              player: 'Writer',
              prompt: 'Hidden work.',
              result: { needsBossReply: NEEDS_BOSS_REPLY_TEXT },
            }),
          },
        },
        throwing: {
          invoke: {
            src: 'captain',
            input: () => {
              throw new Error('context unavailable');
            },
          },
        },
        malformed: {
          invoke: { src: 'captain', input: () => 'not an input object' },
        },
      },
    };

    const states = enumerateCaptainStates(config);
    expect(states.map((state) => state.stateId)).toEqual([
      'missingSource',
      'throwing',
      'malformed',
    ]);
    expect(states[0].bindingFindings).toContain(
      'invoke.input.sourceItem is not a non-empty string',
    );
    expect(states[1].bindingFindings?.join('\n')).toMatch(
      /threw during introspection: context unavailable/,
    );
    expect(states[2].bindingFindings).toContain(
      'invoke.input returned a non-object',
    );

    const pins = pinIntrospection(config);
    expect(pins.captain.map((state) => state.state)).toEqual([
      'missingSource',
      'throwing',
      'malformed',
    ]);
    expect(pins.quiescent).toEqual([]);
  });

  it('walks nested states and normalizes object and array invokes', () => {
    const captains = enumerateCaptainStates(structuredConfig());
    expect(captains.map(({ stateId }) => stateId)).toEqual([
      'askHost',
      'askParticipant',
    ]);
    expect(captains.map(({ statePath }) => statePath)).toEqual([
      'proposalRound.host.working',
      'proposalRound.participant.working',
    ]);

    expect(enumeratePlaybookStates(structuredConfig())).toEqual([
      {
        stateId: 'reviewCall',
        playbookId: 'code-review',
        text: 'Review these changes:\n<changes>',
      },
    ]);
  });

  it('distinguishes direct, delegated, legacy, and playbook actors', () => {
    const config: MachineConfigLike = {
      states: {
        legacyWork: {
          invoke: {
            src: { type: 'captain' },
            input: () => ({
              stateId: 'legacyWork',
              sourceItem: 'FLOW-1',
              player: 'Host',
              prompt: 'Propose independently for <topic>.',
              result: { needsBossReply: NEEDS_BOSS_REPLY_TEXT },
            }),
          },
        },
        directWork: {
          invoke: {
            src: { type: 'captain' },
            input: () => ({
              stateId: 'directWork',
              sourceItem: 'DIRECT-1',
              prompt: 'Answer <question> concisely.',
              result: { needsBossReply: NEEDS_BOSS_REPLY_TEXT },
            }),
          },
        },
        delegatedWork: {
          invoke: {
            src: { type: 'player' },
            input: () => ({
              stateId: 'delegatedWork',
              sourceItem: 'FLOW-2',
              player: 'Participant',
              prompt: 'Challenge independently for <topic>.',
              result: { needsBossReply: NEEDS_BOSS_REPLY_TEXT },
            }),
          },
        },
        childWork: {
          invoke: {
            src: { type: 'playbook' },
            input: () => ({
              stateId: 'childWork',
              playbookId: 'code-review',
              text: 'Review these changes:\n<changes>',
            }),
          },
        },
      },
    };

    expect(
      enumerateCaptainStates(config).map(({ stateId, actor, player }) => ({
        stateId,
        actor,
        player,
      })),
    ).toEqual([
      { stateId: 'legacyWork', actor: 'player', player: 'Host' },
      { stateId: 'directWork', actor: 'captain', player: '' },
      {
        stateId: 'delegatedWork',
        actor: 'player',
        player: 'Participant',
      },
    ]);
    expect(enumeratePlaybookStates(config)).toHaveLength(1);
    expect(pinIntrospection(config).captain.map(({ actor }) => actor)).toEqual([
      undefined,
      'captain',
      'player',
    ]);
  });

  it('introspects dynamic playbook metadata and pins no runtime value', () => {
    expect(enumeratePlaybookStates(dynamicConfig())).toEqual([
      {
        stateId: 'callNext',
        sourceItem: 'CAPTAIN-2',
        playbookId: '',
        text: '',
        playbookIdContext: 'nextPlaybookId',
        textContext: 'nextPlaybookInput',
      },
    ]);
    expect(pinIntrospection(dynamicConfig()).playbook).toEqual([
      {
        state: 'callNext',
        sourceItem: 'CAPTAIN-2',
        playbookIdContext: 'nextPlaybookId',
        textContext: 'nextPlaybookInput',
        onDone: [],
        onError: [],
        on: {},
      },
    ]);
  });
});

describe('findMachineConfig', () => {
  it('finds the exported machine config regardless of export name', () => {
    const config = { states: { ready: {} } };
    expect(findMachineConfig({ other: 1, codingMachine: { config } })).toBe(
      config,
    );
  });

  it('throws when the module exports no machine', () => {
    expect(() => findMachineConfig({ notAMachine: 1 })).toThrow(
      /no XState machine/,
    );
  });
});

describe('checkGearsFsmConformance', () => {
  it.each([{}, null, { stateId: 'minimal' }])(
    'rejects the machine-root playbook namespace %j before linking (verification-32)',
    async (rootPlaybook) => {
      const config = {
        id: 'minimal',
        description: 'Wait for work.',
        meta: {
          documentation: { title: 'Minimal workflow' },
          playbook: rootPlaybook,
        },
        initial: 'ready',
        states: {
          ready: {
            id: 'ready',
            meta: { playbook: { stateId: 'ready' } },
            tags: ['playbook.parked'],
          },
        },
      };
      const snapshot = createActor(createMachine(config)).getSnapshot();
      if (rootPlaybook !== null && 'stateId' in rootPlaybook) {
        expect(normalizePlaybookSnapshot(snapshot).activeStateIds).toEqual([
          'minimal',
          'ready',
        ]);
        expect(normalizePlaybookSnapshot(snapshot).stateId).toBeUndefined();
      } else {
        expect(() => normalizePlaybookSnapshot(snapshot)).toThrow(
          /minimal\.meta\.playbook/,
        );
      }
      const finding =
        'FSM machine root declares meta.playbook; public playbook metadata belongs only to state nodes under states';
      expect(checkGearsFsmConformance('# Wait\n', config)).toEqual([finding]);
      const corrected = {
        ...config,
        meta: { documentation: config.meta.documentation },
      };
      const correctedMachine = createMachine(corrected);
      expect(
        normalizePlaybookSnapshot(createActor(correctedMachine).getSnapshot()),
      ).toMatchObject({ activeStateIds: ['ready'], stateId: 'ready' });
      expect(correctedMachine.config).toMatchObject({
        id: config.id,
        description: config.description,
        meta: { documentation: config.meta.documentation },
        states: config.states,
      });
      expect(checkGearsFsmConformance('# Wait\n', corrected)).toEqual([]);

      const root = await mkdtemp(join(tmpdir(), 'slc-root-identity-'));
      try {
        const pipeline = join(root, 'pipeline');
        await mkdir(pipeline);
        await symlink(
          join(repoRoot, 'node_modules'),
          join(root, 'node_modules'),
        );
        const formats = (source: string, target: string, extension: string) =>
          `## Formats\n\n| Role | Format | Extension |\n| --- | --- | --- |\n| source | ${source} | ${extension} |\n| target | ${target} | .ts |\n`;
        await writeFile(
          join(pipeline, 'gears2fsm.md'),
          formats('gears', 'fsm', '.md'),
        );
        await writeFile(
          join(pipeline, 'link.md'),
          formats('fsm', 'playbook', '.ts'),
        );
        const source = join(root, 'case.gears.md');
        const linkTarget = join(root, 'engine.ts');
        await writeFile(source, '# Wait\n');
        await writeFile(linkTarget, 'export const engine = true;\n');
        const generated = `import { createMachine } from 'xstate';\nexport const machine = createMachine(${JSON.stringify(config)});\n`;
        let compileCalls = 0;
        let linkCalls = 0;
        let artifact = '';
        const result = await runSlc(['flow', source, '--link', linkTarget], {
          cwd: root,
          resolver: () => [pipeline],
          executor: {
            async run(request) {
              if (request.kind === 'link') {
                linkCalls++;
                throw new Error('root identity must fail before linking');
              }
              compileCalls++;
              artifact = request.target;
              await writeFile(artifact, generated);
              return { status: 'ok' };
            },
          },
        });
        expect(result.ok).toBe(false);
        expect(result.diagnostics.join('\n')).toContain(finding);
        expect({ compileCalls, linkCalls }).toEqual({
          compileCalls: 1,
          linkCalls: 0,
        });
        expect(await readFile(source, 'utf8')).toBe('# Wait\n');
        expect(await readFile(artifact, 'utf8')).toBe(generated);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
  );

  it('reports no findings when the FSM matches the GEARS source', () => {
    expect(checkGearsFsmConformance(gears, conformantConfig())).toEqual([]);
  });

  it('accepts direct Captain work without a player binding', () => {
    expect(checkGearsFsmConformance(directGears, directConfig())).toEqual([]);
  });

  it('validates schema-3 Roles and concurrent role sets', () => {
    expect(
      checkGearsFsmConformance(schema3Gears, schema3Config(), {
        concurrentRoleSets: [['coder', 'reviewer']],
      }),
    ).toEqual([]);

    expect(pinIntrospection(schema3Config()).captain).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          state: 'coderWork',
          actor: 'player',
          player: '',
          role: 'coder',
        }),
      ]),
    );
  });

  it('rejects schema-3 role metadata and concurrent-set drift', () => {
    const config = schema3Config();
    config.states!.independentReview.states!.coderRegion.states!.working.meta =
      {
        playbook: { stateId: 'coderWork', role: 'reviewer' },
      };
    const findings = checkGearsFsmConformance(schema3Gears, config, {
      concurrentRoleSets: [['reviewer', 'coder']],
    }).join('\n');
    expect(findings).toMatch(/meta\.playbook\.role "reviewer" does not match/);
    expect(findings).toMatch(/concurrentRoleSets.*do not match GEARS groups/);
  });

  it('rejects a historical player binding substituted for a schema-3 role', () => {
    const config = schema3Config();
    const working = config.states!.independentReview.states!.coderRegion.states!
      .working as {
      meta: { playbook: { stateId: string; role?: string } };
      invoke: {
        input: (args: {
          context: Record<string, unknown>;
        }) => Record<string, unknown>;
      };
    };
    delete working.meta.playbook.role;
    const roleInput = working.invoke.input;
    working.invoke.input = ({ context }) => {
      const input = { ...roleInput({ context }) };
      delete input.role;
      return { ...input, player: 'Coder' };
    };

    const findings = checkGearsFsmConformance(schema3Gears, config, {
      concurrentRoleSets: [['coder', 'reviewer']],
    }).join('\n');
    expect(findings).toMatch(/FSM role "" is not GEARS canonical role "coder"/);
    expect(findings).toMatch(
      /schema-3 delegated role carries removed invoke\.input\.player "Coder"/,
    );
  });

  it('rejects a schema-3 role invoked through the Captain actor', () => {
    const config = schema3Config();
    const working = config.states!.independentReview.states!.coderRegion.states!
      .working as { invoke: { src: string } };
    working.invoke.src = 'captain';

    expect(
      checkGearsFsmConformance(schema3Gears, config, {
        concurrentRoleSets: [['coder', 'reviewer']],
      }).join('\n'),
    ).toMatch(/schema-3 delegated work does not invoke the player actor/);
  });

  it('preserves historical schema-1 player bindings', () => {
    const historical = `# Historical fixture\n\nPlayers:\n\n- Writer\n\n${gears}`;
    expect(
      checkGearsFsmConformance(historical, conformantConfig(), {
        concurrentRoleSets: [['unrelated', 'schema3-only-export']],
      }),
    ).toEqual([]);
    const historicalState = enumerateCaptainStates(conformantConfig())[0];
    expect(historicalState).toMatchObject({ player: 'Writer' });
    expect(historicalState).not.toHaveProperty('role');
  });

  it('accepts a controller decision state without needsBossReply', () => {
    expect(
      checkGearsFsmConformance(controllerGears, controllerConfig()),
    ).toContain('schema-3 FSM exports no valid concurrentRoleSets array');
    expect(
      checkGearsFsmConformance(controllerGears, controllerConfig(), {
        concurrentRoleSets: [],
      }),
    ).toEqual([]);

    const drifted = controllerConfig();
    const decision = drifted.states!.decide as {
      invoke: { input: () => Record<string, unknown> };
    };
    const input = decision.invoke.input();
    decision.invoke.input = () => ({
      ...input,
      result: {
        ...(input.result as Record<string, string>),
        needsBossReply: NEEDS_BOSS_REPLY_TEXT,
      },
    });
    expect(
      checkGearsFsmConformance(controllerGears, drifted).join('\n'),
    ).toMatch(/controller state decide unexpectedly declares needsBossReply/);
  });

  it.each([
    ['missing', false, false],
    ['extra', true, false],
    ['missing with recovery', false, true],
    ['extra with recovery', true, true],
  ] as const)(
    'reports a controller decision %s-key near-miss without requiring the ordinary wait key',
    (_label, extra, recovery) => {
      const config = controllerConfig();
      const decision = config.states!.decide as {
        invoke: { input: () => Record<string, unknown> };
      };
      const input = decision.invoke.input();
      const result = {
        ...(input.result as Record<string, string>),
        ...(extra ? { other: 'Invented action.' } : {}),
        ...(recovery ? { recover: 'Prepare and continue.' } : {}),
      };
      if (!extra) delete result.runtime;
      decision.invoke.input = () => ({ ...input, result });

      const findings = checkGearsFsmConformance(controllerGears, config, {
        concurrentRoleSets: [],
      });
      expect(findings).toContainEqual(
        expect.stringContaining(
          `controller decision contract near-miss (${extra ? 'extra "other"' : 'missing "runtime"'})`,
        ),
      );
      expect(findings).toContainEqual(
        expect.stringContaining(
          'requires exactly respond, resume, start, switch, dismiss, deliver, runtime' +
            (recovery ? ', recover' : ''),
        ),
      );
      expect(
        findings.find((finding) =>
          finding.includes('controller decision contract near-miss'),
        ),
      ).toMatch(recovery ? /runtime, recover$/ : /deliver, runtime$/);
      expect(findings).not.toContainEqual(
        expect.stringContaining('declares no needsBossReply result'),
      );
    },
  );

  it('scopes controller near-miss suppression to the malformed state', () => {
    const config = controllerConfig();
    const decision = config.states!.decide as {
      invoke: { input: () => Record<string, unknown> };
    };
    const input = decision.invoke.input();
    const result = { ...(input.result as Record<string, string>) };
    delete result.runtime;
    decision.invoke.input = () => ({ ...input, result });
    config.states!.ordinaryMissing = {
      invoke: {
        src: 'captain',
        input: () => ({
          stateId: 'ordinaryMissing',
          sourceItem: '',
          prompt: 'Perform ordinary work.',
          result: { done: 'The work is complete.' },
        }),
      },
    };
    config.states!.ordinaryMalformed = {
      invoke: {
        src: 'captain',
        input: () => ({
          stateId: 'ordinaryMalformed',
          sourceItem: '',
          prompt: 'Perform ordinary work.',
          result: {
            done: 'The work is complete.',
            needsBossReply: 'Ask Boss without the adjudicator contract.',
          },
        }),
      },
    };

    const findings = checkGearsFsmConformance(controllerGears, config, {
      concurrentRoleSets: [],
    });
    expect(findings).toContain(
      'FSM state ordinaryMissing declares no needsBossReply result',
    );
    expect(findings).toContainEqual(
      expect.stringContaining(
        'FSM state ordinaryMalformed: needsBossReply description lacks',
      ),
    );
    expect(findings).not.toContain(
      'FSM state decide declares no needsBossReply result',
    );
  });

  it('requires the schema-3 concurrent-role export even when no group is declared', () => {
    expect(checkGearsFsmConformance(schema3Gears, schema3Config())).toContain(
      'schema-3 FSM exports no valid concurrentRoleSets array',
    );

    const sequentialRoles = schema3Gears.replaceAll(
      'Parallel group: independent-review\n',
      '',
    );
    expect(
      checkGearsFsmConformance(sequentialRoles, schema3Config()),
    ).toContain('schema-3 FSM exports no valid concurrentRoleSets array');
    expect(
      checkGearsFsmConformance(sequentialRoles, schema3Config(), {
        concurrentRoleSets: [],
      }),
    ).toEqual([]);
  });

  const terminalKindOptions = { concurrentRoleSets: [['coder', 'reviewer']] };
  const schema3TerminalConfig = (
    kinds: Record<string, unknown>,
  ): MachineConfigLike => {
    const config = schema3Config();
    // A second root final, so a partly declared artifact is observable.
    config.states!.abandoned = {
      ...schema3Identity('abandoned'),
      type: 'final',
    };
    for (const [stateId, terminal] of Object.entries(kinds)) {
      const meta = (
        config.states![stateId] as {
          meta: { playbook: Record<string, unknown> };
        }
      ).meta.playbook;
      meta.terminal = terminal;
    }
    return config;
  };

  it('accepts declared terminal kinds on schema-3 root finals (verification-1, verification-11)', () => {
    // A bundle retained from before the kind was compiled declares none.
    expect(
      checkGearsFsmConformance(
        schema3Gears,
        schema3TerminalConfig({}),
        terminalKindOptions,
      ),
    ).toEqual([]);
    // Every root final declares a valid kind; the parallel regions' own finals
    // stage the join and publish none.
    expect(
      checkGearsFsmConformance(
        schema3Gears,
        schema3TerminalConfig({ done: 'success', abandoned: 'failure' }),
        terminalKindOptions,
      ),
    ).toEqual([]);
  });

  it('rejects a missing or invalid schema-3 terminal kind (verification-1, verification-11)', () => {
    expect(
      checkGearsFsmConformance(
        schema3Gears,
        schema3TerminalConfig({ done: 'success' }),
        terminalKindOptions,
      ).join('\n'),
    ).toMatch(
      /FSM final state abandoned: state\.meta\.playbook\.terminal is missing while other final states declare it/,
    );

    expect(
      checkGearsFsmConformance(
        schema3Gears,
        schema3TerminalConfig({ done: 'parked', abandoned: 'failure' }),
        terminalKindOptions,
      ).join('\n'),
    ).toMatch(
      /FSM final state done: state\.meta\.playbook\.terminal "parked" is neither "success" nor "failure"/,
    );
  });

  it('exempts a historical schema-1 artifact from the terminal kind (verification-1, verification-11)', () => {
    const historical = `# Historical fixture\n\nPlayers:\n\n- Writer\n\n${gears}`;
    const config = conformantConfig();
    config.states!.done = {
      type: 'final',
      meta: { playbook: { stateId: 'done', terminal: 'success' } },
    };
    config.states!.abandoned = { type: 'final' };
    expect(checkGearsFsmConformance(historical, config)).toEqual([]);
  });

  it('accepts a script item realized by a matching script state (verification-15, verification-17)', () => {
    expect(checkGearsFsmConformance(scriptGears, scriptConfig())).toEqual([]);
  });

  it('reports a drifted script command (verification-17)', () => {
    expect(
      checkGearsFsmConformance(
        scriptGears,
        scriptConfig({ command: 'git init' }),
      ).join('\n'),
    ).toMatch(/FSM script command is not the GEARS blockquote verbatim/);
  });

  it('reports reordered script guards and a needsBossReply on a script state (verification-17)', () => {
    expect(
      checkGearsFsmConformance(
        scriptGears,
        scriptConfig({
          result: {
            failed: 'The command exited with a nonzero status.',
            ok: 'The command exited with status zero.',
          },
        }),
      ).join('\n'),
    ).toMatch(/FSM script result contract .* is not GEARS Results/);
    expect(
      checkGearsFsmConformance(
        scriptGears,
        scriptConfig({
          result: {
            ok: 'The command exited with status zero.',
            failed: 'The command exited with a nonzero status.',
            needsBossReply: NEEDS_BOSS_REPLY_TEXT,
          },
        }),
      ).join('\n'),
    ).toMatch(/script/);
  });

  it('reports a script item realized by a captain state (verification-17)', () => {
    expect(
      checkGearsFsmConformance(
        scriptGears,
        scriptConfig({ src: 'captain' }),
      ).join('\n'),
    ).toMatch(/is not GEARS actor "script"|maps to no FSM script state/);
  });

  it('matches explicit ordered domain results apart from needsBossReply', () => {
    expect(checkGearsFsmConformance(resultGears, resultConfig())).toEqual([]);
  });

  it.each([
    [
      'missing',
      {
        question: 'Captain needs one material routing answer from Boss.',
      },
    ],
    [
      'extra',
      {
        question: 'Captain needs one material routing answer from Boss.',
        delegation: 'Captain selected a playbook and supplied its call input.',
        direct: 'Captain handled the routed work.',
      },
    ],
    [
      'reordered',
      {
        delegation: 'Captain selected a playbook and supplied its call input.',
        question: 'Captain needs one material routing answer from Boss.',
      },
    ],
    [
      'description-drifted',
      {
        question: 'Captain asked something.',
        delegation: 'Captain selected a playbook and supplied its call input.',
      },
    ],
  ])('rejects a %s FSM domain result contract', (_label, result) => {
    expect(
      checkGearsFsmConformance(resultGears, resultConfig(result)).join('\n'),
    ).toMatch(/FSM domain result contract .* is not GEARS Results/);
  });

  it.each([
    [
      'malformed',
      resultGears.replace(
        '- `question`: Captain needs one material routing answer from Boss.',
        '- question: Captain needs one material routing answer from Boss.',
      ),
      /malformed Results entry/,
    ],
    [
      'empty',
      resultGears.replace(
        '- `question`: Captain needs one material routing answer from Boss.\n- `delegation`: Captain selected a playbook and supplied its call input.',
        '',
      ),
      /Results block declares no valid entries/,
    ],
    [
      'duplicate',
      `${resultGears}- \`question\`: Duplicate.\n`,
      /duplicate Results guard question/,
    ],
    [
      'framework-owned',
      `${resultGears}- \`needsBossReply\`: Source tries to own it.\n`,
      /needsBossReply is compiler-owned/,
    ],
    [
      'misplaced',
      resultGears.replace('\nResults:\n', '\nIntervening prose.\n\nResults:\n'),
      /Results block shall immediately follow the acting blockquote/,
    ],
    [
      'near-miss label',
      resultGears.replace('\nResults:\n', '\nResults :\n'),
      /malformed Results label/,
    ],
  ])('reports %s source result metadata', (_label, source, finding) => {
    expect(checkGearsFsmConformance(source, resultConfig()).join('\n')).toMatch(
      finding,
    );
  });

  it.each([
    [
      'a full-width-colon label',
      resultGears.replace('\nResults:\n', '\nResults：\n'),
      'malformed Results label "Results："; write the label as `Results:`',
    ],
    [
      'a non-identifier guard name',
      resultGears.replace('- `question`: ', '- `问题`: '),
      'malformed Results entry "- `问题`: Captain needs one material routing answer from Boss."; write each entry as - `<guardName>`: <description>, its guard name an ASCII identifier followed by an ASCII colon',
    ],
    [
      'a full-width colon after the guard',
      resultGears.replace('- `question`: ', '- `question`：'),
      'malformed Results entry "- `question`：Captain needs one material routing answer from Boss."; write each entry as - `<guardName>`: <description>, its guard name an ASCII identifier followed by an ASCII colon',
    ],
  ])(
    'names the canonical Results form to write for %s (DR-057)',
    (_label, source, finding) => {
      expect(source).not.toBe(resultGears);
      expect(checkGearsFsmConformance(source, resultConfig())).toContain(
        `GEARS item ROUTE-1: ${finding}`,
      );
    },
  );

  it('rejects Results metadata on a nested-playbook call item', () => {
    const source = `${dynamicGears}\nResults:\n- \`done\`: Child finished.\n`;
    expect(
      checkGearsFsmConformance(source, dynamicConfig()).join('\n'),
    ).toMatch(/nested-playbook call item shall not declare Results metadata/);
  });

  it('accepts new player actors and legacy captain-with-player actors', () => {
    const config = conformantConfig();
    const delegated = captain(
      'Writer',
      'GREETER-1',
      'Draft a short hello message for <audience>.',
    );
    config.states!.draft = {
      invoke: { ...delegated.invoke, src: 'player' },
    };

    expect(checkGearsFsmConformance(gears, config)).toEqual([]);
  });

  it('detects explicit direct and delegated actor-kind mismatches', () => {
    const directAsLegacyPlayer = directConfig();
    directAsLegacyPlayer.states!.answer = {
      invoke: {
        src: 'captain',
        input: () => ({
          stateId: 'answer',
          sourceItem: 'DIRECT-1',
          player: 'Captain',
          prompt: 'Answer <question> concisely.',
          result: { needsBossReply: NEEDS_BOSS_REPLY_TEXT },
        }),
      },
    };
    // The published shape is intentionally non-authoritative during migration.
    expect(checkGearsFsmConformance(directGears, directAsLegacyPlayer)).toEqual(
      [],
    );

    const directAsPlayer = directConfig();
    directAsPlayer.states!.answer = {
      invoke: {
        src: 'player',
        input: () => ({
          stateId: 'answer',
          sourceItem: 'DIRECT-1',
          player: 'Captain',
          prompt: 'Answer <question> concisely.',
          result: { needsBossReply: NEEDS_BOSS_REPLY_TEXT },
        }),
      },
    };
    expect(
      checkGearsFsmConformance(directGears, directAsPlayer).join('\n'),
    ).toMatch(/FSM actor "player" is not GEARS actor "captain"/);

    const delegatedAsDirect = conformantConfig();
    delegatedAsDirect.states!.draft = {
      invoke: {
        src: 'captain',
        input: () => ({
          stateId: 'draft',
          sourceItem: 'GREETER-1',
          prompt: 'Draft a short hello message for <audience>.',
          result: { needsBossReply: NEEDS_BOSS_REPLY_TEXT },
        }),
      },
    };
    expect(
      checkGearsFsmConformance(gears, delegatedAsDirect).join('\n'),
    ).toMatch(/FSM actor "captain" is not GEARS actor "player"/);
  });

  it('requires a player only for delegated work', () => {
    const config = conformantConfig();
    config.states!.draft = {
      invoke: {
        src: 'player',
        input: () => ({
          stateId: 'draft',
          sourceItem: 'GREETER-1',
          prompt: 'Draft a short hello message for <audience>.',
          result: { needsBossReply: NEEDS_BOSS_REPLY_TEXT },
        }),
      },
    };

    expect(checkGearsFsmConformance(gears, config).join('\n')).toMatch(
      /invoke\.input\.player is not a string/,
    );
    expect(checkGearsFsmConformance(directGears, directConfig())).toEqual([]);
  });

  it('maps nested parallel captain work and a playbook actor', () => {
    expect(
      checkGearsFsmConformance(structuredGears, structuredConfig()),
    ).toEqual([]);
  });

  it('matches a dynamic GEARS call through metadata and sentinel wiring', () => {
    expect(checkGearsFsmConformance(dynamicGears, dynamicConfig())).toEqual([]);
  });

  it('rejects drifted dynamic-call metadata without inspecting source', () => {
    const config = dynamicConfig();
    config.states!.callNext.invoke = {
      src: 'playbook',
      input: ({ context }) => ({
        stateId: 'callNext',
        sourceItem: 'CAPTAIN-2',
        playbookId: context.otherPlaybookId,
        text: context.otherInput,
        playbookIdContext: 'otherPlaybookId',
        textContext: 'otherInput',
      }),
    };

    const findings = checkGearsFsmConformance(dynamicGears, config).join('\n');
    expect(findings).toMatch(
      /FSM playbookIdContext "otherPlaybookId" is not GEARS context "nextPlaybookId"/,
    );
    expect(findings).toMatch(
      /FSM textContext "otherInput" is not GEARS context "nextPlaybookInput"/,
    );
  });

  it('rejects dynamic runtime values not wired from the named fields', () => {
    const config = dynamicConfig();
    config.states!.callNext.invoke = {
      src: 'playbook',
      input: () => ({
        stateId: 'callNext',
        sourceItem: 'CAPTAIN-2',
        playbookId: 'hard-coded',
        text: 'hard-coded',
        playbookIdContext: 'nextPlaybookId',
        textContext: 'nextPlaybookInput',
      }),
    };

    const findings = checkGearsFsmConformance(dynamicGears, config).join('\n');
    expect(findings).toMatch(
      /invoke\.input\.playbookId is not wired from context\.nextPlaybookId/,
    );
    expect(findings).toMatch(
      /invoke\.input\.text is not wired from context\.nextPlaybookInput/,
    );
  });

  it('detects a drifted nested-playbook target and child-input body', () => {
    const config = structuredConfig();
    config.states!.reviewCall.invoke = {
      src: 'playbook',
      input: () => ({
        stateId: 'reviewCall',
        sourceItem: 'FLOW-3',
        playbookId: 'security-review',
        text: 'Review something else.',
      }),
    };

    const findings = checkGearsFsmConformance(structuredGears, config).join(
      '\n',
    );
    expect(findings).toMatch(/FSM playbook "security-review"/);
    expect(findings).toMatch(
      /FSM playbook text could not prove the complete expanded GEARS child-input composition/,
    );
  });

  it('rejects invocation state ids that disagree with public stable state ids', () => {
    const config = conformantConfig();
    config.states!.draft = {
      id: 'actualDraft',
      meta: { playbook: { stateId: 'publicDraft' } },
      invoke: {
        src: 'captain',
        input: () => ({
          stateId: 'wrongDraft',
          sourceItem: 'GREETER-1',
          player: 'Writer',
          prompt: 'Draft a short hello message for <audience>.',
          result: { needsBossReply: NEEDS_BOSS_REPLY_TEXT },
        }),
      },
    };
    config.states!.childCall = {
      id: 'actualChildCall',
      invoke: {
        src: 'playbook',
        input: () => ({
          stateId: 'wrongChildCall',
          playbookId: 'code-review',
          text: 'Review these changes:\n<changes>',
        }),
      },
    };

    const combinedGears = `${gears}\n### GREETER-3\n\nCaptain shall call playbook \`code-review\`:\n> Review these changes:\n> <changes>\n`;
    const findings = checkGearsFsmConformance(combinedGears, config).join('\n');
    expect(findings).toMatch(
      /stateId "wrongDraft" does not match state\.id "actualDraft"/,
    );
    expect(findings).toMatch(
      /stateId "wrongDraft" does not match state\.meta\.playbook\.stateId "publicDraft"/,
    );
    expect(findings).toMatch(
      /stateId "wrongChildCall" does not match state\.id "actualChildCall"/,
    );
  });

  it('validates and pins every structured state public identity', () => {
    const config = structuredConfig();
    const pinned = pinIntrospection(config);
    config.states!.ready.meta = undefined;
    config.states!.proposalRound.states!.host.states!.working.meta = {
      playbook: { stateId: 'driftedHost' },
    };

    const findings = checkGearsFsmConformance(structuredGears, config).join(
      '\n',
    );
    expect(findings).toMatch(
      /structured state ready: state\.meta\.playbook\.stateId is not a non-empty string/,
    );
    expect(findings).toMatch(
      /structured state proposalRound\.host\.working: state\.meta\.playbook\.stateId "driftedHost" does not match state\.id "askHost"/,
    );
    expect(pinIntrospection(config)).not.toEqual(pinned);
  });

  it('rejects actor work declared on a compound state instead of a leaf', () => {
    const config = conformantConfig();
    config.states!.compoundWork = {
      invoke: {
        src: 'captain',
        input: () => ({
          sourceItem: 'GREETER-1',
          player: 'Writer',
          prompt: 'Draft a short hello message for <audience>.',
          result: { needsBossReply: NEEDS_BOSS_REPLY_TEXT },
        }),
      },
      states: { child: {} },
    };

    expect(checkGearsFsmConformance(gears, config).join('\n')).toMatch(
      /captain invocation is declared on a compound state instead of a leaf/,
    );
  });

  it('rejects one playbook actor reused by identical GEARS call items', () => {
    const duplicateCalls = `${structuredGears}\n### FLOW-4\n\nCaptain shall call playbook \`code-review\`:\n> Review these changes:\n> <changes>\n`;
    const findings = checkGearsFsmConformance(
      duplicateCalls,
      structuredConfig(),
    ).join('\n');
    expect(findings).toMatch(/GEARS item FLOW-4 maps to no FSM playbook state/);
  });

  it('pairs equal duplicate playbook calls deterministically by cardinality', () => {
    const duplicateCalls = `${structuredGears}\n### FLOW-4\n\nCaptain shall call playbook \`code-review\`:\n> Review these changes:\n> <changes>\n`;
    const config = structuredConfig();
    config.states!.secondReviewCall = {
      ...stateIdentity('secondReviewCall'),
      tags: 'playbook.suspended',
      invoke: {
        src: 'playbook',
        input: () => ({
          stateId: 'secondReviewCall',
          playbookId: 'code-review',
          text: 'Review these changes:\n<changes>',
        }),
        onDone: { target: '#done' },
        onError: { target: '#failed' },
      },
    };

    expect(checkGearsFsmConformance(duplicateCalls, config)).toEqual([]);
  });

  it('detects a mis-bound player', () => {
    const config = conformantConfig();
    config.states!.draft = captain(
      'Reviewer',
      'GREETER-1',
      'Draft a short hello message for <audience>.',
    );
    expect(checkGearsFsmConformance(gears, config).join('\n')).toMatch(
      /GREETER-1: FSM player/,
    );
  });

  it('detects a drifted prompt body', () => {
    const config = conformantConfig();
    config.states!.draft = captain('Writer', 'GREETER-1', 'Draft a hello.');
    expect(checkGearsFsmConformance(gears, config).join('\n')).toMatch(
      /GREETER-1: FSM prompt is not the GEARS prompt verbatim/,
    );
  });

  it('detects a dropped state', () => {
    const config = conformantConfig();
    delete config.states!.review;
    expect(checkGearsFsmConformance(gears, config)).toContain(
      'GEARS item GREETER-2 maps to no FSM state',
    );
  });

  it('detects a state referencing an unknown GEARS item', () => {
    const config = conformantConfig();
    config.states!.stray = captain('Writer', 'GREETER-9', 'x');
    expect(checkGearsFsmConformance(gears, config)).toContain(
      'FSM state stray references unknown GEARS item GREETER-9',
    );
  });

  it('detects a GEARS item mapped to more than one state (not exactly one)', () => {
    const config = conformantConfig();
    // A second, conformant-looking state also claims GREETER-1.
    config.states!.draftDup = captain(
      'Writer',
      'GREETER-1',
      'Draft a short hello message for <audience>.',
    );
    expect(checkGearsFsmConformance(gears, config).join('\n')).toMatch(
      /GEARS item GREETER-1 maps to 2 FSM states/,
    );
  });

  it('reports malformed explicit captain bindings instead of omitting them', () => {
    const config = conformantConfig();
    config.states!.missingSource = {
      invoke: {
        src: 'captain',
        input: () => ({
          player: 'Writer',
          prompt: 'Hidden work.',
          result: { needsBossReply: NEEDS_BOSS_REPLY_TEXT },
        }),
      },
    };
    config.states!.throwing = {
      invoke: {
        src: 'captain',
        input: () => {
          throw new Error('cannot inspect');
        },
      },
    };

    const findings = checkGearsFsmConformance(gears, config).join('\n');
    expect(findings).toMatch(
      /FSM state missingSource: invoke\.input\.sourceItem is not a non-empty string/,
    );
    expect(findings).toMatch(
      /FSM state throwing: invoke\.input threw during introspection: cannot inspect/,
    );
  });

  it('detects a state with no needsBossReply result (verification-3)', () => {
    const config = conformantConfig();
    const state = config.states!.draft as {
      invoke: { input: () => Record<string, unknown> };
    };
    const input = state.invoke.input();
    state.invoke.input = () => ({
      ...input,
      result: { done: 'The player finished.' },
    });
    expect(checkGearsFsmConformance(gears, config)).toContain(
      'FSM state draft declares no needsBossReply result',
    );
  });

  it('detects a needsBossReply description missing the question contract (verification-3)', () => {
    const config = conformantConfig();
    config.states!.draft = captain(
      'Writer',
      'GREETER-1',
      'Draft a short hello message for <audience>.',
      { needsBossReply: 'The player asked something.' },
    );
    expect(checkGearsFsmConformance(gears, config).join('\n')).toMatch(
      /draft: needsBossReply description lacks/,
    );
  });
});

const referenceDir = fileURLToPath(
  new URL(
    '../node_modules/@sublang/playbook/reference/sdlc/code.playbook/',
    import.meta.url,
  ),
);
const referenceFsm = async (): Promise<unknown> =>
  import(join(referenceDir, 'code.fsm.js'));

// The checkers must hold for the real, human-reviewed reference artifacts that
// model DR-009's verification contract and exercise the generator against the
// reference artifacts. The installed @sublang/playbook ships them.
describe('conformance against the reference artifacts', () => {
  it('accepts the composed CODE text and its schema declarations', async () => {
    const referenceGears = readFileSync(
      join(referenceDir, 'code.gears.md'),
      'utf8',
    );
    // The package-form schema-3 reference has declarative items beside two
    // delegated Coder phases followed by one review over all phase commits.
    const items = parseGearsItems(referenceGears);
    const actions = items.filter(
      (item) =>
        item.actor !== undefined ||
        item.playbookId !== undefined ||
        item.playbookIdContext !== undefined,
    );
    expect(actions.map((item) => item.id)).toEqual([
      'code-1',
      'code-2',
      'code-3',
    ]);
    expect(items.length).toBeGreaterThan(actions.length);
    expect(inspectGearsRoleContract(referenceGears)).toMatchObject({
      generation: 'schema-3',
      roleIds: ['coder'],
      concurrentRoleSets: [],
      findings: [],
    });
    const fsm = await referenceFsm();
    // The retained machine exports the required empty concurrency declaration;
    // reached-input proof checks its composed nested-call inputs.
    expect(findConcurrentRoleSets(fsm)).toEqual([]);
    expect(
      await checkGearsFsmConformanceAsync(referenceGears, fsm, {
        artifactSchema: 3,
        concurrentRoleSets: findConcurrentRoleSets(fsm),
        sourceText: readFileSync(join(referenceDir, 'code.fsm.ts'), 'utf8'),
      }),
    ).toEqual([]);
  });
});

describe('normalizeArms', () => {
  it('normalizes string, object, array, and absent declarations', () => {
    expect(normalizeArms(undefined)).toEqual([]);
    expect(normalizeArms('#failed')).toEqual([
      { index: 0, target: 'failed', guarded: false },
    ]);
    expect(
      normalizeArms([
        { target: '#done', guard: () => true },
        { target: 'ready' },
        { actions: 'remember' },
      ]),
    ).toEqual([
      { index: 0, target: 'done', guarded: true },
      { index: 1, target: 'ready', guarded: false },
      { index: 2, target: null, guarded: false },
    ]);
  });
});

// A machine fixture with transitions, root events, and a quiescent surface, in
// the `gears2fsm` shape the introspection pins (verification-4).
const introspectableConfig = (): MachineConfigLike => ({
  initial: 'ready',
  states: {
    ready: { on: { START: { target: 'draft' } } },
    draft: {
      ...captain('Writer', 'GREETER-1', 'Draft a short hello message.'),
      invoke: {
        ...captain('Writer', 'GREETER-1', 'Draft a short hello message.')
          .invoke,
        onDone: [
          { target: '#review', guard: () => true },
          { target: '#awaitBossReply', guard: () => true },
        ],
        onError: { target: '#failed' },
      },
    },
    review: {
      ...captain('Reviewer', 'GREETER-2', 'Check it.'),
      invoke: {
        ...captain('Reviewer', 'GREETER-2', 'Check it.').invoke,
        onDone: [{ target: '#done', guard: () => true }],
        onError: { target: '#failed' },
      },
    },
    awaitBossReply: {
      on: { BOSS_REPLY: [{ target: '#draft', guard: () => true }] },
    },
    failed: { on: { START: { target: 'draft' } } },
    done: { type: 'final' },
  },
  on: {
    BOSS_INTERRUPT: [
      { target: '#draft', guard: () => true },
      { target: '#review', guard: () => true },
    ],
  },
});

describe('pinIntrospection (verification-4)', () => {
  it('pins both initial-transition forms and detects root and nested target drift', () => {
    const config = (
      objectInitial: boolean,
      nestedTarget = 'first',
      rootTarget = 'group',
    ) => ({
      initial: objectInitial ? { target: rootTarget } : rootTarget,
      states: {
        group: {
          initial: objectInitial ? { target: nestedTarget } : nestedTarget,
          states: { first: {}, second: {} },
        },
        done: { type: 'final' as const },
      },
    });
    const machine = createMachine(config(true));
    const actor = createActor(machine).start();
    try {
      expect(actor.getSnapshot().value).toEqual({ group: 'first' });
      const pins = pinIntrospection(machine.config);
      expect(pins.initial).toBe('group');
      expect(
        pins.structured?.states.find((state) => state.path === 'group')
          ?.initial,
      ).toBe('first');
      expect(pins).toEqual(pinIntrospection(config(false)));
      expect(pins).not.toEqual(pinIntrospection(config(true, 'second')));
      expect(pins).not.toEqual(pinIntrospection(config(true, 'first', 'done')));
    } finally {
      actor.stop();
    }
  });

  it('pins captain bindings, transition arms, event surfaces, and the jumpable set', () => {
    const pins = pinIntrospection(introspectableConfig());
    expect(pins.initial).toBe('ready');
    expect(pins.captain.map((state) => state.state)).toEqual([
      'draft',
      'review',
    ]);
    expect(pins.captain[0]).toMatchObject({
      sourceItem: 'GREETER-1',
      player: 'Writer',
      resultKeys: ['done', 'needsBossReply'],
      onDone: [
        { index: 0, target: 'review', guarded: true },
        { index: 1, target: 'awaitBossReply', guarded: true },
      ],
      onError: [{ index: 0, target: 'failed', guarded: false }],
    });
    expect(pins.quiescent.map((state) => state.state)).toEqual([
      'ready',
      'awaitBossReply',
      'failed',
      'done',
    ]);
    expect(pins.quiescent[3].final).toBe(true);
    expect(Object.keys(pins.rootOn)).toEqual(['BOSS_INTERRUPT']);
    expect(pins.interruptTargets).toEqual(['draft', 'review']);
    expect(Object.keys(pins)).toEqual([
      'initial',
      'captain',
      'quiescent',
      'rootOn',
      'interruptTargets',
    ]);
  });

  it('adds recursive topology and playbook bindings only for a structured machine', () => {
    const pins = pinIntrospection(structuredConfig());
    expect(pins.captain.map(({ state, path }) => ({ state, path }))).toEqual([
      { state: 'askHost', path: 'proposalRound.host.working' },
      {
        state: 'askParticipant',
        path: 'proposalRound.participant.working',
      },
    ]);
    expect(pins.playbook).toEqual([
      {
        state: 'reviewCall',
        playbookId: 'code-review',
        onDone: [{ index: 0, target: 'done', guarded: false }],
        onError: [{ index: 0, target: 'failed', guarded: false }],
        on: {},
      },
    ]);
    expect(
      pins.structured?.states.find(({ path }) => path === 'proposalRound'),
    ).toMatchObject({
      type: 'parallel',
      children: ['host', 'participant'],
      onDone: [{ index: 0, target: 'reviewCall', guarded: false }],
    });
    expect(
      pins.structured?.states.find(({ path }) => path === 'reviewCall'),
    ).toMatchObject({
      tags: ['playbook.suspended'],
      invokes: ['observer', 'playbook'],
    });
  });

  it('pins the reference machine: two delegated Coder phases and one review', async () => {
    const pins = pinIntrospection(findMachineConfig(await referenceFsm()));
    expect(pins.initial).toBe('ready');
    // Declaration order in the reference is not item order; coverage is a set.
    expect(pins.captain.map((state) => state.sourceItem).sort()).toEqual([
      'CODE-1',
      'CODE-2',
    ]);
    expect(pins.captain.map((state) => state.state)).toEqual([
      'firstPhase',
      'irTaskPhase',
    ]);
    // Schema-3 delegation binds the canonical local role, never a player.
    for (const state of pins.captain) {
      expect(state).toMatchObject({ actor: 'player', role: 'coder' });
      expect(state.player).toBe('');
    }
    expect(
      pins.playbook?.map(({ state, playbookId, sourceItem }) => ({
        state,
        playbookId,
        sourceItem,
      })),
    ).toEqual([
      {
        state: 'reviewIntent',
        playbookId: 'review',
        sourceItem: 'CODE-3',
      },
    ]);
    // Both delegated phases expose guarded root interrupt targets.
    expect(pins.rootOn).toEqual({
      BOSS_INTERRUPT: [
        { index: 0, target: 'firstPhase', guarded: true },
        { index: 1, target: 'irTaskPhase', guarded: true },
      ],
    });
    expect(pins.interruptTargets).toEqual(['firstPhase', 'irTaskPhase']);
    expect(pins.quiescent.map((state) => state.state)).toEqual([
      'ready',
      'awaitBossReply',
      'failed',
      'reviewFailed',
      'done',
    ]);
    expect(
      pins.quiescent.filter(({ final }) => final).map(({ state }) => state),
    ).toEqual(['reviewFailed', 'done']);
    // Every acting state declares Boss-reply suspension and error wiring.
    for (const state of pins.captain) {
      expect(state.resultKeys).toContain('needsBossReply');
      expect(state.onError.length).toBeGreaterThan(0);
    }
  });
});

describe('generateFsmIntrospectionTest / emitFsmIntrospectionTest', () => {
  it('emits a test pinning the topology derived from the artifact at build time', async () => {
    const artifactDir = await mkdtemp(join(tmpdir(), 'slc-verify-intro-'));
    try {
      await writeFile(
        join(artifactDir, 'code.fsm.ts'),
        [
          'export const machine = {',
          '  config: {',
          "    initial: 'ready',",
          '    states: {',
          "      ready: { on: { GO: { target: 'work' } } },",
          '      work: {',
          '        invoke: {',
          "          src: 'captain',",
          '          input: () => ({',
          "            player: 'Writer',",
          "            sourceItem: 'X-1',",
          "            prompt: 'p',",
          "            result: { done: 'd', needsBossReply: 'Output shall include `question: ...`' },",
          '          }),',
          "          onDone: [{ target: '#done', guard: () => true }],",
          "          onError: { target: '#failed' },",
          '        },',
          '      },',
          '      failed: {},',
          "      done: { type: 'final' },",
          '    },',
          "    on: { BOSS_INTERRUPT: [{ target: '#work', guard: () => true }] },",
          '  },',
          '};',
          '',
        ].join('\n'),
      );
      const path = await emitFsmIntrospectionTest({
        artifactDir,
        basename: 'code',
      });
      expect(path).toBe(join(artifactDir, 'code.fsm.introspect.test.ts'));
      const content = await readFile(path, 'utf8');
      expect(content).toContain(
        'import { findMachineConfig, pinIntrospection } from "@sublang/slc/verify"',
      );
      expect(content).toContain('import * as fsm from "./code.fsm.js"');
      expect(content).toContain('"sourceItem": "X-1"');
      expect(content).toContain('"interruptTargets": [\n    "work"\n  ]');
      expect(content).toContain('pinIntrospection(findMachineConfig(fsm))');
    } finally {
      await rm(artifactDir, { recursive: true, force: true });
    }
  });

  it('throws when the fsm artifact cannot be imported, so emission degrades to a diagnostic', async () => {
    const artifactDir = await mkdtemp(join(tmpdir(), 'slc-verify-intro-bad-'));
    try {
      await writeFile(join(artifactDir, 'code.fsm.ts'), 'not typescript {{{\n');
      await expect(
        emitFsmIntrospectionTest({ artifactDir, basename: 'code' }),
      ).rejects.toThrow();
    } finally {
      await rm(artifactDir, { recursive: true, force: true });
    }
  });

  it('bakes drift detection: the generated pins differ when the machine changes', () => {
    const pins = pinIntrospection(introspectableConfig());
    const drifted = introspectableConfig();
    delete drifted.states!.review;
    expect(pinIntrospection(drifted)).not.toEqual(pins);
    const generated = generateFsmIntrospectionTest({
      basename: 'greeter',
      fsmModule: './greeter.fsm.js',
      verifyModule: '@sublang/slc/verify',
      pins,
    });
    expect(generated).toContain('const PINNED =');
    expect(generated).toContain('"sourceItem": "GREETER-1"');
  });
});

// A composer following link.md's composition contract, for fixture states whose
// prompts carry the <audience> placeholder wired from context.audience.
const contractCaptain = (
  player: string,
  sourceItem: string,
  promptLines: string[],
) => ({
  invoke: {
    input: ({ context }: { context: Record<string, unknown> }) => ({
      player,
      sourceItem,
      prompt: promptLines.join('\n'),
      result: {
        done: 'The player finished.',
        needsBossReply: NEEDS_BOSS_REPLY_TEXT,
      },
      audience: context.audience,
      ...(context.pendingBossQuestion && context.bossReply
        ? {
            pendingBossQuestion: context.pendingBossQuestion,
            bossReply: context.bossReply,
          }
        : {}),
    }),
  },
});

const contractConfig = (): MachineConfigLike => ({
  states: {
    ready: {},
    draft: contractCaptain('Writer', 'GREETER-1', [
      'Draft a short hello message for <audience>.',
      'Keep it warm.',
    ]),
    done: { type: 'final' },
  },
});

const directCaptainContract = (sourceItem: string, promptLines: string[]) => ({
  invoke: {
    src: 'captain',
    input: ({ context }: { context: Record<string, unknown> }) => ({
      stateId: 'route',
      sourceItem,
      prompt: promptLines.join('\n'),
      result: {
        done: 'The Captain finished.',
        needsBossReply: NEEDS_BOSS_REPLY_TEXT,
      },
      ...(context.pendingBossQuestion && context.bossReply
        ? {
            pendingBossQuestion: context.pendingBossQuestion,
            bossReply: context.bossReply,
          }
        : {}),
    }),
  },
});

type ComposerInput = {
  prompt: string;
  audience?: string;
  pendingBossQuestion?: { question: string };
  bossReply?: string;
};

const goodCompose = (raw: unknown): string => {
  const input = raw as ComposerInput;
  const blocks: string[] = [];
  if (input.pendingBossQuestion && input.bossReply) {
    blocks.push(
      CONTINUATION_PREAMBLE,
      `Boss question:\n${input.pendingBossQuestion.question}`,
      `Boss reply:\n${input.bossReply}`,
    );
  }
  let body = input.prompt;
  if (input.audience !== undefined) {
    body = body.replaceAll('<audience>', () => input.audience!);
  }
  blocks.push(body);
  return blocks.join('\n\n');
};

const composeSchema3Prompt = (
  raw: unknown,
  promptIdentity: (roleId: string) => string,
): string => {
  const input = raw as {
    prompt: string;
    topic?: string;
    pendingBossQuestion?: { question: string };
    bossReply?: string;
  };
  const blocks: string[] = [];
  if (input.pendingBossQuestion && input.bossReply) {
    blocks.push(
      CONTINUATION_PREAMBLE,
      `Boss question:\n${input.pendingBossQuestion.question}`,
      `Boss reply:\n${input.bossReply}`,
    );
  }
  const body = input.prompt.replace(/<topic>|<coder-llm>/g, (token) =>
    token === '<topic>' ? (input.topic ?? token) : promptIdentity('coder'),
  );
  blocks.push(body);
  return blocks.join('\n\n');
};

describe('prompt contract capture (verification-5)', () => {
  it('probes context reads through a recording proxy', () => {
    const reads = probeContextReads(({ context }) => ({
      a: context.audience,
      b: context.bossReply,
    }));
    expect(reads).toEqual(['audience', 'bossReply']);
  });

  it('lists distinct placeholder tokens in order', () => {
    expect(
      placeholdersIn('Use <coder-llm> then <#> and <coder-llm> again.'),
    ).toEqual(['<coder-llm>', '<#>']);
  });

  it('captures per-state reads, wiring, and placeholders', () => {
    const rows = capturePromptContract(contractConfig());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      state: 'draft',
      sourceItem: 'GREETER-1',
      player: 'Writer',
      placeholders: ['<audience>'],
    });
    expect(rows[0].reads).toContain('audience');
    expect(rows[0].wires.audience).toEqual(['audience']);
  });

  it('captures prompt contracts from nested parallel leaves', () => {
    expect(capturePromptContract(structuredConfig())).toEqual([
      {
        state: 'askHost',
        sourceItem: 'FLOW-1',
        player: 'Host',
        reads: ['topic'],
        wires: { topic: ['topic'] },
        placeholders: ['<topic>'],
      },
      {
        state: 'askParticipant',
        sourceItem: 'FLOW-2',
        player: 'Participant',
        reads: ['topic'],
        wires: { topic: ['topic'] },
        placeholders: ['<topic>'],
      },
    ]);
  });

  it('captures canonical roles without relabelling historical players', () => {
    const rows = capturePromptContract(schema3Config());
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          state: 'coderWork',
          player: '',
          role: 'coder',
        }),
        expect.objectContaining({
          state: 'reviewerWork',
          player: '',
          role: 'reviewer',
        }),
      ]),
    );
    expect(capturePromptContract(contractConfig())[0]).not.toHaveProperty(
      'role',
    );
  });

  it('derives which placeholders the composer substitutes', () => {
    expect(deriveSubstitutions(contractConfig(), goodCompose)).toEqual({
      draft: ['<audience>'],
    });
    // A composer that never substitutes leaves the token literal.
    expect(
      deriveSubstitutions(contractConfig(), (input) =>
        String((input as ComposerInput).prompt),
      ),
    ).toEqual({ draft: [] });

    // Absence alone is not substitution: the replacement position must carry
    // the context sentinel, so deleting a token derives no substitution.
    const deleting = (input: unknown): string =>
      goodCompose(input).replaceAll('«audience»', '');
    expect(deriveSubstitutions(contractConfig(), deleting)).toEqual({
      draft: [],
    });
  });
});

describe('checkPromptComposition (verification-5)', () => {
  it('accepts a composer following the link contract', () => {
    const arities: number[] = [];
    const historicalCompose = (...args: unknown[]): string => {
      arities.push(args.length);
      return goodCompose(args[0]);
    };
    expect(
      checkPromptComposition({
        config: contractConfig(),
        compose: historicalCompose,
      }),
    ).toEqual([]);
    expect(new Set(arities)).toEqual(new Set([1]));
  });

  it('resolves schema-3 prompt identity through the canonical role', () => {
    expect(
      checkPromptComposition({
        config: schema3Config(),
        compose: composeSchema3Prompt,
        actor: 'player',
      }),
    ).toEqual([]);
    expect(
      deriveSubstitutions(schema3Config(), composeSchema3Prompt, 'player'),
    ).toMatchObject({
      coderWork: ['<topic>', '<coder-llm>'],
      reviewerWork: ['<topic>'],
    });
  });

  it('drives a keyed Boss-question machine with its empty records on an ordinary turn', () => {
    // gears2fsm's keyed form types `pendingBossQuestions` and `bossReplies` as
    // required records, so a faithful input indexes its own entry without a
    // guard; the ordinary-turn probe must hand it the initial empty records.
    const keyedInput =
      (stateId: string, role: string, sourceItem: string, prompt: string) =>
      ({ context }: { context: Record<string, unknown> }) => {
        const questions = context.pendingBossQuestions as Record<
          string,
          unknown
        >;
        const replies = context.bossReplies as Record<string, unknown>;
        const pendingBossQuestion = questions[stateId];
        const bossReply = replies[stateId];
        return {
          stateId,
          role,
          sourceItem,
          prompt,
          result: {
            done: 'The player finished.',
            needsBossReply: NEEDS_BOSS_REPLY_TEXT,
          },
          topic: context.topic,
          ...(pendingBossQuestion === undefined ? {} : { pendingBossQuestion }),
          ...(bossReply === undefined ? {} : { bossReply }),
        };
      };
    const region = (
      name: string,
      stateId: string,
      role: string,
      item: string,
    ) => ({
      ...schema3Identity(name),
      initial: 'working',
      states: {
        working: {
          ...schema3Identity(stateId, role),
          tags: 'playbook.busy',
          invoke: {
            src: 'player',
            input: keyedInput(stateId, role, item, 'Draft <topic>.'),
            onDone: { target: 'complete' },
          },
        },
        complete: { ...schema3Identity(`${stateId}Complete`), type: 'final' },
      },
    });
    const config: MachineConfigLike = {
      context: { topic: '', pendingBossQuestions: {}, bossReplies: {} },
      initial: 'proposals',
      states: {
        proposals: {
          ...schema3Identity('proposals'),
          type: 'parallel',
          onDone: { target: 'done' },
          states: {
            coderRegion: region('coderRegion', 'coderWork', 'coder', 'KEYED-1'),
            reviewerRegion: region(
              'reviewerRegion',
              'reviewerWork',
              'reviewer',
              'KEYED-2',
            ),
          },
        },
        done: { ...schema3Identity('done'), type: 'final' },
      },
    };
    expect(
      checkPromptComposition({
        config,
        compose: composeSchema3Prompt,
        actor: 'player',
      }),
    ).toEqual([]);
  });

  it('accepts the installed default composer without requiring a role-identity call', () => {
    const config: MachineConfigLike = {
      states: {
        work: {
          id: 'work',
          meta: { playbook: { stateId: 'work', role: 'coder' } },
          invoke: {
            src: 'player',
            input: ({ context }) => ({
              stateId: 'work',
              role: 'coder',
              sourceItem: 'ROLE-1',
              prompt: 'Address <name>.',
              result: {
                done: 'The player finished.',
                needsBossReply: NEEDS_BOSS_REPLY_TEXT,
              },
              name: context.name,
              ...(context.pendingBossQuestion && context.bossReply
                ? {
                    pendingBossQuestion: context.pendingBossQuestion,
                    bossReply: context.bossReply,
                  }
                : {}),
            }),
          },
        },
      },
    };
    const compose = defaultComposePlayerPrompt as unknown as (
      input: unknown,
      promptIdentity: (roleId: string) => string,
    ) => string;

    // The installed composer treats its second argument as placeholder-field
    // metadata. The verifier's callable identity lookup must therefore expose
    // no Function.name property that can capture the <name> token.
    expect(
      checkPromptComposition({ config, compose, actor: 'player' }),
    ).toEqual([]);
    expect(deriveSubstitutions(config, compose, 'player')).toEqual({
      work: ['<name>'],
    });
  });

  it('rejects a concrete player binding exposed by a schema-3 role composer', () => {
    const leaking = (
      raw: unknown,
      promptIdentity: (roleId: string) => string,
    ): string =>
      `${composeSchema3Prompt(raw, promptIdentity)}\n\nPlayer binding: configured-coder`;

    expect(
      checkPromptComposition({
        config: schema3Config(),
        compose: leaking,
        actor: 'player',
      }).join('\n'),
    ).toMatch(/exposes a concrete player binding/);
  });

  it('rejects a schema-3 prompt lookup through an undeclared role', () => {
    const compose = (
      raw: unknown,
      promptIdentity: (roleId: string) => string,
    ): string => {
      const input = raw as { prompt: string; topic?: string };
      return input.prompt.replace(/<topic>|<coder-llm>/g, (token) =>
        token === '<topic>'
          ? (input.topic ?? token)
          : promptIdentity('auditor'),
      );
    };
    expect(
      checkPromptComposition({
        config: schema3Config(),
        compose,
        actor: 'player',
      }).join('\n'),
    ).toMatch(/prompt identity lookup used undeclared role "auditor"/);
  });

  it('accepts one role’s prompt naming another declared role’s identity', () => {
    // The Coder prompt reaches the Reviewer's identity, as the maintained
    // REVIEW and DECIDE bundles do through `<reviewer-llm>`.
    const compose = (
      raw: unknown,
      promptIdentity: (roleId: string) => string,
    ): string => {
      const input = raw as {
        prompt: string;
        topic?: string;
        pendingBossQuestion?: { question: string };
        bossReply?: string;
      };
      const body = input.prompt.replace(/<topic>|<coder-llm>/g, (token) =>
        token === '<topic>'
          ? (input.topic ?? token)
          : promptIdentity('reviewer'),
      );
      return input.pendingBossQuestion && input.bossReply
        ? [
            CONTINUATION_PREAMBLE,
            `Boss question:\n${input.pendingBossQuestion.question}`,
            `Boss reply:\n${input.bossReply}`,
            body,
          ].join('\n\n')
        : body;
    };
    expect(
      checkPromptComposition({
        config: schema3Config(),
        compose,
        actor: 'player',
      }),
    ).toEqual([]);
  });

  it('drives an ordinary turn with the machine’s typed initial context', () => {
    const config: MachineConfigLike = {
      context: ({ input }: { input: { runResults?: string } }) => ({
        runResults:
          typeof input.runResults === 'string' ? input.runResults : '',
        exchanges: [] as { question: string }[],
      }),
      states: {
        work: {
          meta: { playbook: { stateId: 'work', role: 'analyst' } },
          invoke: {
            src: 'player',
            input: ({ context }) => ({
              stateId: 'work',
              role: 'analyst',
              sourceItem: 'TYPED-1',
              prompt: '> <discussion-context>\nPlan <topic>.',
              result: {
                done: 'The player finished.',
                needsBossReply: NEEDS_BOSS_REPLY_TEXT,
              },
              // Throws when the array-typed field arrives as a string.
              discussionContext: (context.exchanges as { question: string }[])
                .map((exchange) => exchange.question)
                .join('\n'),
              topic: context.topic,
              ...(context.pendingBossQuestion && context.bossReply
                ? {
                    pendingBossQuestion: context.pendingBossQuestion,
                    bossReply: context.bossReply,
                  }
                : {}),
            }),
          },
        },
      },
    };
    const compose = (raw: unknown): string => {
      const input = raw as {
        prompt: string;
        discussionContext: string;
        topic?: string;
        pendingBossQuestion?: { question: string };
        bossReply?: string;
      };
      // An empty relay drops its authored line, as the maintained DEV bundle does.
      const body = input.prompt
        .split('\n')
        .filter(
          (line) =>
            !(
              line === '> <discussion-context>' &&
              input.discussionContext.length === 0
            ),
        )
        .join('\n')
        .replace(/<discussion-context>|<topic>/g, (token) =>
          token === '<topic>'
            ? (input.topic ?? token)
            : input.discussionContext.replace(/\n/g, '\n> '),
        );
      return input.pendingBossQuestion && input.bossReply
        ? [
            CONTINUATION_PREAMBLE,
            `Boss question:\n${input.pendingBossQuestion.question}`,
            `Boss reply:\n${input.bossReply}`,
            body,
          ].join('\n\n')
        : body;
    };

    expect(
      checkPromptComposition({ config, compose, actor: 'player' }),
    ).toEqual([]);
    expect(deriveSubstitutions(config, compose, 'player')).toEqual({
      work: ['<discussion-context>', '<topic>'],
    });
  });

  it('degrades to sentinel-only synthesis when no initial context resolves', () => {
    const config: MachineConfigLike = {
      context: () => {
        throw new Error('needs a live actor');
      },
      states: {
        work: {
          meta: { playbook: { stateId: 'work', role: 'analyst' } },
          invoke: {
            src: 'player',
            input: ({ context }) => ({
              stateId: 'work',
              role: 'analyst',
              sourceItem: 'TYPED-2',
              prompt: 'Plan <topic>.',
              result: {
                done: 'The player finished.',
                needsBossReply: NEEDS_BOSS_REPLY_TEXT,
              },
              topic: context.topic,
              ...(context.pendingBossQuestion && context.bossReply
                ? {
                    pendingBossQuestion: context.pendingBossQuestion,
                    bossReply: context.bossReply,
                  }
                : {}),
            }),
          },
        },
      },
    };
    const compose = (raw: unknown): string => {
      const input = raw as {
        prompt: string;
        topic?: string;
        pendingBossQuestion?: { question: string };
        bossReply?: string;
      };
      const body = input.prompt.replaceAll(
        '<topic>',
        () => input.topic ?? '<topic>',
      );
      return input.pendingBossQuestion && input.bossReply
        ? [
            CONTINUATION_PREAMBLE,
            `Boss question:\n${input.pendingBossQuestion.question}`,
            `Boss reply:\n${input.bossReply}`,
            body,
          ].join('\n\n')
        : body;
    };

    const diagnostics: string[] = [];
    expect(
      checkPromptComposition({ config, compose, actor: 'player', diagnostics }),
    ).toEqual([]);
    expect(diagnostics.join('\n')).toMatch(/no resolvable initial context/);
  });

  it('checks controller prompt text without inventing a Boss continuation', () => {
    const config = controllerConfig();
    config.states!.report = {
      invoke: {
        src: 'captain',
        input: () => ({
          stateId: 'report',
          sourceItem: 'CONTROL-REPORT',
          prompt: 'Report the settled controller action.',
          result: { respond: 'Reply with the settled outcome.' },
        }),
      },
    };
    const compose = (raw: unknown): string =>
      (raw as { prompt: string }).prompt;
    expect(
      checkPromptComposition({
        config,
        compose,
        actor: 'captain',
      }),
    ).toEqual([]);

    const mutated = (raw: unknown): string =>
      `Mutated ${(raw as { prompt: string }).prompt}`;
    expect(
      checkPromptComposition({
        config,
        compose: mutated,
        actor: 'captain',
      }).join('\n'),
    ).toMatch(/does not preserve the body line/);

    const inventedContinuation = (raw: unknown): string =>
      `${CONTINUATION_PREAMBLE}\n\n${compose(raw)}`;
    expect(
      checkPromptComposition({
        config,
        compose: inventedContinuation,
        actor: 'captain',
      }).join('\n'),
    ).toMatch(/continuation blocks appear on an ordinary turn/);
  });

  it('rejects a state-keyed continuation mapper on a flat machine', () => {
    const config: MachineConfigLike = {
      states: {
        draft: {
          id: 'draft',
          meta: { playbook: { stateId: 'draft', role: 'coder' } },
          invoke: {
            src: 'player',
            input: ({ context }) => {
              const candidate = (
                context.pendingBossQuestions as
                  | Record<
                      string,
                      {
                        question: string;
                        questionId: string;
                        resumeStateId: string;
                      }
                    >
                  | undefined
              )?.draft;
              const pendingBossQuestion =
                candidate?.questionId === 'draft' &&
                candidate.resumeStateId === 'draft'
                  ? candidate
                  : undefined;
              const bossReply = (
                context.bossReplies as Record<string, string> | undefined
              )?.draft;
              return {
                stateId: 'draft',
                role: 'coder',
                sourceItem: 'GREETER-1',
                prompt: 'Draft a short hello message for <audience>.',
                result: {
                  done: 'The player finished.',
                  needsBossReply: NEEDS_BOSS_REPLY_TEXT,
                },
                audience: context.audience,
                ...(pendingBossQuestion && bossReply
                  ? { pendingBossQuestion, bossReply }
                  : {}),
              };
            },
          },
        },
      },
    };

    expect(
      checkPromptComposition({ config, compose: goodCompose }).join('\n'),
    ).toMatch(/does not carry pendingBossQuestion\/bossReply/);
  });

  it('recognizes a sentinel rendered as deterministic JSON', () => {
    const config: MachineConfigLike = {
      states: {
        route: {
          invoke: {
            src: 'captain',
            input: ({ context }) => ({
              stateId: 'route',
              sourceItem: 'ROUTE-1',
              prompt: 'Enabled playbooks: <enabled-playbooks>',
              result: {
                done: 'The Captain finished.',
                needsBossReply: NEEDS_BOSS_REPLY_TEXT,
              },
              enabledPlaybooks: context.enabledPlaybooks,
              ...(context.pendingBossQuestion && context.bossReply
                ? {
                    pendingBossQuestion: context.pendingBossQuestion,
                    bossReply: context.bossReply,
                  }
                : {}),
            }),
          },
        },
      },
    };
    const compose = (raw: unknown): string => {
      const input = raw as {
        prompt: string;
        enabledPlaybooks: unknown;
        pendingBossQuestion?: { question: string };
        bossReply?: string;
      };
      const body = input.prompt.replace(
        '<enabled-playbooks>',
        JSON.stringify(input.enabledPlaybooks),
      );
      return input.pendingBossQuestion && input.bossReply
        ? [
            CONTINUATION_PREAMBLE,
            `Boss question:\n${input.pendingBossQuestion.question}`,
            `Boss reply:\n${input.bossReply}`,
            body,
          ].join('\n\n')
        : body;
    };
    expect(
      checkPromptComposition({
        config,
        compose,
        actor: 'captain',
        artifactSchema: 1,
      }),
    ).toEqual([]);
    expect(deriveSubstitutions(config, compose, 'captain')).toEqual({
      route: ['<enabled-playbooks>'],
    });
  });

  it('flags a composer that mutates the body', () => {
    const compose = (raw: unknown): string =>
      goodCompose(raw).replace('Keep it warm.', 'Keep it professional.');
    expect(
      checkPromptComposition({ config: contractConfig(), compose }).join('\n'),
    ).toMatch(/does not preserve the body line "Keep it warm."/);
  });

  it('flags placeholder deletion instead of treating absence as substitution', () => {
    const compose = (raw: unknown): string =>
      goodCompose(raw).replaceAll('«audience»', '');
    expect(
      checkPromptComposition({ config: contractConfig(), compose }).join('\n'),
    ).toMatch(/does not preserve the body line/);
  });

  it('flags prefixes, suffixes, and reordered body lines', () => {
    const prefixed = (raw: unknown): string =>
      goodCompose(raw).replace(
        'Draft a short hello message',
        'MUTATED: Draft a short hello message',
      );
    expect(
      checkPromptComposition({
        config: contractConfig(),
        compose: prefixed,
      }).join('\n'),
    ).toMatch(/does not preserve the body line/);

    const suffixed = (raw: unknown): string =>
      goodCompose(raw).replace('Keep it warm.', 'Keep it warm. EXTRA');
    expect(
      checkPromptComposition({
        config: contractConfig(),
        compose: suffixed,
      }).join('\n'),
    ).toMatch(/does not preserve the body line/);

    const reordered = (raw: unknown): string =>
      goodCompose(raw).replace(
        'Draft a short hello message for «audience».\nKeep it warm.',
        'Keep it warm.\nDraft a short hello message for «audience».',
      );
    expect(
      checkPromptComposition({
        config: contractConfig(),
        compose: reordered,
      }).join('\n'),
    ).toMatch(/verbatim and in order/);
  });

  it('flags adjudicator-contract leakage into the player prompt', () => {
    const compose = (raw: unknown): string =>
      `${goodCompose(raw)}\n\nIf unsure: Output shall include \`question: ...\`.`;
    expect(
      checkPromptComposition({ config: contractConfig(), compose }).join('\n'),
    ).toMatch(/leaks into the player prompt/);
  });

  it('rejects player, role, and resume text added to a direct-Captain prompt', () => {
    const config: MachineConfigLike = {
      states: {
        route: directCaptainContract('ROUTE-1', ['Route this intent.']),
      },
    };
    const compose = (raw: unknown): string =>
      [
        goodCompose(raw),
        'Player binding: Writer',
        'Role binding: coder',
        'Resume the same player session for this task.',
      ].join('\n\n');
    const findings = checkPromptComposition({
      config,
      compose,
      actor: 'captain',
      artifactSchema: 1,
    }).join('\n');
    expect(findings).toMatch(/introduces a player binding/);
    expect(findings).toMatch(/introduces a role binding/);
    expect(findings).toMatch(/introduces a player resume instruction/);
  });

  it('allows identical player-control markers already in the Captain body', () => {
    const config: MachineConfigLike = {
      states: {
        route: directCaptainContract('ROUTE-1', [
          'Quote this header exactly: Player binding: Writer',
          'Quote this instruction exactly: Resume the same player session for this task.',
        ]),
      },
    };
    expect(
      checkPromptComposition({
        config,
        compose: goodCompose,
        actor: 'captain',
        artifactSchema: 1,
      }),
    ).toEqual([]);
  });

  it('uses schema-specific direct-Captain continuation records and one composer argument', () => {
    for (const artifactSchema of [1, 3] as const) {
      const config: MachineConfigLike = {
        states: {
          route: directCaptainContract('ROUTE-1', ['Route this intent.']),
        },
      };
      const arities: number[] = [];
      const pending: unknown[] = [];
      const compose = (...args: unknown[]): string => {
        arities.push(args.length);
        const input = args[0] as ComposerInput;
        if (input.pendingBossQuestion !== undefined) {
          pending.push(input.pendingBossQuestion);
        }
        return goodCompose(input);
      };

      expect(
        checkPromptComposition({
          config,
          compose,
          actor: 'captain',
          artifactSchema,
        }),
      ).toEqual([]);
      expect(new Set(arities)).toEqual(new Set([1]));
      expect(pending).toEqual([
        artifactSchema === 1
          ? {
              player: 'Captain',
              questionId: 'route',
              resumeStateId: 'route',
              sourceItem: 'ROUTE-1',
              question: '«question»',
            }
          : {
              asker: { kind: 'captain' },
              questionId: 'route',
              resumeStateId: 'route',
              sourceItem: 'ROUTE-1',
              question: '«question»',
            },
      ]);
    }
  });

  it('requires a grounded schema for an otherwise ambiguous direct-Captain continuation', () => {
    const config: MachineConfigLike = {
      states: {
        route: directCaptainContract('ROUTE-1', ['Route this intent.']),
      },
    };
    expect(
      checkPromptComposition({
        config,
        compose: goodCompose,
        actor: 'captain',
      }).join('\n'),
    ).toMatch(/requires artifactSchema 1 or 3/);
  });

  const currentPreamble = 'Continue the same task using Boss’s reply below.';
  const currentQuestion = 'Your previous question:';
  const currentPlayerCompose = (
    input: unknown,
    _identity: (roleId: string) => string,
    resuming?: boolean,
  ): string =>
    defaultComposePlayerPrompt(
      input as Parameters<typeof defaultComposePlayerPrompt>[0],
      {},
      resuming,
    );

  it('checks the installed player composer in absent, explicit fresh, and resumed modes', () => {
    const calls: { arity: number; resuming: unknown; text: string }[] = [];
    const compose = (
      ...args: Parameters<typeof currentPlayerCompose>
    ): string => {
      const text = currentPlayerCompose(...args);
      if ((args[0] as ComposerInput).pendingBossQuestion !== undefined) {
        calls.push({ arity: args.length, resuming: args[2], text });
      }
      return text;
    };
    expect(
      checkPromptComposition({
        config: schema3Config(),
        compose,
        actor: 'player',
      }),
    ).toEqual([]);
    for (const arity of [2, 3])
      expect(calls.some((call) => call.arity === arity)).toBe(true);
    expect(new Set(calls.map((call) => call.resuming))).toEqual(
      new Set([undefined, false, true]),
    );
    for (const call of calls) {
      expect(call.text.startsWith(`${currentPreamble}\n\n`)).toBe(true);
      expect(call.text.includes(`${currentQuestion}\n«question»`)).toBe(
        call.resuming !== true,
      );
      expect(call.text).toContain('Boss reply:\n«bossReply»');
    }
  });

  it('accepts legacy full composers that ignore the optional player resume flag', () => {
    const modes: (boolean | undefined)[] = [];
    expect(
      checkPromptComposition({
        config: schema3Config(),
        compose: (input, identity, resuming) => {
          if ((input as ComposerInput).pendingBossQuestion)
            modes.push(resuming);
          return composeSchema3Prompt(input, identity);
        },
        actor: 'player',
      }),
    ).toEqual([]);
    expect(new Set(modes)).toEqual(new Set([undefined, false, true]));
    expect(
      checkPromptComposition({
        config: contractConfig(),
        compose: goodCompose,
        artifactSchema: 1,
      }),
    ).toEqual([]);
    expect(
      checkPromptComposition({
        config: contractConfig(),
        compose: currentPlayerCompose,
        artifactSchema: 1,
      }).join('\n'),
    ).toMatch(/exact preamble/);
  });

  it('keeps the installed Captain composer full and invokes it with only the input', () => {
    const calls: { arity: number; text: string }[] = [];
    const config: MachineConfigLike = {
      states: {
        route: directCaptainContract('ROUTE-1', ['Route this intent.']),
      },
    };
    const compose = (...args: unknown[]): string => {
      const input = args[0] as Parameters<
        typeof defaultComposeCaptainPrompt
      >[0];
      const text = defaultComposeCaptainPrompt(input);
      if (input.pendingBossQuestion) calls.push({ arity: args.length, text });
      return text;
    };
    expect(
      checkPromptComposition({
        config,
        compose,
        actor: 'captain',
        artifactSchema: 3,
      }),
    ).toEqual([]);
    expect(calls).toEqual([
      {
        arity: 1,
        text: `${currentPreamble}\n\n${currentQuestion}\n«question»\n\nBoss reply:\n«bossReply»\n\nRoute this intent.`,
      },
    ]);
    expect(
      checkPromptComposition({
        config,
        compose: (input, identity) =>
          currentPlayerCompose(input, identity, true),
        actor: 'captain',
        artifactSchema: 3,
      }).join('\n'),
    ).toMatch(/lacks the "Your previous question:" block/);
  });

  it.each([undefined, false] as const)(
    'rejects a player wrapper that sends a compact prompt in fresh mode %s',
    (badMode) => {
      const compose = (
        input: unknown,
        identity: (role: string) => string,
        resuming?: boolean,
      ): string =>
        currentPlayerCompose(
          input,
          identity,
          resuming === badMode ? true : resuming,
        );
      const findings = checkPromptComposition({
        config: schema3Config(),
        compose,
        actor: 'player',
      }).join('\n');
      expect(findings).toMatch(/lacks the "Your previous question:" block/);
      expect(findings).toMatch(/exact ordered Boss question\/reply blocks/);
    },
  );

  it.each([
    [
      'question text',
      (text: string) => text.replace('«question»', 'a paraphrased question'),
    ],
    [
      'reply text',
      (text: string) => text.replace('«bossReply»', 'a paraphrased reply'),
    ],
    [
      'question label',
      (text: string) => text.replace(currentQuestion, 'Boss question:'),
    ],
    [
      'block order',
      (text: string) =>
        text.replace(
          `${currentQuestion}\n«question»\n\nBoss reply:\n«bossReply»`,
          `Boss reply:\n«bossReply»\n\n${currentQuestion}\n«question»`,
        ),
    ],
    [
      'block adjacency',
      (text: string) =>
        text.replace(
          `${currentQuestion}\n`,
          `${currentQuestion}\nextra line\n`,
        ),
    ],
    [
      'domain body',
      (text: string) =>
        text.replace('> Preserve this quoted context.', 'Altered task.'),
    ],
  ] as const)(
    'rejects current fresh continuation drift in %s',
    (_label, mutate) => {
      const compose = (
        input: unknown,
        identity: (role: string) => string,
        resuming?: boolean,
      ): string => {
        const text = currentPlayerCompose(input, identity, resuming);
        // Mutate only the continuation, retaining the ordinary substitution probe.
        return (input as ComposerInput).pendingBossQuestion &&
          resuming === false
          ? mutate(text)
          : text;
      };
      expect(
        checkPromptComposition({
          config: schema3Config(),
          compose,
          actor: 'player',
        }),
      ).not.toEqual([]);
    },
  );

  it('rejects resumed reply drift without requiring the intentionally omitted question', () => {
    const compose = (
      input: unknown,
      identity: (role: string) => string,
      resuming?: boolean,
    ): string => {
      const text = currentPlayerCompose(input, identity, resuming);
      return resuming === true
        ? text.replace('«bossReply»', 'wrong reply')
        : text;
    };
    expect(
      checkPromptComposition({
        config: schema3Config(),
        compose,
        actor: 'player',
      }).join('\n'),
    ).toMatch(/Boss reply:/);
  });

  it('rejects a resumed wrapper that moves the question after the reply', () => {
    const compose = (
      input: unknown,
      identity: (role: string) => string,
      resuming?: boolean,
    ): string => {
      const text = currentPlayerCompose(input, identity, resuming);
      return resuming === true && (input as ComposerInput).pendingBossQuestion
        ? text.replace(
            'Boss reply:\n«bossReply»\n\n',
            `Boss reply:\n«bossReply»\n\n${currentQuestion}\n«question»\n\n`,
          )
        : text;
    };
    expect(
      checkPromptComposition({
        config: schema3Config(),
        compose,
        actor: 'player',
      }).join('\n'),
    ).toMatch(/compact continuation adds the Boss question/);
  });

  it('rejects a wrapper that invents continuation blocks only on resumed ordinary turns', () => {
    const compose = (
      input: unknown,
      identity: (role: string) => string,
      resuming?: boolean,
    ): string => {
      const text = currentPlayerCompose(input, identity, resuming);
      return resuming === true && !(input as ComposerInput).pendingBossQuestion
        ? `${currentPreamble}\n\n${text}`
        : text;
    };
    expect(
      checkPromptComposition({
        config: schema3Config(),
        compose,
        actor: 'player',
      }).join('\n'),
    ).toMatch(/continuation blocks appear on an ordinary turn/);
  });

  it.each([currentPreamble, currentQuestion])(
    'rejects newly added current continuation marker %s on ordinary turns',
    (marker) => {
      const compose = (
        input: unknown,
        identity: (role: string) => string,
        resuming?: boolean,
      ): string =>
        `${marker}\n\n${currentPlayerCompose(input, identity, resuming)}`;
      const findings = checkPromptComposition({
        config: schema3Config(),
        compose,
        actor: 'player',
      });
      expect(
        findings.filter(
          (finding) =>
            finding ===
            'coderWork: continuation blocks appear on an ordinary turn',
        ),
      ).toHaveLength(1);
    },
  );

  it('flags continuation blocks on an ordinary turn', () => {
    const compose = (raw: unknown): string =>
      `${CONTINUATION_PREAMBLE}\n\n${goodCompose(raw)}`;
    expect(
      checkPromptComposition({ config: contractConfig(), compose }).join('\n'),
    ).toMatch(/continuation|preamble/);
  });

  it('flags a continuation turn missing the preamble or Q&A blocks', () => {
    const compose = (raw: unknown): string => {
      const input = raw as ComposerInput;
      return input.audience !== undefined
        ? goodCompose({
            ...input,
            pendingBossQuestion: undefined,
            bossReply: undefined,
          })
        : goodCompose(raw);
    };
    const findings = checkPromptComposition({
      config: contractConfig(),
      compose,
    }).join('\n');
    expect(findings).toMatch(/does not open with the exact preamble/);
    expect(findings).toMatch(/lacks the "Boss question:" block/);
  });

  it('flags reversed or non-adjacent continuation Q&A blocks', () => {
    const continuationBody = (input: ComposerInput): string =>
      goodCompose({
        ...input,
        pendingBossQuestion: undefined,
        bossReply: undefined,
      });
    const reversed = (raw: unknown): string => {
      const input = raw as ComposerInput;
      if (!input.pendingBossQuestion || input.bossReply === undefined) {
        return goodCompose(raw);
      }
      return [
        CONTINUATION_PREAMBLE,
        `Boss reply:\n${input.bossReply}`,
        `Boss question:\n${input.pendingBossQuestion.question}`,
        continuationBody(input),
      ].join('\n\n');
    };
    expect(
      checkPromptComposition({
        config: contractConfig(),
        compose: reversed,
      }).join('\n'),
    ).toMatch(/exact ordered Boss question\/reply blocks/);

    const nonAdjacent = (raw: unknown): string => {
      const input = raw as ComposerInput;
      if (!input.pendingBossQuestion || input.bossReply === undefined) {
        return goodCompose(raw);
      }
      return [
        CONTINUATION_PREAMBLE,
        `Boss question:\nextra text\n${input.pendingBossQuestion.question}`,
        `Boss reply:\n${input.bossReply}`,
        continuationBody(input),
      ].join('\n\n');
    };
    const findings = checkPromptComposition({
      config: contractConfig(),
      compose: nonAdjacent,
    }).join('\n');
    expect(findings).toMatch(/lacks the "Boss question:" block/);
    expect(findings).toMatch(/exact ordered Boss question\/reply blocks/);
  });

  it('does not flag body-carried marker or continuation text (self-hosting)', () => {
    // A self-hosted playbook's domain body legitimately QUOTES the adjudicator
    // contract and continuation texts — instructions about them, not leaks.
    const selfHostConfig: MachineConfigLike = {
      states: {
        work: contractCaptain('Writer', 'meta-1', [
          'Use this exact description: Output shall include `question: <text>`.',
          `Preserve the continuation preamble exactly: ${CONTINUATION_PREAMBLE}`,
          'Preserve the labels Boss question: and Boss reply: verbatim.',
        ]),
      },
    };
    expect(
      checkPromptComposition({ config: selfHostConfig, compose: goodCompose }),
    ).toEqual([]);
    // A composer that actually ADDS the marker beyond the body still flags.
    const leaky = (raw: unknown): string =>
      `${goodCompose(raw)}\n\nOutput shall include \`question: ...\`.`;
    expect(
      checkPromptComposition({ config: selfHostConfig, compose: leaky }).join(
        '\n',
      ),
    ).toMatch(/leaks into the player prompt/);
  });

  it('finds nothing on the reference fsm + linked composer', async () => {
    const fsm = await referenceFsm();
    const playbook = (await import(join(referenceDir, 'code.playbook.js'))) as {
      _internal: { composePlayerPrompt: (input: unknown) => string };
    };
    const config = findMachineConfig(fsm);
    const rows = capturePromptContract(config);
    expect(
      rows.map(({ state, sourceItem, player, role }) => ({
        state,
        sourceItem,
        player,
        role,
      })),
    ).toEqual([
      {
        state: 'firstPhase',
        sourceItem: 'CODE-1',
        player: '',
        role: 'coder',
      },
      { state: 'irTaskPhase', sourceItem: 'CODE-2', player: '', role: 'coder' },
    ]);
    expect(
      checkPromptComposition({
        config,
        compose: playbook._internal.composePlayerPrompt,
      }),
    ).toEqual([]);
    const substituted = deriveSubstitutions(
      config,
      playbook._internal.composePlayerPrompt,
    );
    // The published reference substitutes the relayed caller
    // input and run results on every phase, the IR number on the IR-task
    // phase, and the Coder model on both commits.
    expect(substituted.firstPhase).toEqual([
      '<coder-llm>',
      '<caller-input>',
      '<run-results>',
    ]);
    expect(substituted.irTaskPhase).toEqual([
      '<coder-llm>',
      '<caller-input>',
      '<ir-number>',
      '<run-results>',
    ]);
  });
});

describe('emitPromptContractTest (verification-5)', () => {
  const fsmFixture = [
    'export const machine = {',
    '  config: {',
    '    states: {',
    '      work: {',
    '        invoke: {',
    "          src: 'captain',",
    '          input: ({ context }: { context: Record<string, unknown> }) => ({',
    "            player: 'Writer',",
    "            sourceItem: 'X-1',",
    "            prompt: 'Greet <audience>.',",
    "            result: { done: 'd', needsBossReply: 'Output shall include `question: ...`' },",
    '            audience: context.audience,',
    '            ...(context.pendingBossQuestion && context.bossReply',
    '              ? { pendingBossQuestion: context.pendingBossQuestion, bossReply: context.bossReply }',
    '              : {}),',
    '          }),',
    '        },',
    '      },',
    '    },',
    '  },',
    '};',
    '',
  ].join('\n');

  const directCaptainFsmFixture = [
    'export const machine = {',
    '  config: {',
    '    states: {',
    '      route: {',
    '        invoke: {',
    "          src: 'captain',",
    '          input: ({ context }: { context: Record<string, unknown> }) => ({',
    "            stateId: 'route',",
    "            sourceItem: 'ROUTE-1',",
    "            prompt: 'Route <boss-intent>.',",
    "            result: { done: 'd', needsBossReply: 'Output shall include `question: ...`' },",
    '            bossIntent: context.bossIntent,',
    '            ...(context.pendingBossQuestion && context.bossReply',
    '              ? { pendingBossQuestion: context.pendingBossQuestion, bossReply: context.bossReply }',
    '              : {}),',
    '          }),',
    '        },',
    '      },',
    '    },',
    '  },',
    '};',
    '',
  ].join('\n');

  it('emits the FSM-only variant when no linked module sits beside', async () => {
    const artifactDir = await mkdtemp(join(tmpdir(), 'slc-verify-pc-'));
    try {
      await writeFile(join(artifactDir, 'code.fsm.ts'), fsmFixture);
      const { path, diagnostics } = await emitPromptContractTest({
        artifactDir,
        basename: 'code',
      });
      expect(path).toBe(join(artifactDir, 'code.prompt-contract.test.ts'));
      expect(diagnostics).toEqual([]);
      const content = await readFile(path, 'utf8');
      expect(content).toContain('capturePromptContract');
      expect(content).toContain('import * as fsm from "./code.fsm.js"');
      expect(content).toContain('"placeholders": [');
      expect(content).toContain('"<audience>"');
      expect(content).not.toContain('checkPromptComposition');
    } finally {
      await rm(artifactDir, { recursive: true, force: true });
    }
  });

  it('emits composition checks when the linked module exposes its composer', async () => {
    const artifactDir = await mkdtemp(join(tmpdir(), 'slc-verify-pc-link-'));
    try {
      await writeFile(join(artifactDir, 'code.fsm.ts'), fsmFixture);
      await writeFile(
        join(artifactDir, 'code.playbook.ts'),
        [
          "const CONTINUATION = '" + CONTINUATION_PREAMBLE + "';",
          'const compose = (input: any): string => {',
          '  const blocks: string[] = [];',
          '  if (input.pendingBossQuestion && input.bossReply) {',
          '    blocks.push(CONTINUATION, `Boss question:\\n${input.pendingBossQuestion.question}`, `Boss reply:\\n${input.bossReply}`);',
          '  }',
          '  let body: string = input.prompt;',
          "  if (input.audience !== undefined) body = body.replaceAll('<audience>', () => input.audience!);",
          '  blocks.push(body);',
          "  return blocks.join('\\n\\n');",
          '};',
          'export const _internal = { composePlayerPrompt: compose };',
          'export default function createPlaybookRuntime() {',
          '  return { init: async () => {}, handleBossInput: async () => {}, dispose: async () => {} };',
          '}',
          '',
        ].join('\n'),
      );
      const { path, diagnostics } = await emitPromptContractTest({
        artifactDir,
        basename: 'code',
      });
      expect(diagnostics).toEqual([]);
      const content = await readFile(path, 'utf8');
      expect(content).toContain('checkPromptComposition');
      expect(content).toContain(
        'import * as playbook from "./code.playbook.js"',
      );
      expect(content).toContain('"<audience>"');
      expect(content).toContain('const PLAYER_SUBSTITUTED =');
    } finally {
      await rm(artifactDir, { recursive: true, force: true });
    }
  });

  it('verifies a direct-Captain composer across a NodeNext .js FSM edge', async () => {
    const artifactDir = await mkdtemp(join(tmpdir(), 'slc-verify-pc-captain-'));
    try {
      await writeFile(
        join(artifactDir, 'captain.fsm.ts'),
        directCaptainFsmFixture,
      );
      const linkedPath = join(artifactDir, 'captain.playbook.ts');
      const linkedSource = [
        "import { machine } from './captain.fsm.js';",
        'void machine;',
        "const CONTINUATION = '" + CONTINUATION_PREAMBLE + "';",
        'const compose = (input: any): string => {',
        '  const blocks: string[] = [];',
        '  if (input.pendingBossQuestion && input.bossReply) {',
        '    blocks.push(CONTINUATION, `Boss question:\\n${input.pendingBossQuestion.question}`, `Boss reply:\\n${input.bossReply}`);',
        '  }',
        "  blocks.push(input.prompt.replaceAll('<boss-intent>', () => input.bossIntent));",
        "  return blocks.join('\\n\\n');",
        '};',
        'export const _internal = { composeCaptainPrompt: compose };',
        '',
      ].join('\n');
      await writeFile(linkedPath, linkedSource);

      const { path, diagnostics } = await emitPromptContractTest({
        artifactDir,
        basename: 'captain',
        verifyModule: join(repoRoot, 'dist/verify.js'),
        artifactSchema: 1,
      });

      expect(diagnostics).toEqual([]);
      expect(await readFile(linkedPath, 'utf8')).toBe(linkedSource);
      const content = await readFile(path, 'utf8');
      expect(content).toContain('_internal.composeCaptainPrompt');
      expect(content).toContain("actor: 'captain'");
      expect(content).toContain('artifactSchema: 1');
      expect(content).toContain('CAPTAIN_SUBSTITUTED');
      expect(content).toContain('"<boss-intent>"');

      const { stdout, stderr } = await execFileAsync(
        process.execPath,
        [
          join(repoRoot, 'node_modules/vitest/vitest.mjs'),
          'run',
          '--root',
          artifactDir,
          'captain.prompt-contract.test.ts',
        ],
        { cwd: artifactDir, timeout: 15_000 },
      );
      expect(`${stdout}\n${stderr}`).toMatch(/4 passed/);

      // The emission-time check executes the imported Captain composer, not
      // merely discovers its export. A body mutation must be diagnosed.
      await writeFile(
        linkedPath,
        linkedSource.replace(
          "blocks.push(input.prompt.replaceAll('<boss-intent>', () => input.bossIntent));",
          "blocks.push('mutated ' + input.prompt.replaceAll('<boss-intent>', () => input.bossIntent));",
        ),
      );
      const rerun = await emitPromptContractTest({
        artifactDir,
        basename: 'captain',
        verifyModule: join(repoRoot, 'dist/verify.js'),
        artifactSchema: 1,
      });
      expect(rerun.diagnostics.join('\n')).toMatch(
        /composeCaptainPrompt|does not preserve the body line/,
      );
    } finally {
      await rm(artifactDir, { recursive: true, force: true });
    }
  });

  it('retains schema 1 for a direct-Captain artifact with a compat-less linked factory', async () => {
    const artifactDir = await mkdtemp(
      join(tmpdir(), 'slc-verify-pc-captain-v1-'),
    );
    try {
      await writeFile(
        join(artifactDir, 'captain.fsm.ts'),
        directCaptainFsmFixture,
      );
      await writeFile(
        join(artifactDir, 'captain.playbook.ts'),
        [
          "const CONTINUATION = '" + CONTINUATION_PREAMBLE + "';",
          'const compose = (input: any): string => {',
          '  const blocks: string[] = [];',
          '  if (input.pendingBossQuestion && input.bossReply) {',
          "    if (input.pendingBossQuestion.player !== 'Captain' || 'asker' in input.pendingBossQuestion) throw new Error('wrong schema');",
          '    blocks.push(CONTINUATION, `Boss question:\\n${input.pendingBossQuestion.question}`, `Boss reply:\\n${input.bossReply}`);',
          '  }',
          "  blocks.push(input.prompt.replaceAll('<boss-intent>', () => input.bossIntent));",
          "  return blocks.join('\\n\\n');",
          '};',
          'export const _internal = { composeCaptainPrompt: compose };',
          'export default function createPlaybookRuntime() { return {}; }',
          '',
        ].join('\n'),
      );

      const { path, diagnostics } = await emitPromptContractTest({
        artifactDir,
        basename: 'captain',
      });

      expect(diagnostics).toEqual([]);
      expect(await readFile(path, 'utf8')).toContain('artifactSchema: 1');
    } finally {
      await rm(artifactDir, { recursive: true, force: true });
    }
  });

  it('infers schema 3 for a direct-Captain composer only from exact immutable factory compatibility', async () => {
    const artifactDir = await mkdtemp(
      join(tmpdir(), 'slc-verify-pc-captain-v3-'),
    );
    try {
      await writeFile(
        join(artifactDir, 'captain.fsm.ts'),
        directCaptainFsmFixture,
      );
      const linkedPath = join(artifactDir, 'captain.playbook.ts');
      const linkedSource = [
        "const CONTINUATION = '" + CONTINUATION_PREAMBLE + "';",
        'const compose = (input: any): string => {',
        '  const blocks: string[] = [];',
        '  if (input.pendingBossQuestion && input.bossReply) {',
        "    if (input.pendingBossQuestion.asker?.kind !== 'captain' || 'player' in input.pendingBossQuestion) throw new Error('wrong schema');",
        '    blocks.push(CONTINUATION, `Boss question:\\n${input.pendingBossQuestion.question}`, `Boss reply:\\n${input.bossReply}`);',
        '  }',
        "  blocks.push(input.prompt.replaceAll('<boss-intent>', () => input.bossIntent));",
        "  return blocks.join('\\n\\n');",
        '};',
        'function createPlaybookRuntime() { return {}; }',
        "Object.defineProperty(createPlaybookRuntime, 'compat', {",
        '  value: Object.freeze({ artifactSchema: 3, runtimeAbi: 1 }),',
        '  enumerable: true, writable: false, configurable: false,',
        '});',
        'export const _internal = { composeCaptainPrompt: compose };',
        'export default createPlaybookRuntime;',
        '',
      ].join('\n');
      await writeFile(linkedPath, linkedSource);

      const { path, diagnostics } = await emitPromptContractTest({
        artifactDir,
        basename: 'captain',
      });
      expect(diagnostics).toEqual([]);
      expect(await readFile(path, 'utf8')).toContain('artifactSchema: 3');

      await writeFile(
        linkedPath,
        linkedSource.replace(
          'value: Object.freeze({ artifactSchema: 3, runtimeAbi: 1 })',
          'value: { artifactSchema: 3, runtimeAbi: 1 }',
        ),
      );
      const ungrounded = await emitPromptContractTest({
        artifactDir,
        basename: 'captain',
      });
      expect(ungrounded.diagnostics.join('\n')).toMatch(
        /requires artifactSchema 1 or 3/,
      );
      const ungroundedSource = await readFile(ungrounded.path, 'utf8');
      expect(ungroundedSource).not.toContain('artifactSchema:');
      expect(ungroundedSource).toContain(
        'linked factory has an own compatibility declaration that is not exact immutable schema 3/runtime ABI 1',
      );
      expect(ungroundedSource).toContain(
        "it('uses consistent artifact-schema evidence'",
      );
    } finally {
      await rm(artifactDir, { recursive: true, force: true });
    }
  });

  it('degrades to the FSM-only variant with a diagnostic when the composer is absent', async () => {
    const artifactDir = await mkdtemp(join(tmpdir(), 'slc-verify-pc-nocomp-'));
    try {
      await writeFile(join(artifactDir, 'code.fsm.ts'), fsmFixture);
      await writeFile(
        join(artifactDir, 'code.playbook.ts'),
        'export default function createPlaybookRuntime() {\n  return { init: async () => {}, handleBossInput: async () => {}, dispose: async () => {} };\n}\n',
      );
      const { diagnostics } = await emitPromptContractTest({
        artifactDir,
        basename: 'code',
      });
      expect(diagnostics.join('\n')).toMatch(
        /no _internal\.composePlayerPrompt/,
      );
    } finally {
      await rm(artifactDir, { recursive: true, force: true });
    }
  });
});

describe('generateGearsFsmConformanceTest', () => {
  it('strictly type-checks real generated suites with empty and populated pinned evidence', async () => {
    const root = await mkdtemp(join(tmpdir(), 'slc-strict-generated-tests-'));
    try {
      await writeFile(join(root, 'package.json'), '{"type":"module"}\n');
      await symlink(
        join(repoRoot, 'node_modules'),
        join(root, 'node_modules'),
        'dir',
      );
      await emitVerifierSupport(root);
      const fixtureConfigs: Record<string, MachineConfigLike> = {
        empty: {
          initial: 'ready',
          states: {
            ready: { id: 'ready', type: 'final' },
            awaitBossReply: {
              tags: ['playbook.parked'],
              on: { BOSS_REPLY: 'ready' },
            },
          },
        },
        populated: {
          initial: 'work',
          states: {
            work: {
              invoke: {
                src: 'captain',
                input: {
                  stateId: 'work',
                  sourceItem: 'X-1',
                  prompt: 'Do the task.',
                  result: { done: 'Completed.' },
                },
              },
            },
          },
        },
      };
      const files: string[] = [];
      const finding = 'fixture schema evidence conflicts';
      for (const [basename, config] of Object.entries(fixtureConfigs)) {
        await writeFile(
          join(root, `${basename}.fsm.ts`),
          `import { createMachine } from 'xstate'; export const machine = createMachine(${JSON.stringify(config)});\n`,
        );
        await writeFile(join(root, `${basename}.gears.md`), '');
        await writeFile(
          join(root, `${basename}.playbook.ts`),
          'export const _internal = { composeCaptainPrompt: (input: unknown) => JSON.stringify(input) };\n',
        );
        const opts = {
          basename,
          fsmModule: `./${basename}.fsm.js`,
          verifyModule: './.slc-verify/verify.js',
          schemaFindings: basename === 'empty' ? [] : [finding],
        };
        const suites = {
          'gears-fsm': generateGearsFsmConformanceTest({
            ...opts,
            gearsFile: `./${basename}.gears.md`,
          }),
          'fsm.introspect': generateFsmIntrospectionTest({
            ...opts,
            pins: pinIntrospection(config),
          }),
          'prompt-contract': generatePromptContractTest({
            ...opts,
            rows: capturePromptContract(config),
            composer: {
              playbookModule: `./${basename}.playbook.js`,
              captain: basename === 'empty' ? {} : { work: [] },
            },
          }),
        };
        for (const [suffix, contents] of Object.entries(suites)) {
          const path = join(root, `${basename}.${suffix}.test.ts`);
          await writeFile(path, contents);
          files.push(path);
        }
      }
      await expect(
        execFileAsync(
          process.execPath,
          [
            join(repoRoot, 'node_modules/typescript/lib/tsc.js'),
            '--ignoreConfig',
            '--noEmit',
            '--strict',
            '--noUnusedLocals',
            '--noUnusedParameters',
            '--verbatimModuleSyntax',
            '--erasableSyntaxOnly',
            '--target',
            'ES2022',
            '--module',
            'NodeNext',
            '--moduleResolution',
            'NodeNext',
            '--types',
            'node',
            '--skipLibCheck',
            ...files,
          ],
          { cwd: root },
        ),
      ).resolves.toMatchObject({ stdout: '', stderr: '' });
      const vitest = join(repoRoot, 'node_modules/vitest/vitest.mjs');
      const config = join(root, 'vitest.config.mjs');
      await writeFile(
        config,
        "export default { test: { include: ['*.test.ts'] } };\n",
      );
      await expect(
        execFileAsync(
          process.execPath,
          [vitest, 'run', '--root', root, '--config', config, 'empty.'],
          { cwd: root },
        ),
      ).resolves.toBeDefined();
      await expect(
        execFileAsync(
          process.execPath,
          [
            vitest,
            'run',
            '--root',
            root,
            '--config',
            config,
            'populated.',
            '--testNamePattern',
            'uses consistent artifact-schema evidence',
          ],
          { cwd: root },
        ),
      ).rejects.toMatchObject({
        code: 1,
        stderr: expect.stringContaining(finding),
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 20_000);

  it('emits a test wiring the artifact fsm, gears file, and checker', () => {
    const emitted = generateGearsFsmConformanceTest({
      basename: 'code',
      fsmModule: './code.fsm.js',
      gearsFile: './code.gears.md',
      verifyModule: '@sublang/slc/verify',
      artifactSchema: 3,
    });
    expect(emitted).toContain('import * as fsm from "./code.fsm.js"');
    expect(emitted).toContain(
      'import { checkGearsFsmConformanceAsync, fsmCoverageTestTimeout } from "@sublang/slc/verify"',
    );
    expect(emitted).toContain(
      'await checkGearsFsmConformanceAsync(gears, fsm, {',
    );
    expect(emitted).toContain(
      'fsmCoverageTestTimeout(fsm, coverage, controllerCompletionContract)',
    );
    expect(emitted).toContain('artifactSchema: 3');
    expect(emitted).toContain('./code.gears.md');
    expect(emitted).toContain('SPDX-License-Identifier');
  });

  it('quotes legal basenames and module specifiers as parseable TypeScript', () => {
    const basename = "boss's flow";
    const fsmModule = `./${basename}.fsm.js`;
    const verifyModule = "@sublang/slc/verify's-fixture";
    const generated = [
      generateGearsFsmConformanceTest({
        basename,
        fsmModule,
        gearsFile: `./${basename}.gears.md`,
        verifyModule,
      }),
      generateFsmIntrospectionTest({
        basename,
        fsmModule,
        verifyModule,
        pins: pinIntrospection(introspectableConfig()),
      }),
      generatePromptContractTest({
        basename,
        fsmModule,
        verifyModule,
        rows: [],
        composer: {
          playbookModule: `./${basename}.playbook.js`,
          player: {},
        },
      }),
    ];

    for (const source of generated) {
      const result = ts.transpileModule(source, {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
        },
        reportDiagnostics: true,
      });
      expect(result.diagnostics ?? []).toEqual([]);
    }
  });

  it('bakes schema-resolution findings into generated prompt tests', () => {
    const finding = 'reviewed provenance disagrees with factory compatibility';
    const emitted = generatePromptContractTest({
      basename: 'code',
      fsmModule: './code.fsm.js',
      verifyModule: '@sublang/slc/verify',
      rows: [],
      schemaFindings: [finding],
    });
    expect(emitted).toContain(JSON.stringify(finding));
    expect(emitted).toContain("it('uses consistent artifact-schema evidence'");
    expect(emitted).toContain('expect(SCHEMA_FINDINGS).toEqual([])');
  });

  it("exports './verify' so a generated test's @sublang/slc/verify import resolves", () => {
    const pkg = JSON.parse(
      readFileSync(
        fileURLToPath(new URL('../package.json', import.meta.url)),
        'utf8',
      ),
    ) as { exports?: Record<string, { default?: string }> };
    expect(pkg.exports?.['./verify']?.default).toBe('./dist/verify.js');
  });
});

describe('emitGearsFsmConformanceTest', () => {
  it('writes the conformance test into the artifact directory (verification-2)', async () => {
    const artifactDir = await mkdtemp(join(tmpdir(), 'slc-verify-emit-'));
    try {
      const path = await emitGearsFsmConformanceTest({
        artifactDir,
        basename: 'code',
      });
      expect(path).toBe(join(artifactDir, 'code.gears-fsm.test.ts'));
      const content = await readFile(path, 'utf8');
      expect(content).toContain('from "@sublang/slc/verify"');
      // NodeNext imports the emitted TypeScript artifact through `.js`.
      expect(content).toContain('import * as fsm from "./code.fsm.js"');
      expect(content).toContain('./code.gears.md');
      expect(content).toContain(
        'await checkGearsFsmConformanceAsync(gears, fsm, {',
      );
    } finally {
      await rm(artifactDir, { recursive: true, force: true });
    }
  });
});

describe('canonical continuation input boundary', () => {
  it.each([
    ['role', 3],
    ['captain', 3],
    ['player', 1],
  ] as const)(
    'preserves %s generation continuation wiring and rejects incompatible storage',
    (actor, schema) => {
      for (const wiring of ['scalar', 'keyed', 'nested'] as const) {
        const machine = createMachine({
          context: { nested: { values: [7] }, continuation: {} },
          initial: 'work',
          states: {
            work: {
              invoke: {
                src: actor === 'captain' ? 'captain' : 'player',
                input: ({ context }: { context: Record<string, unknown> }) => {
                  expect(
                    (context.nested as { values: number[] }).values,
                  ).toEqual([7]);
                  const questions = context.pendingBossQuestions as
                    Record<string, unknown> | undefined;
                  const replies = context.bossReplies as
                    Record<string, unknown> | undefined;
                  const continued = context.continuation as {
                    pendingBossQuestion?: unknown;
                    bossReply?: unknown;
                  };
                  return {
                    stateId: 'work',
                    sourceItem: 'TASK-1',
                    ...(actor === 'role'
                      ? { role: 'agent' }
                      : actor === 'player'
                        ? { player: 'Coder' }
                        : {}),
                    prompt: 'Carry out the task.',
                    result: {
                      done: 'Done.',
                      needsBossReply: NEEDS_BOSS_REPLY_TEXT,
                    },
                    pendingBossQuestion:
                      wiring === 'scalar'
                        ? context.pendingBossQuestion
                        : wiring === 'keyed'
                          ? questions?.work
                          : continued.pendingBossQuestion,
                    bossReply:
                      wiring === 'scalar'
                        ? context.bossReply
                        : wiring === 'keyed'
                          ? replies?.work
                          : continued.bossReply,
                  };
                },
              },
            },
          },
        });
        const findings = checkFsmContinuationInputs(
          machine.config as MachineConfigLike,
          schema,
        );
        const composition = checkPromptComposition({
          config: machine.config as MachineConfigLike,
          artifactSchema: schema,
          compose:
            schema === 1 ? goodCompose : (defaultComposePlayerPrompt as never),
        });
        if (wiring === 'nested' || (schema === 3 && wiring === 'keyed')) {
          expect(findings).toEqual([
            'work: invoke.input does not carry pendingBossQuestion/bossReply for a continuation turn',
          ]);
          expect(composition).toContain(findings[0]);
        } else {
          expect(findings).toEqual([]);
          expect(composition).toEqual([]);
        }
      }
    },
  );

  it('retains the controller exemption without synthesizing a continuation', () => {
    expect(checkFsmContinuationInputs(controllerConfig(), 3)).toEqual([]);
  });
});

describe('composed literal child-input fidelity', () => {
  const template = [
    'Preserve this sentence.',
    '> Request: <request>',
    '> Again: <request>',
    '> <optional>',
    '> Evidence: <evidence>',
    'Review revision <revision> in this scope.',
    'Finish exactly.',
  ].join('\n');
  const gears = `### NESTED-1\n\nCaptain shall call playbook \`review\`:\n${template
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n')}\n`;
  const render = (context: Record<string, unknown>, fault = ''): string => {
    const values: Record<string, string> = {
      '<request>':
        typeof context.unrelatedFirst === 'string'
          ? context.unrelatedFirst
          : '',
      '<optional>':
        typeof context.unrelatedOptional === 'string'
          ? context.unrelatedOptional
          : '',
      '<evidence>':
        typeof context.unrelatedLast === 'string' ? context.unrelatedLast : '',
      '<revision>':
        typeof context.unrelatedRevision === 'string'
          ? context.unrelatedRevision
          : '',
    };
    expect(context.typed).toEqual({ nested: [7], enabled: false });
    let text = template
      .split(/(?<=\n)/)
      .filter(
        (line) => line !== '> <optional>\n' || values['<optional>'] !== '',
      )
      .join('');
    text = text.replace(/<[^>]+>/g, (token, offset: number) => {
      let value = values[token] ?? token;
      if (fault === 'repeated' && text.slice(0, offset).endsWith('Again: '))
        value = values['<evidence>'];
      if (fault === 'json') value = JSON.stringify(value);
      return fault === 'unquoted' ? value : value.replace(/\n/g, '\n> ');
    });
    if (fault === 'delete')
      text = text.replace('Preserve this sentence.\n', '');
    if (fault === 'invent') text += '\nAn invented instruction.';
    if (fault === 'recursive')
      text = text.replaceAll('<evidence>', values['<evidence>']);
    if (fault === 'empty' && values['<optional>'] === '')
      text = text.replace('> Evidence:', '> \n> Evidence:');
    return text;
  };
  const config = (fault = '', sourceItem = true): MachineConfigLike =>
    createMachine({
      context: {
        typed: { nested: [7], enabled: false },
        unrelatedFirst: '',
        unrelatedOptional: '',
        unrelatedLast: '',
        unrelatedRevision: '',
      },
      initial: 'ready',
      states: {
        ready: { id: 'ready', meta: { playbook: { stateId: 'ready' } } },
        call: {
          id: 'call',
          meta: { playbook: { stateId: 'call' } },
          tags: 'playbook.suspended',
          invoke: {
            src: 'playbook',
            input: ({ context }: { context: Record<string, unknown> }) => ({
              stateId: 'call',
              ...(sourceItem ? { sourceItem: 'NESTED-1' } : {}),
              playbookId: 'review',
              text: render(context, fault),
            }),
          },
        },
      },
    }).config;

  it.each([true, false])(
    'accepts observable mapping without field-name assumptions (sourceItem %s)',
    (sourceItem) => {
      const machine = config('', sourceItem);
      expect(checkGearsFsmConformance(gears, machine)).toEqual([]);
      expect(machine.context).toEqual({
        typed: { nested: [7], enabled: false },
        unrelatedFirst: '',
        unrelatedOptional: '',
        unrelatedLast: '',
        unrelatedRevision: '',
      });
    },
  );

  it.each([
    'delete',
    'invent',
    'repeated',
    'recursive',
    'unquoted',
    'empty',
    'json',
  ])('rejects %s composition drift', (fault) => {
    const findings = checkGearsFsmConformance(gears, config(fault));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatch(/^NESTED-1: FSM playbook text /);
  });

  it.each([false, true])(
    'checks exact static object-valued child input without relay placeholders (changed %s)',
    (changed) => {
      const fixedText =
        'Review the already-rendered child request.\nFinish exactly.';
      const fixedGears =
        `### NESTED-1\n\nCaptain shall call playbook ` +
        '`review`' +
        `:\n${fixedText
          .split('\n')
          .map((line) => `> ${line}`)
          .join('\n')}\n`;
      const machine = createMachine({
        initial: 'call',
        states: {
          call: {
            id: 'call',
            meta: { playbook: { stateId: 'call' } },
            tags: 'playbook.suspended',
            invoke: {
              src: 'playbook',
              input: {
                stateId: 'call',
                sourceItem: 'NESTED-1',
                playbookId: 'review',
                text: fixedText + (changed ? '\nAn invented instruction.' : ''),
              },
            },
          },
        },
      });
      expect(checkGearsFsmConformance(fixedGears, machine.config)).toEqual(
        changed
          ? [
              'NESTED-1: FSM playbook text does not preserve the complete GEARS child-input template',
            ]
          : [],
      );
    },
  );

  it.each([
    [
      'object-valued input',
      {
        stateId: 'call',
        sourceItem: 'NESTED-1',
        playbookId: 'review',
        text: template,
      },
    ],
    [
      'constant function input',
      () => ({
        stateId: 'call',
        sourceItem: 'NESTED-1',
        playbookId: 'review',
        text: template,
      }),
    ],
    [
      'partial substitution',
      ({ context }: { context: Record<string, unknown> }) => ({
        stateId: 'call',
        sourceItem: 'NESTED-1',
        playbookId: 'review',
        text: template.replaceAll(
          '<request>',
          typeof context.unrelatedFirst === 'string'
            ? context.unrelatedFirst
            : '',
        ),
      }),
    ],
  ])('rejects unresolved relay placeholders in %s', (_name, input) => {
    const machine = createMachine({
      context: { unrelatedFirst: '' },
      initial: 'call',
      states: {
        call: {
          id: 'call',
          meta: { playbook: { stateId: 'call' } },
          tags: 'playbook.suspended',
          invoke: { src: 'playbook', input },
        },
      },
    });

    const findings = checkGearsFsmConformance(gears, machine.config);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatch(/^NESTED-1: FSM playbook text /);
  });

  it('accepts inline code placeholders and ordinary angle text as literal static text', () => {
    const fixedText = [
      'Use `<model>` as literal inline code.',
      String.raw`Label: \<escaped>`,
      String.raw`\<standalone>`,
      'Keep ordinary angle text <not-a-slot> in prose.',
      'Finish exactly.',
    ].join('\n');
    const fixedGears =
      `### NESTED-1\n\nCaptain shall call playbook ` +
      '`review`' +
      `:\n${fixedText
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n')}\n`;
    const machine = createMachine({
      initial: 'call',
      states: {
        call: {
          id: 'call',
          meta: { playbook: { stateId: 'call' } },
          tags: 'playbook.suspended',
          invoke: {
            src: 'playbook',
            input: {
              stateId: 'call',
              sourceItem: 'NESTED-1',
              playbookId: 'review',
              text: fixedText,
            },
          },
        },
      },
    });

    expect(checkGearsFsmConformance(fixedGears, machine.config)).toEqual([]);
  });

  it('rejects an unprovable structured read without replacing its initialized shape', () => {
    const machine = config();
    machine.states!.call.invoke = {
      src: 'playbook',
      input: ({ context }) => ({
        stateId: 'call',
        sourceItem: 'NESTED-1',
        playbookId: 'review',
        text: String((context.typed as { nested: number[] }).nested[0]),
      }),
    };
    expect(checkGearsFsmConformance(gears, machine).join('\n')).toMatch(
      /complete expanded GEARS child-input composition/,
    );
    expect(machine.context).toMatchObject({
      typed: { nested: [7], enabled: false },
    });
  });

  const sourceModule = (
    fault = '',
  ): string => `import { createMachine } from 'xstate';
const template = ${JSON.stringify(template)};
function render(context: { unrelatedFirst: string; unrelatedOptional: string; unrelatedLast: string; unrelatedRevision: string }): string {
  const values: Record<string, string> = { '<request>': context.unrelatedFirst, '<optional>': context.unrelatedOptional, '<evidence>': context.unrelatedLast, '<revision>': context.unrelatedRevision };
  const text = template.split(/(?<=\\n)/).filter(line => line !== '> <optional>\\n' || values['<optional>'] !== '').join('');
  return text.replace(/<[^>]+>/g, token => (values[token] ?? token).replace(/\\n/g, '\\n> '))${fault === 'invent' ? " + '\\nAn invented instruction.'" : ''};
}
export const machine = createMachine({
  context: { unrelatedFirst: '', unrelatedOptional: '', unrelatedLast: '', unrelatedRevision: '' }, initial: 'ready',
  states: {
    ready: { id: 'ready', meta: { playbook: { stateId: 'ready' } }, on: { BOSS_REQUEST: 'call' } },
    call: { id: 'call', meta: { playbook: { stateId: 'call' } }, tags: 'playbook.suspended',
      invoke: { src: 'playbook', input: ({ context }) => ({ stateId: 'call', sourceItem: 'NESTED-1', playbookId: 'review', text: render(context) }), onDone: 'done', onError: 'failed' }
    },
    done: { id: 'done', type: 'final', meta: { playbook: { stateId: 'done' } } },
    failed: { id: 'failed', tags: 'playbook.parked', meta: { playbook: { stateId: 'failed' } },
      on: { BOSS_REPLY: { guard: ({ event }) => 'answer' in event && typeof event.answer === 'string' && event.answer.trim().length > 0, target: 'call' } }
    }
  }
});\n`;

  it('enforces composed fidelity at the real producer and consumer boundaries', async () => {
    const root = await mkdtemp(join(tmpdir(), 'slc-child-text-boundary-'));
    try {
      await symlink(join(repoRoot, 'node_modules'), join(root, 'node_modules'));
      await writeFile(join(root, 'package.json'), '{"type":"module"}');
      const pipeline = join(root, 'pipeline');
      await mkdir(pipeline);
      const formats = (from: string, to: string, extension: string) =>
        `## Formats\n\n| Role | Format | Extension |\n| --- | --- | --- |\n| source | ${from} | ${extension} |\n| target | ${to} | .ts |\n`;
      await writeFile(
        join(pipeline, 'gears2fsm.md'),
        formats('gears', 'fsm', '.md'),
      );
      await writeFile(
        join(pipeline, 'link.md'),
        formats('fsm', 'playbook', '.ts'),
      );
      const source = join(root, 'case.gears.md');
      await writeFile(source, gears);
      const target = join(root, 'runtime.ts');
      await writeFile(target, 'export const runtime = true;\n');
      for (const fault of ['', 'invent']) {
        const generated = sourceModule(fault);
        const result = await runSlc(['flow.gears2fsm', source], {
          cwd: root,
          resolver: () => [pipeline],
          executor: {
            async run(request) {
              await writeFile(request.target, generated);
              return { status: 'ok' };
            },
          },
        });
        expect(result.ok, result.diagnostics.join('\n')).toBe(fault === '');
        const fsm = join(root, 'case.fsm.ts');
        await writeFile(fsm, generated);
        let calls = 0;
        const consumer = await runSlc(['flow', source, '--link', target], {
          cwd: root,
          resolver: () => [pipeline],
          executor: {
            async run(request) {
              if (request.kind !== 'link') {
                await writeFile(request.target, generated);
                return { status: 'ok', diagnostics: [] };
              }
              calls++;
              return {
                status: 'blocked',
                diagnostics: ['consumer reached after producer checks'],
              };
            },
          },
        });
        expect(calls, consumer.diagnostics.join('\n')).toBe(
          fault === '' ? 1 : 0,
        );
        if (fault)
          expect(consumer.diagnostics.join('\n')).toContain(
            'complete expanded GEARS child-input composition',
          );
        expect(await readFile(source, 'utf8')).toBe(gears);
        expect(await readFile(fsm, 'utf8')).toBe(generated);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);

  it('executes an emitted conformance suite against faithful and drifted child composers', async () => {
    const root = await mkdtemp(join(tmpdir(), 'slc-child-text-suite-'));
    try {
      await symlink(join(repoRoot, 'node_modules'), join(root, 'node_modules'));
      await writeFile(join(root, 'package.json'), '{"type":"module"}');
      await writeFile(join(root, 'case.gears.md'), gears);
      await writeFile(join(root, 'case.fsm.ts'), sourceModule());
      const suite = generateGearsFsmConformanceTest({
        basename: 'case',
        fsmModule: './case.fsm.js',
        gearsFile: './case.gears.md',
        verifyModule: join(repoRoot, 'src/verify.ts'),
      });
      await writeFile(join(root, 'case.gears-fsm.test.ts'), suite);
      const config = join(root, 'vitest.config.mjs');
      await writeFile(
        config,
        `export default ${JSON.stringify({ cacheDir: join(root, '.vite'), test: { cache: false, include: ['case.gears-fsm.test.ts'] } })};\n`,
      );
      const args = [
        join(repoRoot, 'node_modules/vitest/vitest.mjs'),
        'run',
        '--root',
        root,
        '--config',
        config,
      ];
      await execFileAsync(process.execPath, args, { cwd: root });
      await writeFile(join(root, 'case.fsm.ts'), sourceModule('invent'));
      await expect(
        execFileAsync(process.execPath, args, { cwd: root }),
      ).rejects.toMatchObject({ code: 1 });
      expect(await readFile(join(root, 'case.gears-fsm.test.ts'), 'utf8')).toBe(
        suite,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);
});

describe('literal prompt relays (verification-41, verification-42)', () => {
  const prompt =
    'Keep this instruction.\n> Message: <message>\n> <message>\nUse <identifier> as <identity>.';
  const config = (
    actor: 'player' | 'captain' = 'player',
    identityCollision = false,
  ): MachineConfigLike =>
    findMachineConfig({
      machine: createMachine({
        context: {
          sourceText: '',
          code: '',
          options: { enabled: true, list: [1, 2] },
        },
        initial: 'work',
        states: {
          work: {
            meta: {
              playbook: {
                stateId: 'work',
                ...(actor === 'player' ? { role: 'writer' } : {}),
              },
            },
            invoke: {
              src: actor,
              input: ({ context }: { context: Record<string, unknown> }) => ({
                stateId: 'work',
                sourceItem: 'RELAY-1',
                ...(actor === 'player' ? { role: 'writer' } : {}),
                prompt,
                result: {
                  done: 'Finished.',
                  needsBossReply: NEEDS_BOSS_REPLY_TEXT,
                },
                payload: identityCollision
                  ? '«promptIdentity:writer»'
                  : context.sourceText,
                alias: identityCollision
                  ? '«promptIdentity:writer»'
                  : context.sourceText,
                identifier: context.code,
                options: context.options,
                unrelatedLiteral: '<identity>',
                ...(context.pendingBossQuestion && context.bossReply
                  ? {
                      pendingBossQuestion: context.pendingBossQuestion,
                      bossReply: context.bossReply,
                    }
                  : {}),
              }),
            },
          },
        },
      }),
    });
  type Input = Parameters<typeof defaultComposePlayerPrompt>[0] & {
    payload: string;
    alias: string;
    identifier: string;
    options: { enabled: boolean; list: number[] };
  };
  const composer =
    (fault = '', actor: 'player' | 'captain' = 'player', legacy = false) =>
    (
      raw: unknown,
      identity: (role: string) => string,
      resuming?: boolean,
    ): string => {
      const input = raw as Input;
      expect(input.options).toEqual({ enabled: true, list: [1, 2] });
      expect(input.alias).toBe(input.payload);
      expect(input.identifier).not.toContain('\n');
      const values: Record<string, string> = {
        '<message>': input.payload,
        '<identifier>': input.identifier,
        '<identity>': actor === 'player' ? identity('writer') : '<identity>',
      };
      let body = input.prompt.replace(
        /<message>|<identifier>|<identity>/g,
        (token) => {
          const value = values[token];
          return token === '<message>' && fault !== 'unquoted'
            ? value.replace(/\n/g, '\n> ')
            : value;
        },
      );
      if (fault === 'recursive')
        body = body.replaceAll('<identity>', values['<identity>']);
      if (fault === 'replacement-string')
        body = input.prompt
          .replaceAll('<message>', input.payload)
          .replaceAll('<identifier>', () => input.identifier)
          .replaceAll('<identity>', () => values['<identity>']);
      if (fault === 'static')
        body = body.replace('Keep this instruction.', 'Invented instruction.');
      if (fault === 'crlf-normalized') body = body.replace(/\r\n/g, '\n');
      if (legacy) return goodCompose({ ...input, prompt: body });
      // The installed continuation composer supplies the actual current
      // full/compact player prefix, while direct Captain always remains full.
      return actor === 'player'
        ? defaultComposePlayerPrompt({ ...input, prompt: '' }, {}, resuming) +
            body
        : defaultComposeCaptainPrompt({ ...input, prompt: '' }) + body;
    };

  it.each([
    ['player', false],
    ['player', true],
    ['captain', false],
  ] as const)(
    'preserves literal aliases, typed input and %s continuation (legacy=%s)',
    (actor, legacy) => {
      expect(
        checkPromptComposition({
          config: config(actor),
          compose: composer('', actor, legacy),
          actor,
          artifactSchema: 3,
        }),
      ).toEqual([]);
    },
  );

  it('does not infer substitution from an unrelated input equal to a preserved token', () => {
    expect(
      checkPromptComposition({
        config: config('captain'),
        compose: composer('', 'captain'),
        actor: 'captain',
        artifactSchema: 3,
      }),
    ).toEqual([]);
  });

  it('does not infer dataflow from a data value identical to a role-identity sentinel', () => {
    expect(
      checkPromptComposition({
        config: config('player', true),
        compose: composer(),
        actor: 'player',
      }),
    ).toEqual([]);
  });

  it.each([
    'unquoted',
    'recursive',
    'replacement-string',
    'static',
    'crlf-normalized',
  ])('rejects %s rendering through the actual FSM input mapper', (fault) => {
    const modes: (boolean | undefined)[] = [];
    const baseComposer = composer(fault);
    const findings = checkPromptComposition({
      config: config(),
      compose: (...args) => {
        modes.push(args[2]);
        return baseComposer(...args);
      },
      actor: 'player',
    });
    expect(findings.join('\n')).toMatch(
      fault === 'static'
        ? /does not preserve the body line/
        : /literal-relay|quoted-relay/,
    );
    if (fault === 'unquoted') expect(findings).toHaveLength(1);
    if (fault === 'crlf-normalized') {
      expect(findings).toHaveLength(1);
      expect(findings[0]).toContain(
        'work: prompt composition does not preserve multiline quoted-relay text',
      );
      expect(new Set(modes)).toEqual(new Set([undefined, false, true]));
      expect(findings[0]).toContain('UTF-16 offset');
      expect(findings[0]).toContain('LF/CRLF separators/quote markers');
      expect(findings[0]).toContain('expected "\\r\\n> third-0');
      expect(findings[0]).toContain('actual "\\n> third-0');
    }
  });
});

describe('emitted literal prompt-relay suite (verification-42)', () => {
  it('keeps the gate and real emitted suite aligned for faithful and drifting links', async () => {
    const root = await mkdtemp(join(tmpdir(), 'slc-literal-relay-suite-'));
    try {
      await symlink(join(repoRoot, 'node_modules'), join(root, 'node_modules'));
      await writeFile(join(root, 'package.json'), '{"type":"module"}');
      await writeFile(
        join(root, 'vitest.config.mjs'),
        `export default { cacheDir: ${JSON.stringify(join(root, '.vite'))}, test: { cache: false } };\n`,
      );
      const fsm = `export const machine = { config: { states: { draft: {
        invoke: { src: 'player', input: ({ context }: { context: Record<string, unknown> }) => ({
          player: 'Writer', stateId: 'draft', sourceItem: 'X-1',
          prompt: 'Keep this sentence.\\n> Request: <audience>', audience: context.audience,
          result: { done: 'Finished.', needsBossReply: ${JSON.stringify(NEEDS_BOSS_REPLY_TEXT)} },
          ...(context.pendingBossQuestion && context.bossReply ? { pendingBossQuestion: context.pendingBossQuestion, bossReply: context.bossReply } : {}),
        }) }
      } } } };\n`;
      const cases = [
        {
          basename: 'good',
          expression: "input.audience.replace(/\\n/g, '\\n> ')",
          ok: true,
          diagnostic: /4 passed/,
        },
        {
          basename: 'unquoted',
          expression: 'input.audience',
          ok: false,
          diagnostic: /multiline quoted-relay/,
        },
        {
          basename: 'crlf-normalized',
          expression:
            "input.audience.replace(/\\r\\n/g, '\\n').replace(/\\n/g, '\\n> ')",
          ok: false,
          diagnostic: /\\\\r\\\\n> third-0.*\\\\n> third-0/s,
        },
      ] as const;
      for (const { basename, expression, ok, diagnostic } of cases) {
        const fsmPath = join(root, `${basename}.fsm.ts`);
        const linkedPath = join(root, `${basename}.playbook.ts`);
        const linked = `const compose = (input: { prompt: string; audience: string; pendingBossQuestion?: { question: string }; bossReply?: string }): string => {
          const body = input.prompt.replaceAll('<audience>', () => ${expression});
          return input.pendingBossQuestion && input.bossReply
            ? [${JSON.stringify(CONTINUATION_PREAMBLE)}, 'Boss question:\\n' + input.pendingBossQuestion.question, 'Boss reply:\\n' + input.bossReply, body].join('\\n\\n') : body;
        };
        export const _internal = { composePlayerPrompt: compose };\n`;
        await writeFile(fsmPath, fsm);
        await writeFile(linkedPath, linked);
        await emitVerifierSupport(root);
        const emitted = await emitPromptContractTest({
          artifactDir: root,
          basename,
          verifyModule: './.slc-verify/verify.js',
        });
        expect(
          emitted.diagnostics.some((line) =>
            line.includes('multiline quoted-relay'),
          ),
        ).toBe(!ok);
        const result = await execFileAsync(
          process.execPath,
          [
            join(repoRoot, 'node_modules/vitest/vitest.mjs'),
            'run',
            '--root',
            root,
            '--config',
            join(root, 'vitest.config.mjs'),
            `${basename}.prompt-contract.test.ts`,
          ],
          { cwd: root, timeout: 15_000 },
        ).then(
          ({ stdout, stderr }) => ({ ok: true, output: stdout + stderr }),
          (error: { stdout?: string; stderr?: string }) => ({
            ok: false,
            output: `${error.stdout ?? ''}${error.stderr ?? ''}`,
          }),
        );
        expect(result.ok, result.output).toBe(ok);
        expect(result.output).toMatch(diagnostic);
        expect(await readFile(fsmPath, 'utf8')).toBe(fsm);
        expect(await readFile(linkedPath, 'utf8')).toBe(linked);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 40_000);
});
