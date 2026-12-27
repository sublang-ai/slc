// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { assign, fromPromise, setup } from 'xstate';

export const concurrentRoleSets = [] as const;
const stateId = 'transform';
const sourceItem = 'gears2fsm-1';
const prompt = [
  'Follow the definition relayed between the `--- DEFINITION ---` and `--- END DEFINITION ---` lines exactly, adding no rules of your own: read the named Source and write the named Target as the definition specifies.',
  'If the Source cannot be transformed under the definition, do not guess: leave the Target unwritten and report the concrete reason.',
  '--- DEFINITION ---',
  '<definition>',
  '--- END DEFINITION ---',
].join('\n');

export type MachineInput = { readonly definition: string };
export type PendingBossQuestion = {
  questionId: typeof stateId;
  resumeStateId: typeof stateId;
  sourceItem: typeof sourceItem;
  asker: { kind: 'captain' };
  question: string;
};
type Continuation = {
  pendingBossQuestion?: PendingBossQuestion;
  bossReply?: string;
};
export type CaptainInput = MachineInput &
  Continuation & {
    stateId: typeof stateId;
    sourceItem: typeof sourceItem;
    prompt: string;
    result: Record<CaptainOutput['guard'], string>;
  };
export type CaptainOutput =
  | { guard: 'compiled' }
  | { guard: 'rejected' }
  | { guard: 'needsBossReply'; question: string };

type Context = MachineInput &
  Continuation & {
    bossIntent?: string;
    lastError?: { name: string; message: string; stack?: string };
  };
type Reply = { type: 'BOSS_REPLY'; answer: string; questionId?: string };
type Interrupt = { type: 'BOSS_INTERRUPT'; targetId: 'ready' | 'transform' };
export type MachineEvent =
  Reply | Interrupt | { type: 'BOSS_INTENT'; bossIntent: string };

function text(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function record(
  value: unknown,
  keys: string[],
): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return (
    (proto === null || proto === Object.prototype) &&
    Reflect.ownKeys(value).length === keys.length &&
    keys.every((key) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      return descriptor?.enumerable && 'value' in descriptor;
    })
  );
}

function outcome(event: unknown): CaptainOutput | undefined {
  if (!event || typeof event !== 'object' || !('output' in event)) return;
  const value = event.output;
  if (
    record(value, ['guard']) &&
    (value.guard === 'compiled' || value.guard === 'rejected')
  )
    return { guard: value.guard };
  if (
    record(value, ['guard', 'question']) &&
    value.guard === 'needsBossReply' &&
    text(value.question)
  )
    return { guard: value.guard, question: value.question };
}

function validQuestion(q: unknown): q is PendingBossQuestion {
  return (
    record(q, [
      'questionId',
      'resumeStateId',
      'sourceItem',
      'asker',
      'question',
    ]) &&
    q.questionId === stateId &&
    q.resumeStateId === stateId &&
    q.sourceItem === sourceItem &&
    record(q.asker, ['kind']) &&
    q.asker.kind === 'captain' &&
    text(q.question)
  );
}

function bossInterrupts(ids: readonly Interrupt['targetId'][]) {
  return ids.map(
    (id) =>
      ({
        guard: ({ context, event }: { context: Context; event: Interrupt }) =>
          event.targetId === id &&
          (id === 'ready' ||
            (text(context.definition) && text(context.bossIntent))),
        target: '#' + id,
        reenter: true,
        actions: ['clearBossReplyContext', 'clearError'],
      }) as const,
  );
}

function resumableStates(ids: readonly (typeof stateId)[]) {
  return [
    ...ids.map(
      (id) =>
        ({
          guard: ({ context, event }: { context: Context; event: Reply }) =>
            validQuestion(context.pendingBossQuestion) &&
            context.pendingBossQuestion.resumeStateId === id &&
            (event.questionId === undefined || event.questionId === id) &&
            text(event.answer) &&
            text(context.definition) &&
            text(context.bossIntent),
          target: '#' + id,
          actions: 'saveReply',
        }) as const,
    ),
    invalid,
  ];
}

function metadata(
  stateId: string,
  description: string,
  terminal?: 'success' | 'failure',
) {
  return {
    id: stateId,
    description,
    meta: {
      playbook: {
        stateId,
        description,
        ...(terminal ? { terminal } : {}),
      },
    },
  };
}

const invalid = {
  target: '#failed',
  actions: ['clearBossReplyContext', 'invalidResult'],
} as const;
const start = {
  guard: 'validRequest',
  target: '#transform',
  actions: ['saveRequest', 'clearBossReplyContext', 'clearError'],
} as const;

export const gears2fsmMachine = setup({
  types: {
    context: {} as Context,
    input: {} as MachineInput,
    events: {} as MachineEvent,
  },
  actors: {
    captain: fromPromise<CaptainOutput, CaptainInput>(async () => {
      throw new Error('captain actor must be provided by the runner');
    }),
  },
  guards: {
    validRequest: ({ context, event }) =>
      event.type === 'BOSS_INTENT' &&
      text(event.bossIntent) &&
      text(context.definition),
  },
  actions: {
    saveRequest: assign(({ event }) =>
      event.type === 'BOSS_INTENT' ? { bossIntent: event.bossIntent } : {},
    ),
    saveReply: assign(({ event }) =>
      event.type === 'BOSS_REPLY' ? { bossReply: event.answer } : {},
    ),
    setPendingBossQuestion: assign(({ event }): Partial<Context> => {
      const accepted = outcome(event);
      if (accepted?.guard !== 'needsBossReply') return {};
      return {
        pendingBossQuestion: {
          questionId: stateId,
          resumeStateId: stateId,
          sourceItem,
          asker: { kind: 'captain' },
          question: accepted.question,
        },
        bossReply: undefined,
      };
    }),
    clearBossReplyContext: assign({
      pendingBossQuestion: undefined,
      bossReply: undefined,
    }),
    clearError: assign({ lastError: undefined }),
    invalidResult: assign({
      lastError: {
        name: 'TypeError',
        message: 'Invalid Captain result or Boss reply.',
      },
    }),
    rememberError: assign(({ event }) => {
      const error = 'error' in event ? event.error : undefined;
      return {
        lastError:
          error instanceof Error
            ? {
                name: error.name,
                message: error.message,
                ...(typeof error.stack === 'string'
                  ? { stack: error.stack }
                  : {}),
              }
            : { name: 'Error', message: String(error) },
      };
    }),
  },
}).createMachine({
  id: 'gears2fsm',
  context: ({ input }) => ({ definition: input?.definition }),
  initial: 'ready',
  on: { BOSS_INTERRUPT: bossInterrupts(['ready', 'transform']) },
  states: {
    ready: {
      ...metadata(
        'ready',
        'Waiting for a GEARS-to-FSM transformation request.',
      ),
      tags: 'playbook.parked',
      on: { BOSS_INTENT: start },
    },
    transform: {
      ...metadata(
        stateId,
        'Captain transforms the named GEARS source into an FSM.',
      ),
      tags: 'playbook.busy',
      invoke: {
        src: 'captain',
        input: ({ context }): CaptainInput => ({
          stateId,
          sourceItem,
          prompt,
          definition: context.definition,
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
            guard: ({ event }) => outcome(event)?.guard === 'compiled',
            target: 'compiled',
            actions: 'clearBossReplyContext',
          },
          {
            guard: ({ event }) => outcome(event)?.guard === 'rejected',
            target: 'rejected',
            actions: 'clearBossReplyContext',
          },
          {
            guard: ({ event }) => outcome(event)?.guard === 'needsBossReply',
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
      ...metadata(
        'awaitBossReply',
        "Waiting for Boss to answer the acting agent's question.",
      ),
      tags: 'playbook.parked',
      on: { BOSS_REPLY: resumableStates([stateId]), BOSS_INTENT: start },
    },
    failed: {
      ...metadata(
        'failed',
        'Transformation interrupted by an error. Waiting for recovery.',
      ),
      tags: 'playbook.parked',
      on: { BOSS_INTENT: start },
    },
    compiled: {
      ...metadata(
        'compiled',
        'Captain wrote the named Target as the relayed definition specifies.',
        'success',
      ),
      type: 'final',
    },
    rejected: {
      ...metadata(
        'rejected',
        'Captain reported that the Source cannot be transformed under the relayed definition and left the Target unwritten.',
        'failure',
      ),
      type: 'final',
    },
  },
});
