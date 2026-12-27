// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { assign, fromPromise, setup } from 'xstate';

export const concurrentRoleSets = [] as const;
export type MachineInput = { readonly definition: string };
export type PendingBossQuestion = {
  questionId: 'linking';
  resumeStateId: 'linking';
  sourceItem: 'link-1';
  asker: { kind: 'captain' };
  question: string;
};

type Continuation = {
  pendingBossQuestion?: PendingBossQuestion;
  bossReply?: string;
};

type Context = MachineInput &
  Continuation & {
    lastError?: { name: string; message: string; stack?: string };
  };

type JumpId = 'ready' | 'linking' | 'failed';
export type MachineEvent =
  | { type: 'START' }
  | { type: 'BOSS_INTERRUPT'; targetId: JumpId }
  | { type: 'BOSS_REPLY'; answer: string; questionId?: string };

export type CaptainInput = MachineInput &
  Continuation & {
    stateId: 'linking';
    sourceItem: 'link-1';
    prompt: string;
    result: Record<'compiled' | 'rejected' | 'needsBossReply', string>;
  };

export type CaptainOutput =
  | { guard: 'compiled' }
  | { guard: 'rejected' }
  | { guard: 'needsBossReply'; question: string };

function nonblank(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function resultOf(event: unknown): CaptainOutput | undefined {
  if (!event || typeof event !== 'object' || !('output' in event)) return;
  const value = event.output;
  if (!value || typeof value !== 'object') return;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return;
  const keys = Reflect.ownKeys(value);
  for (const key of keys) {
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (!field?.enumerable || !('value' in field)) return;
  }
  if (!keys.includes('guard') || !('guard' in value)) return;
  const guard = value.guard;
  if (keys.length === 1 && (guard === 'compiled' || guard === 'rejected'))
    return { guard };
  if (
    guard === 'needsBossReply' &&
    keys.length === 2 &&
    keys.includes('question') &&
    'question' in value &&
    nonblank(value.question)
  ) {
    return { guard, question: value.question };
  }
}

function bossInterrupts(ids: readonly JumpId[]) {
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
          (id !== 'linking' || typeof context.definition === 'string'),
        target: '#' + id,
        reenter: true,
        actions: 'resetRun',
      }) as const,
  );
}

function resumableStates(ids: readonly 'linking'[]) {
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
          const q = context.pendingBossQuestion;
          return (
            event.type === 'BOSS_REPLY' &&
            nonblank(event.answer) &&
            (event.questionId === undefined || event.questionId === id) &&
            q?.questionId === id &&
            q.resumeStateId === id &&
            q.sourceItem === 'link-1' &&
            q.asker?.kind === 'captain' &&
            nonblank(q.question) &&
            typeof context.definition === 'string'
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
  guard: ({ context }: { context: Context }) =>
    typeof context.definition === 'string',
  target: '#linking',
  actions: 'resetRun',
} as const;

const cleared = { pendingBossQuestion: undefined, bossReply: undefined };

export const machine = setup({
  types: {} as { context: Context; events: MachineEvent; input: MachineInput },
  actors: {
    captain: fromPromise<CaptainOutput, CaptainInput>(async () => {
      throw new Error('captain actor must be provided by the runner');
    }),
  },
  actions: {
    resetRun: assign(() => ({ ...cleared, lastError: undefined })),
    clearBossReplyContext: assign(() => cleared),
    setPendingBossQuestion: assign(({ event }): Continuation => {
      const result = resultOf(event);
      if (result?.guard !== 'needsBossReply') return cleared;
      return {
        pendingBossQuestion: {
          questionId: 'linking',
          resumeStateId: 'linking',
          sourceItem: 'link-1',
          asker: { kind: 'captain' },
          question: result.question,
        },
        bossReply: undefined,
      };
    }),
    saveReply: assign(({ event }) =>
      event.type === 'BOSS_REPLY' ? { bossReply: event.answer } : {},
    ),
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
          : {
              name: 'Error',
              message:
                typeof error === 'string'
                  ? error
                  : 'Captain invocation failed.',
            };
      return { ...cleared, lastError };
    }),
    invalidResult: assign(() => ({
      ...cleared,
      lastError: { name: 'Error', message: 'Invalid Captain result.' },
    })),
    invalidReply: assign(() => ({
      ...cleared,
      lastError: { name: 'Error', message: 'Invalid Boss reply.' },
    })),
  },
}).createMachine({
  id: 'link',
  initial: 'ready',
  context: ({ input }) => ({ definition: input.definition }),
  on: { BOSS_INTERRUPT: bossInterrupts(['ready', 'linking', 'failed']) },
  states: {
    ready: {
      ...state('ready', 'Waiting for an FSM-to-runtime linking request.'),
      tags: 'playbook.parked',
      on: { START: start },
    },
    linking: {
      ...state('linking', 'Captain is linking the FSM to the runtime.'),
      tags: 'playbook.busy',
      invoke: {
        src: 'captain',
        input: ({ context }): CaptainInput => ({
          stateId: 'linking',
          sourceItem: 'link-1',
          definition: context.definition,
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
          ...(context.pendingBossQuestion === undefined
            ? {}
            : { pendingBossQuestion: context.pendingBossQuestion }),
          ...(context.bossReply === undefined
            ? {}
            : { bossReply: context.bossReply }),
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
          { target: 'failed', actions: 'invalidResult' },
        ],
        onError: { target: 'failed', actions: 'rememberError' },
      },
    },
    awaitBossReply: {
      ...state(
        'awaitBossReply',
        "Waiting for Boss to answer the acting agent's question.",
      ),
      tags: 'playbook.parked',
      on: {
        START: start,
        BOSS_REPLY: [
          ...resumableStates(['linking']),
          { target: 'failed', actions: 'invalidReply' },
        ],
      },
    },
    failed: {
      ...state('failed', 'Linking stopped for recovery.'),
      tags: 'playbook.parked',
      on: { START: start },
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
