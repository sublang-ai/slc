// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  checkNormalizedCommands,
  checkSourceForm,
  checkSourceGearsContract,
  sourcePromptFragments,
} from '../src/verify-source.js';

const SOURCE = `# Observe

When work starts, Captain runs (\`$\`) and keeps what the command prints as \\<observation\\>:

> git status --porcelain=v2 --branch

Captain then refreshes the remote:

> git fetch --quiet

After that, Captain gives Coder the following instruction and relays the observation in quotes (\`>\`):

> Observation: \\<observation\\>

\`\`\`markdown
Explain the working tree.
\`\`\`

At last, Captain records it （\`$\`）：

> seen='\\<observation\\>'
> mkdir -p notes
> printf %s "$seen" > notes/seen
`;

const OBSERVE = `### observe-1

When work starts, Captain shall run:

> git status --porcelain=v2 --branch

Results:
- \`observed\`: The command exited with status zero. Output shall include \`observation: <standard output>\`.
- \`failed\`: The command exited with a nonzero status.
`;
const REFRESH = `### observe-2

After the observation, Captain shall refresh the remote:

> git fetch --quiet

Results:
- \`refreshed\`: The remote was fetched.
- \`failed\`: The fetch failed.
`;
const EXPLAIN = `### observe-3

After the refresh, Captain shall prompt Coder:

> > Observation: <observation>
>
> Explain the working tree.
`;
const RECORD = `### observe-4

After Coder finishes, Captain shall run:

> seen='<observation>'
> mkdir -p notes
> printf %s "$seen" > notes/seen

Results:
- \`ok\`: The command exited with status zero.
- \`failed\`: The command exited with a nonzero status.
`;
const gears = (...items: string[]): string =>
  `# observe: Observe\n\n## External Behavior\n\n${items.join('\n')}`;
const PLAIN = gears(OBSERVE, REFRESH, EXPLAIN, RECORD);

describe('a command a Source states (verification-94, verification-97)', () => {
  it('is read from either marker form, and an unmarked blockquote is not one', () => {
    expect(
      sourcePromptFragments(SOURCE).map(({ kind, lines }) => [kind, lines]),
    ).toEqual([
      ['command', ['git status --porcelain=v2 --branch']],
      ['prompt', ['git fetch --quiet']],
      ['relay', ['> Observation: <observation>']],
      ['instruction', ['Explain the working tree.']],
      [
        'command',
        [
          "seen='<observation>'",
          'mkdir -p notes',
          'printf %s "$seen" > notes/seen',
        ],
      ],
    ]);
  });

  it('is accepted as a verbatim script item', () => {
    expect(checkSourceGearsContract(SOURCE, PLAIN)).toEqual([]);
  });

  const notWhole = (line: number): string =>
    `source command at line ${line} is not the whole blockquote of a \`Captain shall run:\` item`;
  it.each([
    [
      'given to an agent',
      gears(
        OBSERVE.replace('Captain shall run:', 'Captain shall prompt Coder:'),
        REFRESH,
        EXPLAIN,
        RECORD,
      ),
      notWhole(5),
    ],
    [
      'altered',
      gears(OBSERVE.replace('=v2', '=v1'), REFRESH, EXPLAIN, RECORD),
      notWhole(5),
    ],
    ['omitted', gears(REFRESH, EXPLAIN, RECORD), notWhole(5)],
    [
      'split',
      gears(
        OBSERVE,
        REFRESH,
        EXPLAIN,
        RECORD.replace('> printf %s "$seen" > notes/seen\n', ''),
        RECORD.replace('observe-4', 'observe-5').replace(
          "> seen='<observation>'\n> mkdir -p notes\n",
          '',
        ),
      ),
      notWhole(21),
    ],
    [
      'added to',
      gears(
        OBSERVE.replace('> git status', '> set -e\n> git status'),
        REFRESH,
        EXPLAIN,
        RECORD,
      ),
      notWhole(5),
    ],
  ])('is refused where it is %s', (_how, text, finding) => {
    expect(checkSourceGearsContract(SOURCE, text)).toContain(finding);
  });

  it.each([
    [
      'no blockquote',
      'Captain runs (`$`):\n\n```sh\nmake\n```\n',
      'source command marked at line 1 has no unindented blockquote stating the command',
    ],
    [
      'an empty command',
      'Captain runs (`$`):\n\n>\n',
      'source command at line 3 is empty',
    ],
    [
      'a second blockquote',
      'Captain runs (`$`):\n\n> make\n\n> make install\n',
      'source command marked at line 1 is followed by a second blockquote at line 5',
    ],
    [
      'a command line that lacks its `>`',
      'Captain runs (`$`):\n\n> make\nmake install\n',
      'source command marked at line 1 has line 4 directly after its blockquote, without `>` or a blank line between',
    ],
    [
      'the quoted-relay marker as well',
      'Captain runs (`$`) and relays (`>`):\n\n> make\n',
      'source command marked at line 1 also carries the quoted-relay marker',
    ],
    [
      'two placeholders beside the marker',
      'Captain runs (`$`) for `<branch>` and keeps `<head>`:\n\n> make\n',
      'source command marked at line 1 names more than one placeholder for what it prints',
    ],
  ])(
    'is refused with %s, naming the step and the rule',
    (_what, source, finding) => {
      const item = `### x-1\n\nWhen work starts, Captain shall run:\n\n> make\n\nResults:\n- \`ok\`: Zero.\n- \`failed\`: Nonzero.\n`;
      expect(checkSourceForm(source)).toEqual([finding]);
      expect(checkSourceGearsContract(source, item)).toContain(finding);
    },
  );

  it('is ordinary text inside a fence, a blockquote or a heading', () => {
    expect(
      checkSourceForm(
        '# Run (`$`)\n\n```\nCaptain runs (`$`):\n```\n\n> Then run (`$`) it.\n\n~~~\n(`milestone`)\n~~~\n',
      ),
    ).toEqual([]);
  });

  it('has an unclosed instruction block reported beside its own faults', () => {
    expect(
      checkSourceForm('Captain runs (`$`):\n\n```markdown\nWork.\n'),
    ).toEqual([
      'source command marked at line 1 has no unindented blockquote stating the command',
      expect.stringMatching(/fence/),
    ]);
  });

  it('reads the CRLF form as the LF form', () => {
    const crlf = (text: string) => text.replaceAll('\n', '\r\n');
    expect(checkSourceForm(crlf(SOURCE))).toEqual([]);
    expect(checkSourceGearsContract(crlf(SOURCE), crlf(PLAIN))).toEqual([]);
  });

  /** The findings of one stated command, compiled verbatim. */
  const placement = (command: string[]): string[] => {
    const quote = (escape: boolean) =>
      command
        .map((line) => `> ${escape ? line.replaceAll('<b>', '\\<b\\>') : line}`)
        .join('\n');
    return checkSourceGearsContract(
      `Captain runs (\`$\`):\n\n${quote(true)}\n`,
      `### x-1\n\nWhen work starts, Captain shall run:\n\n${quote(false)}\n\nResults:\n- \`ok\`: Zero.\n- \`failed\`: Nonzero.\n`,
    );
  };

  it.each([
    ['one assignment', ["b='<b>'", 'git switch "$b"']],
    ['several', ["b='<b>'", "_B2='<b>'", '', 'echo "$b$_B2" # b']],
    ['an assignment alone', ["b='<b>'"]],
    ['no placeholder', ["cat <<'EOF' > \"a'b\"", "it's", 'EOF']],
  ])('is accepted with %s', (_what, command) => {
    expect(placement(command)).toEqual([]);
  });

  it.each([
    ['as a quoted word', ["git switch '<b>'"]],
    ['unquoted', ['git switch <b>']],
    ['inside a longer word', ["printf %s prefix'<b>'suffix"]],
    ['in a here-document that a number ends', ['cat <<1', "'<b>'", '1']],
    [
      'in a second here-document',
      ['cat <<FIRST <<SECOND', 'x', 'FIRST', "'<b>'", 'SECOND'],
    ],
    ['after a here-document', ['cat <<END-IT', 'x', 'END-IT', "echo '<b>'"]],
    ['in an assignment after another line', ['set -e', "b='<b>'"]],
    ['in an assignment after a blank line', ['', "b='<b>'"]],
    ['in an assignment inside a quotation', ["sh -c '", "b='<b>'", "'"]],
    [
      'in an assignment inside a here-document',
      ['cat <<EOF', "b='<b>'", 'EOF'],
    ],
    ['in part of the value', ["b='x<b>'"]],
    ['in a value that goes on', ["b='<b>'x"]],
    ['unquoted in an assignment', ['b=<b>']],
    ['in double quotes in an assignment', ['b="<b>"']],
    ['in an exported assignment', ["export b='<b>'"]],
    ['in an assignment before a command', ["b='<b>' git status"]],
    ['in an indented assignment', ["  b='<b>'"]],
    ['in a comment', ["# '<b>'"]],
  ])('is refused with a placeholder %s', (_where, command) => {
    expect(placement(command)).toEqual([
      "source command at line 3: placeholder <b> is not in a line `name='<b>'` before every other line of the command",
    ]);
  });

  it.each([
    ['a comparison', '[ "$a" \\> "$b" ]', '[ "$a" > "$b" ]'],
    ['a word boundary', "grep '\\<b' f", "grep '<b' f"],
  ])(
    'is read with every backslash the shell sees, as in %s',
    (_what, command, unescaped) => {
      expect(
        sourcePromptFragments(`Captain runs (\`$\`):\n\n> ${command}\n`)[0]
          .lines,
      ).toEqual([command]);
      expect(placement([command])).toEqual([]);
      expect(
        checkSourceGearsContract(
          `Captain runs (\`$\`):\n\n> ${command}\n`,
          `### x-1\n\nWhen work starts, Captain shall run:\n\n> ${unescaped}\n\nResults:\n- \`ok\`: Zero.\n- \`failed\`: Nonzero.\n`,
        ),
      ).toContain(
        'source command at line 3 is not the whole blockquote of a `Captain shall run:` item',
      );
    },
  );

  it('is the only thing a script item may come from', () => {
    const script = REFRESH.replace(
      'Captain shall refresh the remote:',
      'Captain shall run:',
    );
    expect(
      checkSourceGearsContract(SOURCE, gears(OBSERVE, script, EXPLAIN, RECORD)),
    ).toContain(
      'observe-2: is a script item, but the source marks no such command',
    );
  });

  const item = (body: string, kept = '') =>
    `### x-1\n\n${body}\n\nResults:\n- \`ok\`: Zero.${kept}\n- \`failed\`: Nonzero.\n`;

  it.each([
    ['a second blockquote', 'When due, Captain shall run:\n\n> make\n\n> pwd'],
    [
      'a blockquote ahead of its clause',
      '> pwd\n\nWhen due, Captain shall run:\n\n> make',
    ],
  ])('is no script item that carries %s', (_what, body) => {
    expect(
      checkSourceGearsContract('Captain runs (`$`):\n\n> make\n', item(body)),
    ).toContain(notWhole(3));
  });

  it('is marked in its own list item, whatever the items beside it name', () => {
    const list = (...items: string[]) => `${items.join('\n')}\n\n> make\n`;
    const run = 'When due, Captain shall run:\n\n> make';
    const kept = ' Output shall include `log: <standard output>`.';
    const relay = '1. Captain prompts Coder with <task> and <plan>.';
    expect(
      checkSourceGearsContract(
        list(relay, '2. Captain runs the tests (`$`):'),
        item(run),
      ),
    ).toEqual([]);
    expect(
      checkSourceGearsContract(
        list(relay, '2. Captain runs the tests (`$`)', '   and keeps <log>:'),
        item(run, kept),
      ),
    ).toEqual([]);
    expect(
      checkSourceForm(
        list('- Captain runs the tests (`$`):', '- Captain waits:'),
      ),
    ).toEqual([
      'source command marked at line 1 has no unindented blockquote stating the command',
    ]);
  });

  it('takes one script item for each statement of the same command', () => {
    const twice = 'First (`$`):\n\n> make\n\nThen again (`$`):\n\n> make\n';
    const item = (id: string) =>
      `### ${id}\n\nWhen due, Captain shall run:\n\n> make\n\nResults:\n- \`ok\`: Zero.\n- \`failed\`: Nonzero.\n`;
    expect(checkSourceGearsContract(twice, item('x-1') + item('x-2'))).toEqual(
      [],
    );
    expect(checkSourceGearsContract(twice, item('x-1'))).toEqual([notWhole(7)]);
  });
});

describe('the results of a script item (verification-97)', () => {
  const withResults = (...bullets: string[]): string =>
    gears(
      OBSERVE.replace(/Results:\n[^]*$/, `Results:\n${bullets.join('\n')}\n`),
      REFRESH,
      EXPLAIN,
      RECORD,
    );
  const KEEPS = 'Output shall include `observation: <standard output>`.';

  it('may keep one output on either or both', () => {
    for (const text of [
      withResults(
        `- \`observed\`: Zero. ${KEEPS}`,
        `- \`failed\`: Nonzero. ${KEEPS}`,
      ),
      withResults('- `observed`: Zero.', `- \`failed\`: Nonzero. ${KEEPS}`),
    ]) {
      expect(checkSourceGearsContract(SOURCE, text)).toEqual([]);
    }
  });

  it('keep what the marked paragraph names, in every later reading of the package', () => {
    const lost =
      "observe-1: no result keeps observation: a placeholder beside a command's marker names what the command prints";
    // The later items still relay <observation>.
    const silent = gears(
      OBSERVE.replace(` ${KEEPS}`, ''),
      REFRESH,
      EXPLAIN,
      RECORD,
    );
    expect(checkSourceGearsContract(SOURCE, silent)).toEqual([lost]);
    const unnamed = SOURCE.replace(
      ' and keeps what the command prints as \\<observation\\>',
      '',
    );
    expect(checkSourceGearsContract(unnamed, PLAIN)).toEqual([
      'observe-1: keeps observation, which the source does not name where it marks the command',
    ]);
    const renamed = gears(
      OBSERVE.replace('observation:', 'status:'),
      REFRESH,
      EXPLAIN,
      RECORD,
    );
    expect(checkSourceGearsContract(SOURCE, renamed)).toEqual([
      lost,
      'observe-1: keeps status, which the source does not name where it marks the command',
    ]);
  });

  it("keep the same command's output under each name Source gives it", () => {
    const twice =
      '先运行（`$`），把输出记为 `<first-look>`：\n\n> make\n\n再运行（`$`），把输出记为 `<last-look>`：\n\n> make\n';
    const item = (id: string, field: string) =>
      `### ${id}\n\nWhen due, Captain shall run:\n\n> make\n\nResults:\n- \`ok\`: Zero. Output shall include \`${field}: <standard output>\`.\n- \`failed\`: Nonzero.\n`;
    for (const [first, last] of [
      ['firstLook', 'lastLook'],
      ['lastLook', 'firstLook'],
    ] as const) {
      expect(
        checkSourceGearsContract(twice, item('x-1', first) + item('x-2', last)),
      ).toEqual([]);
    }
    expect(
      checkSourceGearsContract(
        twice,
        item('x-1', 'firstLook') + item('x-2', 'firstLook'),
      ),
    ).toContain(
      "x-2: no result keeps lastLook: a placeholder beside a command's marker names what the command prints",
    );
  });

  it.each([
    [
      'a second property',
      [
        `- \`observed\`: Zero. ${KEEPS}`,
        '- `failed`: Nonzero. Output shall include `reason: <standard output>`.',
      ],
      'observe-1: a script item declares at most one output property',
    ],
    [
      'a final-text annotation',
      [
        '- `observed`: Zero. Output shall include `observation: <verbatim final text>`.',
        '- `failed`: Nonzero.',
      ],
      "observe-1: a script item's output property observation is not annotated <standard output>",
    ],
    [
      'another annotation',
      [
        '- `observed`: Zero. Output shall include `observation: <the branch name>`.',
        '- `failed`: Nonzero.',
      ],
      "observe-1: a script item's output property observation is not annotated <standard output>",
    ],
    [
      'no annotation',
      [
        '- `observed`: Zero. Output shall include `observation`.',
        '- `failed`: Nonzero.',
      ],
      "observe-1: a script item's output property observation is not annotated <standard output>",
    ],
  ])('are refused with %s', (_what, bullets, finding) => {
    expect(checkSourceGearsContract(SOURCE, withResults(...bullets))).toContain(
      finding,
    );
  });

  it('may not keep an output under a name an agent writes', () => {
    const text = PLAIN.replace(
      '> Explain the working tree.\n',
      '> Explain the working tree.\n\nResults:\n- `explained`: Coder explained. Output shall include `observation: <verbatim final text>`.\n',
    );
    expect(checkSourceGearsContract(SOURCE, text)).toContain(
      'observation: result field mixes verbatim and judge-authored ownership',
    );
  });
});

describe('the results of an agent (verification-97)', () => {
  it('may not claim a standard output', () => {
    const text = PLAIN.replace(
      '> Explain the working tree.\n',
      '> Explain the working tree.\n\nResults:\n- `explained`: Coder explained. Output shall include `note: <standard output>`.\n',
    );
    expect(checkSourceGearsContract(SOURCE, text)).toEqual([
      "observe-3: only a script item's output is <standard output>",
    ]);
  });
});

describe('commands across normalization (phase-execution-79)', () => {
  const RAW =
    '# Flow\n\nCaptain prepares the folder (`$`):\n\n> mkdir -p notes\n\nCoder is told:\n\n> Write it down.\n';

  it('accepts a text that states the same commands elsewhere', () => {
    expect(checkNormalizedCommands(RAW, `# Title\n\n${RAW}`)).toEqual([]);
    expect(checkNormalizedCommands('Do it.\n', 'Coder does it.\n')).toEqual([]);
  });

  it.each([
    [
      'an added command',
      `${RAW}\nCaptain cleans up (\`$\`):\n\n> rm -r notes\n`,
      'normalized text states a command at line 13 that the raw Source does not state: write that step as prose without the command marker',
    ],
    [
      'a prompt turned into a command',
      RAW.replace('Coder is told:', () => 'Coder is told (`$`):'),
      'normalized text states a command at line 9 that the raw Source does not state: write that step as prose without the command marker',
    ],
    [
      'a lost marker',
      RAW.replace(' (`$`)', ''),
      "normalized text does not state the raw Source's command at line 5: copy its marked paragraph's marker and its blockquote unchanged",
    ],
    [
      'a changed line',
      RAW.replace('mkdir -p notes', 'mkdir notes'),
      "normalized command at line 5 differs from the raw Source's command at line 5: copy the blockquote unchanged",
    ],
  ])('reports %s', (_label, normalized, finding) => {
    expect(checkNormalizedCommands(RAW, normalized)).toEqual([finding]);
  });

  it.each(['', '.zh'])('accepts the committed demo%s pair', (suffix) => {
    const read = (path: string) =>
      readFileSync(new URL(`../demo/${path}`, import.meta.url), 'utf8');
    expect(
      checkNormalizedCommands(
        read(`workflow${suffix}.txt`),
        read(`reference/workflow${suffix}.playbook/workflow${suffix}.text.md`),
      ),
    ).toEqual([]);
  });
});
