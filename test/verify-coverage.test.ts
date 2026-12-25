// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  checkFsmCoverage,
  FsmCoverageDeadlineError,
  checkGearsFsmArtifact,
  emitFsmCoverageTest,
  loadFsmModule,
} from '../src/verify.js';
import {
  emitVerifierSupport,
  VERIFIER_SUPPORT_MODULE,
} from '../src/verify-support.js';

const run = promisify(execFile);
const repository = fileURLToPath(new URL('..', import.meta.url));

let root: string;
let nextFile = 0;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'slc-local-coverage-'));
  await Promise.all([
    symlink(
      join(repository, 'node_modules'),
      join(root, 'node_modules'),
      'junction',
    ),
    writeFile(join(root, 'package.json'), '{"type":"module"}'),
  ]);
});
afterAll(async () => {
  if (root) await rm(root, { recursive: true, force: true });
});

const standardStates = `
    awaitBossReply: { id: 'awaitBossReply', tags: 'playbook.parked', meta: { playbook: { stateId: 'awaitBossReply' } } },
    done: { id: 'done', type: 'final', meta: { playbook: { stateId: 'done' } } },
    failed: { id: 'failed', tags: 'playbook.parked', meta: { playbook: { stateId: 'failed' } } },`;

function machineSource(initial: string, states: string, extra = '') {
  return `import { createMachine, fromPromise } from 'xstate';
export const concurrentRoleSets = [];
const actor = fromPromise(async () => { throw Error('actor must never run'); });
export const machine = createMachine({
  id: 'task',
  initial: ${JSON.stringify(initial)},
  context: () => ({ revision: 'startup revision' }),
  states: { ${states} },
}, { actors: { captain: actor, player: actor, playbook: actor, script: actor } });
${extra}`;
}

async function inspect(sourceText: string, gears?: string) {
  const path = join(root, `flow-${nextFile++}.fsm.ts`);
  await writeFile(path, sourceText);
  const module = await loadFsmModule(path);
  const information: string[] = [];
  const options = {
    sourceText,
    onAdvisory: (finding: string) => information.push(finding),
  };
  const findings =
    gears === undefined
      ? await checkFsmCoverage(module, options)
      : await checkGearsFsmArtifact(gears, module, options);
  return { findings, information };
}

const arm = (predicate: string, target: string) =>
  `{ guard: ({ event }) => ${predicate}, target: ${JSON.stringify(target)} }`;
const discriminator = (value: string) =>
  `event.output.guard === ${JSON.stringify(value)}`;
const resultArm = (value: string, target = 'done') =>
  arm(discriminator(value), target);

function actorState(
  actor: 'captain' | 'player',
  arms: string,
  result = { approved: 'Approved.', refused: 'Refused.' } as Record<
    string,
    string
  >,
) {
  const role = actor === 'player' ? ", role: 'writer'" : '';
  return `
    work: {
      id: 'work',
      meta: { playbook: { stateId: 'work'${role} } },
      invoke: {
        src: '${actor}',
        input: () => ({ stateId: 'work', sourceItem: 'TASK-1', prompt: 'Review the task.', result: ${JSON.stringify(result)}${role} }),
        onDone: [${arms}],
        onError: 'failed',
      },
    },`;
}

const unsupported = `{ guard: ({ context }) => opaque(context), target: 'work' }`;
const tracked = `
export let calls = 0;
function opaque() { calls++; throw Error('guard must never run'); }
`;

describe('local coverage on authored workflow declarations (verification-44)', () => {
  const opening = `open: { initial: 'idle', states: {
    idle: { always: '#work', on: { REOPEN: ${unsupported.replace("'work'", "'#work'")} } },
  } },`;
  const states = opening + actorState('captain', "'#done'") + standardStates;

  it('names the schema each disagreeing signal stands for', async () => {
    const current = actorState('player', resultArm('approved'));
    const historical = current
      .replaceAll("'work'", "'again'")
      .replace('work:', 'again:')
      .replaceAll("role: 'writer'", "player: 'writer'");
    const { findings } = await inspect(
      machineSource('work', `${current}${historical}${standardStates}`),
    );
    expect(findings).toContain(
      'artifact schema signals disagree (canonical role at work: 4, historical player at again: 1)',
    );
  });

  it('accepts nested eventless work without inventing an entry path or an interrupt surface', async () => {
    const { findings, information } = await inspect(
      machineSource('open', states, tracked),
    );
    expect(findings).toEqual([]);
    expect(information).toContainEqual(
      expect.stringMatching(/idle:.*REOPEN.*unproved/i),
    );
  });

  it.each([
    ['top-level final', states.replace("type: 'final', ", '')],
    ['awaitBossReply', states.replaceAll('awaitBossReply', 'elsewhere')],
    ['BOSS_INTERRUPT', states.replace('REOPEN:', 'BOSS_INTERRUPT:')],
  ])('reports missing %s structure', async (surface, defective) => {
    const { findings } = await inspect(
      machineSource('open', defective, tracked),
    );
    expect(findings).toContainEqual(
      expect.stringMatching(new RegExp(surface, 'i')),
    );
  });

  it('requires public interrupt targets and parks recoverable failures', async () => {
    const sourceText = machineSource('open', states, tracked)
      .replace('states: {', "on: { BOSS_INTERRUPT: '.open.idle' }, states: {")
      .replace(
        "failed: { id: 'failed', tags: 'playbook.parked',",
        "failed: { id: 'failed',",
      );
    const { findings } = await inspect(sourceText);
    expect(findings).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/BOSS_INTERRUPT.*public state identity/),
        expect.stringMatching(/state failed.*playbook.parked/),
      ]),
    );
  });

  it('requires explicit reentry when a valid completion targets its own invocation', async () => {
    for (const reenter of [false, true]) {
      const work = actorState(
        'captain',
        `{ target: 'work', reenter: ${reenter} }`,
        { approved: 'Approved.' },
      );
      const { findings } = await inspect(
        machineSource('work', work + standardStates),
      );
      if (reenter) expect(findings).toEqual([]);
      else
        expect(findings).toContainEqual(
          expect.stringMatching(/state work:.*approved.*no accepting/i),
        );
    }
  });

  it('checks the guard and target bound by XState even when inherited', async () => {
    const work = actorState(
      'captain',
      `Object.create({ guard: ({ event }) => event.output.guard === 'approved', target: 'done' }),
       'failed'`,
    );
    const { findings, information } = await inspect(
      machineSource('work', work + standardStates),
    );
    expect(findings).toEqual([]);
    expect(information).toEqual([]);
  });

  it.each([true, 7])(
    'admits a declared Captain scalar %j while delegated fields remain strings',
    async (value) => {
      const result = {
        approved: 'Approved. Output shall include `selection`.',
      };
      const guards = arm(
        `event.output.selection === ${JSON.stringify(value)}`,
        'done',
      );
      const captain = await inspect(
        machineSource(
          'work',
          actorState('captain', guards, result) + standardStates,
        ),
      );
      expect(captain.findings).toEqual([]);
      expect(captain.information).toContainEqual(
        expect.stringMatching(/state work:.*approved.*unproved/i),
      );
      const player = await inspect(
        machineSource(
          'work',
          actorState('player', guards, result) + standardStates,
        ),
      );
      expect(player.findings).toContainEqual(
        expect.stringMatching(/state work:.*approved.*no accepting/i),
      );
      expect(player.findings).not.toContainEqual(
        expect.stringMatching(/state work:.*arm.*impossible/i),
      );
    },
  );

  it.each(['player', 'captain'] as const)(
    'keeps an open %s fallback informational until an unconditional arm shadows it',
    async (actor) => {
      const prefix = [resultArm('approved'), resultArm('refused')].join(', ');
      const source = (extra: string) =>
        machineSource(
          'work',
          actorState(actor, `${prefix}, ${extra}'failed'`) + standardStates,
        );
      const open = await inspect(source(''));
      expect(open.findings).toEqual([]);
      expect(open.information).toContainEqual(
        expect.stringMatching(
          /state work:.*onDone arm .*target failed.*unproved/i,
        ),
      );
      const shadowed = await inspect(source("'done', "));
      expect(shadowed.findings).toContainEqual(
        expect.stringMatching(
          /state work:.*onDone arm .*target failed.*impossible/i,
        ),
      );
    },
  );

  it('accepts a declared result via fallback and detects its absence', async () => {
    const complete = actorState(
      'captain',
      `${resultArm('approved')}, 'failed'`,
    );
    expect(
      (await inspect(machineSource('work', complete + standardStates)))
        .findings,
    ).toEqual([]);
    const incomplete = actorState('captain', resultArm('approved'));
    expect(
      (await inspect(machineSource('work', incomplete + standardStates)))
        .findings,
    ).toContainEqual(
      expect.stringMatching(/state work:.*result "refused".*no accepting/i),
    );
  });

  it.each([
    'Ready. Output shall include `revision`.',
    'Ready.\nOutput shall include:\n- `revision: <revision>`',
    '就绪。输出应包含 `revision`。',
    '就绪。\n输出应包含：\n- `revision: <修订号>`',
  ])(
    'uses each explicit result field clause as a required value (%s, verification-53)',
    async (description) => {
      const missingRevision = arm('event.output.revision === void 0', 'done');
      const frozen = machineSource(
        'work',
        actorState('captain', missingRevision, { approved: description }) +
          standardStates,
      );
      const report = await inspect(frozen);
      expect(report.findings).toContainEqual(
        expect.stringMatching(/state work:.*approved.*no accepting/i),
      );
      expect(report.findings).not.toContainEqual(
        expect.stringMatching(/state work:.*arm.*impossible/i),
      );
    },
  );

  it.each([
    'References `revision`. Output shall include `summary`.',
    'Historical guidance mentions `revision`.',
  ])(
    'does not infer absent fields from generic Captain prose: %s',
    async (description) => {
      const route = arm('event.output.revision === void 0', 'done');
      const report = await inspect(
        machineSource(
          'work',
          actorState('captain', route, { approved: description }) +
            standardStates,
        ),
      );
      expect(report.findings).toEqual([]);
      expect(report.information).toContainEqual(
        expect.stringMatching(/state work:.*approved.*unproved/i),
      );
    },
  );

  it.each([false, true])(
    'classifies child guards without inventing raw output or predecessor data (disabled=%s)',
    async (disabled) => {
      const child = `
      child: {
        id: 'child', tags: 'playbook.suspended',
        invoke: {
          src: 'playbook', input: { stateId: 'child', playbookId: 'review', text: 'Review the work.' },
          onDone: [
            { guard: ${disabled ? '() => false' : "({ context, event }) => Object.getOwnPropertyDescriptor(event.output, 'revision')?.value === context.revision"}, target: 'done' },
            'failed',
          ],
          onError: [{ guard: ({ event }) => event.error === 'later failure', target: 'done' }, 'failed'],
        },
      },`;
      const { findings, information } = await inspect(
        machineSource('child', child + standardStates),
      );
      const success = expect.stringMatching(
        /state child:.*onDone arm .*target done.*(?:unproved|impossible)/i,
      );
      if (disabled) expect(findings).toContainEqual(success);
      else {
        expect(findings).toEqual([]);
        expect(information).toContainEqual(success);
      }
      expect(information).toContainEqual(
        expect.stringMatching(
          /state child:.*onError arm .*target done.*unproved/i,
        ),
      );
    },
  );

  it('ignores artifact-authored witnesses and unused source literals without executing guards', async () => {
    const source = machineSource(
      'ready',
      `ready: { on: { OPEN: ${unsupported} } },` +
        actorState('captain', "'done'") +
        standardStates,
      tracked,
    );
    const report = async (extra: string) => {
      const path = join(root, `witness-${nextFile++}.fsm.ts`);
      const sourceText = source + extra;
      await writeFile(path, sourceText);
      const module = (await loadFsmModule(path)) as { calls: number };
      const information: string[] = [];
      const findings = await checkFsmCoverage(module, {
        sourceText,
        onAdvisory: (finding) => information.push(finding),
      });
      expect(module.calls).toBe(0);
      return { findings, information };
    };
    // Use separate physical revisions so the load proves each export independently.
    const baseline = await report('');
    expect(baseline.findings).toEqual([]);
    expect(baseline.information).toContainEqual(
      expect.stringMatching(/ready:.*OPEN.*unproved/i),
    );
    for (const witness of [
      '"malformed"',
      '{ schema: "sublang.slc.coverage-witnesses.v1", entries: [{ input: { selfPlaybookId: "forged" }, events: [{ type: "OPEN" }] }] }',
    ]) {
      expect(
        await report(
          `export const coverageWitnesses = ${witness}; export const unused = 'other guard values';`,
        ),
      ).toEqual(baseline);
    }
  });
});

describe('required parallel joins (verification-44)', () => {
  function parallel(joinArm: string, rightFinal = "type: 'final'") {
    return machineSource(
      'group',
      `
      group: { id: 'group', type: 'parallel',
        ${joinArm}
        states: {
          left: { id: 'left', initial: 'end', states: { end: { type: 'final' } } },
          right: { id: 'right', initial: 'end', states: { end: { ${rightFinal} } } },
        },
      },` + standardStates,
    );
  }

  it('leaves a context-dependent join unresolved', async () => {
    const { findings, information } = await inspect(
      parallel(
        "onDone: { guard: ({ context }) => context.revision === 'after both branches', target: 'done' },",
      ),
    );
    expect(findings).toEqual([]);
    expect(information).toContainEqual(
      expect.stringMatching(/group.*join.*unproved|group.*unproved.*join/i),
    );
  });

  it('rejects a repeated canonical role in a parallel group', async () => {
    const region = (
      id: string,
    ) => `{ id: '${id}Region', initial: 'work', states: {
      work: {
        id: '${id}', meta: { playbook: { stateId: '${id}', role: 'writer' } },
        invoke: {
          src: 'player',
          input: () => ({ stateId: '${id}', sourceItem: '${id}-1', role: 'writer', prompt: 'Write.', result: { done: 'Done.' } }),
          onDone: 'complete',
        },
      },
      complete: { type: 'final' },
    } }`;
    const sourceText = machineSource(
      'group',
      `group: {
      id: 'group', type: 'parallel', onDone: 'done',
      states: { left: ${region('left')}, right: ${region('right')} },
    },` + standardStates,
    );
    expect((await inspect(sourceText)).findings).toContainEqual(
      expect.stringMatching(/group.*writer|writer.*group/i),
    );
  });

  it('allows sequential reuse of one role within a single parallel region', async () => {
    const work = (id: string, target: string, role: string) => `{
      id: '${id}', meta: { playbook: { stateId: '${id}', role: '${role}' } },
      invoke: {
        src: 'player',
        input: { stateId: '${id}', role: '${role}', result: { done: 'Done.' } },
        onDone: '${target}',
      },
    }`;
    const sourceText = machineSource(
      'group',
      `group: {
        id: 'group', type: 'parallel', onDone: 'done', states: {
          writing: { initial: 'first', states: {
            first: ${work('first', 'second', 'writer')},
            second: ${work('second', 'complete', 'writer')},
            complete: { type: 'final' },
          } },
          reviewing: { initial: 'review', states: {
            review: ${work('review', 'complete', 'reviewer')},
            complete: { type: 'final' },
          } },
        },
      },` + standardStates,
    );
    expect((await inspect(sourceText)).findings).toEqual([]);
  });

  it.each([
    ['missing target-bearing join', parallel(''), /group.*join/i],
    [
      'disabled join',
      parallel("onDone: { guard: () => false, target: 'done' },"),
      /group.*join/i,
    ],
    [
      'region with no final',
      parallel("onDone: 'done',", ''),
      /group.*right.*final/i,
    ],
  ])('refuses a %s', async (_name, sourceText, finding) => {
    expect((await inspect(sourceText)).findings).toContainEqual(
      expect.stringMatching(finding),
    );
  });
});

const command = 'node -e "process.exit(0)"';
const scripts = {
  ok: 'Exit status zero.',
  failed: 'Any nonzero exit status.',
};
const scriptGears = `# Script workflow

### TASK-1

Captain shall run:

> ${command}

Results:
- \`ok\`: ${scripts.ok}
- \`failed\`: ${scripts.failed}
`;

function scriptSource(
  arms: string,
  result: Record<string, string> = scripts,
  actualCommand = command,
  actor = 'script',
  input = 'values: {}',
) {
  return machineSource(
    'script',
    `
    script: {
      id: 'script',
      meta: { playbook: { stateId: 'script' } },
      invoke: {
        src: ${JSON.stringify(actor)},
        input: () => ({ stateId: 'script', sourceItem: 'TASK-1', command: ${JSON.stringify(actualCommand)}, ${input}, result: ${JSON.stringify(result)} }),
        onDone: [${arms}],
        onError: 'failed',
      },
    },` + standardStates,
  );
}

describe('ordered guards with incomplete local facts', () => {
  const conditional = (predicate: string, contextFirst: boolean) => {
    const context = "context.revision !== 'last'";
    return contextFirst
      ? `${context} && ${predicate}`
      : `${predicate} && ${context}`;
  };

  it.each([true, false])(
    'rejects a misspelled Captain result with context first=%s',
    async (contextFirst) => {
      const test = conditional(discriminator('aproved'), contextFirst);
      const work = actorState(
        'captain',
        `{ guard: ({ context, event }) => ${test}, target: 'done' }, ${resultArm('refused', 'failed')}`,
      );
      const report = await inspect(
        machineSource('work', work + standardStates),
      );
      expect(report.findings).toEqual([
        expect.stringMatching(/state work: result "approved".*no accepting/),
      ]);
      expect(report.information).toContainEqual(
        expect.stringMatching(/state work: onDone arm 1.*unproved/),
      );
    },
  );

  it.each([true, false])(
    'refuses a closed script typo after a conditional retry with context first=%s',
    async (contextFirst) => {
      const retry = conditional(discriminator('failed'), contextFirst);
      for (const reenter of [true, false]) {
        const source = scriptSource(
          `{ guard: ({ context, event }) => ${retry}, target: 'script', reenter: ${reenter} },
          ${resultArm('ok')}, ${resultArm('faled', 'failed')}`,
        );
        const report = await inspect(source, scriptGears);
        expect(report.findings).toContainEqual(
          expect.stringMatching(/state script: onDone arm 3.*impossible/),
        );
        // Only explicit reentry could supply a continuation for failure.
        expect(reenter ? report.information : report.findings).toContainEqual(
          expect.stringMatching(
            reenter
              ? /state script: result "failed".*unproved/
              : /state script: result "failed".*no accepting/,
          ),
        );
      }
    },
  );

  it('does not assume a helper preserves the event it receives', async () => {
    const work = actorState(
      'captain',
      `{ guard: ({ event }) => opaque(event) && ${discriminator('aproved')}, target: 'done' }`,
    );
    const report = await inspect(
      machineSource('work', work + standardStates, tracked),
    );
    expect(report.findings).toEqual([]);
    expect(report.information).toContainEqual(
      expect.stringMatching(/state work: result "approved".*unproved/),
    );
  });
});

describe('closed script outcomes (verification-16 and verification-17)', () => {
  const zero = arm(
    "event.output.guard === 'ok' && event.output.exitStatus === 0",
    'done',
  );
  const nonzero = arm(
    "event.output.guard === 'failed' && event.output.exitStatus !== 0",
    'failed',
  );
  const special = arm(
    "event.output.guard === 'failed' && event.output.exitStatus === -2",
    'failed',
  );

  it.each([`${zero}, 'failed'`, `${zero}, ${special}, ${nonzero}`])(
    'accepts all integer exit statuses with %s',
    async (arms) => {
      expect(await inspect(scriptSource(arms), scriptGears)).toEqual({
        findings: [],
        information: [],
      });
    },
  );

  it('requires a kept output as a string and knows none where none is kept', async () => {
    const stored = arm(
      "event.output.guard === 'ok' && event.output.exitStatus === 0 && typeof event.output.stdout === 'string'",
      'done',
    );
    const missing = arm("typeof event.output.stdout !== 'string'", 'failed');
    const result = {
      ok: `${scripts.ok} Output shall include \`log: <standard output>\`.`,
      failed: scripts.failed,
    };
    const kept = (arms: string) =>
      inspect(
        scriptSource(
          arms,
          result,
          command,
          'script',
          'values: {}, keepStdout: true',
        ),
        scriptGears.replace(scripts.ok, result.ok),
      );
    expect(await kept(`${stored}, ${nonzero}`)).toEqual({
      findings: [],
      information: [],
    });
    expect((await kept(`${missing}, ${stored}, ${nonzero}`)).findings).toEqual([
      expect.stringMatching(/onDone arm 1 .*impossible/i),
    ]);
    expect(
      (await inspect(scriptSource(`${stored}, ${nonzero}`), scriptGears))
        .findings,
    ).toContainEqual(expect.stringMatching(/result "ok".*no accepting/i));
  });

  it('accepts a closed script outcome reached behind a context-dependent opening', async () => {
    const sourceText = scriptSource(`${zero}, ${special}, ${nonzero}`)
      .replace('initial: "script"', 'initial: "work"')
      .replace(
        'states: {',
        'states: {' +
          actorState(
            'captain',
            `{ guard: ({ context, event }) => event.output.guard === 'approved' && context.revision === 'later revision', target: 'script' },
            ${resultArm('needsBossReply', 'awaitBossReply')}`,
            {
              approved: 'Approved.',
              needsBossReply:
                'The actor needs a Boss decision. Output shall include `question: <verbatim question text>`.',
            },
          ).replace("sourceItem: 'TASK-1'", "sourceItem: 'OPEN-1'"),
      );
    const gears =
      scriptGears +
      `
### OPEN-1

Captain shall decide directly:

> Review the task.

Results:
- \`approved\`: Approved.
`;
    const { findings, information } = await inspect(sourceText, gears);
    expect(findings).toEqual([]);
    expect(information).toContainEqual(
      expect.stringMatching(/state work:.*approved.*unproved/i),
    );
  });

  it.each([
    [
      'wrong status/result pair',
      `${arm("event.output.guard === 'ok' && event.output.exitStatus !== 0", 'done')}, ${zero}, ${nonzero}`,
      /onDone arm .*target done.*impossible/i,
    ],
    [
      'extra field',
      `${arm("event.output.detail === 'extra'", 'done')}, ${zero}, ${nonzero}`,
      /onDone arm .*target done.*impossible/i,
    ],
    ['missing result', zero, /result "failed".*no accepting/i],
    [
      'exhausted domain',
      `${zero}, ${nonzero}, 'done'`,
      /onDone arm .*target done.*impossible/i,
    ],
  ])('reports a script %s', async (_name, arms, expected) => {
    expect(
      (await inspect(scriptSource(arms), scriptGears)).findings,
    ).toContainEqual(expect.stringMatching(expected));
  });

  it.each([
    [
      'command drift',
      scriptSource(`${zero}, ${nonzero}`, scripts, 'node -e "process.exit(1)"'),
      /TASK-1:.*command.*verbatim/i,
    ],
    [
      'renamed guard',
      scriptSource(`${zero}, ${nonzero}`, {
        ok: scripts.ok,
        error: scripts.failed,
      }),
      /TASK-1:.*result/i,
    ],
    [
      'reordered guard',
      scriptSource(`${zero}, ${nonzero}`, {
        failed: scripts.failed,
        ok: scripts.ok,
      }),
      /TASK-1:.*result|state script:.*order/i,
    ],
    [
      'question guard',
      scriptSource(`${zero}, ${nonzero}`, {
        ...scripts,
        needsBossReply: 'Ask.',
      }),
      /TASK-1:.*result|state script:.*needsBossReply/i,
    ],
    [
      'Captain actor',
      scriptSource(`${zero}, ${nonzero}`, scripts, command, 'captain'),
      /TASK-1:.*script/i,
    ],
    [
      'player actor',
      scriptSource(`${zero}, ${nonzero}`, scripts, command, 'player'),
      /TASK-1:.*script/i,
    ],
  ])(
    'refuses independent script conformance drift for %s',
    async (_name, sourceText, expected) => {
      expect((await inspect(sourceText, scriptGears)).findings).toContainEqual(
        expect.stringMatching(expected),
      );
    },
  );
});

describe('local checker lifetime (verification-50)', () => {
  it('honors an already canceled caller before reading the artifact', async () => {
    const reason = Error('stop before checking');
    let accessed = false;
    const artifact = new Proxy(
      {},
      {
        ownKeys() {
          accessed = true;
          return [];
        },
      },
    );
    await expect(
      checkFsmCoverage(artifact, { signal: AbortSignal.abort(reason) }),
    ).rejects.toBe(reason);
    expect(accessed).toBe(false);
  });

  it('cancels a running check without affecting a concurrent or subsequent check', async () => {
    const sourceText = machineSource(
      'ready',
      `ready: { on: { OPEN: ${unsupported} } },` +
        actorState('captain', "'done'") +
        standardStates,
      tracked,
    );
    const fsm = join(root, 'cancel.fsm.ts');
    await writeFile(fsm, sourceText);
    const artifact = await loadFsmModule(fsm);
    const controller = new AbortController();
    const reason = Error('stop after first local finding');
    let visited = false;
    const interrupted = checkFsmCoverage(artifact, {
      sourceText,
      signal: controller.signal,
      onAdvisory: () => {
        visited = true;
        controller.abort(reason);
      },
    });
    await Promise.all([
      expect(interrupted).rejects.toBe(reason),
      expect(checkFsmCoverage(artifact, { sourceText })).resolves.toEqual([]),
    ]);
    expect(visited).toBe(true);
    await expect(checkFsmCoverage(artifact, { sourceText })).resolves.toEqual(
      [],
    );
  });

  it('observes an explicit deadline after finite synchronous artifact work', async () => {
    const path = join(root, 'deadline.fsm.ts');
    await writeFile(path, machineSource('done', standardStates));
    const module = (await loadFsmModule(path)) as { machine: unknown };
    let accessed = false;
    const artifact = {
      get machine() {
        accessed = true;
        const until = performance.now() + 240;
        while (performance.now() < until) {
          /* The check must resume to observe time. */
        }
        return module.machine;
      },
    };
    await expect(
      checkFsmCoverage(artifact, { timeoutMs: 200 }),
    ).rejects.toBeInstanceOf(FsmCoverageDeadlineError);
    expect(accessed).toBe(true);
    await expect(checkFsmCoverage(module)).resolves.toEqual([]);
  });
});

describe('portable local coverage tests (verification-90)', () => {
  it('runs after relocation, prints information and fails an independently impossible arm', async () => {
    const origin = join(root, 'origin');
    const destination = join(root, 'relocated');
    await mkdir(origin);
    await emitVerifierSupport(origin);
    const source = (extra: string) =>
      machineSource(
        'work',
        actorState(
          'captain',
          `${resultArm('approved')}, ${resultArm('refused')}, ${extra}'failed'`,
        ) + standardStates,
      );
    await writeFile(join(origin, 'flow.fsm.ts'), source(''));
    const { path } = await emitFsmCoverageTest({
      artifactDir: origin,
      basename: 'flow',
      verifyModule: VERIFIER_SUPPORT_MODULE,
    });
    expect(path).toBe(join(origin, 'flow.fsm.coverage.test.ts'));
    await rename(origin, destination);
    const runSuite = () =>
      run(
        process.execPath,
        [
          join(repository, 'node_modules/vitest/vitest.mjs'),
          'run',
          '--root',
          destination,
          '--maxWorkers',
          '1',
          '--disableConsoleIntercept',
          'flow.fsm.coverage.test.ts',
        ],
        { cwd: destination, timeout: 15_000 },
      );
    const accepted = await runSuite();
    expect(accepted.stdout).toContain('1 passed');
    expect(accepted.stdout + accepted.stderr).toMatch(
      /"disposition":"informational","finding":"state work:.*unproved/i,
    );
    await writeFile(join(destination, 'flow.fsm.ts'), source("'done', "));
    const refused = await runSuite().catch(
      (error: { code: number; stderr: string }) => error,
    );
    expect(refused).toMatchObject({
      code: 1,
      stderr: expect.stringMatching(/state work:.*target failed.*impossible/i),
    });
  }, 30_000);
});
