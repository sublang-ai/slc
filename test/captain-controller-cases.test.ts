// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type AnyStateMachine,
  createActor,
  fromPromise,
  waitFor,
} from 'xstate';
import { CONTROLLER_COMPLETION_V1 } from '../src/controller-contract-value.js';
import { checkFsmCoverage, loadFsmModule } from '../src/verify.js';

let root: string;
let nextFile = 0;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'slc-controller-facts-'));
  await Promise.all([
    symlink(
      fileURLToPath(new URL('../node_modules', import.meta.url)),
      join(root, 'node_modules'),
      'junction',
    ),
    writeFile(join(root, 'package.json'), '{"type":"module"}'),
  ]);
});
afterAll(async () => {
  if (root) await rm(root, { recursive: true, force: true });
});

type ControllerOptions = {
  attachmentClause?: string;
  attachmentTest?: string;
  runtimeTest?: string;
  splitSettlement?: boolean;
  reportingTest?: string;
  earlierResult?: string;
  helper?: boolean;
  workflowWait?: boolean;
  shadowFallback?: boolean;
  omitRuntimeArm?: boolean;
  missingResult?: string;
  extraResult?: string;
  recovery?: boolean;
  extraStates?: string;
  failedMembers?: string;
  errorArms?: string;
  fallbackActions?: string;
  decidingMembers?: string;
  wrapDeciding?: (state: string) => string;
  wrapFailed?: (state: string) => string;
};

function controller(options: ControllerOptions = {}) {
  const result: Record<string, string> = {
    respond: 'Respond.',
    resume: 'Resume.',
    start: options.attachmentClause ?? 'Start.',
    switch: 'Switch.',
    dismiss: 'Dismiss.',
    deliver: 'Deliver.',
    runtime: 'Run a host action.',
  };
  if (options.recovery) result.recover = 'Recover.';
  if (options.missingResult) delete result[options.missingResult];
  if (options.extraResult) result[options.extraResult] = 'Unexpected action.';
  const arms = Object.keys(result).flatMap((key) => {
    if (key === 'runtime' && options.omitRuntimeArm) return [];
    let predicate = `event.output.guard === ${JSON.stringify(key)}`;
    if (key === 'start' && options.attachmentTest)
      predicate += ` && (${options.attachmentTest})`;
    if (key === 'runtime' && options.runtimeTest)
      predicate += ` && (${options.runtimeTest})`;
    if (key === 'respond' && options.earlierResult)
      predicate = `(${predicate}) || event.output.guard === ${JSON.stringify(options.earlierResult)}`;
    const guard = options.helper
      ? JSON.stringify(key)
      : `({ event }) => ${predicate}`;
    const route = `{ guard: ${guard}, target: '#${key === 'respond' ? 'hub' : 'reporting'}' }`;
    return key === 'runtime' && options.splitSettlement
      ? [
          "{ guard: ({ event }) => event.output.guard === 'runtime' && event.output.settlement.status === 'rejected', target: 'reporting' }",
          route,
        ]
      : [route];
  });
  if (options.shadowFallback) arms.push("'hub'");
  arms.push(
    `{ target: '#failed', actions: ${options.fallbackActions ?? '[]'} }`,
  );
  const guards = Object.keys(result).map(
    (key) => `${key}: ({ event }) => isResult(event, ${JSON.stringify(key)})`,
  );
  const deciding = `deciding: {
      id: 'deciding', ${options.decidingMembers ?? ''}
      invoke: {
        src: 'captain',
        input: () => ({ stateId: 'deciding', sourceItem: 'CTRL-1', prompt: 'Choose the action.', result: ${JSON.stringify(result)} }),
        onDone: [${arms.join(', ')}],
        onError: ${options.errorArms ?? "[{ target: '#failed' }]"},
      },
    },`;
  const failed = `failed: { id: 'failed', tags: 'playbook.parked', meta: { playbook: { stateId: 'failed' } }, ${options.failedMembers ?? ''} },`;
  return `import { assign, createMachine, enqueueActions, fromPromise, raise, sendTo } from 'xstate';
function isResult(event, key) { return event.output?.guard === key; }
export const machine = createMachine({
  id: 'captain', initial: 'hub',
  states: {
    hub: { id: 'hub', tags: 'playbook.parked', on: { BOSS_TURN: '#deciding' } },
    ${options.wrapDeciding?.(deciding) ?? deciding}
    reporting: {
      id: 'reporting',
      invoke: {
        src: 'captain',
        input: () => ({ stateId: 'reporting', sourceItem: 'CTRL-2', prompt: 'Report the action.', result: { done: 'Done.' } }),
        onDone: [{ guard: ({ event }) => ${options.reportingTest ?? "event.output.guard === 'done'"}, target: '#hub' }],
        onError: '#failed',
      },
    },
    ${options.wrapFailed?.(failed) ?? failed}
    stopped: { id: 'stopped', type: 'final' },
    ${options.workflowWait ? "awaitBossReply: { tags: 'playbook.parked', on: { BOSS_REPLY: 'hub' } }," : ''}
    ${options.extraStates ?? ''}
  },
}, {
  actors: { captain: fromPromise(async () => { throw Error('do not start a Captain'); }), child: fromPromise(async () => 1) },
  actions: {
    literalAssign: assign({ flag: true }),
    eventRaise: raise({ type: 'ESCAPE' }),
    eventSend: sendTo(({ self }) => self, { type: 'ESCAPE' }),
    eventEnqueue: enqueueActions(({ enqueue }) => enqueue.raise({ type: 'ESCAPE' })),
  },
  guards: { ${guards.join(', ')} },
});`;
}

async function inspect(options: ControllerOptions, marked = true) {
  const sourceText = controller(options);
  const path = join(root, `controller-${nextFile++}.fsm.ts`);
  await writeFile(path, sourceText);
  const information: string[] = [];
  const loaded = await loadFsmModule(path);
  const findings = await checkFsmCoverage(loaded, {
    sourceText,
    artifactSchema: 3,
    controllerCompletionContract: marked ? CONTROLLER_COMPLETION_V1 : null,
    onAdvisory: (finding) => information.push(finding),
  });
  return { findings, information, loaded };
}

describe('controller completion facts (verification-44, verification-53, verification-87)', () => {
  it('keeps a defensive controller fallback open to malformed completions', async () => {
    for (const helper of [false, true]) {
      const { findings, information } = await inspect({ helper });
      expect(findings).toEqual([]);
      expect(information).toContainEqual(
        expect.stringMatching(
          /state deciding:.*onDone arm .*target failed.*unproved/i,
        ),
      );
    }
  });

  it('reports a Boss-reply wait on a recognized controller', async () => {
    expect((await inspect({ workflowWait: true })).findings).toContainEqual(
      expect.stringMatching(/controller.*declares.*Boss-reply wait/i),
    );
  });

  it.each([
    [
      'delegated-player invocation',
      "delegated: { id: 'delegated', invoke: { src: 'player', input: { role: 'writer', result: { done: 'Done.' } }, onDone: 'hub' } },",
    ],
    [
      'nested-playbook invocation',
      "child: { id: 'child', invoke: { src: 'playbook', input: { playbookId: 'review', text: 'Review.' }, onDone: 'hub' } },",
    ],
    [
      'parallel state',
      "group: { id: 'group', type: 'parallel', onDone: 'hub', states: { left: { type: 'final' }, right: { type: 'final' } } },",
    ],
  ])('rejects a %s in a controller', async (surface, extraStates) => {
    expect((await inspect({ extraStates })).findings).toContainEqual(
      expect.stringContaining(`controller machine declares ${surface}`),
    );
  });

  it.each([false, true])(
    'suppresses ordinary wait and interrupt defects for controller near-misses (recover=%s)',
    async (recovery) => {
      for (const change of [
        { missingResult: 'runtime' },
        { extraResult: 'other' },
      ]) {
        const { findings } = await inspect({
          ...change,
          recovery,
          extraStates:
            "nested: { initial: 'idle', states: { idle: { on: { BOSS_INTERRUPT: '#hub' } } } },",
        });
        expect(findings).toContainEqual(
          expect.stringMatching(
            new RegExp(
              `state deciding:.*near-miss.*${'missingResult' in change ? 'missing "runtime"' : 'extra "other"'}.*requires exactly respond, resume, start, switch, dismiss, deliver, runtime${recovery ? ', recover' : ''}$`,
            ),
          ),
        );
        expect(findings).not.toContainEqual(
          expect.stringMatching(/awaitBossReply|root BOSS_INTERRUPT/i),
        );
      }
    },
  );

  const missingRuntime = expect.stringMatching(
    /state deciding:.*result "runtime".*no accepting/i,
  );
  const unprovedRuntime = expect.stringMatching(
    /result "runtime".*continuation.*unproved/i,
  );
  const nestedFailure = (members: string) => (state: string) =>
    `park: { ${members} initial: 'inner', states: { inner: { initial: 'failed', states: { ${state} } } } },`;
  const routeActions: [string, (action: string) => ControllerOptions][] = [
    ['fallback arm', (action) => ({ fallbackActions: action })],
    [
      'invoking state exit',
      (action) => ({ decidingMembers: `exit: ${action},` }),
    ],
    [
      'exited parent',
      (action) => ({
        wrapDeciding: (state) =>
          `working: { exit: ${action}, initial: 'deciding', states: { ${state} } },`,
      }),
    ],
    [
      'newly entered ancestor',
      (action) => ({ wrapFailed: nestedFailure(`entry: ${action},`) }),
    ],
  ];

  it('rejects a declared valid result that selects the defensive fallback', async () => {
    expect((await inspect({ omitRuntimeArm: true })).findings).toContainEqual(
      missingRuntime,
    );
  });

  it.each([
    ['entry', 'assign({ flag: true })'],
    ['exit', 'assign({ flag: true })'],
    ['entry', "'literalAssign'"],
    ['exit', "'literalAssign'"],
  ])(
    'keeps a parked fallback defensive with %s action %s',
    async (member, action) => {
      const { findings } = await inspect({
        omitRuntimeArm: true,
        failedMembers: `${member}: ${action},`,
      });
      expect(findings).toContainEqual(missingRuntime);
    },
  );

  it.each(['entry', 'exit'])(
    'leaves a fallback with an opaque %s action unproved without running it',
    async (member) => {
      const { findings, information } = await inspect({
        omitRuntimeArm: true,
        failedMembers: `${member}: () => { throw Error('action must never run'); },`,
      });
      expect(findings).toEqual([]);
      expect(information).toContainEqual(
        expect.stringMatching(/result "runtime".*continuation.*unproved/i),
      );
    },
  );

  it.each(routeActions)(
    'classifies passive, opaque and event actions on the %s',
    async (_name, optionsFor) => {
      for (const [action, effect] of [
        ["'literalAssign'", 'passive'],
        ["() => { throw Error('action must never run'); }", 'unknown'],
        ["raise({ type: 'ESCAPE' })", 'event'],
        ["'eventRaise'", 'event'],
        ["'eventSend'", 'event'],
        ["'eventEnqueue'", 'event'],
      ] as const) {
        const { findings, information } = await inspect({
          omitRuntimeArm: true,
          failedMembers: "on: { ESCAPE: '#reporting' },",
          ...optionsFor(action),
        });
        if (effect === 'passive')
          expect(findings, action).toContainEqual(missingRuntime);
        else {
          expect(findings, action).toEqual([]);
          if (effect === 'unknown')
            expect(information, action).toContainEqual(unprovedRuntime);
          else expect(information, action).not.toContainEqual(unprovedRuntime);
        }
      }
    },
  );

  it.each([
    "always: { target: '#reporting' },",
    "after: { 10: '#reporting' },",
    "invoke: { src: 'child', onDone: '#reporting' },",
  ])('counts activity on a newly entered ancestor: %s', async (members) => {
    const { findings, information } = await inspect({
      omitRuntimeArm: true,
      wrapFailed: nestedFailure(members),
    });
    expect(findings).toEqual([]);
    expect(information).not.toContainEqual(unprovedRuntime);
  });

  it('reaches reporting when the fallback raises an event handled at the parked leaf', async () => {
    const { findings, loaded } = await inspect({
      omitRuntimeArm: true,
      failedMembers: "on: { ESCAPE: '#reporting' },",
      fallbackActions: "raise({ type: 'ESCAPE' })",
    });
    expect(findings).toEqual([]);
    const { machine } = loaded as { machine: AnyStateMachine };
    const captain = fromPromise(async () => ({
      guard: 'runtime',
      settlement: { status: 'ok', facts: [], unresolvedEffects: [] },
    }));
    const actor = createActor(machine.provide({ actors: { captain } })).start();
    try {
      actor.send({ type: 'BOSS_TURN' });
      await waitFor(actor, (snapshot) => snapshot.matches('reporting'), {
        timeout: 5000,
      });
    } finally {
      actor.stop();
    }
  });

  it('leaves the active child of a compound invoking state unproved', async () => {
    const { findings, information } = await inspect({
      omitRuntimeArm: true,
      decidingMembers:
        "initial: 'working', states: { working: { exit: 'eventRaise' }, idle: {} },",
      failedMembers: "on: { ESCAPE: '#reporting' },",
    });
    expect(findings).toEqual([]);
    expect(information).toContainEqual(unprovedRuntime);
  });

  it.each([
    [
      'a guarded final error arm',
      { errorArms: "[{ guard: () => true, target: 'failed' }]" },
    ],
    [
      'a nonfinal shared error arm',
      {
        errorArms:
          "[{ guard: ({ event }) => event.error === 'known', target: 'failed' }, { target: 'hub' }]",
      },
    ],
    [
      'an invoked fallback',
      {
        failedMembers:
          "invoke: { src: 'captain', input: { result: { done: 'Done.' } }, onDone: 'hub' },",
      },
    ],
    [
      'child states',
      { failedMembers: "initial: 'idle', states: { idle: {} }," },
    ],
    ['an eventless exit', { failedMembers: "always: 'hub'," }],
    ['a delayed exit', { failedMembers: "after: { 0: 'hub' }," }],
    ...['entry', 'exit'].flatMap((member) =>
      [
        "raise({ type: 'ESCAPE' })",
        "sendTo(({ self }) => self, { type: 'ESCAPE' })",
        "enqueueActions(({ enqueue }) => enqueue.raise({ type: 'ESCAPE' }))",
      ].map(
        (
          action,
        ): readonly [string, Pick<ControllerOptions, 'failedMembers'>] => [
          `${member} ${action.split('(')[0]}`,
          {
            failedMembers: `${member}: ${action}, on: { ESCAPE: 'hub' },`,
          },
        ],
      ),
    ),
  ] as const)(
    'counts the fallback as an action continuation with %s',
    async (_name, options) => {
      const { findings, information } = await inspect({
        ...options,
        omitRuntimeArm: true,
      });
      expect(findings).toEqual([]);
      expect(information).not.toContainEqual(
        expect.stringMatching(/result "runtime".*continuation.*unproved/i),
      );
    },
  );

  it('rejects a controller fallback shadowed by an unconditional action arm', async () => {
    const { findings } = await inspect({ shadowFallback: true });
    expect(findings).toContainEqual(
      expect.stringMatching(
        /state deciding:.*onDone arm .*target failed.*impossible/i,
      ),
    );
  });

  it.each([
    [
      'runtime selects the defensive route',
      { runtimeTest: "event.output.action === 'runtime'" },
      /state deciding:.*runtime.*no accepting/i,
    ],
    [
      'runtime shares an earlier action arm',
      { earlierResult: 'runtime' },
      /state deciding:.*(?:runtime.*respond|respond.*runtime)/i,
    ],
    [
      'runtime guard is disabled',
      { runtimeTest: 'false' },
      /state deciding:.*onDone arm .*target reporting.*impossible/i,
    ],
    [
      'runtime rejects one exact settlement status',
      { runtimeTest: "event.output.settlement.status !== 'rejected'" },
      /state deciding:.*runtime.*rejected.*no accepting|state deciding:.*runtime.*no accepting.*rejected/i,
    ],
  ] as const)('refuses %s', async (_name, options, expected) => {
    expect((await inspect(options)).findings).toContainEqual(
      expect.stringMatching(expected),
    );
  });

  it('requires the same controller action arm across the exact settlement statuses', async () => {
    const { findings } = await inspect({ splitSettlement: true });
    expect(findings).toContainEqual(
      expect.stringMatching(
        /result "runtime".*rejected.*instead of its previously established action arm/i,
      ),
    );
  });

  it('applies exact settlement status only with the marked definitions', async () => {
    const runtimeTest = "event.output.settlement.status !== 'rejected'";
    expect((await inspect({ runtimeTest })).findings).toContainEqual(
      expect.stringMatching(/runtime.*rejected/i),
    );
    const unmarked = await inspect({ runtimeTest }, false);
    expect(unmarked.findings).toEqual([]);
    expect(unmarked.information).toContainEqual(
      expect.stringMatching(/runtime.*unproved|unproved.*runtime/i),
    );
  });

  it.each([
    'Start. Output shall include `attachmentIds`.',
    'Start.\nOutput shall include:\n- `attachmentIds: <attachment ids>`',
    '开始。输出应包含 `attachmentIds`。',
    '开始。\n输出应包含：\n- `attachmentIds: <附件标识>`',
  ])(
    'reads attachment clauses in each supported layout: %s',
    async (attachmentClause) => {
      const present = 'event.output.attachmentIds !== void 0';
      expect(
        (await inspect({ attachmentClause, attachmentTest: present })).findings,
      ).toEqual([]);
      const missing = await inspect({
        attachmentClause,
        attachmentTest: 'event.output.attachmentIds === void 0',
      });
      expect(missing.findings).toContainEqual(
        expect.stringMatching(/result "start".*no accepting/i),
      );
      expect(missing.findings).not.toContainEqual(
        expect.stringMatching(/target reporting.*impossible/i),
      );
    },
  );

  it('uses the required singleton attachment and its content identifier format', async () => {
    const attachmentClause = 'Start. Output shall include `attachmentIds`.';
    const valid = await inspect({
      attachmentClause,
      attachmentTest:
        "event.output.attachmentIds.length === 1 && event.output.attachmentIds[0] !== 'invalid-id'",
    });
    expect(valid.findings).toEqual([]);
    const refused = await inspect({
      attachmentClause,
      attachmentTest: "event.output.attachmentIds[0] === 'invalid-id'",
    });
    expect(refused.findings).toContainEqual(
      expect.stringMatching(
        /result "start".*with attachmentIds.*no accepting/i,
      ),
    );
  });

  it('allows attachment omission for preceding or legacy guidance', async () => {
    for (const attachmentClause of [
      'Optional `attachmentIds` may be included. Output shall include `playbookId`.',
      'Legacy prose mentions `attachmentIds` without a clause.',
    ]) {
      const accepted = await inspect({
        attachmentClause,
        attachmentTest: 'event.output.attachmentIds === void 0',
      });
      expect(accepted.findings).toEqual([]);
      const refused = await inspect({
        attachmentClause,
        attachmentTest: 'event.output.attachmentIds !== void 0',
      });
      expect(refused.findings).toContainEqual(
        expect.stringMatching(/result "start".*no accepting/i),
      );
      expect(refused.findings).not.toContainEqual(
        expect.stringMatching(/target reporting.*impossible/i),
      );
    }
  });

  it('uses the payload-free reporting result to check the required continuation', async () => {
    expect((await inspect({})).findings).toEqual([]);
    const { findings } = await inspect({
      reportingTest:
        "event.output.guard === 'done' && event.output.extra !== void 0",
    });
    expect(findings).toContainEqual(
      expect.stringMatching(/state reporting:.*result "done".*no accepting/i),
    );
    expect(findings).not.toContainEqual(
      expect.stringMatching(/state reporting:.*arm.*impossible/i),
    );
  });
});
