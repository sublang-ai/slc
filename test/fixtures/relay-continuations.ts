// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { assign, fromPromise, setup } from 'xstate';

type Markers = 'bare' | 'spaced' | 'mixed';
type Fault =
  | 'normalize-crlf'
  | 'unmarked-empty'
  | 'discard-whitespace'
  | 'missing-required-space'
  | 'authored-space';

const report = 'Private report <report> $& $$\n\nsecond\r\n\r\n \t\nlast\r\n';
const history = { a: 'Earlier receipt\r\nDetails', z: [false] };
const entries = ['First entry', 'Second entry\r\n\r\n \t\nlast'];

function template(structured: boolean): string {
  return [
    'Inspect exactly.',
    '> Report: <report>',
    '> Again: <report>',
    '> Inline <report> suffix.',
    ...(structured ? ['> History: <history>', '> Entries: <entries>'] : []),
    '> ',
    'Stop here.',
  ].join('\n');
}

export function gears(structured = false): string {
  return `### CHILD-1\n\nCaptain shall call playbook \`review\`:\n${template(
    structured,
  )
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n')}\n`;
}

type Context = {
  ready?: boolean;
  report?: string;
  history?: typeof history;
  entries?: string[];
};

export function fixture({
  markers = 'mixed',
  reached = true,
  structured = false,
  fault,
}: {
  markers?: Markers;
  reached?: boolean;
  structured?: boolean;
  fault?: Fault;
} = {}) {
  const prompt = template(structured);
  const quote = (payload: string, occurrence: number): string => {
    const pieces = payload.split(/(\r?\n)/);
    let text = pieces[0];
    for (let index = 1; index < pieces.length; index += 2) {
      const separator = fault === 'normalize-crlf' ? '\n' : pieces[index];
      const original = pieces[index + 1];
      const content =
        fault === 'discard-whitespace' && /^[ \t]+$/.test(original)
          ? ''
          : original;
      const marker =
        content === ''
          ? fault === 'unmarked-empty'
            ? ''
            : markers === 'bare' ||
                (markers === 'mixed' && (index + occurrence) % 4 < 2)
              ? '>'
              : '> '
          : fault === 'missing-required-space'
            ? '>'
            : '> ';
      text += separator + marker + content;
    }
    return text;
  };
  const render = (context: Context): string => {
    if (reached && !context.ready) return 'Waiting for a public entry.';
    const values: Record<string, string | undefined> = {
      '<report>': context.report,
      ...(structured
        ? {
            '<history>': JSON.stringify(context.history),
            '<entries>': context.entries?.join(', '),
          }
        : {}),
    };
    let occurrence = 0;
    const text = prompt.replace(/<[^>]+>/g, (token) =>
      quote(values[token] ?? token, occurrence++),
    );
    return fault === 'authored-space'
      ? text.replace('\n> \nStop here.', '\n>\nStop here.')
      : text;
  };

  return setup({
    types: {
      context: {} as Context,
      events: {} as { type: 'START' | 'BOSS_REPLY' },
    },
    actors: { playbook: fromPromise(async () => undefined) },
  }).createMachine({
    context: reached ? {} : { report },
    initial: 'idle',
    states: {
      idle: {
        on: {
          START: {
            target: 'call',
            actions: assign({
              ready: true,
              report,
              ...(structured ? { history, entries } : {}),
            }),
          },
        },
      },
      call: {
        id: 'call',
        tags: 'playbook.suspended',
        invoke: {
          src: 'playbook',
          input: ({ context }) => ({
            stateId: 'call',
            sourceItem: 'CHILD-1',
            playbookId: 'review',
            text: render(context),
          }),
          onDone: 'done',
          onError: 'failed',
        },
      },
      done: { type: 'final' },
      failed: { tags: 'playbook.parked' },
      awaitBossReply: { tags: 'playbook.parked', on: { BOSS_REPLY: 'idle' } },
    },
  });
}
