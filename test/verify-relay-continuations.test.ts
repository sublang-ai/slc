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

const authored = 'Use [<report>] here.\n> Report: <report>\nStop exactly.';
const raw = 'private report <report> $&\n\nnext\r\n\r\n \t\nend\r\n';
const bare = 'private report <report> $&\n>\n> next\r\n>\r\n>  \t\n> end\r\n>';
const spaced =
  'private report <report> $&\n> \n> next\r\n> \r\n>  \t\n> end\r\n> ';
const gears = childItem(authored);

function source(report: string) {
  return childMachine(`() => { const report = ${JSON.stringify(raw)};
    return ${childInput(`'Use [' + report + ${JSON.stringify(`] here.\n> Report: ${report}\nStop exactly.`)}`)};
  }`);
}

it.each([bare, spaced])(
  'accepts exact LF and CRLF bytes with allowed quote markers',
  async (quoted) => {
    expect(await localRelay(gears, source(quoted))).toEqual({
      findings: [],
      information: [],
    });
  },
);

it.each([
  ['normalized CRLF', bare.replaceAll('\r\n', '\n')],
  ['missing empty marker', bare.replace('\n>\n', '\n\n')],
  ['missing space on nonempty line', bare.replace('> next', '>next')],
  ['discarded whitespace-only content', bare.replace('>  \t', '> ')],
  ['changed repeated value', bare.replace('> end', '> different')],
])('refuses %s in a known quoted repetition', async (_reason, quoted) => {
  const { findings, information } = await localRelay(gears, source(quoted));
  expect(findings).toEqual([expect.stringContaining('at relay <report>')]);
  expect(findings.join()).not.toContain('private report');
  expect(information).toEqual([]);
});

it('runs the emitted continued-text check on the same literal proof', async () => {
  const result = await relaySurfaces(
    gears,
    source(bare.replace('> next', 'next')),
  );
  expect(result.cli.code, result.cli.findings.join()).toBe(1);
  expect(result.emitted.code, result.emitted.output).toBe(1);
  expect(result.emitted.output).toContain('at relay <report>');
}, 60_000);
