// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { expect, it } from 'vitest';
import { assign, createActor, fromPromise, setup, waitFor } from 'xstate';
import {
  checkFsmCoverage,
  checkGearsFsmArtifact,
} from '../src/verify-coverage.js';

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
  {
    actionOnlyRight = false,
    declaredField = false,
    publicStartOnly = false,
    throughChild = false,
    joined: orderedJoins,
    shadowJoin = false,
  }: {
    actionOnlyRight?: boolean;
    declaredField?: boolean;
    publicStartOnly?: boolean;
    throughChild?: boolean;
    joined?: Side[];
    shadowJoin?: boolean;
  } = {},
) {
  const validProposal = (output: typeof ready, context: Context) =>
    output?.guard === 'ready' &&
    (!declaredField || output.proposal === context.topic);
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
                      guard: ({
                        context,
                        event,
                      }: {
                        context: Context;
                        event: { output: typeof ready };
                      }) => validProposal(event.output, context),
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
                        validProposal(event.output, context) &&
                        context.first !== undefined &&
                        context.first !== side,
                      target: 'staged',
                      actions: [
                        () => lateCompletions.push(side),
                        assign(stage),
                      ],
                    },
                    {
                      guard: ({
                        context,
                        event,
                      }: {
                        context: Context;
                        event: { output: typeof ready };
                      }) => validProposal(event.output, context),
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
    on: publicStartOnly
      ? {}
      : {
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
            target: throughChild ? 'prepare' : 'proposals',
            actions: assign({ topic: ({ event }) => event.topic }),
          },
        },
      },
      ...(throughChild
        ? {
            prepare: {
              id: 'prepare',
              invoke: {
                src: 'playbook' as const,
                input: {
                  stateId: 'prepare',
                  playbookId: 'prepare',
                  text: 'Prepare the proposal request.',
                },
                onDone: 'proposals',
                onError: 'failed',
              },
            },
          }
        : {}),
      proposals: {
        id: 'proposals',
        type: 'parallel',
        states: { leftRegion: region('left'), rightRegion: region('right') },
        onDone: orderedJoins
          ? [
              {
                guard: ({ context }) =>
                  joinEnabled && (shadowJoin || context.first === 'left'),
                target: 'review',
                actions: () => orderedJoins.push('left'),
              },
              {
                guard: ({ context }) =>
                  joinEnabled && context.first === 'right',
                target: 'review',
                actions: () => orderedJoins.push('right'),
              },
            ]
          : {
              guard: ({ context }) =>
                joinEnabled && context.staged.length === 2,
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
    const result = declaredField ? { ...ready, proposal: 'new-design' } : ready;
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

it.each([false, true])(
  'covers both ordered joins to the same destination (START only: %s)',
  async (publicStartOnly) => {
    const joined: Side[] = [];
    const machine = parallelMachine(true, [], {
      publicStartOnly,
      declaredField: true,
      joined,
    });
    expect(
      await checkFsmCoverage({ machine }, { sourceText: "'new-design'" }),
    ).toEqual([]);
    expect(new Set(joined)).toEqual(new Set(['left', 'right']));
  },
);

it('leaves a shadowed join arm unproved even when the earlier arm reaches the same destination', async () => {
  const joined: Side[] = [];
  const machine = parallelMachine(true, [], {
    declaredField: true,
    joined,
    shadowJoin: true,
  });
  expect(
    await checkFsmCoverage({ machine }, { sourceText: "'new-design'" }),
  ).toEqual([
    expect.stringContaining(
      'parallel state proposals: onDone join arm 1 remains unproved under bounded branch-result probing',
    ),
  ]);
  expect(new Set(joined)).toEqual(new Set(['left']));
});

it('audits the join reached only after a public entry child completes', async () => {
  const options = {
    publicStartOnly: true,
    throughChild: true,
    declaredField: true,
  };
  const coverage = { sourceText: "'new-design'" };
  expect(
    await checkFsmCoverage(
      { machine: parallelMachine(true, [], options) },
      coverage,
    ),
  ).toEqual([]);
  expect(
    await checkFsmCoverage(
      { machine: parallelMachine(false, [], options) },
      coverage,
    ),
  ).toContainEqual(
    expect.stringContaining(
      'parallel state proposals: onDone join arm 0 remains unproved under bounded branch-result probing',
    ),
  );
});

interface JoinPathCase {
  name: string;
  order: readonly string[];
  settledRegion?: boolean;
  sequential?: boolean;
  rejectRight?: boolean;
  childRight?: boolean;
  cascaded?: boolean;
}

function joinPathMachine(options: JoinPathCase, disabled = false) {
  interface JoinContext {
    completed: string[];
    rejected: boolean;
  }
  const stage = (id: string, rejected = false) =>
    assign(({ context }: { context: JoinContext }) => ({
      completed: [...context.completed, id],
      rejected: context.rejected || rejected,
    }));
  const acting = (id: string, target: string) => ({
    id,
    invoke: {
      src: 'player' as const,
      input: () => ({
        stateId: id,
        role: id,
        sourceItem: id,
        prompt: 'Prepare a proposal.',
        result: { done: 'The proposal is ready.' },
      }),
      onDone: {
        guard: ({ event }: { event: { output: { guard: string } } }) =>
          event.output?.guard === 'done',
        target,
        actions: stage(id),
      },
      onError:
        options.rejectRight && id === 'right'
          ? { target: 'finished', actions: stage(id, true) }
          : '#failed',
    },
  });
  const nestedRegion = (id: string) => ({
    initial: 'acting',
    states: {
      acting: acting(id, 'finished'),
      finished: { type: 'final' as const },
    },
  });
  const child = {
    id: 'right',
    tags: 'playbook.suspended',
    invoke: {
      src: 'playbook' as const,
      input: {
        stateId: 'right',
        playbookId: 'review',
        text: 'Review the proposal.',
      },
      onDone: { target: 'finished', actions: stage('right') },
      onError: '#failed',
    },
  };
  const worker = fromPromise<{ guard: string }, { stateId: string }>(
    async () => {
      throw new Error('Provide the scripted result.');
    },
  );
  return setup({
    types: {
      context: {} as JoinContext,
      events: {} as
        { type: 'START' } | { type: 'BOSS_INTERRUPT'; targetId: string },
    },
    actors: { player: worker, playbook: worker },
  }).createMachine({
    id: 'stagedJoin',
    initial: 'ready',
    context: { completed: [], rejected: false },
    on: options.settledRegion
      ? {
          BOSS_INTERRUPT: {
            guard: ({ event }) => event.targetId === 'working',
            target: '#working',
          },
        }
      : {},
    states: {
      ready: { on: { START: 'working' } },
      working: {
        id: 'working',
        type: 'parallel',
        states: {
          leftRegion: {
            initial: options.cascaded ? 'subteam' : 'acting',
            states: {
              ...(options.cascaded
                ? {
                    subteam: {
                      type: 'parallel' as const,
                      states: {
                        first: nestedRegion('left'),
                        second: nestedRegion('last'),
                      },
                      onDone: { target: 'finished', actions: stage('subteam') },
                    },
                  }
                : {
                    acting: acting(
                      'left',
                      options.sequential ? 'subsequent' : 'finished',
                    ),
                    ...(options.sequential
                      ? { subsequent: acting('last', 'finished') }
                      : {}),
                  }),
              finished: { type: 'final' },
            },
          },
          rightRegion: {
            initial: 'acting',
            states: {
              acting: options.childRight ? child : acting('right', 'finished'),
              finished: { type: 'final' },
            },
          },
          ...(options.settledRegion
            ? { spare: { type: 'final' as const } }
            : {}),
        },
        onDone: {
          guard: ({ context }) =>
            !disabled &&
            (!options.rejectRight ||
              (context.rejected &&
                context.completed[0] === options.order[0])) &&
            (!options.childRight || context.completed.at(-1) === 'right') &&
            (!options.cascaded || context.completed.at(-1) === 'subteam'),
          target: 'complete',
        },
      },
      awaitBossReply: { tags: 'playbook.parked' },
      failed: { id: 'failed', tags: 'playbook.parked' },
      complete: { type: 'final' },
    },
  });
}

const joinPaths: JoinPathCase[] = [
  {
    name: 'an already-final third region',
    order: ['left', 'right'],
    settledRegion: true,
  },
  {
    name: 'a sequential acting branch',
    order: ['left', 'right', 'last'],
    sequential: true,
  },
  {
    name: 'a sibling rejection before the last completion',
    order: ['right', 'left'],
    rejectRight: true,
  },
  {
    name: 'a sibling rejection as the last completion',
    order: ['left', 'right'],
    rejectRight: true,
  },
  {
    name: 'a child finishing after its acting sibling',
    order: ['left', 'right'],
    childRight: true,
  },
  {
    name: 'an inner join completing the last outer region',
    order: ['right', 'left', 'last'],
    cascaded: true,
  },
];

it.each(joinPaths)('audits the reached join with $name', async (options) => {
  const machine = joinPathMachine(options);
  const finish = new Map<string, (reject: boolean) => void>();
  const worker = fromPromise<{ guard: string }, { stateId: string }>(
    ({ input }) =>
      new Promise((resolve, reject) => {
        finish.set(input.stateId, (fail) => {
          if (fail) reject(new Error('Unable to prepare a proposal.'));
          else resolve({ guard: 'done' });
        });
      }),
  );
  const actor = createActor(
    machine.provide({
      actors: { player: worker, playbook: worker },
    }),
  );
  try {
    actor.start();
    actor.send(
      options.settledRegion
        ? { type: 'BOSS_INTERRUPT', targetId: 'working' }
        : { type: 'START' },
    );
    for (const id of options.order) {
      finish.get(id)!(options.rejectRight === true && id === 'right');
      await waitFor(
        actor,
        (snapshot) => snapshot.context.completed.includes(id),
        { timeout: 1000 },
      );
    }
    expect(actor.getSnapshot().value).toBe('complete');
    expect(actor.getSnapshot().context.completed).toEqual(
      options.cascaded ? [...options.order, 'subteam'] : options.order,
    );
  } finally {
    actor.stop();
  }
  expect(await checkFsmCoverage({ machine })).toEqual([]);
  if (!options.rejectRight) {
    const findings = await checkFsmCoverage({
      machine: joinPathMachine(options, true),
    });
    expect(findings).toContainEqual(
      expect.stringContaining(
        'parallel state working: onDone join arm 0 remains unproved under bounded branch-result probing',
      ),
    );
    if (options.cascaded) expect(findings).toHaveLength(1);
  }
});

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
  for (const [coverage, limitation] of [
    [{ maxInvocations: 1 }, 'exhausted 1-invocation path depth'],
    [{ maxAttempts: 1 }, 'exhausted 1-attempt path budget'],
  ] as const) {
    expect(
      await checkFsmCoverage(
        { machine: parallelMachine(true) },
        { sourceText: "'new-design'", coverage },
      ),
    ).toContainEqual(
      expect.stringContaining(
        `parallel state proposals: onDone join arm 0 remains unproved under bounded branch-result probing: ${limitation}`,
      ),
    );
  }
});

it('reports a history relay unproved when parallel context can change', async () => {
  const template = 'Review the repair.\n> <repair-history>\nReport the result.';
  const noHistory = 'Review the repair.\nReport the result.';
  const earlierHistory = 'Repair from a previous attempt.';
  const laterHistory = 'Repair recorded while the review waits.';
  const render = (history: string) =>
    template.replace('<repair-history>', () =>
      history.replace(/\r?\n/g, (separator) => `${separator}> `),
    );
  const recordText = 'Record the repair.';
  const call = (stateId: string, sourceItem: string, text: string) => ({
    stateId,
    sourceItem,
    playbookId: stateId,
    text,
  });
  const identity = (stateId: string) => ({
    id: stateId,
    meta: { playbook: { stateId } },
  });
  const machine = setup({
    types: { context: {} as { history: string; recorded: boolean } },
    actors: {
      playbook: fromPromise<void, ReturnType<typeof call>>(async () => {
        throw new Error('Provide the scripted child result.');
      }),
    },
  }).createMachine({
    initial: 'ready',
    context: { history: '', recorded: false },
    states: {
      ready: {
        ...identity('ready'),
        on: {
          START: 'working',
          PREPARED: {
            target: 'working',
            actions: assign({ history: earlierHistory }),
          },
        },
      },
      working: {
        ...identity('working'),
        type: 'parallel',
        onDone: '#complete',
        states: {
          recording: {
            ...identity('recording'),
            initial: 'record',
            states: {
              record: {
                ...identity('record'),
                tags: 'playbook.suspended',
                invoke: {
                  src: 'playbook',
                  input: call('record', 'FLOW-1', recordText),
                  onDone: {
                    target: 'staged',
                    actions: assign({ history: laterHistory, recorded: true }),
                  },
                  onError: '#failed',
                },
              },
              staged: { ...identity('staged'), type: 'final' },
            },
          },
          reviewing: {
            ...identity('reviewing'),
            initial: 'review',
            states: {
              review: {
                ...identity('review'),
                tags: 'playbook.suspended',
                invoke: {
                  src: 'playbook',
                  input: ({ context }) => ({
                    stateId: 'review',
                    sourceItem: 'FLOW-2',
                    playbookId: 'review',
                    text: context.history ? render(context.history) : noHistory,
                  }),
                  onDone: [
                    {
                      guard: ({ context }) => context.recorded,
                      target: '#complete',
                    },
                    { target: 'reviewed' },
                  ],
                  onError: '#failed',
                },
              },
              reviewed: { ...identity('reviewed'), type: 'final' },
            },
          },
        },
      },
      awaitBossReply: {
        ...identity('awaitBossReply'),
        tags: 'playbook.parked',
      },
      failed: { ...identity('failed'), tags: 'playbook.parked' },
      complete: { ...identity('complete'), type: 'final' },
    },
  });

  for (const [event, first, text] of [
    ['START', 'record', noHistory],
    ['PREPARED', 'review', render(earlierHistory)],
  ]) {
    const finishes = new Map<string, () => void>();
    const inputs = new Map<string, string>();
    const actor = createActor(
      machine.provide({
        actors: {
          playbook: fromPromise(
            ({ input }) =>
              new Promise<void>((resolve) => {
                finishes.set(input.stateId, resolve);
                inputs.set(input.stateId, input.text);
              }),
          ),
        },
      }),
    );
    try {
      actor.start();
      actor.send({ type: event });
      expect(inputs.get('review')).toBe(text);
      finishes.get(first)!();
      await waitFor(
        actor,
        (snapshot) =>
          first === 'record'
            ? snapshot.context.history === laterHistory
            : snapshot.matches({ working: { reviewing: 'reviewed' } }),
        { timeout: 1000 },
      );
      expect(inputs.get('review')).toBe(text);
      finishes.get(first === 'record' ? 'review' : 'record')!();
      const final = await waitFor(
        actor,
        (snapshot) => snapshot.status === 'done',
        { timeout: 1000 },
      );
      expect(final.value).toBe('complete');
    } finally {
      actor.stop();
    }
  }

  const childItem = (id: string, target: string, text: string) =>
    `### ${id}\n\nCaptain shall call playbook \`${target}\`:\n${text
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n')}\n\n`;
  const gears =
    childItem('FLOW-1', 'record', recordText) +
    childItem('FLOW-2', 'review', template);
  const information: string[] = [];
  expect(
    await checkGearsFsmArtifact(
      gears,
      { machine },
      {
        onAdvisory: (finding) => information.push(finding),
      },
    ),
  ).toEqual([]);
  expect(information).toEqual([
    expect.stringMatching(
      /^FLOW-2: FSM playbook text could not prove .*<repair-history>/,
    ),
  ]);
});
