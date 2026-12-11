// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { expect, it } from 'vitest';
import { assign, fromPromise, setup } from 'xstate';

import { checkFsmCoverage } from '../src/verify-coverage.js';

function fixture({
  source = 'captain',
  limit = 7.5,
  selected = false,
  declareLimit = true,
  shadow = false,
}: {
  source?: 'captain' | 'player';
  limit?: number | string;
  selected?: boolean | string;
  declareLimit?: boolean;
  shadow?: boolean;
} = {}) {
  const accepted: Record<string, unknown>[] = [];
  const continued: Record<string, unknown>[] = [];
  const scripted = fromPromise(async (): Promise<Record<string, unknown>> => {
    throw new Error('Expected a scripted completion.');
  });
  const machine = setup({
    types: {} as { context: { prior?: Record<string, unknown> } },
    actors: { captain: scripted, player: scripted },
    guards: {
      matches: (
        { event },
        expected: { limit: number | string; selected: boolean | string },
      ) =>
        event.output.guard === 'recorded' &&
        Object.getOwnPropertyDescriptor(event.output, 'choice')?.value ===
          expected.selected &&
        event.output.entry === expected.limit &&
        event.output.summary === 'coverage:summary',
    },
  }).createMachine({
    id: 'scalarResultReplay',
    initial: 'ready',
    context: {},
    states: {
      ready: { on: { START: 'record' }, tags: 'playbook.parked' },
      record: {
        invoke: {
          src: source,
          input: () => ({
            stateId: 'record',
            ...(source === 'player' ? { role: 'writer' } : {}),
            sourceItem: 'FLOW-1',
            prompt: 'Record the observation.',
            result: {
              recorded: declareLimit
                ? 'Output shall include `summary`, `choice`, and `entry`.'
                : 'Output shall include `summary` and `choice`.',
              declined: 'No observation was recorded.',
            },
          }),
          onDone: [
            {
              guard: ({ event }) =>
                event.output.guard === 'declined' ||
                (shadow && event.output.guard === 'recorded'),
              target: 'failed',
            },
            {
              guard: { type: 'matches', params: { limit, selected } },
              target: 'followUp',
              actions: assign(({ event }) => {
                accepted.push(event.output);
                return { prior: event.output };
              }),
            },
          ],
          onError: 'failed',
        },
      },
      followUp: {
        invoke: {
          src: 'player',
          input: () => ({
            stateId: 'followUp',
            role: 'writer',
            sourceItem: 'FLOW-2',
            prompt: 'Use the reached observation.',
            result: { complete: 'Completed the follow-up.' },
          }),
          onDone: {
            guard: ({ context, event }) =>
              event.output.guard === 'complete' &&
              context.prior?.choice === selected &&
              context.prior?.entry === limit,
            target: 'complete',
            actions: ({ context }) => continued.push(context.prior!),
          },
          onError: 'failed',
        },
      },
      awaitBossReply: { tags: 'playbook.parked' },
      failed: { tags: 'playbook.parked' },
      complete: { type: 'final' },
    },
  });
  return {
    accepted,
    continued,
    check: () =>
      checkFsmCoverage(
        { machine },
        { artifactSchema: 3, coverage: { maxInvocations: 2, maxAttempts: 16 } },
      ),
  };
}

it.each([
  { selected: false, limit: 7.5 },
  { selected: true, limit: -4 },
])(
  'replays an ordered Captain completion with boolean $selected and finite number $limit',
  async (values) => {
    const { check, accepted, continued } = fixture(values);
    expect(await check()).toEqual([]);
    expect(accepted).not.toHaveLength(0);
    expect(continued).not.toHaveLength(0);
    for (const output of [...accepted, ...continued]) {
      expect(output).toEqual({
        guard: 'recorded',
        summary: 'coverage:summary',
        choice: values.selected,
        entry: values.limit,
      });
    }
  },
);

it.each([
  {
    name: 'a boolean delegated player value',
    options: { source: 'player' as const, limit: 'coverage:entry' },
  },
  {
    name: 'a numeric delegated player value',
    options: { source: 'player' as const, selected: 'coverage:choice' },
  },
  { name: 'a non-finite number', options: { limit: Infinity } },
  { name: 'an undeclared field', options: { declareLimit: false } },
  { name: 'a shadowed arm', options: { shadow: true } },
])('keeps an ordered arm unproved for $name', async ({ options }) => {
  const { check, accepted, continued } = fixture(options);
  const findings = await check();
  expect(findings).toEqual(
    expect.arrayContaining([
      expect.stringContaining('state record: onDone arm 1'),
    ]),
  );
  if (!options.shadow)
    expect(findings).toEqual(
      expect.arrayContaining([
        expect.stringContaining('state record: result "recorded"'),
      ]),
    );
  expect(accepted).toEqual([]);
  expect(continued).toEqual([]);
});
