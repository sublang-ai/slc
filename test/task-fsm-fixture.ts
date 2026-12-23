// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/** One delegated-role GEARS item and a real XState FSM conformant to it. */
export const repository = dirname(dirname(fileURLToPath(import.meta.url)));
export const GEARS =
  'Roles:\n\n- Agent\n\n### TASK-1\n\nCaptain shall prompt Agent:\n\n> Carry out <boss-intent>.\n';
export const fsm = (invalid = false, prompt = 'Carry out <boss-intent>.') => `
import { assign, fromPromise, setup } from 'xstate';
export const concurrentRoleSets = [] as const;
export const machine = setup({
  types: {
    context: {} as { bossIntent: string; pendingBossQuestion?: { questionId: string; resumeStateId: string; sourceItem: string; asker: { kind: 'role'; roleId: 'agent' }; question: string }; bossReply?: string; failure?: string },
    input: {} as { bossIntent?: string },
    events: {} as { type: 'BOSS_REPLY'; answer: string } | { type: 'NO_ACTION' },
    ${invalid ? 'output: {} as void,' : ''}
  },
  actors: { player: fromPromise(async () => { throw new Error('runner provides player'); }) },
  actions: {
    rememberQuestion: assign({ pendingBossQuestion: ({ event }) => ({ questionId: 'work', resumeStateId: 'work', sourceItem: 'TASK-1', asker: { kind: 'role' as const, roleId: 'agent' as const }, question: String((event as { output?: { question?: unknown } }).output?.question ?? 'Which output is required?') }) }),
    rememberBossReply: assign({ bossReply: ({ event }) => (event.type === 'BOSS_REPLY' ? event.answer : undefined) }),
    rememberFailure: assign({ failure: ({ event }) => String((event as { error?: unknown }).error ?? 'player failed') }),
  },
  guards: {
    playerDone: ({ event }) => (event as { output?: { guard?: string } }).output?.guard === 'done',
    playerAskedBoss: ({ event }) => (event as { output?: { guard?: string; question?: string } }).output?.guard === 'needsBossReply' && typeof (event as { output?: { question?: unknown } }).output?.question === 'string' && (event as { output?: { question?: string } }).output!.question!.trim() !== '',
    bossReplyIsNonblank: ({ event }) => event.type === 'BOSS_REPLY' && event.answer.trim() !== '',
  },
}).createMachine({
  context: ({ input }) => ({ bossIntent: input.bossIntent ?? '' }),
  initial: 'work',
  states: {
    work: {
      id: 'work',
      tags: ['playbook.busy'],
      meta: { playbook: { stateId: 'work', role: 'agent' } },
      invoke: {
        src: 'player',
        input: ({ context }) => ({
          stateId: 'work', sourceItem: 'TASK-1', role: 'agent',
          prompt: ${JSON.stringify(prompt)}, bossIntent: context.bossIntent,
          pendingBossQuestion: context.pendingBossQuestion, bossReply: context.bossReply,
          result: { done: 'Done.', needsBossReply: 'Output shall include \`question:\`' },
        }),
        onDone: [
          { guard: 'playerDone', target: 'done' },
          { guard: 'playerAskedBoss', target: 'awaitBossReply', actions: 'rememberQuestion' },
        ],
        onError: { target: 'failed', actions: 'rememberFailure' },
      },
    },
    awaitBossReply: {
      id: 'awaitBossReply',
      tags: ['playbook.suspended'],
      meta: { playbook: { stateId: 'awaitBossReply' } },
      on: { BOSS_REPLY: { guard: 'bossReplyIsNonblank', target: 'work', actions: 'rememberBossReply' } },
    },
    failed: {
      id: 'failed',
      tags: ['playbook.parked'],
      type: 'final',
      meta: { playbook: { stateId: 'failed', terminal: 'failure' } },
    },
    done: {
      id: 'done',
      type: 'final',
      meta: { playbook: { stateId: 'done', terminal: 'success' } },
    },
  },
});
`;
