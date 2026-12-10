// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { expect, it } from 'vitest';
import { assign, fromPromise, setup } from 'xstate';

import { checkFsmCoverage } from '../src/verify-coverage.js';

it.each([
  {
    name: 'keeps earlier arm parameters from filling the cap before an artifact status',
    reviewStatus: 97,
    sourceText: 'const reviewStatus = 97;',
  },
  {
    name: 'admits earlier arm parameters within the unused capacity',
    reviewStatus: 8,
    sourceText: '',
  },
  {
    name: 'keeps an earlier arm exclusion available before unrelated mined statuses',
    reviewStatus: 7,
    sourceText: 'const unrelated = [2, 3, 4, 5, 6, 8, 9, 10];',
    earlyStatuses: [7],
    excludesOtherNonzeroStatuses: true,
  },
  {
    name: 'retains the status excluded by an earlier inline guard',
    reviewStatus: 7,
    sourceText: 'const unrelated = [2, 3, 4, 5, 6, 8, 9, 10];',
    inlineEarlier: true,
    excludesOtherNonzeroStatuses: true,
  },
  {
    name: 'retains the status required by a selected named guard',
    reviewStatus: 7,
    sourceText: 'const unrelated = [2, 3, 4, 5, 6, 8, 9, 10];',
    earlyStatuses: [],
    namedSelected: true,
  },
])(
  '$name during script predecessor replay',
  async ({
    reviewStatus,
    sourceText,
    earlyStatuses = [2, 3, 4, 5, 6, 7, 8],
    excludesOtherNonzeroStatuses = false,
    inlineEarlier = false,
    namedSelected = false,
  }) => {
    const accepted: number[] = [];
    const machine = setup({
      types: {} as { context: { reviewStatus: number | undefined } },
      actors: {
        script: fromPromise(
          async (): Promise<{ guard: string; exitStatus: number }> => {
            throw new Error('Expected a scripted exit status.');
          },
        ),
        player: fromPromise(async (): Promise<{ guard: string }> => {
          throw new Error('Expected a scripted review result.');
        }),
      },
      guards: {
        needsReview: ({ event }) =>
          event.output.guard === 'attention' && event.output.exitStatus === 7,
        earlier: ({ event }, excludedStatuses: readonly number[]) =>
          (event.output.guard === 'clean' || excludesOtherNonzeroStatuses) &&
          !excludedStatuses.includes(event.output.exitStatus),
      },
    }).createMachine({
      id: 'scriptCandidateOrder',
      initial: 'ready',
      context: { reviewStatus: undefined },
      on: {
        BOSS_INTERRUPT: {
          guard: ({ event }) => event.targetId === 'inspect',
          target: '#inspect',
        },
      },
      states: {
        ready: { on: { START: 'inspect' } },
        inspect: {
          id: 'inspect',
          invoke: {
            src: 'script',
            input: () => ({
              stateId: 'inspect',
              sourceItem: 'FLOW-1',
              command: 'exit 0',
              result: {
                clean: 'The command exited with status zero.',
                attention: 'The command exited with a nonzero status.',
              },
            }),
            onDone: [
              {
                guard: inlineEarlier
                  ? ({ event }) => event.output.exitStatus !== 7
                  : { type: 'earlier', params: earlyStatuses },
                target: 'clean',
              },
              {
                guard: namedSelected
                  ? 'needsReview'
                  : ({ event }) =>
                      event.output.guard === 'attention' &&
                      (excludesOtherNonzeroStatuses ||
                        event.output.exitStatus === reviewStatus),
                target: 'review',
                actions: assign({
                  reviewStatus: ({ event }) => event.output.exitStatus,
                }),
              },
              { target: 'failed' },
            ],
            onError: 'failed',
          },
        },
        review: {
          id: 'review',
          invoke: {
            src: 'player',
            input: () => ({
              stateId: 'review',
              role: 'writer',
              sourceItem: 'FLOW-2',
              prompt: 'Review the script result.',
              result: { accepted: 'Review accepted.' },
            }),
            onDone: {
              guard: ({ context, event }) =>
                event.output.guard === 'accepted' &&
                context.reviewStatus === reviewStatus,
              target: 'accepted',
              actions: ({ context }) => accepted.push(context.reviewStatus!),
            },
            onError: 'failed',
          },
        },
        awaitBossReply: { id: 'awaitBossReply', tags: 'playbook.parked' },
        failed: { id: 'failed', tags: 'playbook.parked' },
        clean: { type: 'final' },
        accepted: { type: 'final' },
      },
    });
    expect(
      await checkFsmCoverage(
        { machine },
        {
          artifactSchema: 3,
          sourceText,
          coverage: { maxInvocations: 2, maxAttempts: 16 },
        },
      ),
    ).toEqual([]);
    expect(accepted.length).toBeGreaterThan(0);
    expect([...new Set(accepted)]).toEqual([reviewStatus]);
  },
);
