// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { expect, it } from 'vitest';
import { assign, createActor, fromPromise, setup, waitFor } from 'xstate';
import { checkFailureCategory } from '../src/check-report.js';
import {
  checkFsmCoverage,
  fsmCoverageTestTimeout,
} from '../src/verify-coverage.js';

type Side = 'left' | 'right';
type Approval = boolean | string;
type Output = { guard: string; approval?: Approval };
type WorkerInput = { stateId: string };
type Context = {
  choice?: string;
  approvals: Partial<Record<Side, Approval>>;
};

const coverage = { maxInvocations: 24, maxAttempts: 512 };
const options = { artifactSchema: 3 as const, coverage };
const approvalText = 'ready-for-merge';
const worker = fromPromise<Output, WorkerInput>(async () => {
  throw new Error('Provide a scripted result.');
});

function joinMachine({
  choices = [],
  approval,
  join = 'enabled',
  rightAlreadyFinal = false,
}: {
  choices?: string[];
  approval?: Approval;
  join?: 'enabled' | 'disabled' | 'omitted';
  rightAlreadyFinal?: boolean;
} = {}) {
  const src = typeof approval === 'boolean' ? 'captain' : 'player';
  const region = (side: Side) => ({
    initial: 'work',
    states: {
      work: {
        id: side,
        invoke: {
          src,
          input: () => ({
            stateId: side,
            ...(src === 'player' ? { role: side } : {}),
            sourceItem: side,
            prompt: 'Review the proposal.',
            result: {
              ready:
                approval === undefined
                  ? 'The review is ready.'
                  : 'The review is ready. Output shall include `approval`.',
            },
          }),
          onDone: {
            guard: ({ event }: { event: { output: Output } }) =>
              event.output?.guard === 'ready',
            target: 'staged',
            actions: assign(
              ({
                context,
                event,
              }: {
                context: Context;
                event: { output: Output };
              }) => ({
                approvals: {
                  ...context.approvals,
                  [side]: event.output.approval,
                },
              }),
            ),
          },
          onError: '#failed',
        },
      },
      staged: { type: 'final' as const },
    },
  });
  return setup({
    types: {
      context: {} as Context,
      events: {} as { type: 'START' },
    },
    actors: { captain: worker, player: worker },
  }).createMachine({
    initial: 'ready',
    context: { approvals: {} },
    states: {
      ready: { on: { START: choices.length ? 'pick' : 'round' } },
      ...(choices.length
        ? {
            pick: {
              invoke: {
                src: 'captain' as const,
                input: () => ({
                  stateId: 'pick',
                  sourceItem: 'pick',
                  prompt: 'Choose a proposal.',
                  result: Object.fromEntries(
                    choices.map((choice) => [choice, `Choose ${choice}.`]),
                  ),
                }),
                onDone: choices.map((choice) => ({
                  guard: ({ event }: { event: { output: Output } }) =>
                    event.output?.guard === choice,
                  target: 'round',
                  actions: assign({ choice }),
                })),
                onError: 'failed',
              },
            },
          }
        : {}),
      round: {
        type: 'parallel',
        states: {
          left: region('left'),
          right: rightAlreadyFinal ? { type: 'final' } : region('right'),
        },
        ...(join === 'omitted'
          ? {}
          : {
              onDone: {
                guard:
                  join === 'disabled'
                    ? () => false
                    : ({ context }: { context: Context }) =>
                        context.choice === choices.at(-1) &&
                        context.approvals.left === approval &&
                        context.approvals.right === approval,
                target: 'complete',
              },
            }),
      },
      awaitBossReply: { tags: 'playbook.parked' },
      failed: { id: 'failed', tags: 'playbook.parked' },
      complete: { type: 'final' },
    },
  });
}

async function runToJoin(
  machine: ReturnType<typeof joinMachine>,
  { choice, approval }: { choice?: string; approval?: Approval },
) {
  const scripted = fromPromise<Output, WorkerInput>(async ({ input }) =>
    input.stateId === 'pick'
      ? { guard: choice! }
      : { guard: 'ready', approval },
  );
  const actor = createActor(
    machine.provide({ actors: { captain: scripted, player: scripted } }),
  );
  try {
    actor.start();
    actor.send({ type: 'START' });
    return await waitFor(
      actor,
      (snapshot) =>
        snapshot.status === 'done' ||
        snapshot.matches({ round: { left: 'staged', right: 'staged' } }),
      { timeout: 1000 },
    );
  } finally {
    actor.stop();
  }
}

const joinFinding = /^parallel state round: onDone join arm 0\b/;

it.each([60, 100])(
  'proves a join after the last of %i Captain results with the selected budget',
  async (count) => {
    const choices = Array.from({ length: count }, (_, i) => `result-${i + 1}`);
    const machine = joinMachine({ choices });
    expect((await runToJoin(machine, { choice: choices.at(-1) })).value).toBe(
      'complete',
    );
    const defaults = await checkFsmCoverage({ machine }, { artifactSchema: 3 });
    expect(defaults).toEqual([expect.stringMatching(joinFinding)]);
    expect(defaults[0]).toContain('exhausted 64-attempt path budget');
    expect(checkFailureCategory(defaults)).toBe('unverified');
    expect(await checkFsmCoverage({ machine }, options)).toEqual([]);
  },
);

it.each([
  { name: 'Captain booleans from both regions', approval: true },
  { name: 'a mined player string', approval: approvalText },
])(
  'does not report an artifact defect for a correct join requiring $name',
  async ({ approval }) => {
    const machine = joinMachine({ approval });
    expect((await runToJoin(machine, { approval })).value).toBe('complete');
    const findings = await checkFsmCoverage(
      { machine },
      { ...options, sourceText: `The proposal is '${approvalText}'.` },
    );
    if (findings.length > 0) {
      expect(findings).toEqual([expect.stringMatching(joinFinding)]);
      expect(checkFailureCategory(findings)).toBe('unverified');
    }
  },
);

it('refuses an explicitly disabled join after both regions finish', async () => {
  const machine = joinMachine({ join: 'disabled' });
  const snapshot = await runToJoin(machine, {});
  expect(snapshot.value).toEqual({
    round: { left: 'staged', right: 'staged' },
  });
  const findings = await checkFsmCoverage({ machine }, options);
  expect(findings).toEqual([expect.stringMatching(joinFinding)]);
  expect(checkFailureCategory(findings)).toBe('unverified');
});

it('accounts for join attempts beyond the default in the timeout estimate', () => {
  const machine = joinMachine({ rightAlreadyFinal: true });
  const control = joinMachine({ rightAlreadyFinal: true, join: 'omitted' });
  const joinAllowance = (maxAttempts: number) => {
    const budget = { maxInvocations: 1, maxAttempts, maxDurationMs: 1_800_000 };
    const total = fsmCoverageTestTimeout({ machine }, budget);
    expect(total).toBeLessThan(budget.maxDurationMs);
    return total - fsmCoverageTestTimeout({ machine: control }, budget);
  };
  expect(joinAllowance(65)).toBeGreaterThan(joinAllowance(64));
});
