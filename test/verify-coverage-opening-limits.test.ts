// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';

import { checkFsmCoverage, loadFsmModule } from '../src/verify.js';
import {
  readRecordedPrFsm,
  replaceOnce,
  writeRecordedSevenRequestHelpers,
} from './fixtures/validating-opening/recorded-pr.js';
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
    hash: 'dfdbe43d2ec8193d188b75903fe2740a0c66a6c8cf23ccd011e9a35411c909ed',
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

// Observe actual entry and concrete probes without changing the guards, actions,
// or state graph. Mine candidates from the archived derivative before observing it.
const observations = `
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

export const observedMachine = machineSetup.createMachine({
  ...prMachine.config,
  states: {
    ...states,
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
      entry: [
        ...states.requestMerge.entry,
        ({ event, context }) =>
          arrivals.request.push({
            output: outputOf(event),
            pullRequest: context.pullRequest,
            mergePolicy: context.mergePolicy,
            publishedBy: context.publishedBy,
          }),
      ],
    },
  },
});
`;

it.each(variants)(
  'finishes bounded replay when $name',
  async (variant) => {
    const sourceText = replaceOnce(
      await readRecordedPrFsm('seven'),
      variant.before,
      variant.after,
    );
    expect(sha256(sourceText)).toBe(variant.hash);

    const root = await mkdtemp(join(tmpdir(), 'slc-seven-script-opening-'));
    vi.stubEnv('XDG_STATE_HOME', join(root, 'state'));
    try {
      const path = join(root, 'pr.fsm.ts');
      await Promise.all([
        mkdir(join(root, 'state')),
        symlink(
          fileURLToPath(new URL('../node_modules', import.meta.url)),
          join(root, 'node_modules'),
          'junction',
        ),
        writeFile(join(root, 'package.json'), '{"type":"module"}'),
        writeFile(path, sourceText + observations),
        writeRecordedSevenRequestHelpers(root),
      ]);
      const { arrivals, openingProbes, observedMachine } = (await loadFsmModule(
        path,
      )) as {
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
        observedMachine: unknown;
      };
      const started = performance.now();
      const findings = await checkFsmCoverage(
        { observedMachine },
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
        const openings = arrivals.request.filter(
          ({ output }) => output?.guard === 'opened',
        );
        expect(openings.length).toBeGreaterThan(0);
        for (const request of openings) {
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
      vi.unstubAllEnvs();
      await rm(root, { recursive: true, force: true });
    }
  },
  callerDeadline,
);
