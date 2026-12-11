// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { describe, expect, it } from 'vitest';
import { assign, createActor, fromPromise, setup, waitFor } from 'xstate';

import { checkFsmCoverage } from '../src/verify-coverage.js';

// Opening (pr-1) and first request (pr-42) from the seven-script incident FSM.
// seven/pr.playbook/pr.fsm.ts SHA-256:
// 825d30a2bad04f366689349f2f815b1cd9cc7d55f8d1007eee775899b04d8191
// Keep the decimal-string opening path and replace subsequent work with finals.
const mergePolicies = ['repository', 'merge', 'squash', 'rebase'] as const;
const maxPullRequest = 2147483647;
const sourceText = `
  const MERGE_POLICIES = ['repository', 'merge', 'squash', 'rebase'];
  const MAX_PULL_REQUEST = 2147483647;
`;
const openingResult = {
  opened:
    'Output shall include `pullRequest: <confirmed pull request number>`, `pullRequestUrl: <confirmed URL>`, `pullRequestRepository`, `pullRequestBase`, `deliveryBranch`, `mergePolicy: <resolved policy>`, `publishedHead`, and `coderOutput`.',
  notPublished: 'Output shall include `coderOutput`.',
};

function nonBlank(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function outputOf(event: unknown): Record<string, unknown> | undefined {
  if (typeof event !== 'object' || event === null || !('output' in event))
    return undefined;
  const { output } = event;
  return typeof output === 'object' && output !== null && !Array.isArray(output)
    ? (output as Record<string, unknown>)
    : undefined;
}

function canonicalPullRequest(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^[0-9]+$/.test(value)) return undefined;
  const digits = value.replace(/^0+/, '');
  if (digits === '' || digits.length > 10) return undefined;
  const number = Number(digits);
  return number >= 1 && number <= maxPullRequest ? String(number) : undefined;
}

function acceptedOpening(event: unknown) {
  const output = outputOf(event);
  if (output?.guard !== 'opened') return undefined;
  const pullRequest = canonicalPullRequest(output.pullRequest);
  const mergePolicy = mergePolicies.find(
    (candidate) => candidate === output.mergePolicy,
  );
  const {
    pullRequestUrl,
    pullRequestRepository,
    pullRequestBase,
    deliveryBranch,
    publishedHead,
    coderOutput,
  } = output;
  if (
    pullRequest === undefined ||
    mergePolicy === undefined ||
    !nonBlank(pullRequestUrl) ||
    !nonBlank(pullRequestRepository) ||
    !nonBlank(pullRequestBase) ||
    !nonBlank(deliveryBranch) ||
    !nonBlank(publishedHead) ||
    typeof coderOutput !== 'string'
  )
    return undefined;
  return {
    pullRequest,
    pullRequestUrl,
    pullRequestRepository,
    pullRequestBase,
    deliveryBranch,
    mergePolicy,
    publishedHead,
    originalEvaluatedRevision: publishedHead,
    openingReport: coderOutput,
    publishedBy: 'opening' as const,
  };
}

type OpeningContext = {
  callerInput?: string;
  requestKey?: string;
  repairHistory: string[];
} & Partial<NonNullable<ReturnType<typeof acceptedOpening>>>;

function observation() {
  return {
    requests: [] as {
      output: Record<string, unknown> | undefined;
      context: OpeningContext;
    }[],
    scriptOutputs: [] as (Record<string, unknown> | undefined)[],
  };
}

const task = 'Deliver the reviewed branch.';
const concreteOpening = {
  guard: 'opened',
  pullRequest: '00108',
  pullRequestUrl: 'https://github.example/owner/repo/pull/108',
  pullRequestRepository: 'github.example/owner/repo',
  pullRequestBase: 'main',
  deliveryBranch: 'delivery',
  mergePolicy: 'squash',
  publishedHead: 'a'.repeat(40),
  coderOutput: 'The reviewed head was published.',
};

function fixture(
  observed: ReturnType<typeof observation>,
  { output = concreteOpening, shadowed = false } = {},
) {
  const openingGuard = ({ event }: { event: unknown }) =>
    acceptedOpening(event) !== undefined;
  return setup({
    types: {} as {
      context: OpeningContext;
      events: { type: 'BOSS_TASK'; callerInput?: string };
      input: { callerInput?: string };
    },
    actors: {
      player: fromPromise(async () => output),
      script: fromPromise(async () => ({
        guard: 'requestReady',
        exitStatus: 0,
      })),
    },
    actions: {
      recordScriptOutput: ({ event }) => {
        observed.scriptOutputs.push(outputOf(event));
      },
    },
  }).createMachine({
    id: 'pr',
    initial: 'ready',
    context: ({ input }) => ({
      callerInput: input?.callerInput,
      repairHistory: [],
    }),
    states: {
      ready: {
        id: 'ready',
        on: {
          BOSS_TASK: {
            guard: ({ context, event }) =>
              nonBlank(event.callerInput) || nonBlank(context.callerInput),
            target: 'openPullRequest',
            actions: assign({
              callerInput: ({ context, event }) =>
                nonBlank(event.callerInput)
                  ? event.callerInput
                  : context.callerInput,
              requestKey: 'opening-entry',
            }),
          },
        },
      },
      openPullRequest: {
        id: 'openPullRequest',
        invoke: {
          src: 'player',
          input: ({ context }) => ({
            stateId: 'openPullRequest',
            role: 'coder',
            sourceItem: 'pr-1',
            prompt: 'Publish the reviewed branch and open its pull request.',
            callerInput: context.callerInput,
            result: openingResult,
          }),
          onDone: [
            ...(shadowed ? [{ guard: openingGuard, target: 'failed' }] : []),
            {
              guard: openingGuard,
              target: 'requestMerge',
              actions: assign(({ event }) => acceptedOpening(event) ?? {}),
            },
            {
              guard: ({ event }) =>
                event.output.guard === 'notPublished' &&
                typeof event.output.coderOutput === 'string',
              target: 'notPublished',
            },
            { target: 'failed' },
          ],
          onError: 'failed',
        },
      },
      requestMerge: {
        id: 'requestMerge',
        entry: ({ context, event }) => {
          observed.requests.push({ output: outputOf(event), context });
        },
        invoke: {
          src: 'script',
          input: () => ({
            stateId: 'requestMerge',
            sourceItem: 'pr-42',
            command: 'true',
            result: {
              requestReady: 'The command exited with status zero.',
              confirmOnly: 'The command exited with a nonzero status.',
            },
          }),
          onDone: [
            {
              guard: ({ context, event }) =>
                context.publishedBy === 'opening' &&
                event.output.guard === 'requestReady',
              target: 'waitForChecks',
              actions: 'recordScriptOutput',
            },
            {
              guard: ({ event }) => event.output.guard === 'confirmOnly',
              target: 'confirmMerge',
              actions: 'recordScriptOutput',
            },
            { target: 'failed' },
          ],
          onError: 'failed',
        },
      },
      awaitBossReply: { id: 'awaitBossReply', tags: 'playbook.parked' },
      failed: { id: 'failed', tags: 'playbook.parked' },
      notPublished: { id: 'notPublished', type: 'final' },
      waitForChecks: { id: 'waitForChecks', type: 'final' },
      confirmMerge: { id: 'confirmMerge', type: 'final' },
    },
  });
}

const checkOptions = {
  artifactSchema: 3,
  sourceText,
  machineInput: { callerInput: task },
  coverage: { maxInvocations: 2, maxAttempts: 4 },
} as const;

describe('valid declared opening results through public entry', () => {
  it.each([
    ['decimal and allowed policy', concreteOpening, 'waitForChecks'],
    ['invalid decimal', { ...concreteOpening, pullRequest: '#108' }, 'failed'],
    [
      'unknown policy',
      { ...concreteOpening, mergePolicy: 'unknown' },
      'failed',
    ],
  ] as const)(
    'independently drives the real entry with %s',
    async (_, output, target) => {
      const observed = observation();
      const actor = createActor(fixture(observed, { output }), {
        input: { callerInput: task },
      });
      try {
        actor.start();
        actor.send({ type: 'BOSS_TASK' });
        await waitFor(actor, (snapshot) => snapshot.value === target, {
          timeout: 1000,
        });
        if (target === 'waitForChecks') {
          expect(observed.requests).toHaveLength(1);
          expect(observed.requests[0].context.pullRequest).toBe('108');
        } else {
          expect(observed.requests).toEqual([]);
          expect(observed.scriptOutputs).toEqual([]);
        }
      } finally {
        actor.stop();
      }
    },
  );

  it('covers the ordered opening and request script with a complete declared result', async () => {
    const observed = observation();
    expect(
      await checkFsmCoverage({ machine: fixture(observed) }, checkOptions),
    ).toEqual([]);
    expect(observed.requests.length).toBeGreaterThan(0);
    for (const { output, context } of observed.requests) {
      expect(output).toEqual({
        guard: 'opened',
        pullRequest: expect.stringMatching(/^[0-9]+$/),
        mergePolicy: context.mergePolicy,
        pullRequestUrl: 'coverage:pullRequestUrl',
        pullRequestRepository: 'coverage:pullRequestRepository',
        pullRequestBase: 'coverage:pullRequestBase',
        deliveryBranch: 'coverage:deliveryBranch',
        publishedHead: 'coverage:publishedHead',
        coderOutput: 'coverage:coderOutput',
      });
      expect(mergePolicies).toContain(context.mergePolicy);
      expect(context).toEqual({
        callerInput: task,
        requestKey: 'opening-entry',
        repairHistory: [],
        pullRequest: canonicalPullRequest(output?.pullRequest),
        mergePolicy: output?.mergePolicy,
        pullRequestUrl: output?.pullRequestUrl,
        pullRequestRepository: output?.pullRequestRepository,
        pullRequestBase: output?.pullRequestBase,
        deliveryBranch: output?.deliveryBranch,
        publishedHead: output?.publishedHead,
        originalEvaluatedRevision: output?.publishedHead,
        openingReport: output?.coderOutput,
        publishedBy: 'opening',
      });
    }
    expect(observed.scriptOutputs).toEqual(
      expect.arrayContaining([
        { guard: 'requestReady', exitStatus: 0 },
        { guard: 'confirmOnly', exitStatus: 1 },
      ]),
    );
  });

  it('reports a shadowed opening arm without entering the request script', async () => {
    const observed = observation();
    const findings = await checkFsmCoverage(
      { machine: fixture(observed, { shadowed: true }) },
      { ...checkOptions, coverage: { maxInvocations: 2, maxAttempts: 1 } },
    );
    expect(findings.join('\n')).toMatch(
      /state openPullRequest: onDone arm 1 remains unproved/,
    );
    expect(observed.requests).toEqual([]);
    expect(observed.scriptOutputs).toEqual([]);
  });
});

describe('declared result guidance through public interrupt', () => {
  it.each([
    'decimal string',
    'flat historical binding',
    'only a number',
    'undeclared field',
  ] as const)('checks %s through the ordered arm', async (variant) => {
    const accepted: (Record<string, unknown> | undefined)[] = [];
    const historical = variant === 'flat historical binding';
    const parameters = { route: 'verified-route', revision: 8719 };
    const machine = setup({
      types: {} as { events: { type: 'BOSS_INTERRUPT'; targetId: string } },
      actors: {
        player: fromPromise(async () => {
          throw new Error('Coverage must supply the player result.');
        }),
      },
      guards: {
        matches: ({ event }, params: typeof parameters) => {
          const output = outputOf(event);
          return (
            output?.guard === 'verified' &&
            (variant !== 'undeclared field' ||
              typeof output.extra === 'string') &&
            output.revision ===
              (variant === 'only a number'
                ? params.revision
                : String(params.revision)) &&
            Object.getOwnPropertyDescriptor(output, 'route')?.value ===
              params.route
          );
        },
      },
    }).createMachine({
      id: 'interruptibleValidation',
      initial: 'ready',
      on: {
        BOSS_INTERRUPT: {
          guard: ({ event }) => event.targetId === 'validate',
          target: '#validate',
        },
      },
      states: {
        ready: { id: 'ready', tags: 'playbook.parked' },
        validate: {
          id: 'validate',
          invoke: {
            src: 'player',
            input: () => ({
              ...(historical
                ? { player: 'Coder' }
                : { stateId: 'validate', role: 'coder' }),
              sourceItem: 'FLOW-1',
              prompt: 'Verify the selected revision.',
              result: {
                verified:
                  'Output shall include `guard`, `revision`, `route`, `__proto__`, and `report`.',
              },
            }),
            onDone: {
              guard: { type: 'matches', params: parameters },
              target: 'accepted',
            },
            onError: 'failed',
          },
        },
        accepted: {
          id: 'accepted',
          type: 'final',
          entry: ({ event }) => {
            accepted.push(outputOf(event));
          },
        },
        awaitBossReply: { id: 'awaitBossReply', tags: 'playbook.parked' },
        failed: { id: 'failed', tags: 'playbook.parked' },
      },
    });

    const findings = await checkFsmCoverage(
      { machine },
      {
        artifactSchema: historical ? 1 : 3,
        coverage: { maxInvocations: 1, maxAttempts: 1 },
      },
    );
    if (variant === 'only a number' || variant === 'undeclared field') {
      expect(findings.join('\n')).toMatch(/state validate: result "verified"/);
      expect(findings.join('\n')).toMatch(/state validate: onDone arm 0/);
      expect(accepted).toEqual([]);
    } else {
      expect(findings).toEqual([]);
      expect(accepted.length).toBeGreaterThan(0);
      for (const output of accepted) {
        expect(output).toEqual({
          guard: 'verified',
          revision: String(parameters.revision),
          route: parameters.route,
          ['__proto__']: 'coverage:__proto__',
          report: 'coverage:report',
        });
      }
    }
  });
});
