// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { enumeratePlaybookStates, findMachineConfig } from '../src/verify.js';

import {
  childInput,
  childItem,
  childMachine,
  capturedRelay,
  localRelay,
  relaySurfaces,
} from './fixtures/local-child-relay.js';
import { relayFsm, relayGears } from './fixtures/local-relay-artifact.js';

it.each(['information', 'defect', 'mixed'] as const)(
  'preserves %s disposition in the CLI and emitted suite',
  async (variant) => {
    const dir = await mkdtemp(join(tmpdir(), 'slc-relay-composer-'));
    const composerCalls = join(dir, 'composer-calls');
    await writeFile(composerCalls, '');
    try {
      const source = relayFsm(variant, composerCalls);
      const { cli, emitted } = await relaySurfaces(relayGears(variant), source);
      const refuses = variant !== 'information';
      expect(cli.code, cli.findings.join()).toBe(refuses ? 1 : 0);
      expect(emitted.code, emitted.output).toBe(refuses ? 1 : 0);
      expect(cli.findings.join()).not.toContain('RELAY-1');
      expect(await readFile(composerCalls, 'utf8')).toBe('');
      if (refuses) {
        expect(cli.findings.join()).toMatch(/RELAY-2:.*<commits>/);
        expect(emitted.output).toMatch(/RELAY-2:.*<commits>/);
      }
      if (variant !== 'defect') {
        expect(cli.information).toEqual(
          expect.arrayContaining([
            expect.stringMatching(/RELAY-1:.*<receipt>/),
          ]),
        );
        expect(emitted.output).toMatch(/RELAY-1:.*<receipt>/);
        // Explicit introspection may evaluate the input on initial context.
        // This positive control proves the same composer records an actual call.
        enumeratePlaybookStates(
          findMachineConfig(await capturedRelay(relayGears(variant), source)),
        );
        expect(await readFile(composerCalls, 'utf8')).toBe('called\n');
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
  60_000,
);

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

it('refuses a required token copied across literal fragments', async () => {
  const gears = childItem('Review.\n> Receipt: <receipt>');
  const source = childMachine(
    `() => (${childInput("'Review.\\n> Receipt: ' + '<rece' + 'ipt>'")})`,
  );
  expect(await localRelay(gears, source)).toEqual({
    findings: [expect.stringContaining('relay <receipt> unresolved')],
    information: [],
  });
});
