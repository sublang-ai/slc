// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import assert from 'node:assert/strict';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';
import {
  type AnyStateMachine,
  createActor,
  fromPromise,
  waitFor,
} from 'xstate';
import { loadFsmModule } from '../src/verify.js';
import {
  correctRecordedPrRenderer,
  eraseSevenRepairHistory,
  readRecordedPrFsm,
  replaceOnce,
  writeRecordedSevenRequestHelpers,
} from './fixtures/validating-opening/recorded-pr.js';

const original = 'a'.repeat(40);
const firstRepair = 'b'.repeat(40);
const secondRepair = 'c'.repeat(40);
const callerInput =
  'Publish the independently reviewed and verified delivery branch.';
const diagnoses = [
  'CI failure one requires a reviewed fix.',
  'A distinct CI failure requires another reviewed fix.',
] as const;
const opening = {
  guard: 'opened',
  pullRequest: 108,
  mergePolicy: 'merge',
  pullRequestUrl: 'https://github.com/acme/widgets/pull/108',
  pullRequestRepository: 'github.com/acme/widgets',
  pullRequestBase: 'main',
  deliveryBranch: 'issue-108-repair',
  publishedHead: original,
  coderOutput:
    'Independent review and required verification passed at the exact published head.',
};
const sevenEntry = { type: 'BOSS_TASK', callerInput };
const historyLabel = '> Prior repairs: ';
const expectedHistory = {
  priorHead: original,
  diagnosis: diagnoses[0],
  confirmedRevision: firstRepair,
};
const canonicalHistory = `[{"confirmedRevision":"${firstRepair}","diagnosis":"${diagnoses[0]}","priorHead":"${original}"}]`;

async function withReplayMachine<T>(
  source: string,
  form: 'seven' | 'eighteen',
  replay: (machine: AnyStateMachine) => Promise<T>,
): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), 'slc-recorded-pr-replay-'));
  vi.stubEnv('XDG_STATE_HOME', join(root, 'state'));
  try {
    await symlink(
      fileURLToPath(new URL('../node_modules', import.meta.url)),
      join(root, 'node_modules'),
      'junction',
    );
    const fsm = join(root, 'pr.fsm.ts');
    await writeFile(join(root, 'package.json'), '{"type":"module"}');
    await writeFile(fsm, source);
    if (form === 'seven') await writeRecordedSevenRequestHelpers(root);
    const { prMachine } = (await loadFsmModule(fsm)) as {
      prMachine: AnyStateMachine;
    };
    return await replay(prMachine);
  } finally {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
}

async function replayOpening(
  machine: AnyStateMachine,
  output: Omit<typeof opening, 'pullRequest'> & {
    pullRequest: number | string;
  },
) {
  const playerCalls: string[] = [];
  const scriptCalls: string[] = [];
  const actor = createActor(
    machine.provide({
      actors: {
        player: fromPromise(({ input }: { input: { stateId: string } }) => {
          playerCalls.push(input.stateId);
          return Promise.resolve(output);
        }),
        script: fromPromise(({ input }: { input: { stateId: string } }) => {
          scriptCalls.push(input.stateId);
          return new Promise(() => {});
        }),
      },
    }),
  );
  actor.start();
  try {
    assert.equal(actor.getSnapshot().value, 'ready');
    actor.send(sevenEntry);
    const result = await waitFor(
      actor,
      ({ value }) => value === 'failed' || value === 'requestMerge',
      { timeout: 5000 },
    );
    assert.deepEqual(playerCalls, ['openPullRequest']);
    return {
      destination: result.value,
      storedPullRequest: result.context.pullRequest,
      scriptCalls,
    };
  } finally {
    actor.stop();
  }
}

function assertRejectedOpening(
  result: Awaited<ReturnType<typeof replayOpening>>,
) {
  assert.equal(result.destination, 'failed', 'invalid opening destination');
  assert.deepEqual(result.scriptCalls, []);
}

it.each([108, '108', '00108'])(
  'normalizes opening PR %j and starts the request script',
  async (pullRequest) => {
    await withReplayMachine(
      await readRecordedPrFsm('seven'),
      'seven',
      async (machine) => {
        expect(
          await replayOpening(machine, { ...opening, pullRequest }),
        ).toEqual({
          destination: 'requestMerge',
          storedPullRequest: '108',
          scriptCalls: ['requestMerge'],
        });
      },
    );
  },
);

it.each([
  ['a hash-prefixed number', { pullRequest: '#108' }],
  ['an unknown policy', { mergePolicy: 'unexpected-policy' }],
] as const)('rejects %s before any script', async (_name, invalidField) => {
  await withReplayMachine(
    await readRecordedPrFsm('seven'),
    'seven',
    async (machine) => {
      assertRejectedOpening(
        await replayOpening(machine, { ...opening, ...invalidField }),
      );
    },
  );
});

it('detects the invalid opening rerouted to the successful request arm', async () => {
  const source = await readRecordedPrFsm('seven');
  const fallback =
    "target: 'failed',\n            actions: [assign({ lastError: malformed('openPullRequest') })";
  const rerouted = replaceOnce(
    source,
    fallback,
    fallback.replace("'failed'", "'requestMerge'"),
  );
  await withReplayMachine(rerouted, 'seven', async (machine) => {
    const result = await replayOpening(machine, {
      ...opening,
      pullRequest: '#108',
    });
    expect(result.destination).toBe('requestMerge');
    expect(result.scriptCalls).toEqual(['requestMerge']);
    expect(() => assertRejectedOpening(result)).toThrow(
      'invalid opening destination',
    );
  });
});

type ActorKind = 'player' | 'script' | 'playbook';
type ReplayStep = readonly [
  kind: ActorKind,
  stateId: string,
  output: Record<string, unknown>,
];
type InvocationInput = { stateId: string; playbookId?: string; text?: string };

function script(stateId: string, guard: string, exitStatus = 0): ReplayStep {
  return ['script', stateId, { guard, exitStatus }];
}

function code(stateId: string, revision: string): ReplayStep {
  return [
    'playbook',
    stateId,
    {
      status: 'complete',
      lastCodeCommit: revision,
      finalEvaluatedRevision: revision,
      allReviewsPassed: true,
    },
  ];
}

const sevenSteps: ReplayStep[] = [
  ['player', 'openPullRequest', opening],
  script('requestMerge', 'requestReady'),
  script('waitForChecks', 'checksFailed', 1),
  script('reconcileChecks', 'diagnose'),
  [
    'player',
    'diagnoseChecks',
    { guard: 'actionable', coderOutput: diagnoses[0] },
  ],
  code('fixChecks', firstRepair),
  script('publishFix', 'fixPublished'),
  script('requestMerge', 'requestReady'),
  script('waitForRepairedChecks', 'checksFailed', 1),
  script('reconcileChecks', 'diagnose'),
  [
    'player',
    'diagnoseChecks',
    { guard: 'actionable', coderOutput: diagnoses[1] },
  ],
  code('fixChecks', secondRepair),
  script('publishFix', 'fixPublished'),
  script('requestMerge', 'requestReady'),
  script('waitForRepairedChecks', 'checksPassed'),
  script('mergePullRequest', 'merged'),
  script('updateLocalDefault', 'localDefaultUpdated'),
];

const eighteenSteps: ReplayStep[] = [
  [
    'player',
    'publish',
    {
      ...opening,
      originalEvaluatedRevision: original,
      openingReport: opening.coderOutput,
    },
  ],
  script('mergeRequestMerge', 'requested'),
  script('firstCheckWait', 'checksFailed', 1),
  script('reconcileBeforeDiagnosis', 'diagnosisPermitted'),
  ['player', 'diagnose', { guard: 'actionable', diagnosis: diagnoses[0] }],
  code('repairCode', firstRepair),
  script('fixPublishMerge', 'fixPublished'),
  script('mergeRequestMerge', 'requested'),
  script('repairCheckWait', 'checksFailed', 1),
  script('reconcileBeforeDiagnosis', 'diagnosisPermitted'),
  ['player', 'diagnose', { guard: 'actionable', diagnosis: diagnoses[1] }],
  code('repairCode', secondRepair),
  script('fixPublishMerge', 'fixPublished'),
  script('mergeRequestMerge', 'requested'),
  script('repairCheckWait', 'checksPassed'),
  script('postCheckMergeMerge', 'merged'),
  script('localUpdate', 'updated'),
];

async function replayRepairs(
  machine: AnyStateMachine,
  form: 'seven' | 'eighteen',
) {
  const steps = form === 'seven' ? sevenSteps : eighteenSteps;
  const calls: [ActorKind, string][] = [];
  const histories: string[] = [];
  const respond = (kind: ActorKind) =>
    fromPromise(({ input }: { input: InvocationInput }) => {
      const step = steps[calls.length];
      calls.push([kind, input.stateId]);
      // Check the complete trace outside the actors before trusting the result.
      if (kind === 'playbook') {
        histories.push(
          input.text
            ?.split('\n')
            .find((line) => line.startsWith(historyLabel))
            ?.slice(historyLabel.length) ?? '',
        );
        assert.equal(input.playbookId, 'code');
      }
      return Promise.resolve(step?.[2]);
    });
  const actor = createActor(
    machine.provide({
      actors: {
        player: respond('player'),
        script: respond('script'),
        playbook: respond('playbook'),
      },
    }),
    { input: {} },
  );
  actor.start();
  try {
    assert.equal(actor.getSnapshot().value, 'ready');
    actor.send(
      form === 'seven'
        ? sevenEntry
        : { type: 'BOSS_INTENT', bossIntent: callerInput },
    );
    const terminal = await waitFor(
      actor,
      ({ status, value }) => status === 'done' || value === 'failed',
      {
        timeout: 5000,
      },
    );
    expect(calls).toHaveLength(17);
    expect(calls).toEqual(steps.map(([kind, stateId]) => [kind, stateId]));
    expect(terminal.value).toBe('merged');
    expect(terminal.output).toEqual({
      status: 'merged',
      pullRequest: '108',
      pullRequestUrl: opening.pullRequestUrl,
      localDefaultUpdated: true,
    });
    return histories;
  } finally {
    actor.stop();
  }
}

function assertHistory(histories: readonly string[], canonical: boolean) {
  expect(histories).toHaveLength(2);
  assert.equal(histories[0], '[]', 'first CODE call must have empty history');
  const message =
    'second CODE call must receive the history of confirmed repairs';
  if (canonical) {
    assert.equal(histories[1], canonicalHistory, message);
  } else {
    assert.deepEqual(JSON.parse(histories[1]), [expectedHistory], message);
  }
}

it('reaches merged in 17 public-entry invocations on the recorded seven-script FSM', async () => {
  await withReplayMachine(
    await readRecordedPrFsm('seven'),
    'seven',
    async (machine) => {
      assertHistory(await replayRepairs(machine, 'seven'), false);
    },
  );
});

it.each(['seven', 'eighteen'] as const)(
  'relays empty then canonical populated CODE history on the corrected %s form',
  async (form) => {
    const corrected = correctRecordedPrRenderer(
      await readRecordedPrFsm(form),
      form,
    );
    await withReplayMachine(corrected, form, async (machine) => {
      assertHistory(await replayRepairs(machine, form), true);
    });
  },
);

it.each([false, true])(
  'detects history erasure at the second CODE call (corrected renderer: %s)',
  async (corrected) => {
    const source = await readRecordedPrFsm('seven');
    const mutant = eraseSevenRepairHistory(
      corrected ? correctRecordedPrRenderer(source, 'seven') : source,
    );
    await withReplayMachine(mutant, 'seven', async (machine) => {
      const histories = await replayRepairs(machine, 'seven');
      expect(histories).toEqual(['[]', '[]']);
      expect(() => assertHistory(histories, corrected)).toThrow(
        'second CODE call must receive the history of confirmed repairs',
      );
    });
  },
);
