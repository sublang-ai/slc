// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { expect, it } from 'vitest';
import { assign, fromPromise, setup } from 'xstate';

import { checkFsmCoverage, fsmCoverageTestTimeout } from '../src/verify.js';

const pullRequestNumber = 108;
const alternateStatus = 2;
const separateStatus = 42;
const ordinaryStatuses = [1, alternateStatus, 3, 4, 5, 6, 7];

interface OpeningOutput {
  guard: string;
  pullRequest?: string;
  question?: string;
}

interface ScriptOutput {
  guard: string;
  exitStatus: number;
}

interface OpeningQuestion {
  questionId: 'opening';
  resumeStateId: 'opening';
  sourceItem: 'FLOW-1';
  asker: { kind: 'role'; roleId: 'coder' };
  question: string;
}

interface Context {
  openedByBoss: boolean;
  pullRequest?: string;
  exitStatus?: number;
  pendingBossQuestion?: OpeningQuestion;
  bossReply?: string;
}

function fixture(
  requiredStatus: number,
  taskTarget: 'instructions' | 'preflight' = 'instructions',
) {
  const openings: OpeningOutput[] = [];
  const scriptCompletions: {
    arm: 'zero' | 'ordinary' | 'separate';
    output: ScriptOutput;
  }[] = [];
  const accepted: { pullRequest?: string; exitStatus?: number }[] = [];

  const machine = setup({
    types: {} as {
      context: Context;
      events:
        | { type: 'BOSS_INTERRUPT'; targetId: string }
        | { type: 'BOSS_REPLY'; questionId?: string; answer?: string }
        | { type: 'BOSS_TASK' };
    },
    actors: {
      player: fromPromise(async (): Promise<OpeningOutput> => {
        throw new Error('Expected the verifier to supply the opening result.');
      }),
      script: fromPromise(async (): Promise<ScriptOutput> => {
        throw new Error('Expected the verifier to supply the script result.');
      }),
      playbook: fromPromise(async () => {
        throw new Error('Expected the verifier to supply the child result.');
      }),
    },
  }).createMachine({
    id: 'scriptPaths',
    initial: 'ready',
    context: { openedByBoss: false },
    on: {
      BOSS_INTERRUPT: {
        guard: ({ event }) => event.targetId === 'opening',
        target: '#opening',
        actions: assign({ openedByBoss: true }),
      },
    },
    states: {
      ready: {
        id: 'ready',
        tags: 'playbook.parked',
        on: { BOSS_TASK: taskTarget },
      },
      instructions: { tags: 'playbook.parked' },
      opening: {
        id: 'opening',
        meta: {
          playbook: { stateId: 'opening', description: 'Open a pull request.' },
        },
        invoke: {
          src: 'player',
          input: ({ context }) => ({
            stateId: 'opening',
            sourceItem: 'FLOW-1',
            role: 'coder',
            prompt: 'Open the pull request.',
            result: {
              opened: 'Output shall include `pullRequest`.',
              needsBossReply: 'Output shall include `question: <question>`.',
            },
            pendingBossQuestion: context.pendingBossQuestion,
            bossReply: context.bossReply,
          }),
          onDone: [
            {
              guard: ({ context, event }) =>
                context.openedByBoss &&
                event.output.guard === 'opened' &&
                event.output.pullRequest === String(pullRequestNumber),
              target: 'preflight',
              actions: assign(({ event }) => {
                openings.push(event.output);
                return { pullRequest: event.output.pullRequest };
              }),
            },
            {
              guard: ({ event }) =>
                event.output.guard === 'needsBossReply' &&
                typeof event.output.question === 'string',
              target: 'awaitBossReply',
              actions: assign({
                pendingBossQuestion: ({ event }): OpeningQuestion => ({
                  questionId: 'opening',
                  resumeStateId: 'opening',
                  sourceItem: 'FLOW-1',
                  asker: { kind: 'role', roleId: 'coder' },
                  question: event.output.question!,
                }),
              }),
            },
          ],
          onError: 'failed',
        },
      },
      awaitBossReply: {
        id: 'awaitBossReply',
        tags: 'playbook.parked',
        on: {
          BOSS_REPLY: {
            guard: ({ context, event }) =>
              context.pendingBossQuestion?.questionId === event.questionId &&
              typeof event.answer === 'string' &&
              event.answer.trim() !== '',
            target: 'opening',
            actions: assign({ bossReply: ({ event }) => event.answer }),
          },
        },
      },
      preflight: {
        id: 'preflight',
        invoke: {
          src: 'script',
          input: () => ({
            stateId: 'preflight',
            sourceItem: 'FLOW-2',
            command: 'exit "${PREFLIGHT_STATUS:-0}"',
            result: {
              clean: 'The command exited with status zero.',
              needsReview: 'The command exited with a nonzero status.',
            },
          }),
          onDone: [
            {
              guard: ({ event }) =>
                event.output.guard === 'clean' && event.output.exitStatus === 0,
              target: 'noReview',
              actions: ({ event }) =>
                scriptCompletions.push({ arm: 'zero', output: event.output }),
            },
            {
              guard: ({ event }) =>
                event.output.guard === 'needsReview' &&
                ordinaryStatuses.includes(event.output.exitStatus),
              target: 'review',
              actions: assign(({ event }) => {
                scriptCompletions.push({
                  arm: 'ordinary',
                  output: event.output,
                });
                return { exitStatus: event.output.exitStatus };
              }),
            },
            {
              guard: ({ event }) =>
                event.output.guard === 'needsReview' &&
                event.output.exitStatus === separateStatus,
              target: 'review',
              actions: assign(({ event }) => {
                scriptCompletions.push({
                  arm: 'separate',
                  output: event.output,
                });
                return { exitStatus: event.output.exitStatus };
              }),
            },
          ],
          onError: 'failed',
        },
      },
      review: {
        id: 'review',
        invoke: {
          src: 'playbook',
          input: () => ({
            stateId: 'review',
            sourceItem: 'FLOW-3',
            playbookId: 'review-preflight',
            text: 'Review the preflight outcome.',
          }),
          onDone: {
            guard: ({ context }) =>
              context.pullRequest === String(pullRequestNumber) &&
              context.exitStatus === requiredStatus,
            target: 'accepted',
          },
          onError: 'failed',
        },
      },
      noReview: { type: 'final' },
      accepted: {
        type: 'final',
        entry: ({ context }) =>
          accepted.push({
            pullRequest: context.pullRequest,
            exitStatus: context.exitStatus,
          }),
      },
      failed: { id: 'failed', tags: 'playbook.parked' },
    },
  });

  return {
    machine,
    openings,
    scriptCompletions,
    accepted,
    check: (maxAttempts: number) =>
      checkFsmCoverage(
        { machine },
        {
          artifactSchema: 3,
          sourceText: `
            const ordinaryStatuses = ${JSON.stringify(ordinaryStatuses)};
            const separateStatus = ${separateStatus};
            const pullRequestNumber = ${pullRequestNumber};
          `,
          coverage: { maxInvocations: 3, maxAttempts },
        },
      ),
  };
}

it('replays an alternate status through the same reached script arm', async () => {
  const { check, openings, scriptCompletions, accepted } =
    fixture(alternateStatus);
  expect(await check(12)).toEqual([]);
  expect(openings).toContainEqual({ guard: 'opened', pullRequest: '108' });
  expect(scriptCompletions).toEqual(
    expect.arrayContaining([
      { arm: 'zero', output: { guard: 'clean', exitStatus: 0 } },
      { arm: 'ordinary', output: { guard: 'needsReview', exitStatus: 1 } },
      {
        arm: 'ordinary',
        output: { guard: 'needsReview', exitStatus: alternateStatus },
      },
    ]),
  );
  expect(accepted).toEqual([
    { pullRequest: '108', exitStatus: alternateStatus },
  ]);
});

it('tries another script arm before replaying same-arm status alternatives', async () => {
  // Four attempts enter the opening and script, then check and replay the
  // review reached with status 1. The fifth must reach review with status 42.
  const bounded = fixture(separateStatus);
  expect(await bounded.check(4)).toEqual([
    'state review: nested playbook onDone arm 0: exhausted 4-attempt path budget',
  ]);
  expect(bounded.accepted).toEqual([]);

  const { check, scriptCompletions, accepted } = fixture(separateStatus);
  expect(await check(5)).toEqual([]);
  expect(scriptCompletions).toContainEqual({
    arm: 'separate',
    output: { guard: 'needsReview', exitStatus: separateStatus },
  });
  expect(accepted).toEqual([
    { pullRequest: '108', exitStatus: separateStatus },
  ]);
});

it('allows more time for script coverage that needs predecessor replay', () => {
  // Both machines declare the same number of public event arms. The control
  // changes the task destination to reach the script directly.
  const { machine: reached } = fixture(alternateStatus);
  const { machine: direct } = fixture(alternateStatus, 'preflight');
  const coverage = {
    maxInvocations: 3,
    maxAttempts: 2,
    maxDurationMs: 1_800_000,
  };
  const reachedTimeout = fsmCoverageTestTimeout({ machine: reached }, coverage);
  expect(reachedTimeout).toBeLessThan(coverage.maxDurationMs);
  expect(reachedTimeout).toBeGreaterThan(
    fsmCoverageTestTimeout({ machine: direct }, coverage),
  );
});
