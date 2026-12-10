// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

import { checkFsmCoverage, loadFsmModule } from '../src/verify.js';

const fixture = new URL(
  './fixtures/validating-opening/seven-pr.fsm.ts.txt',
  import.meta.url,
);
const coverage = {
  maxInvocations: 24,
  maxAttempts: 512,
  maxDurationMs: 600_000,
};
const callerDeadline = 300_000;
const [pullRequestRead, policyRead, otherReads] = [
  '  const pullRequest = canonicalPullRequest(output.pullRequest);',
  '  const policy = MERGE_POLICIES.find(candidate => candidate === output.mergePolicy);',
  '  const { pullRequestUrl, pullRequestRepository, pullRequestBase, deliveryBranch, publishedHead, coderOutput } = output;',
];

const variants = [
  {
    name: 'the opening rejects every candidate policy',
    before: policyRead,
    after:
      '  const policy = MERGE_POLICIES.find(candidate => candidate === output.mergePolicy && false);',
    hash: '5e6a1a7f5a2245148d1d9809ea6e16aa6a0411c0ec1446ff67d8e7e80eed25fd',
    mayOpen: false,
  },
  {
    name: 'the opening requires a numeric policy index',
    before: policyRead,
    after:
      "  const policy = typeof output.mergePolicy === 'number' ? MERGE_POLICIES[output.mergePolicy] : undefined;",
    mayOpen: false,
  },
  {
    name: 'the opening reads the other fields before the policy and PR number',
    before: [pullRequestRead, policyRead, otherReads].join('\n'),
    after: [otherReads, policyRead, pullRequestRead].join('\n'),
    hash: '1cafb749091c5820985b70635ff4088fb8d1986c1e0071cbe0d1d2d7e486d8c5',
    mayOpen: true,
  },
] as const;

function sha256(source: string): string {
  return createHash('sha256').update(source).digest('hex');
}

// Retain the real entry and ordered opening arms. End the projection after
// the first script and observe its entry in place of the delivery journal.
// The checker still mines candidates from the complete, uninstrumented FSM.
const projection = `
import { types } from 'node:util';

export const arrivals = { opening: [], request: [] };
export const openingProbes = new Map();
const { states } = prMachine.config;
const [question, opened, notPublished, malformedOpening] = states.openPullRequest.invoke.onDone;

function observeOpeningProbe(event) {
  const output = outputOf(event);
  if (!output || types.isProxy(output) || output.guard !== 'opened') return;
  if (!Object.hasOwn(output, 'pullRequest') || !Object.hasOwn(output, 'mergePolicy')) return;
  const changed = Object.entries(output).filter(([field, value]) =>
    field !== 'guard' && value !== 'coverage:' + field,
  );
  if (changed.length === 1) openingProbes.set(event, JSON.stringify(changed[0]));
}

export const openingProjection = machineSetup.createMachine({
  ...prMachine.config,
  states: {
    ready: states.ready,
    openPullRequest: {
      ...states.openPullRequest,
      entry: ({ event }) => arrivals.opening.push(event.type),
      invoke: {
        ...states.openPullRequest.invoke,
        onDone: [
          question,
          {
            ...opened,
            guard: ({ event }) => {
              observeOpeningProbe(event);
              return opened.guard({ event });
            },
          },
          {
            ...notPublished,
            guard: ({ event }) => {
              openingProbes.delete(event);
              return notPublished.guard({ event });
            },
          },
          malformedOpening,
        ],
      },
    },
    requestMerge: {
      ...states.requestMerge,
      entry: ({ event, context }) => arrivals.request.push({
        output: outputOf(event),
        pullRequest: context.pullRequest,
        mergePolicy: context.mergePolicy,
        publishedBy: context.publishedBy,
      }),
    },
    awaitBossReply: {
      ...states.awaitBossReply,
      on: { BOSS_REPLY: [resumableStates(['openPullRequest'])[0], states.awaitBossReply.on.BOSS_REPLY.at(-1)] },
    },
    failed: states.failed,
    notPublished: states.notPublished,
    waitForChecks: { id: 'waitForChecks', tags: 'playbook.parked' },
    waitForRepairedChecks: { id: 'waitForRepairedChecks', tags: 'playbook.parked' },
    mergePullRequest: { id: 'mergePullRequest', tags: 'playbook.parked' },
  },
});
`;

it.each(variants)(
  'finishes bounded replay when $name',
  async (variant) => {
    // Reconstruct the archived LF bytes on checkouts with CRLF conversion.
    const archived = (await readFile(fixture, 'utf8')).replaceAll('\r\n', '\n');
    expect(sha256(archived)).toBe(
      '825d30a2bad04f366689349f2f815b1cd9cc7d55f8d1007eee775899b04d8191',
    );
    const parts = archived.split(variant.before);
    expect(parts).toHaveLength(2);
    const sourceText = parts.join(variant.after);
    if ('hash' in variant) expect(sha256(sourceText)).toBe(variant.hash);

    const root = await mkdtemp(join(tmpdir(), 'slc-seven-script-opening-'));
    try {
      await symlink(
        fileURLToPath(new URL('../node_modules', import.meta.url)),
        join(root, 'node_modules'),
        'junction',
      );
      await writeFile(join(root, 'package.json'), '{"type":"module"}');
      const path = join(root, 'pr.fsm.ts');
      await writeFile(path, sourceText + projection);
      const { arrivals, openingProbes, openingProjection } =
        (await loadFsmModule(path)) as {
          arrivals: {
            opening: string[];
            request: {
              output: { guard?: string } | undefined;
              pullRequest: string | undefined;
              mergePolicy: string | undefined;
              publishedBy: string | undefined;
            }[];
          };
          openingProbes: ReadonlyMap<object, string>;
          openingProjection: unknown;
        };
      const started = performance.now();
      const findings = await checkFsmCoverage(
        { openingProjection },
        {
          artifactSchema: 3,
          sourceText,
          machineInput: { callerInput: 'Deliver the reviewed branch.' },
          timeoutMs: callerDeadline,
          coverage,
        },
      );
      expect(performance.now() - started).toBeLessThan(callerDeadline);
      expect(
        arrivals.opening.filter((event) => event === 'BOSS_TASK').length,
      ).toBeGreaterThan(1);

      const openingFinding = findings.find((finding) =>
        /^state openPullRequest: onDone arm 1\b/.test(finding),
      );
      if (variant.mayOpen && openingFinding === undefined) {
        expect(arrivals.request.length).toBeGreaterThan(0);
        for (const request of arrivals.request) {
          expect(request.output?.guard).toBe('opened');
          expect(request.pullRequest).toMatch(/^[1-9][0-9]*$/);
          expect(['repository', 'merge', 'squash', 'rebase']).toContain(
            request.mergePolicy,
          );
          expect(request.publishedBy).toBe('opening');
        }
      } else {
        expect(openingFinding).toMatch(
          /remains un(?:proved|verified).*?(?:exhausted \d+-(?:invocation|attempt) path (?:depth|budget)|no candidate completed at the declared target|missing .*?witness)/,
        );
        if (!variant.mayOpen) {
          expect(arrivals.request).toEqual([]);
          // The opening predicates depend only on the completion event. A
          // separate search on the same seed repeats its concrete one-field
          // candidates. The later arm removes probes it used to test ordering.
          const probes = [...openingProbes.values()];
          expect(probes.length).toBeGreaterThan(0);
          expect(new Set(probes).size).toBe(probes.length);
        }
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
  callerDeadline,
);
