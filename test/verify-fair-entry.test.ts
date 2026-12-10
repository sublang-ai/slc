// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
import { readFileSync } from 'node:fs';
import { assign, createActor, fromPromise, setup, waitFor } from 'xstate';
import { describe, expect, it } from 'vitest';
import {
  checkFsmCoverage,
  checkGearsFsmArtifact,
} from '../src/verify-coverage.js';
import {
  fairEntryMachine,
  lazyEntryBudgetMachine,
} from './fixtures/fair-entry.js';
const sourceText = readFileSync(
  new URL('./fixtures/fair-entry.ts', import.meta.url),
  'utf8',
);
const modes = ['alpha', 'beta', 'gamma', 'delta'];
describe('fair declared-root coverage replay', () => {
  it('reaches each real public route and proves the shared final arms without starving later roots', async () => {
    const machine = fairEntryMachine();
    for (const mode of modes) {
      const seen: string[] = [];
      const actor = createActor(
        machine.provide({
          actors: {
            captain: fromPromise(
              async ({ input }: { input: { stateId: string } }) => {
                seen.push(input.stateId);
                return input.stateId === 'verify'
                  ? { guard: 'verified', revision: 'original-revision' }
                  : input.stateId === 'finish'
                    ? {
                        guard: 'ready',
                        report: 'actual report',
                        commit: 'new-report-commit',
                      }
                    : { guard: 'admitted', report: 'actual admission' };
              },
            ),
            playbook: fromPromise(async () => ({
              accepted: true,
              revision: 'original-revision',
            })),
          },
        }),
      );
      try {
        actor.start();
        actor.send({ type: 'START', mode, request: 'Actual generic request' });
        await new Promise((resolve) => setTimeout(resolve, 15));
        expect(actor.getSnapshot().status).toBe('done');
        expect(actor.getSnapshot().value).toBe(
          mode === 'gamma'
            ? 'doneGamma'
            : mode === 'delta'
              ? 'doneDelta'
              : 'doneOrdinary',
        );
        expect(seen).toEqual([
          mode === 'gamma' ? 'entryB' : mode === 'delta' ? 'entryC' : 'entryA',
          'verify',
          'finish',
        ]);
      } finally {
        actor.stop();
      }
    }
    expect(await checkFsmCoverage({ machine }, { sourceText })).toEqual([]);
  });
  it.each([
    {
      name: 'rejected public entry',
      options: { rejectedMode: 'delta' },
      finding: /entryC|finish/,
    },
    {
      name: 'ordered shadowing',
      options: { shadowFinish: true },
      finding: /finish.*onDone arm/,
    },
    {
      name: 'contradictory fixed child revision',
      options: { contradictoryReview: true },
      finding: /inspect.*onDone arm|finish/,
    },
  ])('retains refusal for $name', async ({ options, finding }) => {
    expect(
      (
        await checkFsmCoverage(
          { machine: fairEntryMachine(options) },
          { sourceText },
        )
      ).join('\n'),
    ).toMatch(finding);
  });
});

describe('one root family keeps lazy variants and shared replay charges', () => {
  it.each([32, 33])(
    'charges failed target replays within 64 attempts for %i public variants',
    async (count) => {
      const variants = Array.from({ length: count }, (_, i) => `variant_${i}`);
      const observed: string[] = [];
      const machine = lazyEntryBudgetMachine(variants, observed);
      const actor = createActor(machine);
      try {
        actor.start();
        actor.send({ type: 'START', mode: variants.at(-1) });
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(actor.getSnapshot().value).toBe('done');
      } finally {
        actor.stop();
      }
      observed.length = 0;
      const findings = await checkFsmCoverage(
        { machine },
        {
          sourceText: variants.map((value) => JSON.stringify(value)).join('\n'),
        },
      );
      if (count === 32) {
        expect(findings).toEqual([]);
        expect(observed).toContain(variants.at(-1));
      } else {
        expect(findings).toContain(
          'state child: nested playbook onDone arm 0: exhausted 64-attempt path budget',
        );
        expect(observed).not.toContain(variants.at(-1));
        expect(new Set(observed).size).toBe(32);
      }
    },
  );
});

it.each([
  { name: 'direct preparation', lazy: false, maxAttempts: 16 },
  { name: 'lazy preparation', lazy: true, maxAttempts: 32 },
])(
  'gives the other root a turn while a proved child can revisit ($name)',
  async ({ lazy, maxAttempts }) => {
    const empty = 'Review the repair.\nReport the result.';
    const template =
      'Review the repair.\n> <repair-history>\nReport the result.';
    const history = 'Corrected the test.';
    const preparations: string[] = [];
    const childItem = (sourceItem: string, playbookId: string, text: string) =>
      `### ${sourceItem}\n\nCaptain shall call playbook \`${playbookId}\`:\n${text
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n')}\n\n`;
    const gears =
      childItem('FLOW-1', 'review', template) +
      childItem('FLOW-2', 'loop', 'Loop once more.') +
      childItem('FLOW-3', 'prepare', 'Prepare a fresh review.');
    const machine = setup({
      types: {
        context: {} as { mode: string; history: string; recorded: boolean },
        events: {} as
          | { type: 'START' }
          | { type: 'PREPARE'; mode: string }
          | { type: 'FINISH' },
      },
      actors: { playbook: fromPromise(async () => undefined) },
    }).createMachine({
      id: 'fair-relay-revisit',
      context: { mode: '', history: '', recorded: false },
      initial: 'ready',
      states: {
        ready: {
          on: {
            START: 'review',
            PREPARE: {
              guard: ({ event }) =>
                (lazy && event.mode === 'plain') || event.mode === 'populated',
              target: 'prepare',
              actions: assign({ mode: ({ event }) => event.mode }),
            },
            FINISH: 'done',
          },
        },
        review: {
          id: 'review',
          tags: 'playbook.suspended',
          invoke: {
            src: 'playbook',
            input: ({ context }) => ({
              stateId: 'review',
              sourceItem: 'FLOW-1',
              playbookId: 'review',
              text:
                !context.recorded || context.history === ''
                  ? empty
                  : template.replace('<repair-history>', () =>
                      context.history.replace(
                        /\r?\n/g,
                        (separator) => `${separator}> `,
                      ),
                    ),
            }),
            onDone: !lazy
              ? 'loop'
              : [
                  {
                    guard: ({ event }) => event.output === undefined,
                    target: 'loop',
                  },
                  { target: 'failed' },
                ],
            onError: 'failed',
          },
        },
        loop: {
          id: 'loop',
          tags: 'playbook.suspended',
          invoke: {
            src: 'playbook',
            input: {
              stateId: 'loop',
              sourceItem: 'FLOW-2',
              playbookId: 'loop',
              text: 'Loop once more.',
            },
            onDone: !lazy
              ? 'review'
              : [
                  {
                    guard: ({ event }) => event.output === undefined,
                    target: 'review',
                  },
                  { target: 'failed' },
                ],
            onError: 'failed',
          },
        },
        prepare: {
          id: 'prepare',
          tags: 'playbook.suspended',
          invoke: {
            src: 'playbook',
            input: {
              stateId: 'prepare',
              sourceItem: 'FLOW-3',
              playbookId: 'prepare',
              text: 'Prepare a fresh review.',
            },
            onDone: [
              {
                guard: ({ event }) => event.output === undefined,
                target: 'review',
                actions: assign(({ context }) => {
                  preparations.push(context.mode);
                  return {
                    history: context.mode === 'populated' ? history : '',
                    recorded: context.mode === 'populated',
                  };
                }),
              },
              { target: 'failed' },
            ],
            onError: 'failed',
          },
        },
        awaitBossReply: { tags: 'playbook.parked' },
        failed: { tags: 'playbook.parked' },
        done: { type: 'final' },
      },
    });

    const actor = createActor(machine);
    try {
      actor.start();
      actor.send({ type: 'PREPARE', mode: 'populated' });
      await waitFor(actor, (snapshot) => snapshot.context.history === history, {
        timeout: 1000,
      });
      expect(preparations).toEqual(['populated']);
    } finally {
      actor.stop();
    }
    preparations.length = 0;
    expect(
      await checkGearsFsmArtifact(
        gears,
        { machine },
        {
          coverage: { maxAttempts },
          sourceText: "'plain' 'populated'",
        },
      ),
    ).toEqual([]);
    expect(preparations).toContain('populated');
    if (lazy) {
      expect(preparations.indexOf('plain')).toBeGreaterThanOrEqual(0);
      expect(preparations.indexOf('populated')).toBeGreaterThan(
        preparations.indexOf('plain'),
      );
    }
  },
);
