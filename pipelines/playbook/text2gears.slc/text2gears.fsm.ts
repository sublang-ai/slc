// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { assign, fromPromise, setup } from 'xstate';

export const concurrentRoleSets = [] as const;

export type MachineInput = { readonly definition: string };
export type PendingBossQuestion = {
  questionId: 'transform';
  resumeStateId: 'transform';
  sourceItem: 'text2gears-1';
  asker: { kind: 'captain' };
  question: string;
};

type Continuation = {
  pendingBossQuestion?: PendingBossQuestion;
  bossReply?: string;
};

type Context = MachineInput &
  Continuation & {
    bossIntent?: string;
    lastError?: { name: string; message: string; stack?: string };
  };

export type MachineEvent =
  | { type: 'BOSS_TASK'; bossIntent: string }
  | { type: 'BOSS_INTERRUPT'; targetId: 'ready' | 'transform' | 'failed' }
  | { type: 'BOSS_REPLY'; answer: string; questionId?: string };

export type CaptainOutput =
  | { guard: 'compiled' }
  | { guard: 'rejected' }
  | { guard: 'needsBossReply'; question: string };

export type CaptainInput = MachineInput &
  Continuation & {
    stateId: 'transform';
    sourceItem: 'text2gears-1';
    prompt: string;
    result: Record<CaptainOutput['guard'], string>;
  };

function nonblank(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function resultOf(event: unknown): CaptainOutput | undefined {
  if (!event || typeof event !== 'object' || !('output' in event)) return;
  const value = event.output;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return;
  const keys = Reflect.ownKeys(value);
  const field = (key: string): unknown => {
    const desc = Object.getOwnPropertyDescriptor(value, key);
    return desc?.enumerable && 'value' in desc ? desc.value : undefined;
  };
  const guard = field('guard');
  if (keys.length === 1 && (guard === 'compiled' || guard === 'rejected'))
    return { guard };
  const question = field('question');
  if (keys.length === 2 && guard === 'needsBossReply' && nonblank(question)) {
    return { guard, question };
  }
}

function bossInterrupts(
  ids: readonly Extract<MachineEvent, { type: 'BOSS_INTERRUPT' }>['targetId'][],
) {
  return ids.map(
    (id) =>
      ({
        guard: ({
          context,
          event,
        }: {
          context: Context;
          event: MachineEvent;
        }) =>
          event.type === 'BOSS_INTERRUPT' &&
          event.targetId === id &&
          (id !== 'transform' ||
            (nonblank(context.bossIntent) && nonblank(context.definition))),
        target: '#' + id,
        reenter: true,
        actions: ['clearBossReplyContext', 'clearError'],
      }) as const,
  );
}

function resumableStates(ids: readonly PendingBossQuestion['resumeStateId'][]) {
  return ids.map(
    (id) =>
      ({
        guard: ({
          context,
          event,
        }: {
          context: Context;
          event: MachineEvent;
        }) => {
          const pending = context.pendingBossQuestion;
          return (
            event.type === 'BOSS_REPLY' &&
            nonblank(event.answer) &&
            (event.questionId === undefined || event.questionId === id) &&
            pending?.questionId === id &&
            pending.resumeStateId === id &&
            pending.sourceItem === 'text2gears-1' &&
            pending.asker?.kind === 'captain' &&
            nonblank(pending.question) &&
            nonblank(context.bossIntent) &&
            nonblank(context.definition)
          );
        },
        target: '#' + id,
        actions: 'saveReply',
      }) as const,
  );
}

function state(
  stateId: string,
  description: string,
  terminal?: 'success' | 'failure',
) {
  return {
    id: stateId,
    description,
    meta: {
      playbook: { stateId, description, ...(terminal ? { terminal } : {}) },
    },
  };
}

const start = {
  guard: 'validTask',
  target: '#transform',
  actions: ['clearBossReplyContext', 'clearError', 'saveTask'],
} as const;

const invalid = {
  target: '#failed',
  actions: ['clearBossReplyContext', 'invalidData'],
} as const;

export const text2gearsMachine = setup({
  types: {} as { context: Context; events: MachineEvent; input: MachineInput },
  actors: {
    captain: fromPromise<CaptainOutput, CaptainInput>(async () => {
      throw new Error('captain actor must be provided by the runner');
    }),
  },
  guards: {
    validTask: ({ context, event }) =>
      event.type === 'BOSS_TASK' &&
      nonblank(event.bossIntent) &&
      nonblank(context.definition),
  },
  actions: {
    saveTask: assign(({ event }) =>
      event.type === 'BOSS_TASK' ? { bossIntent: event.bossIntent } : {},
    ),
    clearError: assign({ lastError: undefined }),
    clearBossReplyContext: assign({
      pendingBossQuestion: undefined,
      bossReply: undefined,
    }),
    saveReply: assign(({ event }) =>
      event.type === 'BOSS_REPLY' ? { bossReply: event.answer } : {},
    ),
    setPendingBossQuestion: assign(({ event }) => {
      const result = resultOf(event);
      if (result?.guard !== 'needsBossReply') return {};
      const pendingBossQuestion: PendingBossQuestion = {
        questionId: 'transform',
        resumeStateId: 'transform',
        sourceItem: 'text2gears-1',
        asker: { kind: 'captain' },
        question: result.question,
      };
      return { pendingBossQuestion, bossReply: undefined };
    }),
    invalidData: assign({
      lastError: () => ({
        name: 'TypeError',
        message: 'Invalid Captain result or Boss reply.',
      }),
    }),
    rememberError: assign(({ event }) => {
      const error = 'error' in event ? event.error : undefined;
      const lastError =
        error instanceof Error
          ? {
              name: error.name,
              message: error.message,
              ...(typeof error.stack === 'string'
                ? { stack: error.stack }
                : {}),
            }
          : { name: 'Error', message: String(error) };
      return { lastError };
    }),
  },
}).createMachine({
  id: 'text2gears',
  initial: 'ready',
  context: ({ input }) => ({ definition: input.definition }),
  on: { BOSS_INTERRUPT: bossInterrupts(['ready', 'transform', 'failed']) },
  states: {
    ready: {
      ...state('ready', 'Waiting for a text-to-GEARS transformation request.'),
      tags: 'playbook.parked',
      on: { BOSS_TASK: start },
    },
    transform: {
      ...state('transform', 'Transforming the named text source into GEARS.'),
      tags: 'playbook.busy',
      invoke: {
        src: 'captain',
        input: ({ context }): CaptainInput => ({
          stateId: 'transform',
          sourceItem: 'text2gears-1',
          definition: context.definition,
          ...(context.pendingBossQuestion && context.bossReply !== undefined
            ? {
                pendingBossQuestion: context.pendingBossQuestion,
                bossReply: context.bossReply,
              }
            : {}),
          prompt: [
            'Follow the definition relayed between the `--- DEFINITION ---` and `--- END DEFINITION ---` lines exactly, adding no rules of your own: read the named Source and write the named Target as the definition specifies.',
            'If the Source cannot be transformed under the definition, do not guess: leave the Target unwritten and report the concrete reason.',
            '--- DEFINITION ---',
            '<definition>',
            '--- END DEFINITION ---',
          ].join('\n'),
          result: {
            compiled:
              'Captain wrote the named Target as the relayed definition specifies.',
            rejected:
              'Captain reported that the Source cannot be transformed under the relayed definition and left the Target unwritten.',
            needsBossReply:
              "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.",
          },
        }),
        onDone: [
          {
            guard: ({ event }) => resultOf(event)?.guard === 'compiled',
            target: 'compiled',
            actions: 'clearBossReplyContext',
          },
          {
            guard: ({ event }) => resultOf(event)?.guard === 'rejected',
            target: 'rejected',
            actions: 'clearBossReplyContext',
          },
          {
            guard: ({ event }) => resultOf(event)?.guard === 'needsBossReply',
            target: 'awaitBossReply',
            actions: 'setPendingBossQuestion',
          },
          invalid,
        ],
        onError: {
          target: 'failed',
          actions: ['clearBossReplyContext', 'rememberError'],
        },
      },
    },
    awaitBossReply: {
      ...state(
        'awaitBossReply',
        "Waiting for Boss to answer the acting agent's question.",
      ),
      tags: 'playbook.parked',
      on: {
        BOSS_TASK: start,
        BOSS_REPLY: [...resumableStates(['transform']), invalid],
      },
    },
    failed: {
      ...state('failed', 'Waiting for recovery after a transformation error.'),
      tags: 'playbook.parked',
      on: { BOSS_TASK: start },
    },
    compiled: {
      ...state(
        'compiled',
        'Captain wrote the named Target as the relayed definition specifies.',
        'success',
      ),
      type: 'final',
    },
    rejected: {
      ...state(
        'rejected',
        'Captain reported that the Source cannot be transformed under the relayed definition and left the Target unwritten.',
        'failure',
      ),
      type: 'final',
    },
  },
});
