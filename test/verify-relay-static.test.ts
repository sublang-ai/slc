// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { describe, expect, it } from 'vitest';
import { assign, createActor, fromPromise, setup } from 'xstate';
import { checkFailureCategory } from '../src/check-report.js';
import {
  checkGearsFsmConformance,
  prepareGearsFsmConformance,
} from '../src/verify.js';
import { checkGearsFsmArtifact } from '../src/verify-coverage.js';

type Context = {
  mode: boolean | string;
  request: string;
  alternate: string;
  history?: unknown;
};

const template = 'Review exactly.\n> Request: <request>\nFinish exactly.';
const repeated = template.replace(
  'Finish exactly.',
  '> Again: <request>\nFinish exactly.',
);
const withHistory = (body: string): string =>
  body.replace('Finish exactly.', '> History: <history>\nFinish exactly.');
const source = (body: string): string =>
  `### REVIEW-1\n\nCaptain shall call playbook \`review\`:\n${body
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n')}\n`;
const quote = (value: string): string =>
  value.replace(/\r?\n/g, (separator) => `${separator}> `);
const rawRequest = (context: Context): string =>
  template.replace('<request>', () => quote(context.request));

function fixture(
  render: (context: Context) => string,
  initial: Partial<Context>,
  entry: Partial<Context>,
  sourceItem = true,
) {
  let entries = 0;
  const machine = setup({
    types: {
      context: {} as Context,
    },
    actors: { playbook: fromPromise<void, { text: string }>(async () => {}) },
  }).createMachine({
    context: {
      mode: false,
      request: 'Request',
      alternate: 'Request',
      ...initial,
    },
    initial: 'ready',
    states: {
      ready: {
        on: {
          BOSS_REQUEST: {
            target: 'call',
            actions: [
              () => {
                entries++;
              },
              assign(entry),
            ],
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
            ...(sourceItem ? { sourceItem: 'REVIEW-1' } : {}),
            playbookId: 'review',
            text: render(context),
          }),
          onDone: 'done',
          onError: 'failed',
        },
      },
      done: { type: 'final' },
      failed: { tags: 'playbook.parked' },
      awaitBossReply: { on: { BOSS_REPLY: 'ready' } },
    },
  });
  return { machine, entries: () => entries };
}

async function inputAtEntry(machine: ReturnType<typeof fixture>['machine']) {
  let text: string | undefined;
  const actor = createActor(
    machine.provide({
      actors: {
        playbook: fromPromise(async ({ input }) => {
          text = input.text;
        }),
      },
    }),
  );
  try {
    actor.start();
    actor.send({ type: 'BOSS_REQUEST' });
    await Promise.resolve();
    return text;
  } finally {
    actor.stop();
  }
}

describe('static literal-child relay classification', () => {
  it.each([
    {
      name: 'initialized boolean selecting different literal text',
      initial: false,
      reached: true,
      render: (context: Context) =>
        context.mode
          ? rawRequest(context)
          : 'Initial branch without the template.',
    },
    {
      name: 'initialized string selecting JSON encoding only before entry',
      initial: 'waiting',
      reached: 'ready',
      render: (context: Context) =>
        context.mode === 'ready'
          ? rawRequest(context)
          : template.replace('<request>', () =>
              JSON.stringify(context.request),
            ),
    },
    {
      name: 'later string probe selecting different literal text',
      initial: 'waiting',
      reached: 'ready',
      render: (context: Context) =>
        String(context.mode).includes(' ')
          ? `${rawRequest(context)}\nOther control branch.`
          : rawRequest(context),
    },
    {
      name: 'later string probe selecting JSON encoding in the same template',
      initial: 'waiting',
      reached: 'ready',
      render: (context: Context) =>
        String(context.mode).includes(' ')
          ? template.replace('<request>', () => JSON.stringify(context.request))
          : rawRequest(context),
    },
  ])('defers $name', async ({ initial, reached, render }) => {
    const { machine } = fixture(render, { mode: initial }, { mode: reached });
    const gears = source(template);
    const preflight = prepareGearsFsmConformance(gears, machine.config);
    expect(preflight.findings).toEqual([]);
    expect(preflight.literalChecks.pending()).toBe(true);
    expect(checkGearsFsmConformance(gears, machine.config)).toEqual([
      expect.stringContaining(
        'could not prove the complete expanded GEARS child-input composition',
      ),
    ]);
    expect(await inputAtEntry(machine)).toBe(
      template.replace('<request>', 'Request'),
    );
    expect(await checkGearsFsmArtifact(gears, { machine })).toEqual([]);
  });

  it.each([true, false])(
    'requires reached template evidence for a unique call without sourceItem (%s)',
    async (faithful) => {
      const render = (context: Context): string =>
        context.mode === true && faithful
          ? rawRequest(context)
          : 'An unrelated instruction.';
      const { machine } = fixture(render, {}, { mode: true }, false);
      const gears = source(template);
      expect(checkGearsFsmConformance(gears, machine.config)).toContain(
        'GEARS item REVIEW-1 maps to no FSM playbook state',
      );
      const preflight = prepareGearsFsmConformance(gears, machine.config);
      expect(preflight.findings).toEqual([]);
      expect(preflight.literalChecks.pending()).toBe(true);
      const findings = await checkGearsFsmArtifact(gears, { machine });
      if (faithful) expect(findings).toEqual([]);
      else
        expect(findings).toContainEqual(
          expect.stringContaining(
            'REVIEW-1: FSM playbook text does not preserve',
          ),
        );
    },
  );

  it.each(['real value', ''])(
    'checks a reached inline value %j inside its authored line',
    async (request) => {
      const body = 'Review exactly.\n> Review the commit <request> now.';
      const { machine } = fixture(
        (context) =>
          context.request
            ? body.replace('<request>', () => context.request)
            : 'Review exactly.',
        { request: '' },
        { request },
      );
      const findings = await checkGearsFsmArtifact(source(body), { machine });
      if (request) expect(findings).toEqual([]);
      else {
        expect(checkFailureCategory(findings)).toBe('artifact');
        expect(findings).toContainEqual(
          expect.stringMatching(
            /REVIEW-1: FSM playbook text does not preserve.*reached/,
          ),
        );
      }
    },
  );

  it.each(['scalar', 'joined list'] as const)(
    'accepts a reached %s spelling the required relay token',
    async (kind) => {
      const body = repeated.replace(
        'Finish exactly.',
        '> Inspect <request> but preserve the domain metavariable <literal>.',
      );
      const render = (context: Context): string => {
        if (!context.mode) return 'Waiting for public entry.';
        const request =
          kind === 'scalar'
            ? context.request
            : (context.history as string[]).join(', ');
        return body.replaceAll('<request>', () => quote(request));
      };
      const { machine } = fixture(
        render,
        {},
        { mode: true, request: '<request>', history: ['<request>'] },
      );
      expect(await inputAtEntry(machine)).toBe(body);
      expect(await checkGearsFsmArtifact(source(body), { machine })).toEqual(
        [],
      );
    },
  );

  it.each([false, true])(
    'checks the substitution when a control has the same spelling as the relay (substitutes payload: %s)',
    async (substitutes) => {
      const { machine } = fixture(
        (context) => {
          if (context.mode !== '<request>') return 'Waiting for public entry.';
          return substitutes ? rawRequest(context) : template;
        },
        { mode: 'waiting' },
        { mode: '<request>', request: '<request>' },
      );
      expect(await inputAtEntry(machine)).toBe(template);
      const findings = await checkGearsFsmArtifact(source(template), {
        machine,
      });
      if (substitutes) expect(findings).toEqual([]);
      else {
        expect(checkFailureCategory(findings)).toBe('artifact');
        expect(findings).toContainEqual(
          expect.stringMatching(/REVIEW-1: .*reached entry.*<request>/),
        );
      }
    },
  );

  it('reports the missing observable substitution when the payload also selects the token-only branch', async () => {
    const { machine } = fixture(
      (context) =>
        context.request === '<request>'
          ? rawRequest(context)
          : 'Waiting for public entry.',
      { request: 'waiting' },
      { request: '<request>' },
    );
    expect(await inputAtEntry(machine)).toBe(template);
    const findings = await checkGearsFsmArtifact(source(template), { machine });
    expect(checkFailureCategory(findings)).toBe('artifact');
    expect(findings).toContainEqual(
      expect.stringMatching(
        /unchanged at reached entry without observable substitution.*<request>/,
      ),
    );
  });

  it('reports a reached substitution defect when the entry branch also encodes the string', async () => {
    const render = (context: Context): string => {
      const encoded = context.mode === 'waiting' || context.mode === 'ready';
      return template.replace('<request>', () =>
        encoded ? JSON.stringify(context.request) : quote(context.request),
      );
    };
    const { machine } = fixture(render, { mode: 'waiting' }, { mode: 'ready' });
    const gears = source(template);
    expect(prepareGearsFsmConformance(gears, machine.config).findings).toEqual(
      [],
    );
    expect(await inputAtEntry(machine)).toContain('> Request: "Request"');
    expect(await checkGearsFsmArtifact(gears, { machine })).toContainEqual(
      expect.stringContaining('REVIEW-1: FSM playbook text'),
    );
  });

  it.each([
    ['absent array', {}, [{ id: 'one' }, { id: 'two' }]],
    ['undefined record', { history: undefined }, { key: { id: 'one' } }],
    ['absent string', {}, 'not structured'],
  ] as const)(
    'requires real type evidence for an initially %s',
    async (_name, initial, history) => {
      const body = withHistory(template);
      const render = (context: Context): string =>
        body.replace(/<(request|history)>/g, (token) =>
          token === '<request>'
            ? quote(context.request)
            : JSON.stringify(context.history ?? []),
        );
      const { machine } = fixture(render, initial, { history });
      const gears = source(body);
      const preflight = prepareGearsFsmConformance(gears, machine.config);
      expect(preflight.findings).toEqual([]);
      expect(preflight.literalChecks.pending()).toBe(true);
      expect(await inputAtEntry(machine)).toContain(
        `> History: ${JSON.stringify(history)}`,
      );
      const findings = await checkGearsFsmArtifact(gears, { machine });
      if (typeof history === 'string') {
        expect(findings).toContainEqual(
          expect.stringContaining('REVIEW-1: FSM playbook text'),
        );
      } else {
        expect(findings).toEqual([]);
      }
    },
  );

  it('defers a defect that appears only when a probe gives an absent control a string value', async () => {
    const body = withHistory(template);
    const render = (context: Context): string =>
      body.replace(/<(request|history)>/g, (token) => {
        if (token === '<history>') return JSON.stringify(context.history ?? []);
        return typeof context.history === 'string'
          ? JSON.stringify(context.request)
          : quote(context.request);
      });
    const { machine } = fixture(render, {}, { history: [{ id: 'one' }] });
    const gears = source(body);
    const preflight = prepareGearsFsmConformance(gears, machine.config);
    expect(preflight.findings).toEqual([]);
    expect(preflight.literalChecks.pending()).toBe(true);
    expect(await checkGearsFsmArtifact(gears, { machine })).toEqual([]);
  });

  it.each([
    [
      'JSON encoding',
      template,
      'JSON-encodes initialized string substitution for <request>',
    ],
    [
      'inconsistent repeat',
      repeated,
      'uses inconsistent context substitutions for <request>',
    ],
  ])(
    'reports independent %s with another relay pending',
    async (_fault, layout, finding) => {
      const body = withHistory(layout);
      const render = (context: Context): string =>
        body.replace(/<(request|history)>/g, (token, _name, offset: number) => {
          if (token === '<history>')
            return JSON.stringify(context.history ?? []);
          if (layout === template) return JSON.stringify(context.request);
          return quote(
            body.slice(0, offset).endsWith('> Again: ')
              ? context.alternate
              : context.request,
          );
        });
      const { machine, entries } = fixture(
        render,
        {},
        { history: [{ id: 'one' }] },
      );
      const gears = source(body);
      const preflight = prepareGearsFsmConformance(gears, machine.config);
      expect(preflight.findings).toContainEqual(
        `REVIEW-1: FSM playbook text ${finding}`,
      );
      expect(preflight.literalChecks.pending()).toBe(true);
      const findings = await checkGearsFsmArtifact(gears, { machine });
      expect(findings).toContainEqual(`REVIEW-1: FSM playbook text ${finding}`);
      const skipped = findings.find((value) =>
        value.includes('conformance stopped before replay'),
      );
      expect(skipped).toContain('<history>');
      expect(skipped).not.toContain('<request>');
      expect(entries()).toBe(0);
    },
  );
});
