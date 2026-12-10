// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { expect, it } from 'vitest';
import { assign, createActor, fromPromise, setup, waitFor } from 'xstate';
import { checkFsmCoverage } from '../src/verify-coverage.js';

type Side = 'left' | 'right';
interface Context {
  topic: string;
  first?: Side;
  staged: Side[];
}

const ready: { guard: string; proposal?: string } = { guard: 'ready' };

function parallelMachine(
  joinEnabled: boolean,
  lateCompletions: Side[] = [],
  { actionOnlyRight = false, declaredField = false } = {},
) {
  const validProposal = (output: typeof ready) =>
    output?.guard === 'ready' &&
    (!declaredField ||
      (typeof output.proposal === 'string' && output.proposal.trim() !== ''));
  function region(side: Side) {
    const stage = ({ context }: { context: Context }) => ({
      first: context.first ?? side,
      staged: [...context.staged, side],
    });
    return {
      initial: 'working',
      states: {
        working: {
          id: side,
          invoke: {
            src: 'player' as const,
            input: () => ({
              stateId: side,
              role: side,
              sourceItem: side,
              prompt: 'Prepare a proposal.',
              result: {
                ready: declaredField
                  ? 'The proposal is ready. Output shall include `proposal: <proposal text>`.'
                  : 'The proposal is ready.',
              },
            }),
            onDone:
              actionOnlyRight && side === 'right'
                ? [
                    {
                      guard: ({ event }: { event: { output: typeof ready } }) =>
                        validProposal(event.output),
                      actions: assign(stage),
                    },
                  ]
                : [
                    {
                      guard: ({
                        context,
                        event,
                      }: {
                        context: Context;
                        event: { output: typeof ready };
                      }) =>
                        validProposal(event.output) &&
                        context.first !== undefined &&
                        context.first !== side,
                      target: 'staged',
                      actions: [
                        () => lateCompletions.push(side),
                        assign(stage),
                      ],
                    },
                    {
                      guard: ({ event }: { event: { output: typeof ready } }) =>
                        validProposal(event.output),
                      target: 'staged',
                      actions: assign(stage),
                    },
                    { target: '#failed' },
                  ],
            onError: '#failed',
          },
        },
        staged: { type: 'final' as const },
      },
    };
  }
  return setup({
    types: {
      context: {} as Context,
      events: {} as
        | { type: 'START'; topic: string }
        | { type: 'BOSS_INTERRUPT'; targetId: string },
    },
    actors: {
      player: fromPromise<typeof ready, { stateId: Side }>(async () => {
        throw new Error('Provide a live or scripted proposal.');
      }),
      playbook: fromPromise(async () => ({})),
    },
  }).createMachine({
    id: 'parallel-replay',
    initial: 'ready',
    context: { topic: '', staged: [] },
    on: {
      BOSS_INTERRUPT: {
        guard: ({ event }) => event.targetId === 'proposals',
        target: '#proposals',
        actions: assign({
          topic: 'new-design',
          first: undefined,
          staged: () => [],
        }),
      },
    },
    states: {
      ready: {
        on: {
          START: {
            guard: ({ event }) => event.topic === 'new-design',
            target: 'proposals',
            actions: assign({ topic: ({ event }) => event.topic }),
          },
        },
      },
      proposals: {
        id: 'proposals',
        type: 'parallel',
        states: { leftRegion: region('left'), rightRegion: region('right') },
        onDone: {
          guard: ({ context }) => joinEnabled && context.staged.length === 2,
          target: 'review',
        },
      },
      review: {
        id: 'review',
        invoke: {
          src: 'playbook',
          input: ({ context }) => {
            if (context.topic !== 'new-design' || context.staged.length !== 2)
              throw new Error('Both real proposals must be staged.');
            return {
              stateId: 'review',
              playbookId: 'review',
              text: context.staged.join(', '),
            };
          },
          onDone: 'complete',
          onError: 'failed',
        },
      },
      awaitBossReply: { id: 'awaitBossReply', tags: 'playbook.parked' },
      failed: { id: 'failed', tags: 'playbook.parked' },
      complete: { type: 'final' },
    },
  });
}

it.each([
  { name: 'a declared result field', declaredField: true },
  { name: 'a field-free result', declaredField: false },
])(
  'proves both sibling completion orderings and enters the child through the actual join with $name',
  async ({ declaredField }) => {
    const lateCompletions: Side[] = [];
    const machine = parallelMachine(true, lateCompletions, { declaredField });
    const result = declaredField
      ? { ...ready, proposal: 'Independently prepared design.' }
      : ready;
    for (const [first, second] of [
      ['left', 'right'],
      ['right', 'left'],
    ] as const) {
      const finishes = new Map<Side, (output: typeof ready) => void>();
      const actor = createActor(
        machine.provide({
          actors: {
            player: fromPromise(
              ({ input }) =>
                new Promise((resolve) => finishes.set(input.stateId, resolve)),
            ),
          },
        }),
      );
      try {
        actor.start();
        actor.send({ type: 'START', topic: 'new-design' });
        finishes.get(first)!(result);
        await waitFor(
          actor,
          (snapshot) => snapshot.context.staged.length === 1,
          {
            timeout: 1000,
          },
        );
        finishes.get(second)!(result);
        await waitFor(actor, (snapshot) => snapshot.status === 'done', {
          timeout: 1000,
        });
        expect(actor.getSnapshot().value).toBe('complete');
        expect(actor.getSnapshot().context.staged).toEqual([first, second]);
        expect(lateCompletions.at(-1)).toBe(second);
      } finally {
        actor.stop();
      }
    }
    lateCompletions.length = 0;
    expect(
      await checkFsmCoverage({ machine }, { sourceText: "'new-design'" }),
    ).toEqual([]);
    expect(new Set(lateCompletions)).toEqual(new Set(['left', 'right']));
  },
);

it('reports an unsupported action-only sibling ordering as unproved', async () => {
  const lateCompletions: Side[] = [];
  const machine = parallelMachine(true, lateCompletions, {
    actionOnlyRight: true,
  });
  const finishes = new Map<Side, (output: typeof ready) => void>();
  const actor = createActor(
    machine.provide({
      actors: {
        player: fromPromise(
          ({ input }) =>
            new Promise((resolve) => finishes.set(input.stateId, resolve)),
        ),
      },
    }),
  );
  try {
    actor.start();
    actor.send({ type: 'START', topic: 'new-design' });
    finishes.get('right')!(ready);
    await waitFor(actor, (snapshot) => snapshot.context.first === 'right', {
      timeout: 1000,
    });
    finishes.get('left')!(ready);
    await waitFor(actor, (snapshot) => snapshot.context.staged.length === 2, {
      timeout: 1000,
    });
    expect(lateCompletions).toEqual(['left']);
  } finally {
    actor.stop();
  }
  lateCompletions.length = 0;
  const findings = await checkFsmCoverage(
    { machine },
    { sourceText: "'new-design'" },
  );
  expect(findings).toContainEqual(
    expect.stringMatching(
      /^state left: onDone arm 0 remains unproved: .*unsupported sibling completion ordering through an action-only arm$/,
    ),
  );
  expect(lateCompletions).toEqual([]);
});

it('fails closed when the authored join is disabled', async () => {
  const findings = await checkFsmCoverage(
    { machine: parallelMachine(false) },
    { sourceText: "'new-design'" },
  );
  expect(findings).toContainEqual(
    expect.stringMatching(/parallel state proposals: onDone join arm 0/),
  );
  expect(findings).toContain(
    'state review: nested playbook onDone arm 0 has no reachable entry under probing (dead or unsupported entry path)',
  );
});

it('charges sibling completions against the reachable child depth', async () => {
  const findings = await checkFsmCoverage(
    { machine: parallelMachine(true) },
    { sourceText: "'new-design'", coverage: { maxInvocations: 2 } },
  );
  expect(findings).toContain(
    'state review: nested playbook onDone arm 0: exhausted 2-invocation path depth',
  );
});
