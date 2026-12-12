// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import {
  checkFsmContinuationInputs,
  emitPromptContractTest,
  findMachineConfig,
  loadFsmModule,
} from '../src/verify.js';
import {
  emitVerifierSupport,
  VERIFIER_SUPPORT_MODULE,
} from '../src/verify-support.js';

const run = promisify(execFile);
const repository = fileURLToPath(new URL('..', import.meta.url));

function workflow(parallel: boolean, keyed: boolean) {
  const work = (id: string, role: string) => `{
    id: '${id}', meta: { playbook: { stateId: '${id}', role: '${role}' } },
    invoke: {
      src: 'player',
      input: ({ context }) => ({
        stateId: '${id}', role: '${role}', sourceItem: '${id}-1', prompt: 'Perform the task.',
        result: { done: 'Completed.', needsBossReply: 'Output shall include \`question\`.' },
        pendingBossQuestion: context.${keyed ? `pendingBossQuestions['${id}']` : 'pendingBossQuestion'},
        bossReply: context.${keyed ? `bossReplies['${id}']` : 'bossReply'},
      }),
      onDone: 'complete',
    },
  }`;
  const branch = (id: string) =>
    `{ initial: 'work', states: { work: ${work(id, id)}, complete: { type: 'final' } } }`;
  return `import { createMachine, fromPromise } from 'xstate';
export const machine = createMachine({
  id: 'continuations',
  initial: '${parallel ? 'group' : 'sequential'}',
  context: { pendingBossQuestions: {}, bossReplies: {} },
  states: {
    ${
      parallel
        ? `group: {
      type: 'parallel',
      states: { left: ${branch('left')}, right: ${branch('right')} },
      onDone: 'sequential',
    },`
        : ''
    }
    sequential: ${work('sequential', 'writer')},
    complete: { type: 'final' },
  },
}, { actors: { player: fromPromise(async () => { throw Error('no actors in this check'); }) } });`;
}

it.each([
  ['flat', false, false],
  ['root-child-parallel', true, true],
] as const)(
  'checks topology-bound continuations in the FSM mapper and emitted prompt suite (%s, verification-56)',
  async (_topology, parallel, keyed) => {
    const root = await mkdtemp(join(tmpdir(), 'slc-question-topology-'));
    try {
      await Promise.all([
        symlink(
          join(repository, 'node_modules'),
          join(root, 'node_modules'),
          'junction',
        ),
        writeFile(join(root, 'package.json'), '{"type":"module"}'),
      ]);
      await emitVerifierSupport(root);
      const basename = 'flow';
      const path = join(root, `${basename}.fsm.ts`);
      await writeFile(path, workflow(parallel, keyed));
      expect(
        checkFsmContinuationInputs(
          findMachineConfig(await loadFsmModule(path)),
          3,
        ),
      ).toEqual([]);
      await writeFile(
        join(root, `${basename}.playbook.ts`),
        `
        import { defaultComposePlayerPrompt } from '@sublang/playbook/xstate-runtime';
        export const _internal = { composePlayerPrompt: defaultComposePlayerPrompt };
      `,
      );
      const options = {
        artifactDir: root,
        basename,
        artifactSchema: 3 as const,
        verifyModule: VERIFIER_SUPPORT_MODULE,
      };
      expect((await emitPromptContractTest(options)).diagnostics).toEqual([]);
      const runSuite = () =>
        run(
          process.execPath,
          [
            join(repository, 'node_modules/vitest/vitest.mjs'),
            'run',
            '--root',
            root,
            '--maxWorkers',
            '1',
            'flow.prompt-contract.test.ts',
          ],
          { cwd: root, timeout: 15_000 },
        );
      expect((await runSuite()).stdout).toContain('4 passed');

      await writeFile(path, workflow(parallel, !keyed));
      const affectedLeaves = parallel
        ? ['left', 'right', 'sequential']
        : ['sequential'];
      const findings = checkFsmContinuationInputs(
        findMachineConfig(await loadFsmModule(path)),
        3,
      );
      expect(findings).toEqual(
        affectedLeaves.map(
          (id) =>
            `${id}: invoke.input does not carry pendingBossQuestion/bossReply for a continuation turn`,
        ),
      );

      const { diagnostics } = await emitPromptContractTest(options);
      for (const id of affectedLeaves)
        expect(diagnostics.join('\n')).toMatch(
          new RegExp(`${id}:.*continuation turn`, 'i'),
        );
      const failed = await runSuite().catch(
        (error: { code: number; stderr: string }) => error,
      );
      expect(failed).toMatchObject({
        code: 1,
        stderr: expect.stringMatching(/sequential:.*continuation turn/i),
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
  30_000,
);
