// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { describe, expect, it } from 'vitest';

import {
  checkGearsFsmConformance,
  type MachineConfigLike,
} from '../src/verify.js';
import {
  checkSourceForm,
  checkSourceGearsContract,
} from '../src/verify-source.js';

const source = `# Release

Roles:

- Builder

When Boss names a version, Captain prompts Builder, relaying the version in quotes (\`>\`):

> <version>

\`\`\`markdown
Write the release notes for this version and keep them on a draft page.
Report the address of the page.
\`\`\`

- When the draft page exists, the notes are drafted (\`partial milestone: notes\`): "Release notes drafted", identified by <page-url>.
- When Builder cannot write them, the workflow fails.

Captain then publishes the release with this command (\`$\`):

> version='<version>'
> test "$version" != 0.0.0

- When it succeeds, the release is published (\`complete milestone: release\`): "Release published", identified by <version>.
- When it fails, the workflow fails.

Captain then calls \`announce\`, whose milestones are this workflow's own (\`relay milestones\`):

> Announce <page-url>.

When \`announce\` returns the address of an announcement, the release is announced (\`partial milestone: announcement\`): "Release announced", identified by <announcement-url>.
`;

const gears = `# release: Release

## Intent

The workflow publishes one version and announces it.

Roles:

- Builder

## External Behavior

### release-4

When [[release-1](#release-1)] ends with \`drafted\`, \`release\` shall establish the partial delivery milestone \`notes\`, "Release notes drafted", identified by \`pageUrl\`.

### release-5

When [[release-2](#release-2)] ends with \`published\`, \`release\` shall establish the complete delivery milestone \`release\`, "Release published", identified by \`version\`.

### release-6

When [[release-3](#release-3)] ends with the address of an announcement, \`release\` shall establish the partial delivery milestone \`announcement\`, "Release announced", identified by \`announcementUrl\`.

### release-7

\`release\` shall relay the delivery milestones of [[release-3](#release-3)].

## Internal Behavior

### release-1

When Boss names a version, Captain shall prompt Builder:

> > <version>
>
> Write the release notes for this version and keep them on a draft page.
> Report the address of the page.

Results:
- \`drafted\`: The draft page exists. Output shall include \`pageUrl: <page address>\`.
- \`undrafted\`: Builder could not write the notes.

### release-2

When Builder drafts the notes [[release-1](#release-1)], Captain shall run:

> version='<version>'
> test "$version" != 0.0.0

Results:
- \`published\`: The command exited with status zero.
- \`unpublished\`: The command exited with a nonzero status.

### release-3

When the release is published [[release-2](#release-2)], Captain shall call playbook \`announce\`:

> Announce <page-url>.

## Verification

### release-8

When Boss names a version, the run shall show each milestone [[release-4](#release-4)] [[release-5](#release-5)] [[release-6](#release-6)] [[release-7](#release-7)] as its step [[release-1](#release-1)] [[release-2](#release-2)] [[release-3](#release-3)] ends.
`;

const edit = (text: string, from: string, to: string) => {
  expect(text.split(from)).toHaveLength(2);
  return text.replace(from, () => to);
};

/** The same release, identified by what its publishing command prints. */
const PRINT = 'printf %s "https://example.com/releases/$version"';
const KEPT = ' Output shall include `releaseUrl: <standard output>`.';
const printing = () => ({
  source: edit(
    edit(
      edit(source, 'test "$version" != 0.0.0', PRINT),
      'with this command (`$`):',
      'with this command (`$`) and keeps the address it prints as <release-url>:',
    ),
    '"Release published", identified by <version>',
    '"Release published", identified by <release-url>',
  ),
  gears: edit(
    edit(
      edit(gears, 'test "$version" != 0.0.0', PRINT),
      '- `published`: The command exited with status zero.',
      `- \`published\`: The command exited with status zero.${KEPT}`,
    ),
    '"Release published", identified by `version`',
    '"Release published", identified by `releaseUrl`',
  ),
});

describe('the milestones a Source marks (verification-94, verification-97)', () => {
  it('are carried by its package', () => {
    expect(checkSourceForm(source)).toEqual([]);
    expect(checkSourceGearsContract(source, gears)).toEqual([]);
  });

  it('may be identified by what the same command prints', () => {
    const { source: from, gears: to } = printing();
    expect(checkSourceGearsContract(from, to)).toEqual([]);
  });

  const finds = (from: string, to: string) =>
    checkSourceGearsContract(from, to);

  it('reads the marker, the meaning and the values in any Source language', () => {
    const chinese = edit(
      source,
      '- When it succeeds, the release is published (`complete milestone: release`): "Release published", identified by <version>.',
      '- 命令成功即已发布（`complete milestone: release`）：「Release published」，由 <version> 标识。',
    );
    expect(finds(chinese, gears)).toEqual([]);
  });

  it('reads the meaning to the closing mark of its own quotes', () => {
    const own = '"The “stable” release is out"';
    expect(
      finds(
        edit(source, '"Release published"', own),
        edit(gears, '"Release published"', own),
      ),
    ).toEqual([]);
    expect(
      checkSourceForm(
        edit(source, '"Release published"', '“The "stable" release is out”'),
      ),
    ).toEqual([
      'source milestone marker `complete milestone: release` at line 24 lacks its quoted meaning or a placeholder that identifies what was delivered',
    ]);
  });

  it('counts equal declarations, and lets one passage cover several calls', () => {
    const again =
      '\nWhen `announce` is called again and returns the address of an announcement, the release is announced (`partial milestone: announcement`): "Release announced", identified by <announcement-url>.\n';
    expect(finds(source + again, gears)).toEqual([
      'source partial milestone announcement, "Release announced", identified by announcementUrl was dropped or changed',
    ]);
    const item = (id: number) =>
      gears
        .split(`### release-${id}\n`)[1]!
        .split('\n###')[0]!
        .split('\n## ')[0]!;
    const twice = edit(
      gears,
      '## Internal Behavior',
      `### release-9\n${item(6)}\n### release-10\n${item(7)}\n## Internal Behavior`,
    );
    expect(finds(source + again, twice)).toEqual([]);
    expect(finds(source, twice)).toEqual([]);
  });

  it('takes code that only mentions a milestone for no marker', () => {
    expect(
      finds(
        `${source}\nCaptain then tags the tree (\`git tag milestone-1\`).\n`,
        gears,
      ),
    ).toEqual([]);
  });

  it.each([
    [
      'a lost milestone',
      '- When it succeeds, the release is published (`complete milestone: release`): "Release published", identified by <version>.',
      '- When it succeeds, the release is out (`complete milestone: shipped`): "Release published", identified by <version>.',
      [
        'source complete milestone shipped, "Release published", identified by version was dropped or changed',
        'release-5: complete milestone release, "Release published", identified by version is not the source\'s',
      ],
    ],
    [
      'a missing meaning',
      ': "Release published", identified by <version>',
      ', identified by <version>',
      [
        'source milestone marker `complete milestone: release` at line 24 lacks its quoted meaning or a placeholder that identifies what was delivered',
        'release-5: complete milestone release, "Release published", identified by version is not the source\'s',
      ],
    ],
    [
      'a missing value',
      '"Release published", identified by <version>',
      '"Release published"',
      [
        'source milestone marker `complete milestone: release` at line 24 lacks its quoted meaning or a placeholder that identifies what was delivered',
        'release-5: complete milestone release, "Release published", identified by version is not the source\'s',
      ],
    ],
    [
      'a value named again in the rest of its list item',
      'identified by <version>.',
      'identified by <version>. The workflow returns <version>.',
      [
        'source milestone marker `complete milestone: release` at line 24 names version more than once before its paragraph ends',
        'release-5: complete milestone release, "Release published", identified by version is not the source\'s',
      ],
    ],
    [
      'a misspelled marker',
      '`relay milestones`',
      '`relay milestone`',
      [
        'source milestone marker `relay milestone` at line 27 is not `complete milestone: <key>`, `partial milestone: <key>` or `relay milestones`',
        'source relays the milestones of 0 call(s), the package of 1',
      ],
    ],
    [
      'a paragraph shared with a command',
      'Captain then publishes the release with this command (`$`):',
      'Captain then calls it out (`relay milestones`) with this command (`$`):',
      [
        'source milestone marker `relay milestones` at line 19 shares a paragraph with a command marker',
        'source relays the milestones of 2 call(s), the package of 1',
      ],
    ],
  ] as const)('refuses %s in the Source', (_name, from, to, findings) => {
    expect(finds(edit(source, from, to), gears)).toEqual(findings);
    // What the Source alone shows is refused before any agent runs.
    expect(checkSourceForm(edit(source, from, to))).toEqual(
      findings.filter((finding) => finding.includes('milestone marker')),
    );
  });

  it('refuses a kept output that the zero exit does not supply', () => {
    // Only an earlier failed attempt could have left a value there.
    const { source: from, gears: to } = printing();
    const nonzero =
      '- `unpublished`: The command exited with a nonzero status.';
    expect(
      finds(from, edit(edit(to, KEPT, ''), nonzero, `${nonzero}${KEPT}`)),
    ).toEqual([
      'release-5: milestone release is identified by releaseUrl, which `published` does not return',
    ]);
  });

  it.each([
    [
      'a lost relay',
      '`release` shall relay the delivery milestones of [[release-3](#release-3)].',
      'The run ends.',
      ['source relays the milestones of 1 call(s), the package of 0'],
    ],
    [
      'a relay of another item',
      'milestones of [[release-3](#release-3)]',
      'milestones of [[release-2](#release-2)]',
      [
        'release-7: relays the milestones of release-2, which is no nested-call item',
      ],
    ],
    [
      'an undeclared outcome',
      'ends with `drafted`',
      'ends with `written`',
      ['release-4: milestone notes names no declared outcome of release-1'],
    ],
    [
      'a nonzero exit',
      'ends with `published`',
      'ends with `unpublished`',
      ['release-5: milestone release names no zero-exit outcome of release-2'],
    ],
    [
      'an item that acts on nothing',
      'When [[release-1](#release-1)] ends',
      'When [[release-7](#release-7)] ends',
      [
        'release-4: milestone notes cites release-7, which is no delegated, script or nested-call item',
      ],
    ],
    [
      'a verbatim final text as a value',
      '`pageUrl: <page address>`',
      '`pageUrl: <verbatim final text>`',
      [
        'release-4: milestone notes is identified by pageUrl, which is a whole final text',
      ],
    ],
    [
      'a value the outcome does not return',
      'milestone `notes`, "Release notes drafted", identified by `pageUrl`',
      'milestone `notes`, "Release notes drafted", identified by `version`',
      [
        'source partial milestone notes, "Release notes drafted", identified by pageUrl was dropped or changed',
        'release-4: partial milestone notes, "Release notes drafted", identified by version is not the source\'s',
        'release-4: milestone notes is identified by version, which `drafted` does not return',
      ],
    ],
    [
      'a loose form',
      'shall establish the partial delivery milestone `notes`',
      'shall record the partial delivery milestone `notes`',
      [
        'source partial milestone notes, "Release notes drafted", identified by pageUrl was dropped or changed',
      ],
    ],
  ] as const)('refuses %s in the package', (_name, from, to, findings) => {
    expect(finds(source, edit(gears, from, to))).toEqual(findings);
  });
});

// The mutations below reach into every kind of state.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;

/** What gears2fsm compiles the package above to, without its parked arms. */
const machine = (): Loose => ({
  id: 'release',
  initial: 'draftNotes',
  states: {
    draftNotes: {
      id: 'draftNotes',
      meta: { playbook: { stateId: 'draftNotes', role: 'builder' } },
      invoke: {
        src: 'player',
        input: () => ({
          stateId: 'draftNotes',
          sourceItem: 'release-1',
          role: 'builder',
          prompt:
            '> <version>\n\nWrite the release notes for this version and keep them on a draft page.\nReport the address of the page.',
          result: {
            drafted:
              'The draft page exists. Output shall include `pageUrl: <page address>`.',
            undrafted: 'Builder could not write the notes.',
            needsBossReply:
              'The delegated actor needs a Boss answer before the workflow can continue. Output shall include `question: <verbatim question text>`.',
          },
        }),
        onDone: [
          {
            guard: on('drafted'),
            target: '#publish',
            actions: [
              accepted('drafted', '#publish'),
              milestone('notes', 'Release notes drafted', false, ['pageUrl']),
            ],
          },
          {
            guard: on('undrafted'),
            target: '#failed',
            actions: accepted('undrafted', '#failed'),
          },
        ],
      },
    },
    publish: {
      id: 'publish',
      meta: { playbook: { stateId: 'publish' } },
      invoke: {
        src: 'script',
        input: () => ({
          stateId: 'publish',
          sourceItem: 'release-2',
          command: `version='<version>'\ntest "$version" != 0.0.0`,
          values: { version: '1.2.0' },
          result: {
            published: 'The command exited with status zero.',
            unpublished: 'The command exited with a nonzero status.',
          },
        }),
        onDone: [
          {
            guard: on('published'),
            target: '#announce',
            actions: [
              milestone('release', 'Release published', true, ['version'], 0),
            ],
          },
          { target: '#failed' },
        ],
      },
    },
    announce: {
      id: 'announce',
      meta: { playbook: { stateId: 'announce', delivery: { relay: true } } },
      invoke: {
        src: 'playbook',
        input: {
          stateId: 'announce',
          sourceItem: 'release-3',
          playbookId: 'announce',
          text: 'Announce <page-url>.',
        },
        onDone: {
          guard: ({ event }: Loose) =>
            typeof event.output?.announcementUrl === 'string',
          target: '#done',
          actions: milestone('announcement', 'Release announced', false, [
            'announcementUrl',
          ]),
        },
      },
    },
    failed: { id: 'failed', meta: { playbook: { stateId: 'failed' } } },
    done: {
      id: 'done',
      type: 'final',
      meta: { playbook: { stateId: 'done', terminal: 'success' } },
    },
  },
});

const on =
  (guard: string) =>
  ({ event }: Loose) =>
    event.output.guard === guard;
const accepted = (acceptedOutcome: string, target: string) => ({
  type: 'playbook.acceptedOutcome',
  params: { source: 'draftNotes', target, acceptedOutcome },
});
/** A script's declaration names its exit, and reads what the run retained. */
function milestone(
  key: string,
  meaning: string,
  complete: boolean,
  names: readonly string[],
  scriptExit?: number,
) {
  const from = scriptExit === undefined ? 'result' : 'context';
  return {
    type: 'playbook.deliveryMilestone',
    params: {
      key,
      meaning,
      complete,
      identifiers: names.map((name) => ({ name, from, path: [name] })),
      ...(scriptExit === undefined ? {} : { scriptExit }),
    },
  };
}

const conformance = (text: string, config: MachineConfigLike): string[] =>
  checkGearsFsmConformance(text, config, { concurrentRoleSets: [] });

describe('the milestones a machine annotates (verification-96)', () => {
  const mutated = (change: (states: Loose) => void): string[] => {
    const config = machine();
    change(config.states);
    return conformance(gears, config);
  };
  const RELEASE =
    'release-2 published: complete milestone release, "Release published", identified by version';

  it('are those its package declares', () => {
    expect(mutated(() => {})).toEqual([]);
  });

  it('are none where the package declares none', () => {
    const plain = gears
      .split(/(?=^### |^## )/m)
      .filter((part) => !/^### release-[4-8]\n/.test(part))
      .join('');
    const findings = conformance(plain, machine());
    expect(findings).toHaveLength(4);
    expect(findings.every((text) => text.startsWith('FSM invents '))).toBe(
      true,
    );
  });

  it.each<[string, (states: Loose) => void, string[]]>([
    [
      'an omitted milestone',
      ({ publish }) => (publish.invoke.onDone[0].actions = []),
      [`FSM omits ${RELEASE}`],
    ],
    [
      'an omitted relay',
      ({ announce }) => delete announce.meta.playbook.delivery,
      ['FSM omits release-3: milestone relay'],
    ],
    [
      'an invented relay',
      ({ publish }) => (publish.meta.playbook.delivery = { relay: true }),
      ['FSM invents release-2: milestone relay'],
    ],
    [
      'a milestone on another outcome',
      ({ draftNotes: { invoke } }) =>
        (invoke.onDone[1].actions = [
          accepted('undrafted', '#failed'),
          invoke.onDone[0].actions.pop(),
        ]),
      [
        'FSM omits release-1 drafted: partial milestone notes, "Release notes drafted", identified by pageUrl',
        'FSM invents release-1 undrafted: partial milestone notes, "Release notes drafted", identified by pageUrl',
      ],
    ],
    [
      'a changed part',
      ({ publish }) =>
        (publish.invoke.onDone[0].actions[0].params.complete = false),
      [
        `FSM omits ${RELEASE}`,
        `FSM invents ${RELEASE.replace('complete', 'partial')}`,
      ],
    ],
    ...[
      undefined,
      () => ({}),
      { key: 1 },
      { key: 'release', meaning: 'Release published', complete: true },
    ].map((params): [string, (states: Loose) => void, string[]] => [
      'malformed params',
      ({ publish }) => (publish.invoke.onDone[0].actions[0].params = params),
      [
        `FSM omits ${RELEASE}`,
        'FSM invents release-2 published: malformed delivery milestone',
      ],
    ]),
  ])('report %s', (_name, change, findings) => {
    expect(mutated(change)).toEqual(findings);
  });
});
