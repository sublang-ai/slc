// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { expect, it } from 'vitest';
import { assign, fromPromise, setup } from 'xstate';

import { checkFsmCoverage } from '../src/verify-coverage.js';

const eligiblePolicy = 'squash';

interface OpeningContext {
  requiredPolicy: string | undefined;
  policyChoice?: { value?: string };
  nonce: number;
}

interface PlayerOutput {
  guard: string;
  mergePolicy?: string;
}

function fixture(
  confirmation: 'ignored' | 'scalar' | 'nested' | 'presence' | 'enumerability',
  onPolicyCandidate?: () => void,
) {
  let nextNonce = 0;
  const inspectShape =
    confirmation === 'presence' || confirmation === 'enumerability';
  const policyChoice: { value?: string } = {};
  const arrivals: (OpeningContext & { predecessor: string })[] = [];
  const triedPolicy: (string | undefined)[] = [];
  const accepted: PlayerOutput[] = [];
  const machine = setup({
    types: {} as { context: OpeningContext },
    actors: {
      player: fromPromise(async (): Promise<PlayerOutput> => {
        throw new Error('Expected a scripted player completion.');
      }),
    },
  }).createMachine({
    id: 'declaredOpening',
    initial: 'ready',
    context: {
      requiredPolicy: inspectShape ? eligiblePolicy : undefined,
      policyChoice: confirmation === 'nested' ? policyChoice : undefined,
      nonce: 0,
    },
    states: {
      ready: { on: { BOSS_TASK: 'prepare' } },
      // Audit the opening before the standalone predecessor arm checks can
      // confirm the shared policy choice.
      openPullRequest: {
        id: 'openPullRequest',
        entry: [
          assign({ nonce: () => (inspectShape ? 0 : ++nextNonce) }),
          ({ context, event }) => {
            const confirmed = event.output.guard === 'confirmed';
            if (
              inspectShape &&
              (confirmed || confirmation === 'enumerability')
            ) {
              Object.defineProperty(context, 'approval', {
                value: undefined,
                configurable: true,
                enumerable: confirmed,
              });
            }
            arrivals.push({ ...context, predecessor: event.output.guard });
          },
        ],
        invoke: {
          src: 'player',
          input: () => ({
            stateId: 'openPullRequest',
            sourceItem: 'FLOW-2',
            role: 'coder',
            prompt: 'Open the pull request with the confirmed policy.',
            result: { opened: 'Output shall include `mergePolicy`.' },
          }),
          onDone: [
            ...(inspectShape
              ? [
                  {
                    guard: ({ context }: { context: OpeningContext }) =>
                      confirmation === 'presence'
                        ? !Object.hasOwn(context, 'approval')
                        : !Object.getOwnPropertyDescriptor(context, 'approval')
                            ?.enumerable,
                    target: 'failed',
                  },
                ]
              : []),
            {
              guard: ({ context, event }) => {
                if (event.output.guard !== 'opened') return false;
                const policy = event.output.mergePolicy;
                const requiredPolicy =
                  context.policyChoice?.value ?? context.requiredPolicy;
                // One varied field and one guarded arm make this candidate a
                // once-per-miss witness. The entry nonce has no effect here.
                if (policy === eligiblePolicy) {
                  triedPolicy.push(requiredPolicy);
                  onPolicyCandidate?.();
                }
                return typeof policy === 'string' && policy === requiredPolicy;
              },
              target: 'published',
            },
          ],
          onError: 'failed',
        },
      },
      prepare: {
        id: 'prepare',
        invoke: {
          src: 'player',
          input: () => ({
            stateId: 'prepare',
            sourceItem: 'FLOW-1',
            role: 'coder',
            prompt: 'Check the requested policy.',
            result: { pending: 'Pending.', confirmed: 'Confirmed.' },
          }),
          onDone: [
            {
              guard: ({ event }) => event.output.guard === 'pending',
              target: 'openPullRequest',
            },
            {
              guard: ({ event }) => event.output.guard === 'confirmed',
              target: 'openPullRequest',
              actions: assign(({ context }) => {
                if (context.policyChoice !== undefined) {
                  context.policyChoice.value = eligiblePolicy;
                  return {};
                }
                return {
                  requiredPolicy:
                    confirmation === 'scalar' || inspectShape
                      ? eligiblePolicy
                      : undefined,
                };
              }),
            },
          ],
          onError: 'failed',
        },
      },
      awaitBossReply: { id: 'awaitBossReply', tags: 'playbook.parked' },
      failed: { id: 'failed', tags: 'playbook.parked' },
      published: {
        type: 'final',
        entry: ({ event }) => accepted.push(event.output),
      },
    },
  });
  const check = (
    maxAttempts: number,
    signal?: AbortSignal,
    maxInvocations = 2,
  ) =>
    checkFsmCoverage(
      { machine },
      {
        artifactSchema: 3,
        sourceText: `const MERGE_POLICIES = ['${eligiblePolicy}'];`,
        timeoutMs: 300_000,
        coverage: { maxInvocations, maxAttempts, maxDurationMs: 600_000 },
        signal,
      },
    );
  return { check, arrivals, triedPolicy, accepted };
}

it('completes one declared-field miss per check across equivalent actual arrivals', async () => {
  const { check, arrivals, triedPolicy, accepted } = fixture('ignored');
  for (let run = 0; run < 2; run++) {
    const findings = await check(4);
    expect(findings.join('\n')).toMatch(
      /state openPullRequest: onDone arm 0 remains unproved: exhausted 4-attempt path budget/,
    );
    const visits = arrivals.splice(0);
    expect(visits.map(({ predecessor }) => predecessor)).toEqual(
      expect.arrayContaining(['pending', 'confirmed']),
    );
    expect(new Set(visits.map(({ nonce }) => nonce)).size).toBe(visits.length);
    expect(
      visits.every(({ requiredPolicy }) => requiredPolicy === undefined),
    ).toBe(true);
    expect(triedPolicy.splice(0)).toEqual([undefined]);
    expect(accepted).toEqual([]);
  }
});

it('charges actual failed opening replays to the attempt limit', async () => {
  const { check, triedPolicy, accepted } = fixture('scalar');
  expect((await check(3)).join('\n')).toMatch(
    /state openPullRequest: onDone arm 0 remains unproved: exhausted 3-attempt path budget/,
  );
  expect(triedPolicy.splice(0)).toEqual([undefined]);
  expect(accepted).toEqual([]);
});

it.each(['scalar', 'nested'] as const)(
  'finds a valid opening after a later predecessor changes the %s guard input',
  async (confirmation) => {
    const { check, arrivals, triedPolicy, accepted } = fixture(confirmation);
    expect(await check(512, undefined, 24)).toEqual([]);
    const first = arrivals.findIndex(
      ({ predecessor }) => predecessor === 'pending',
    );
    const later = arrivals.findIndex(
      ({ predecessor }) => predecessor === 'confirmed',
    );
    expect(first).toBeGreaterThanOrEqual(0);
    expect(later).toBeGreaterThan(first);
    expect(triedPolicy[0]).toBeUndefined();
    expect(triedPolicy).toContain(eligiblePolicy);
    expect(accepted).toContainEqual({
      guard: 'opened',
      mergePolicy: eligiblePolicy,
    });
    if (confirmation === 'nested') {
      expect(arrivals[first].policyChoice).toEqual({ value: eligiblePolicy });
      expect(arrivals[later].policyChoice).toBe(arrivals[first].policyChoice);
    }
  },
  300_000,
);

it('propagates cancellation during a declared-field search and can check again', async () => {
  const abort = new AbortController();
  const reason = new Error('stop while probing the opening policy');
  const { check, triedPolicy, accepted } = fixture('scalar', () =>
    abort.abort(reason),
  );

  await expect(check(4, abort.signal)).rejects.toBe(reason);
  expect(triedPolicy.splice(0)).toEqual([undefined]);
  expect(accepted).toEqual([]);

  expect(await check(4)).toEqual([]);
  expect(triedPolicy[0]).toBeUndefined();
  expect(accepted).toContainEqual({
    guard: 'opened',
    mergePolicy: eligiblePolicy,
  });
});

it.each(['presence', 'enumerability'] as const)(
  'rechecks the earlier guard when only property %s changes',
  async (confirmation) => {
    const { check, accepted } = fixture(confirmation);
    expect((await check(3)).join('\n')).toMatch(
      /openPullRequest: onDone arm 1 remains unproved/,
    );
    expect(accepted).toEqual([]);
    expect(await check(4)).toEqual([]);
    expect(accepted).toContainEqual({
      guard: 'opened',
      mergePolicy: eligiblePolicy,
    });
  },
);
