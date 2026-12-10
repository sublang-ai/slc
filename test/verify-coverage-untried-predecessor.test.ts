// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { randomUUID } from 'node:crypto';

import { expect, it } from 'vitest';
import { assign, fromPromise, setup } from 'xstate';

import { checkFsmCoverage } from '../src/verify.js';

interface AuditQuestion {
  questionId: string;
  resumeStateId: string;
  sourceItem: string;
  asker: { kind: 'role'; roleId: string };
  question: string;
}

interface AuditContext {
  entryEvent?: string;
  requestId?: string;
  predecessor?: 'cached' | 'validated';
  pendingBossQuestion?: AuditQuestion;
  answers: string[];
  acknowledgedAt?: Date;
}

interface AuditEvidence {
  arrivals: AuditContext[];
  completions: AuditContext[];
}

function auditMachine(
  evidence: AuditEvidence,
  shadowed: boolean,
  opaque: boolean,
) {
  const acceptsAudit = ({
    context,
    event,
  }: {
    context: AuditContext;
    event: { output: { guard: string } };
  }) =>
    event.output.guard === 'audited' &&
    context.entryEvent === 'START' &&
    context.predecessor === 'validated' &&
    context.answers.length === 2;

  return setup({
    types: {
      context: {} as AuditContext,
      events: {} as
        | { type: 'START' }
        | { type: 'BOSS_REPLY'; questionId: string; answer: string },
    },
    actors: {
      player: fromPromise(
        async (): Promise<{
          guard: string;
          question?: string;
        }> => {
          throw new Error('Coverage supplies the player result.');
        },
      ),
      playbook: fromPromise(async () => {
        throw new Error('Coverage supplies the child result.');
      }),
    },
  }).createMachine({
    id: 'auditDelivery',
    context: { answers: [] },
    initial: 'ready',
    states: {
      ready: {
        on: {
          START: {
            target: 'choose',
            actions: assign({
              entryEvent: ({ event }) => event.type,
              // Every actual START gets a different id, held across replies.
              requestId: () => randomUUID(),
            }),
          },
        },
      },
      choose: {
        id: 'choose',
        invoke: {
          src: 'player',
          input: () => ({
            stateId: 'choose',
            sourceItem: 'AUDIT-1',
            role: 'reviewer',
            prompt: 'Choose how to obtain the audit data.',
            result: {
              cached: 'Use the cached data.',
              refresh: 'Fetch fresh data.',
            },
          }),
          onDone: [
            {
              guard: ({ event }) => event.output.guard === 'cached',
              target: 'cached',
            },
            {
              guard: ({ event }) => event.output.guard === 'refresh',
              target: 'refresh',
            },
          ],
          onError: 'failed',
        },
      },
      cached: {
        id: 'cached',
        invoke: {
          src: 'playbook',
          input: () => ({
            stateId: 'cached',
            sourceItem: 'AUDIT-2',
            playbookId: 'read-cache',
            text: 'Read the cached audit data.',
          }),
          // Every successful completion seed reaches audit with stale data.
          onDone: {
            target: 'audit',
            actions: assign({ predecessor: 'cached' }),
          },
          onError: 'failed',
        },
      },
      refresh: {
        id: 'refresh',
        invoke: {
          src: 'player',
          input: () => ({
            stateId: 'refresh',
            sourceItem: 'AUDIT-3',
            role: 'reviewer',
            prompt: 'Fetch fresh audit data.',
            result: { fetched: 'The fresh data was fetched.' },
          }),
          onDone: {
            guard: ({ event }) => event.output.guard === 'fetched',
            target: 'validate',
          },
          onError: 'failed',
        },
      },
      validate: {
        id: 'validate',
        invoke: {
          src: 'player',
          input: () => ({
            stateId: 'validate',
            sourceItem: 'AUDIT-4',
            role: 'reviewer',
            prompt: 'Validate the fresh audit data.',
            result: { validated: 'The data was validated.' },
          }),
          onDone: {
            guard: ({ event }) => event.output.guard === 'validated',
            target: 'audit',
            actions: assign({ predecessor: 'validated' }),
          },
          onError: 'failed',
        },
      },
      audit: {
        id: 'audit',
        entry: ({ context }) => evidence.arrivals.push(context),
        invoke: {
          src: 'player',
          input: () => ({
            stateId: 'audit',
            sourceItem: 'AUDIT-5',
            role: 'reviewer',
            prompt: 'Audit the available data.',
            result: {
              audited: 'The audit is complete.',
              needsBossReply:
                'Output shall include `question: <verbatim text>`.',
            },
          }),
          onDone: [
            ...(shadowed ? [{ guard: acceptsAudit, target: 'failed' }] : []),
            {
              guard: acceptsAudit,
              target: 'done',
            },
            {
              guard: ({ event }) =>
                event.output.guard === 'needsBossReply' &&
                typeof event.output.question === 'string',
              target: 'awaitBossReply',
              actions: assign({
                pendingBossQuestion: ({ event }) => ({
                  questionId: 'audit',
                  resumeStateId: 'audit',
                  sourceItem: 'AUDIT-5',
                  asker: { kind: 'role', roleId: 'reviewer' },
                  question: event.output.question!,
                }),
              }),
            },
          ],
          onError: 'failed',
        },
      },
      awaitBossReply: {
        id: 'awaitBossReply',
        tags: 'playbook.parked',
        on: {
          BOSS_REPLY: {
            guard: ({ context, event }) =>
              event.questionId === context.pendingBossQuestion?.questionId &&
              event.answer.trim() !== '',
            target: 'audit',
            // A reply can progress the fresh route. On the stale route, a
            // repeated reply leaves the reached data unchanged.
            actions: assign({
              answers: ({ context, event }) =>
                context.predecessor === 'validated'
                  ? [...context.answers, event.answer]
                  : context.answers,
              acknowledgedAt: ({ context }) =>
                opaque && context.predecessor === 'validated'
                  ? new Date(0)
                  : context.acknowledgedAt,
            }),
          },
        },
      },
      failed: { tags: 'playbook.parked' },
      done: {
        type: 'final',
        entry: ({ context }) => evidence.completions.push(context),
      },
    },
  });
}

it.each([
  { shadowed: false, opaque: false, maxInvocations: 6 },
  { shadowed: false, opaque: true, maxInvocations: 6 },
  { shadowed: true, opaque: false, maxInvocations: 6 },
  { shadowed: false, opaque: false, maxInvocations: 5 },
])(
  'rotates past stalled replies with $maxInvocations invocations (shadowed $shadowed, opaque context $opaque)',
  async ({ shadowed, opaque, maxInvocations }) => {
    const evidence: AuditEvidence = { arrivals: [], completions: [] };
    const findings = await checkFsmCoverage(
      { machine: auditMachine(evidence, shadowed, opaque) },
      {
        artifactSchema: 3,
        coverage: { maxInvocations, maxAttempts: 16 },
      },
    );

    expect(evidence.arrivals[0]).toMatchObject({
      entryEvent: 'START',
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      predecessor: 'cached',
      answers: [],
    });
    expect(evidence.arrivals).toContainEqual(
      expect.objectContaining({
        requestId: expect.any(String),
        predecessor: 'cached',
        answers: [],
        pendingBossQuestion: expect.objectContaining({ questionId: 'audit' }),
      }),
    );
    expect(
      new Set(evidence.arrivals.map(({ requestId }) => requestId)).size,
    ).toBeGreaterThan(1);
    if (maxInvocations === 5) {
      expect(findings).toEqual([
        expect.stringMatching(
          /^state audit: result "audited" remains unproved:.*5-invocation path depth/,
        ),
        expect.stringMatching(
          /^state audit: onDone arm 0 remains unproved:.*5-invocation path depth/,
        ),
      ]);
      expect(evidence.completions).toEqual([]);
      return;
    }
    if (shadowed) {
      expect(findings).toEqual([
        expect.stringMatching(/^state audit: onDone arm 1 remains unproved:/),
      ]);
      expect(evidence.completions).toEqual([]);
      return;
    }
    expect(findings).toEqual([]);
    expect(evidence.completions).toContainEqual({
      entryEvent: 'START',
      requestId: expect.any(String),
      predecessor: 'validated',
      answers: [expect.stringMatching(/\S/), expect.stringMatching(/\S/)],
      acknowledgedAt: opaque ? new Date(0) : undefined,
      pendingBossQuestion: {
        questionId: 'audit',
        resumeStateId: 'audit',
        sourceItem: 'AUDIT-5',
        asker: { kind: 'role', roleId: 'reviewer' },
        question: expect.any(String),
      },
    });
  },
);
