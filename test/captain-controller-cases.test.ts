// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
  const arms = Object.keys(result).flatMap((key) => {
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
    const route = `{ guard: ${guard}, target: '${key === 'respond' ? 'hub' : 'reporting'}' }`;
    return key === 'runtime' && options.splitSettlement
      ? [
          "{ guard: ({ event }) => event.output.guard === 'runtime' && event.output.settlement.status === 'rejected', target: 'reporting' }",
          route,
        ]
      : [route];
  });
  if (options.shadowFallback) arms.push("'hub'");
  arms.push("'failed'");
  const guards = Object.keys(result).map(
    (key) => `${key}: ({ event }) => isResult(event, ${JSON.stringify(key)})`,
  );
  return `import { createMachine, fromPromise } from 'xstate';
function isResult(event, key) { return event.output?.guard === key; }
export const machine = createMachine({
  id: 'captain', initial: 'hub',
  states: {
    hub: { id: 'hub', tags: 'playbook.parked', on: { BOSS_TURN: 'deciding' } },
    deciding: {
      id: 'deciding',
      invoke: {
        src: 'captain',
        input: () => ({ stateId: 'deciding', sourceItem: 'CTRL-1', prompt: 'Choose the action.', result: ${JSON.stringify(result)} }),
        onDone: [${arms.join(', ')}],
        onError: [{ target: 'failed' }],
      },
    },
    reporting: {
      id: 'reporting',
      invoke: {
        src: 'captain',
        input: () => ({ stateId: 'reporting', sourceItem: 'CTRL-2', prompt: 'Report the action.', result: { done: 'Done.' } }),
        onDone: [{ guard: ({ event }) => ${options.reportingTest ?? "event.output.guard === 'done'"}, target: 'hub' }],
        onError: 'failed',
      },
    },
    failed: { id: 'failed', tags: 'playbook.parked', meta: { playbook: { stateId: 'failed' } } },
    stopped: { id: 'stopped', type: 'final' },
    ${options.workflowWait ? "awaitBossReply: { tags: 'playbook.parked', on: { BOSS_REPLY: 'hub' } }," : ''}
  },
}, {
  actors: { captain: fromPromise(async () => { throw Error('do not start a Captain'); }) },
  guards: { ${guards.join(', ')} },
});`;
}

async function inspect(options: ControllerOptions, marked = true) {
  const sourceText = controller(options);
  const path = join(root, `controller-${nextFile++}.fsm.ts`);
  await writeFile(path, sourceText);
  const information: string[] = [];
  const findings = await checkFsmCoverage(await loadFsmModule(path), {
    sourceText,
    artifactSchema: 3,
    controllerCompletionContract: marked ? CONTROLLER_COMPLETION_V1 : null,
    onAdvisory: (finding) => information.push(finding),
  });
  return { findings, information };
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
