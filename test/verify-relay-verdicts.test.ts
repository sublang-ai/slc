// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { expect, it } from 'vitest';

import {
  childInput,
  childItem,
  childMachine,
  emittedRelay,
  localRelay,
  relaySurfaces,
} from './fixtures/local-child-relay.js';
import { relayFsm, relayGears } from './fixtures/local-relay-artifact.js';

it.each(['information', 'defect', 'mixed'] as const)(
  'preserves %s disposition in the CLI and emitted suite',
  async (variant) => {
    const { cli, emitted } = await relaySurfaces(
      relayGears(variant),
      relayFsm(variant),
    );
    const refuses = variant !== 'information';
    expect(cli.code, cli.findings.join()).toBe(refuses ? 1 : 0);
    expect(emitted.code, emitted.output).toBe(refuses ? 1 : 0);
    expect(cli.findings.join()).not.toContain('RELAY-1');
    expect(cli.findings.join()).not.toContain('COMPOSER MUST NEVER RUN');
    expect(emitted.output).not.toContain('COMPOSER MUST NEVER RUN');
    if (refuses) {
      expect(cli.findings.join()).toMatch(/RELAY-2:.*<commits>/);
      expect(emitted.output).toMatch(/RELAY-2:.*<commits>/);
    }
    if (variant !== 'defect') {
      expect(cli.information).toEqual(
        expect.arrayContaining([expect.stringMatching(/RELAY-1:.*<receipt>/)]),
      );
      expect(emitted.output).toMatch(/RELAY-1:.*<receipt>/);
    }
  },
  60_000,
);

it('never calls a context composer while verifying literal relays in the emitted suite', async () => {
  const source = relayFsm('information').replace(
    "if (typeof receipt !== 'string') throw new Error('receipt is required at runtime');",
    "if (typeof receipt === 'string') throw new Error('COMPOSER MUST NEVER RUN');",
  );
  const emitted = await emittedRelay(relayGears('information'), source);
  expect(emitted.code, emitted.output).toBe(0);
  expect(emitted.output).toMatch(/RELAY-1:.*<receipt>/);
  expect(emitted.output).not.toContain('COMPOSER MUST NEVER RUN');
}, 60_000);

it('keeps the dynamic-child target and text wiring checks independent', async () => {
  const gears =
    '### REVIEW-1\n\nCaptain shall call playbook selected by `nextPlaybook`:\n> <nextInput>\n';
  const good = childMachine(`({ context }) => ({
    stateId: 'review', sourceItem: 'REVIEW-1',
    playbookIdContext: 'nextPlaybook', textContext: 'nextInput',
    playbookId: context.nextPlaybook, text: context.nextInput,
  })`).replace('receipt?: string', 'nextPlaybook?: string; nextInput?: string');
  expect(await localRelay(gears, good)).toEqual({
    findings: [],
    information: [],
  });
  const wrong = good.replace('text: context.nextInput', "text: 'hard coded'");
  expect((await localRelay(gears, wrong)).findings).toEqual([
    expect.stringContaining('text is not wired from context.nextInput'),
  ]);
});

it('leaves an ambiguous mapping unproved even when final text spells a required token', async () => {
  const gears = childItem('Review.\n> Receipt: <receipt>');
  const source = childMachine(
    `() => (${childInput("'Review.\\n> Receipt: ' + '<rece' + 'ipt>'")})`,
  );
  expect(await localRelay(gears, source)).toEqual({
    findings: [],
    information: [expect.stringContaining('<receipt>')],
  });
});
