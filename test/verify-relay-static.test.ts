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
    `() => { const request = '<entity> and <request>'; return ${childInput(text)}; }`,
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

it.each(['', 'Request: '])(
  'refuses a required relay reconstructed by closed expressions with label %j',
  async (label) => {
    const before = `Inspect.\n> ${label}`;
    const after = '\nDone.';
    const prompt = `${before}<request>${after}`;
    const expressions = [
      `${JSON.stringify(`${before}<request>`)} + ${JSON.stringify(after)}`,
      `${JSON.stringify(before)} + '<request>' + ${JSON.stringify(after)}`,
      `${JSON.stringify(`${before}<req`)} + 'uest>' + ${JSON.stringify(after)}`,
      `${JSON.stringify(before)} + '<' + 'request' + '>' + ${JSON.stringify(after)}`,
      `\`Inspect.\\n> ${label}\${'<request>'}\\nDone.\``,
      `${JSON.stringify(before)} + ['<req', 'uest>'].join('') + ${JSON.stringify(after)}`,
      `['Inspect.', '> ${label}<request>', 'Done.'].join('\\n')`,
    ];
    for (const text of expressions) {
      for (const input of [childInput(text), `() => (${childInput(text)})`]) {
        const result = await localRelay(childItem(prompt), childMachine(input));
        expect(result.findings, input).toEqual([
          expect.stringContaining(
            'leaves quoted child-input relay <request> unresolved',
          ),
        ]);
        expect(result.information, input).toEqual([]);
      }
    }
    for (const value of ['<request>', `> ${label}<request>`]) {
      const text = value.startsWith('>')
        ? `'Inspect.\\n' + relay + '\\nDone.'`
        : `${JSON.stringify(before)} + relay + ${JSON.stringify(after)}`;
      const source = childMachine(
        `() => { const relay = ${JSON.stringify(value)}; return ${childInput(text)}; }`,
      );
      expect((await localRelay(childItem(prompt), source)).findings).toEqual([
        expect.stringContaining(
          'leaves quoted child-input relay <request> unresolved',
        ),
      ]);
    }
  },
);

it('keeps a raw relay actionable beside a genuinely substituted slot', async () => {
  const prompt = 'Inspect.\n> Request: <request>\n> Evidence: <evidence>';
  const source = childMachine(
    `() => { const evidence = 'collected'; return ${childInput(
      "'Inspect.\\n> Request: <req' + 'uest>\\n> Evidence: ' + evidence",
    )}; }`,
  );
  expect((await localRelay(childItem(prompt), source)).findings).toEqual([
    expect.stringContaining(
      'leaves quoted child-input relay <request> unresolved',
    ),
  ]);
});

it('does not infer a copied relay from computed-only data bytes without source provenance', async () => {
  const source = childMachine(
    childInput("'Inspect.\\n> <req' + 'uest>\\nDone.'"),
  );
  expect(
    await localRelay(childItem('Inspect.\n> <request>\nDone.'), source, ''),
  ).toEqual({
    findings: [],
    information: [expect.stringContaining('<request>')],
  });
});

it.each(['`<request>`', '\\<request>'])(
  'preserves the quoted literal relay token %j',
  async (token) => {
    const prompt = `Inspect.\n> ${token}\nDone.`;
    const source = childMachine(
      `() => (${childInput(`${JSON.stringify('Inspect.\n> ')} + ${JSON.stringify(token)} + ${JSON.stringify('\nDone.')}`)})`,
    );
    expect(await localRelay(childItem(prompt), source)).toEqual({
      findings: [],
      information: [],
    });
  },
);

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

it.each(['data', 'composer', 'open'])(
  'pairs same-target calls by established templates before declaration order with %s inputs',
  async (kind) => {
    const gears =
      childItem('Inspect A.\n> <a>') +
      childItem('Inspect B.\n> <b>', 'REVIEW-2');
    const input = (text: string, state: string) => {
      const value = childInput(text, '', state);
      return kind === 'data' ? value : `() => (${value})`;
    };
    const first =
      kind === 'open'
        ? `({ context }) => (${childInput("'Inspect B.\\n> ' + context.receipt", '')})`
        : input("'Inspect B.\\n> ' + 'evidence B'", 'review');
    const source = childMachine(
      first,
      '',
      input("'Inspect A.\\n> ' + 'evidence A'", 'second'),
    );
    expect(await localRelay(gears, source)).toEqual({
      findings: [],
      information:
        kind === 'open' ? [expect.stringMatching(/REVIEW-2:.*<b>/)] : [],
    });
  },
);

it.each([
  [
    'missing',
    childItem('Inspect B.', 'REVIEW-2') + childItem('Inspect C.', 'REVIEW-3'),
    'REVIEW-3 maps to no FSM playbook state',
  ],
  ['surplus', '', 'second maps to no GEARS playbook-call item'],
])(
  'reports a %s call separately from an unproved same-target pairing',
  async (_kind, extra, finding) => {
    const gears = childItem('Inspect A.\n> <a>') + extra;
    const source = childMachine(
      `({ context }) => (${childInput("'Inspect A.\\n> ' + context.receipt", '')})`,
      '',
      childInput("'Inspect B.'", '', 'second'),
    );
    expect(await localRelay(gears, source)).toEqual({
      findings: [expect.stringContaining(finding)],
      information: [expect.stringMatching(/REVIEW-1:.*<a>/)],
    });
  },
);

it('reserves a uniquely matching call when an earlier template fits either call', async () => {
  const gears =
    childItem('Inspect <which>.') + childItem('Inspect A.', 'REVIEW-2');
  const source = childMachine(
    childInput("'Inspect ' + 'A' + '.'", ''),
    '',
    childInput("'Inspect ' + 'B' + '.'", '', 'second'),
  );
  expect(await localRelay(gears, source)).toEqual({
    findings: [],
    information: [],
  });
});

it.each(['42', 'true', 'false', 'null'])(
  'renders the primitive scalar %s in interpolated and concatenated relay slots',
  async (value) => {
    const prompt = 'Use <value> here.\n> Value: <value>\nDone.';
    for (const text of [
      `'Use ' + value + ' here.\\n> Value: ' + value + '\\nDone.'`,
      '`Use ${value} here.\\n> Value: ${value}\\nDone.`',
    ]) {
      const source = childMachine(
        `() => { const value = ${value}; return ${childInput(text)}; }`,
      );
      expect(await localRelay(childItem(prompt), source), text).toEqual({
        findings: [],
        information: [],
      });
      const drifted = source.replace('Use ', 'Replace ');
      expect(
        (await localRelay(childItem(prompt), drifted)).findings,
        text,
      ).toEqual([expect.stringContaining('does not preserve')]);
    }
  },
);

const repeated = (inline: string, quoted: string) =>
  localRelay(
    childItem('Fix issue <n>.\n> <n>'),
    childMachine(
      `() => (${childInput(`'Fix issue ' + ${inline} + '.\\n> ' + ${quoted}`)})`,
    ),
  );

it.each([
  ["'42'", '42'],
  ["'true'", 'true'],
  ["'null'", 'null'],
  ["'a, b'", "['a', 'b'].join(', ')"],
])(
  'accepts equal repeated renderings from %s and %s in either order',
  async (raw, other) => {
    const exact = { findings: [], information: [] };
    expect(await repeated(raw, other)).toEqual(exact);
    expect(await repeated(other, raw)).toEqual(exact);
  },
);

it('uses a later list to explain an earlier string without excusing a bad join', async () => {
  expect(await repeated("'a, b'", "JSON.stringify(['a', 'b'])")).toEqual({
    findings: [],
    information: [],
  });
  for (const [left, right] of [
    ["'42'", '43'],
    ["'a;b'", "['a', 'b'].join(';')"],
  ]) {
    expect(await repeated(left, right)).toEqual({
      findings: [expect.stringContaining('at relay <n>')],
      information: [],
    });
  }
});

it('does not borrow the closed function from a decoy machine', async () => {
  const gears = childItem(authored);
  const decoy = childMachine(`() => (${childInput(JSON.stringify(authored))})`)
    .replace('export const concurrentRoleSets = [] as const;', '')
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
