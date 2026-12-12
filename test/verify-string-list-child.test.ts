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

const gears = childItem('Review the commits.\n> Commits: <commits>');
const child = (
  render: string,
  values = `['change one, with a comma', 'change two']`,
  extra = '',
) =>
  childMachine(
    `() => { const commits = ${values}; return ${childInput(`'Review the commits.\\n> Commits: ' + ${render}`)}; }`,
    extra,
  );

it.each(["commits.join(', ')", 'JSON.stringify(commits)'])(
  'accepts %s for a closed string list',
  async (render) => {
    expect(await localRelay(gears, child(render))).toEqual({
      findings: [],
      information: [],
    });
  },
);

it('refuses a different separator only when it changes the rendered bytes', async () => {
  expect(
    (await localRelay(gears, child("commits.join('; ')"))).findings,
  ).toEqual([expect.stringContaining('at relay <commits>')]);
  expect(
    await localRelay(gears, child("commits.join('; ')", "['one']")),
  ).toEqual({ findings: [], information: [] });
});

it('requires recursively canonical JSON and preserves numeric property order', async () => {
  const correct =
    "{ '2': 'two', '10': 'ten', a: { a: 'first', z: ['one', 'two'] }, z: false }";
  const wrong =
    "{ '10': 'ten', '2': 'two', z: false, a: { z: ['one', 'two'], a: 'first' } }";
  expect(
    await localRelay(gears, child('JSON.stringify(commits)', correct)),
  ).toEqual({ findings: [], information: [] });
  expect(
    (await localRelay(gears, child('JSON.stringify(commits)', wrong))).findings,
  ).toEqual([expect.stringContaining('at relay <commits>')]);
});

it('leaves shadowed and unsupported calls unproved', async () => {
  const shadowed =
    'const JSON = { stringify() { throw Error("should never run"); } };';
  for (const source of [
    child('JSON.stringify(commits)', undefined, shadowed),
    child("commits['join']('; ')"),
    child("commits.join('; ')", '[, "two"]'),
    child("commits.join('; ')", '["one", ...["two"]]'),
  ]) {
    expect(await localRelay(gears, source)).toEqual({
      findings: [],
      information: [expect.stringContaining('<commits>')],
    });
  }
});

it('supports a joined inline list and canonical quoted rendering of the same value', async () => {
  const gears = childItem('Commits are <commits> here.\n> Commits: <commits>');
  const source = childMachine(
    `() => { const commits = ['one', 'two']; return ${childInput("'Commits are ' + commits.join(', ') + ' here.\\n> Commits: ' + JSON.stringify(commits)")}; }`,
  );
  expect(await localRelay(gears, source)).toEqual({
    findings: [],
    information: [],
  });
});

it('agrees in the CLI and emitted suite with closed and predecessor-dependent lists', async () => {
  const bad = await relaySurfaces(gears, child("commits.join('; ')"));
  expect(bad.cli.code, bad.cli.findings.join()).toBe(1);
  expect(bad.emitted.code, bad.emitted.output).toBe(1);
  for (const output of [bad.cli.findings.join(), bad.emitted.output])
    expect(output).toContain('at relay <commits>');
  const dynamic = await relaySurfaces(
    gears,
    childMachine(
      `({ context }) => (${childInput("'Review the commits.\\n> Commits: ' + compose(context.receipt)")})`,
      `function compose(receipt?: string) { return receipt?.split(', ').slice(1).join(', ') ?? ''; }`,
    ),
  );
  expect(dynamic.cli.code, dynamic.cli.findings.join()).toBe(0);
  expect(dynamic.emitted.code, dynamic.emitted.output).toBe(0);
  expect(dynamic.cli.information).toEqual(
    expect.arrayContaining([expect.stringContaining('<commits>')]),
  );
  expect(dynamic.emitted.output).toContain('<commits>');
}, 60_000);
