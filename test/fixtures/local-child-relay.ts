// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { checkGearsFsmConformanceAsync } from '../../src/verify-coverage.js';
import {
  emitVerifierSupport,
  VERIFIER_SUPPORT_MODULE,
} from '../../src/verify-support.js';
import {
  emitGearsFsmConformanceTest,
  loadFsmModule,
} from '../../src/verify.js';

const repo = fileURLToPath(new URL('../..', import.meta.url));
const runFile = promisify(execFile);

export function childItem(
  prompt: string,
  id = 'REVIEW-1',
  target = 'review',
): string {
  return `### ${id}\n\nCaptain shall call playbook \`${target}\`:\n${prompt
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n')}\n`;
}

export function childInput(
  text: string,
  item = 'REVIEW-1',
  state = 'review',
): string {
  return `{ stateId: '${state}', ${item ? `sourceItem: '${item}',` : ''} playbookId: 'review', text: ${text} }`;
}

export function childMachine(
  input: string,
  extra = '',
  second?: string,
): string {
  const invocation = (name: string, value: string) => `${name}: {
    id: '${name}', tags: 'playbook.suspended',
    invoke: { src: 'playbook', input: ${value}, onDone: 'done', onError: 'failed' },
  },`;
  return `import { setup, fromPromise } from 'xstate';
${extra}
export const concurrentRoleSets = [] as const;
export const machine = setup({
  types: {} as { context: { receipt?: string } },
  actors: { playbook: fromPromise(async () => undefined) },
}).createMachine({
  context: {}, initial: 'idle',
  states: {
    idle: { on: { START: 'review', ${second === undefined ? '' : "CONTINUE: 'second',"} } },
    ${invocation('review', input)}
    ${second === undefined ? '' : invocation('second', second)}
    done: { type: 'final' }, failed: { type: 'final' },
    awaitBossReply: { tags: 'playbook.parked', on: { BOSS_REPLY: 'idle' } },
  },
});`;
}

async function withFiles<T>(
  gears: string,
  source: string,
  run: (dir: string, fsm: string) => Promise<T>,
): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'slc-local-relay-'));
  const fsm = join(dir, 'relay.fsm.ts');
  try {
    await Promise.all([
      symlink(join(repo, 'node_modules'), join(dir, 'node_modules'), 'dir'),
      writeFile(join(dir, 'package.json'), '{"type":"module"}'),
      writeFile(join(dir, 'relay.gears.md'), gears),
      writeFile(fsm, source),
    ]);
    return await run(dir, fsm);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function localRelay(
  gears: string,
  sourceText: string,
  checkedSource = sourceText,
) {
  return withFiles(gears, sourceText, async (_dir, fsm) => {
    const information: string[] = [];
    const findings = await checkGearsFsmConformanceAsync(
      gears,
      await loadFsmModule(fsm),
      {
        sourceText: checkedSource,
        onAdvisory: (finding) => information.push(finding),
      },
    );
    return { findings, information };
  });
}

export async function capturedRelay(gears: string, source: string) {
  return withFiles(gears, source, async (_dir, fsm) => loadFsmModule(fsm));
}

export async function emittedRelay(gears: string, source: string) {
  return withFiles(gears, source, runEmitted);
}

async function runEmitted(dir: string) {
  await emitVerifierSupport(dir);
  await emitGearsFsmConformanceTest({
    artifactDir: dir,
    basename: 'relay',
    verifyModule: VERIFIER_SUPPORT_MODULE,
  });
  const result = await runNode(dir, [
    join(repo, 'node_modules/vitest/vitest.mjs'),
    'run',
    '--root',
    dir,
    '--silent=false',
    '--reporter=verbose',
    'relay.gears-fsm.test.ts',
  ]);
  return { code: result.code, output: result.stdout + result.stderr };
}

export async function relaySurfaces(gears: string, source: string) {
  return withFiles(gears, source, async (dir) => {
    const cli = runNode(dir, [
      join(repo, 'dist/cli.js'),
      'check',
      'fsm',
      'relay.gears.md',
      'relay.fsm.ts',
    ]);
    const [check, emitted] = await Promise.all([cli, runEmitted(dir)]);
    return {
      cli: {
        code: check.code,
        ...(JSON.parse(check.stdout) as {
          findings: string[];
          information?: string[];
        }),
      },
      emitted,
    };
  });
}

async function runNode(cwd: string, args: string[]) {
  try {
    return {
      code: 0,
      ...(await runFile(process.execPath, args, {
        cwd,
        env: { ...process.env, XDG_CONFIG_HOME: join(cwd, 'config') },
        timeout: 20_000,
      })),
    };
  } catch (error) {
    const child = error as { code: unknown; stdout: string; stderr: string };
    if (typeof child.code !== 'number') throw error;
    return { code: child.code, stdout: child.stdout, stderr: child.stderr };
  }
}
