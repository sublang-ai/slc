// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { expect, it } from 'vitest';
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

const childItem = (id: string, target: string, prompt: string) =>
  `### ${id}\n\nCaptain shall call playbook \`${target}\`:\n${prompt
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n')}\n\n`;

const reviewItem = childItem('FLOW-1', 'review', reviewPrompt);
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

it('reports an unproved relay alongside independent ordered-arm findings', async () => {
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
    expect.stringMatching(/^state independent: nested playbook onDone arm 1\b/),
  );
  const information: string[] = [];
  expect(
    await checkGearsFsmArtifact(gears, combined, {
      ...options,
      onAdvisory: (finding) => information.push(finding),
    }),
  ).toEqual(baseline);
  expect(information).toEqual([
    expect.stringMatching(
      /^FLOW-1: FSM playbook text could not prove .*<repair-history>/,
    ),
  ]);
  expect(aloneArms).toContain('inspected');
  expect(combinedArms).toEqual(aloneArms);
});
