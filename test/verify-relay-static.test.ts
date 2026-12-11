// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { expect, it } from 'vitest';
import {
  checkGearsFsmConformance,
  findMachineConfig,
  prepareGearsFsmConformance,
} from '../src/verify.js';
import {
  capturedRelay,
  childInput,
  childItem,
  childMachine,
  localRelay,
} from './fixtures/local-child-relay.js';

const authored =
  'Preserve the domain term <entity>.\n> Request: <request>\nThen keep `<code>` and \\<escaped>.';

it('accepts exact literal anchors and substitutes a token-looking payload once', async () => {
  const expected = 'Preserve the domain term <entity>.\n> Request: ';
  const after = '\nThen keep `<code>` and \\<escaped>.';
  const text = `${JSON.stringify(expected)} + request + ${JSON.stringify(after)}`;
  const source = childMachine(
    `() => { const request = '<request>'; return ${childInput(text)}; }`,
  );
  expect(await localRelay(childItem(authored), source)).toEqual({
    findings: [],
    information: [],
  });
});

it('refuses raw required text from the effective exported configuration but not a computed data property', async () => {
  const gears = childItem(authored);
  const fixed = childMachine(childInput(JSON.stringify(authored)));
  expect((await localRelay(gears, fixed)).findings).toEqual([
    expect.stringContaining(
      'leaves quoted child-input relay <request> unresolved',
    ),
  ]);
  const computed = childMachine(
    childInput('compose()'),
    `function compose() { return ${JSON.stringify(authored)}; }`,
  );
  expect(await localRelay(gears, computed)).toEqual({
    findings: [],
    information: [expect.stringContaining('<request>')],
  });
});

it('does not infer raw origin from coincident bytes after the declaration was overwritten', async () => {
  const gears = childItem(authored);
  const source =
    childMachine(childInput(JSON.stringify(authored))) +
    `\nObject.defineProperty(machine.config.states.review!.invoke, 'input', { value: ${childInput('actual()')} });\nfunction actual() { return ${JSON.stringify(authored)}; }`;
  expect(await localRelay(gears, source)).toEqual({
    findings: [],
    information: [expect.stringContaining('<request>')],
  });
});

it('refuses changed fixed text without publishing its content', async () => {
  const privateText = 'secret replacement';
  const result = await localRelay(
    childItem('Inspect the branch.'),
    childMachine(`() => (${childInput(JSON.stringify(privateText))})`),
  );
  expect(result.findings).toEqual([
    expect.stringContaining('does not preserve'),
  ]);
  expect(result.findings.join()).not.toContain(privateText);
  expect(result.information).toEqual([]);
});

it.each([
  `({ context }) => (${childInput("context.receipt ? 'misses all authored lines' : '<request>'")})`,
  `() => (${childInput('mustNeverRun()')})`,
  `({ context = {} } = {}) => (${childInput("'misses all authored lines'")})`,
  `() => { void mustNeverRun(); return ${childInput("'misses all authored lines'")}; }`,
])('leaves unsupported function-valued inputs unproved', async (input) => {
  const source = childMachine(
    input,
    "function mustNeverRun(): never { throw new Error('COMPOSER WAS CALLED'); }",
  );
  const gears = childItem(authored);
  const { findings, information } = await localRelay(gears, source);
  expect(findings).toEqual([]);
  expect(information).toEqual([expect.stringContaining('<request>')]);
  expect(information.join()).not.toContain('COMPOSER WAS CALLED');
});

it('does not invoke a getter or proxy trap for literal text', async () => {
  const gears = childItem(authored);
  const getter = childMachine(
    `{ stateId: 'review', sourceItem: 'REVIEW-1', playbookId: 'review', get text() { throw Error('getter'); } }`,
  );
  expect(await localRelay(gears, getter)).toEqual({
    findings: [],
    information: [expect.stringContaining('<request>')],
  });
  const proxy = childMachine(
    `new Proxy(${childInput(JSON.stringify(authored))}, { getOwnPropertyDescriptor() { throw Error('trap'); }, getPrototypeOf() { throw Error('trap'); } })`,
  );
  expect(await localRelay(gears, proxy)).toEqual({
    findings: [],
    information: [expect.stringContaining('<request>')],
  });
});

it('requires source for function provenance and ignores unrelated same-looking declarations', async () => {
  const source = childMachine(`() => (${childInput("'wrong source text'")})`);
  const gears = childItem(authored);
  const loaded = await capturedRelay(gears, source);
  const config = findMachineConfig(loaded);
  expect(checkGearsFsmConformance(gears, config)).toEqual([]);
  expect(prepareGearsFsmConformance(gears, config).advisories).toEqual([
    expect.stringContaining('<request>'),
  ]);
  const unrelated = source
    .replace("id: 'review'", "id: 'different'")
    .replace('review: {', 'decoy: {');
  expect(await localRelay(gears, source, unrelated)).toEqual({
    findings: [],
    information: [expect.stringContaining('<request>')],
  });
});

it('pairs established targets after exact signatures, including duplicate calls', async () => {
  const one = 'First <request>.';
  const two = 'Exact fixed prompt.';
  const gears = childItem(one) + childItem(two, 'REVIEW-2');
  const source = childMachine(
    childInput(JSON.stringify(two), ''),
    '',
    `() => (${childInput('contextReceipt()', '', 'second')})`,
  ).replace(
    'import { setup',
    "function contextReceipt(): never { throw Error('must not run'); }\nimport { setup",
  );
  expect(await localRelay(gears, source)).toEqual({
    findings: [],
    information: [expect.stringMatching(/REVIEW-1:.*<request>/)],
  });
});

it('does not borrow the closed function from a decoy machine', async () => {
  const gears = childItem(authored);
  const decoy = childMachine(`() => (${childInput(JSON.stringify(authored))})`)
    .replace('export const machine =', 'const decoy =')
    .replace("import { setup, fromPromise } from 'xstate';", '');
  const source = childMachine(
    `getComposer()`,
    `
    function getComposer() {
      return () => (${childInput(JSON.stringify(authored))});
    }
    ${decoy}
    void decoy;
  `,
  );
  expect(await localRelay(gears, source)).toEqual({
    findings: [],
    information: [expect.stringContaining('<request>')],
  });
});

it('reports information when a sibling return member could change the text operand', async () => {
  const gears = childItem(authored);
  const source = childMachine(
    `() => {
    const list = ['one', 'two'];
    return ${childInput("'wrong ' + list.join('; ')").replace('{', '{ extra: mutate(list),')};
  }`,
    `function mutate(list: string[]) { list.reverse(); }`,
  );
  expect(await localRelay(gears, source)).toEqual({
    findings: [],
    information: [expect.stringContaining('<request>')],
  });
});

it('keeps a known wrong text type actionable independently of origin evidence', async () => {
  const source = childMachine(`() => (${childInput('null')})`);
  const result = await localRelay(childItem(authored), source);
  expect(result.findings).toEqual([
    expect.stringContaining('invoke.input.text is not a string'),
  ]);
});

it('preserves substitutions for authored relay tokens longer than prompt-probe names', async () => {
  const token = `<${'long-field-name-'.repeat(5)}payload>`;
  const gears = childItem(`Review.\n> Complete evidence: ${token}`);
  const source = childMachine(
    `() => { const value = 'collected'; return ${childInput("'Review.\\n> Complete evidence: ' + value")}; }`,
  );
  expect(await localRelay(gears, source)).toEqual({
    findings: [],
    information: [],
  });
});
