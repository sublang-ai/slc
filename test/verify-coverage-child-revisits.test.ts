// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { describe, expect, it } from 'vitest';
import { assign, fromPromise, setup } from 'xstate';

import {
  checkFsmCoverage,
  checkGearsFsmArtifact,
  fsmCoverageTestTimeout,
} from '../src/verify-coverage.js';

const playbook = fromPromise(async () => {
  throw new Error('Coverage must supply the child result.');
});

const reviewPrompt =
  'Review the repair.\n> <repair-history>\nReport the result.';
const emptyReview = 'Review the repair.\nReport the result.';
const history = 'Corrected the test.';

const childItem = (id: string, target: string, prompt: string) =>
  `### ${id}\n\nCaptain shall call playbook \`${target}\`:\n${prompt
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n')}\n\n`;

const reviewItem = childItem('FLOW-1', 'review', reviewPrompt);
const recordingItem = childItem('FLOW-2', 'record', 'Record the repair.');
const retryItem = childItem('FLOW-3', 'prepare', 'Prepare a fresh review.');

interface Context {
  history: string;
  recorded: boolean;
}

function reviewInput({ context }: { context: Context }) {
  const payload = context.history;
  return {
    stateId: 'review',
    sourceItem: 'FLOW-1',
    playbookId: 'review',
    text:
      context.recorded && payload !== ''
        ? reviewPrompt.replace('<repair-history>', () =>
            payload.replace(/\r?\n/g, (separator) => `${separator}> `),
          )
        : emptyReview,
  };
}

type Visit = { state: 'review' | 'record' | 'retry'; history: string };

function recurringReview(traces: Visit[][]) {
  const byActor = new WeakMap<object, Visit[]>();
  const trace =
    (state: Visit['state']) =>
    ({ context, self }: { context: Context; self: object }) => {
      let visits = byActor.get(self);
      if (visits === undefined) {
        visits = [];
        byActor.set(self, visits);
        traces.push(visits);
      }
      visits.push({ state, history: context.history });
    };
  return setup({
    types: { context: {} as Context },
    actors: { playbook },
  }).createMachine({
    id: 'recurringReview',
    context: { history: '', recorded: false },
    initial: 'ready',
    states: {
      ready: { on: { START: 'review', RETRY: 'retry', FINISH: 'done' } },
      review: {
        id: 'review',
        tags: 'playbook.suspended',
        entry: trace('review'),
        invoke: {
          src: 'playbook',
          input: reviewInput,
          onDone: 'record',
          onError: 'failed',
        },
      },
      record: {
        id: 'record',
        tags: 'playbook.suspended',
        entry: trace('record'),
        invoke: {
          src: 'playbook',
          input: {
            stateId: 'record',
            sourceItem: 'FLOW-2',
            playbookId: 'record',
            text: 'Record the repair.',
          },
          onDone: {
            target: 'review',
            actions: assign({ history, recorded: true }),
          },
          onError: 'failed',
        },
      },
      retry: {
        id: 'retry',
        tags: 'playbook.suspended',
        entry: trace('retry'),
        invoke: {
          src: 'playbook',
          input: {
            stateId: 'retry',
            sourceItem: 'FLOW-3',
            playbookId: 'prepare',
            text: 'Prepare a fresh review.',
          },
          onDone: 'review',
          onError: 'failed',
        },
      },
      done: { type: 'final' },
      failed: { tags: 'playbook.parked' },
      awaitBossReply: { tags: 'playbook.parked' },
    },
  });
}

function independentReview(selected: string[]) {
  return setup({
    types: { context: {} as Context & { allowApproval: boolean } },
    actors: { playbook },
  }).createMachine({
    id: 'independentReview',
    context: { history: '', recorded: false, allowApproval: false },
    initial: 'ready',
    states: {
      ready: {
        on: {
          INSPECT: 'independent',
          APPROVE: {
            target: 'independent',
            actions: assign({ allowApproval: true }),
          },
          REVIEW: 'review',
        },
      },
      independent: {
        id: 'independent',
        tags: 'playbook.suspended',
        invoke: {
          src: 'playbook',
          input: {
            stateId: 'independent',
            sourceItem: 'FLOW-2',
            playbookId: 'inspect',
            text: 'Inspect the submission.',
          },
          onDone: [
            {
              guard: ({ context }) => context.allowApproval,
              target: 'approved',
              actions: () => selected.push('approved'),
            },
            { guard: () => false, target: 'impossible' },
            { target: 'inspected', actions: () => selected.push('inspected') },
          ],
          onError: 'failed',
        },
      },
      review: {
        id: 'review',
        tags: 'playbook.suspended',
        invoke: {
          src: 'playbook',
          input: reviewInput,
          onDone: 'inspected',
          onError: 'failed',
        },
      },
      approved: { type: 'final' },
      impossible: { type: 'final' },
      inspected: { type: 'final' },
      failed: { tags: 'playbook.parked' },
      awaitBossReply: { tags: 'playbook.parked' },
    },
  });
}

describe('bounded reached child-input replay', () => {
  it.each([
    ['six charged attempts', { maxInvocations: 3, maxAttempts: 6 }],
    ['the default limits', undefined],
  ] as const)(
    'uses the proved transition’s remaining allowance for a second visit with %s',
    async (_label, coverage) => {
      const gears = reviewItem + recordingItem + retryItem;
      const traces: Visit[][] = [];
      const fsm = { machine: recurringReview(traces) };
      expect(await checkGearsFsmArtifact(gears, fsm, { coverage })).toEqual([]);
      expect(traces.map((visits) => visits.slice(0, 3))).toContainEqual([
        { state: 'review', history: '' },
        { state: 'record', history: '' },
        { state: 'review', history },
      ]);
    },
  );

  it('charges the other root turn and the second visit to the same path limits', async () => {
    const gears = reviewItem + recordingItem + retryItem;
    for (const [limits, limit] of [
      [
        { maxInvocations: 2, maxAttempts: 6 },
        'exhausted 2-invocation path depth',
      ],
      [
        { maxInvocations: 3, maxAttempts: 5 },
        'exhausted 5-attempt path budget',
      ],
      [
        { maxInvocations: 3, maxAttempts: 3 },
        'exhausted 3-attempt path budget',
      ],
    ] as const) {
      const traces: Visit[][] = [];
      const bounded = await checkGearsFsmArtifact(
        gears,
        { machine: recurringReview(traces) },
        { coverage: limits },
      );
      expect(bounded).toEqual([
        expect.stringMatching(
          /^FLOW-1: .*complete expanded GEARS child-input composition/,
        ),
      ]);
      expect(bounded[0]).toContain(limit);
      expect(traces.some((trace) => trace[0]?.state === 'retry')).toBe(true);
    }
  });

  it('preserves the independent ordered arms under the same limits and derived timeout', async () => {
    const gears =
      reviewItem + childItem('FLOW-2', 'inspect', 'Inspect the submission.');
    const coverage = { maxInvocations: 3, maxAttempts: 4 };
    const aloneArms: string[] = [];
    const combinedArms: string[] = [];
    const alone = { machine: independentReview(aloneArms) };
    const combined = { machine: independentReview(combinedArms) };
    const timeoutMs = fsmCoverageTestTimeout(alone, coverage);
    expect(fsmCoverageTestTimeout(combined, coverage)).toBe(timeoutMs);

    const options = { coverage, timeoutMs };
    const baseline = await checkFsmCoverage(alone, options);
    expect(baseline).toContainEqual(
      expect.stringMatching(
        /^state independent: nested playbook onDone arm 1\b/,
      ),
    );
    const together = await checkGearsFsmArtifact(gears, combined, options);
    expect(together).toContainEqual(
      expect.stringMatching(
        /^FLOW-1: .*complete expanded GEARS child-input composition/,
      ),
    );
    expect(
      together.filter((finding) => finding.startsWith('state independent:')),
    ).toEqual(baseline);
    expect(aloneArms).toContain('inspected');
    expect(combinedArms).toEqual(aloneArms);
  });
});
