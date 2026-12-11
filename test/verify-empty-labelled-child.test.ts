// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { expect, it } from 'vitest';
import {
  childInput,
  childItem,
  childMachine,
  localRelay,
  relaySurfaces,
} from './fixtures/local-child-relay.js';

const template = 'Use [<note>] now.\n\n> First: <note>\n\n> Again: <note>\n';
const gears = childItem(template);
const mixed = 'mixes kept and omitted empty labelled child-input relay lines';

function source(note: string, mode: 'keep' | 'omit' | 'mixed') {
  const labels =
    mode === 'omit'
      ? ''
      : mode === 'mixed'
        ? ` + '\\n\\n> First: ' + note`
        : ` + '\\n\\n> First: ' + note + '\\n\\n> Again: ' + note + '\\n'`;
  return childMachine(
    `() => { const note = ${JSON.stringify(note)}; return ${childInput(`'Use [' + note + '] now.'${labels}`)}; }`,
  );
}

it.each(['keep', 'omit'] as const)(
  'can %s every empty label, with its trailing separator',
  async (mode) => {
    expect(await localRelay(gears, source('', mode))).toEqual({
      findings: [],
      information: [],
    });
  },
);

it('retains populated labels and refuses an omitted populated repetition', async () => {
  expect(await localRelay(gears, source('written', 'keep'))).toEqual({
    findings: [],
    information: [],
  });
  expect((await localRelay(gears, source('written', 'omit'))).findings).toEqual(
    [expect.stringContaining('at relay <note>')],
  );
});

it('cannot infer an empty value from omission alone', async () => {
  const result = await localRelay(
    childItem('Write the report.\n> Note: <note>'),
    childMachine(`() => (${childInput("'Write the report.'")})`),
  );
  expect(result).toEqual({
    findings: [],
    information: [expect.stringContaining('<note>')],
  });
});

it('permits omission of a complete empty unlabelled relay only with its separator', async () => {
  const gears = childItem('Use [<note>] now.\n> <note>\nKeep this line.');
  const render = (separator: string) =>
    childMachine(
      `() => { const note = ''; return ${childInput(`'Use [' + note + ${JSON.stringify(`] now.${separator}Keep this line.`)}`)}; }`,
    );
  expect(await localRelay(gears, render('\n'))).toEqual({
    findings: [],
    information: [],
  });
  // The extra separator cannot be attributed to the omitted line's empty value.
  expect((await localRelay(gears, render('\n\n'))).findings).toEqual([
    expect.stringContaining('does not preserve'),
  ]);
});

it('refuses mixed empty labels in the CLI and emitted suite', async () => {
  const result = await relaySurfaces(gears, source('', 'mixed'));
  expect(result.cli.code, result.cli.findings.join()).toBe(1);
  expect(result.emitted.code, result.emitted.output).toBe(1);
  expect(result.cli.findings.join()).toContain(mixed);
  expect(result.emitted.output).toContain(mixed);
}, 60_000);
