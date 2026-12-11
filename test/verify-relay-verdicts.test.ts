// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it, vi } from 'vitest';

import {
  FsmCoverageDeadlineError,
  checkGearsFsmArtifact,
  checkGearsFsmConformanceAsync,
} from '../src/verify-coverage.js';
import { emitGearsFsmConformanceTest, loadFsmModule } from '../src/verify.js';
import {
  emitVerifierSupport,
  VERIFIER_SUPPORT_MODULE,
} from '../src/verify-support.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const runFile = promisify(execFile);
const scriptCommand = "printf '%s\\n' 'Collect evidence'";
const childPrompt = 'Review the evidence.\n> Evidence: <evidence>';
const gears = `## Behaviors

### COLLECT-1

When Boss starts the review, Captain shall run:
> ${scriptCommand}

Results:
- \`ok\`: The command exited with status zero.
- \`failed\`: The command exited with a nonzero status.

### CHILD-1

Captain shall call playbook \`review\`:
${childPrompt
  .split('\n')
  .map((line) => `> ${line}`)
  .join('\n')}
`;

type Evidence = string | (string | number)[];

function fixture({
  evidence,
  wrongCommand = false,
  entries = 0,
  inputThrows = false,
  unresolved = false,
}: {
  evidence: Evidence;
  wrongCommand?: boolean;
  entries?: number;
  inputThrows?: boolean;
  unresolved?: boolean;
}) {
  const supplied = JSON.stringify(evidence);
  const publicEntries = Array.from(
    { length: entries },
    (_, index) =>
      `REVIEW_${index}: { target: 'call', actions: assign({ collected: () => ${supplied} }) }`,
  ).join(',\n');
  return `import { assign, fromPromise, setup } from 'xstate';

export const machine = setup({
  types: {} as { context: { collected?: string | (string | number)[] } },
  actors: {
    script: fromPromise(async () => ({ guard: 'ok', exitStatus: 0 })),
    playbook: fromPromise(async () => ({})),
  },
}).createMachine({
  context: {},
  initial: 'idle',
  states: {
    idle: { on: { START: 'collect', ${publicEntries} } },
    collect: {
      id: 'collect',
      invoke: {
        src: 'script',
        input: () => ({
          stateId: 'collect',
          sourceItem: 'COLLECT-1',
          command: ${JSON.stringify(wrongCommand ? 'exit 1' : scriptCommand)},
          result: {
            ok: 'The command exited with status zero.',
            failed: 'The command exited with a nonzero status.',
          },
        }),
        onDone: [
          {
            guard: ({ event }) => event.output.guard === 'ok' && event.output.exitStatus === 0,
            target: 'call',
            actions: assign({ collected: () => ${supplied} }),
          },
          {
            guard: ({ event }) => event.output.guard === 'failed' && event.output.exitStatus !== 0,
            target: 'failed',
          },
        ],
        onError: 'failed',
      },
    },
    call: {
      id: 'call',
      tags: 'playbook.suspended',
      invoke: {
        src: 'playbook',
        input: ({ context }) => {
          ${inputThrows ? 'if (context.collected !== undefined) throw Error(String(context.collected));' : ''}
          return {
            stateId: 'call',
            sourceItem: 'CHILD-1',
            playbookId: 'review',
            text: ${
              unresolved
                ? `context.collected === undefined ? 'Waiting for evidence.' : ${JSON.stringify(childPrompt)}`
                : `${JSON.stringify(childPrompt)}.replace(
                    '<evidence>', () => JSON.stringify(context.collected ?? []),
                  )`
            },
          };
        },
        onDone: 'done',
        onError: 'failed',
      },
    },
    done: { type: 'final' },
    failed: { type: 'final' },
    awaitBossReply: { tags: 'playbook.parked', on: { BOSS_REPLY: 'idle' } },
  },
});
`;
}

async function run(
  root: string,
  args: string[],
  env: NodeJS.ProcessEnv = process.env,
) {
  try {
    return {
      code: 0,
      ...(await runFile(process.execPath, args, {
        cwd: root,
        env,
        timeout: 20_000,
      })),
    };
  } catch (error) {
    const child = error as {
      code?: number | string;
      stdout: string;
      stderr: string;
    };
    if (typeof child.code !== 'number') throw error;
    return { code: child.code, stdout: child.stdout, stderr: child.stderr };
  }
}

const scriptDefect = /COLLECT-1: .*script command.*GEARS blockquote verbatim/;
it.each([
  {
    name: 'defers the absent field and verifies reached canonical JSON',
    evidence: ['Collected receipt', 17],
    category: undefined,
  },
  {
    name: 'refutes JSON encoding of a reached string',
    evidence: 'Private receipt from the predecessor',
    category: 'artifact',
    reason: /reached/i,
  },
  {
    name: 'refutes a required token left unresolved at reached entry',
    evidence: 'Private receipt from the predecessor',
    unresolved: true,
    category: 'artifact',
    reason: /reached entry/i,
  },
  {
    name: 'reports a pending relay beside the static script defect',
    evidence: 'Private receipt from the predecessor',
    wrongCommand: true,
    category: 'artifact',
    reason: /conformance stopped before replay/i,
  },
  {
    name: 'keeps a relay without an observed string leaf unverified',
    evidence: [17],
    category: 'unverified',
  },
  {
    name: 'keeps the relay unverified when bounded replay cannot enter it',
    evidence: ['Collected receipt', 17],
    maxInvocations: 1,
    category: 'unverified',
    reason: /1-invocation path depth/i,
  },
  {
    name: 'keeps the relay unverified after 64 pending reached cases',
    evidence: [17],
    // Each independent public entry reaches the same input with no mapping.
    entries: 65,
    category: 'unverified',
    reason: /64 pending reached cases/i,
  },
  {
    name: 'reports an input exception from actual replay without the payload',
    evidence: 'Private receipt from the predecessor',
    inputThrows: true,
    category: 'artifact',
    reason: /reached.*input.*fail|evaluate.*input.*real entry/i,
  },
])(
  '$name in the CLI and emitted conformance suite',
  async (testCase) => {
    const root = await mkdtemp(join(tmpdir(), 'slc-relay-verdicts-'));
    const coverage = {
      maxInvocations: testCase.maxInvocations ?? 8,
      maxAttempts: 128,
      maxDurationMs: 15_000,
    };
    const { evidence, wrongCommand, category, reason } = testCase;
    try {
      await symlink(
        join(repo, 'node_modules'),
        join(root, 'node_modules'),
        'dir',
      );
      await Promise.all([
        writeFile(join(root, 'package.json'), '{"type":"module"}'),
        writeFile(join(root, 'relay.gears.md'), gears),
        writeFile(join(root, 'relay.fsm.ts'), fixture(testCase)),
        writeFile(
          join(root, 'vitest.config.mjs'),
          `export default { cacheDir: ${JSON.stringify(join(root, '.vite'))}, test: { cache: false } };`,
        ),
        emitVerifierSupport(root),
        emitGearsFsmConformanceTest({
          artifactDir: root,
          basename: 'relay',
          coverage,
          verifyModule: VERIFIER_SUPPORT_MODULE,
        }),
      ]);
      const cli = await run(
        root,
        [
          join(repo, 'dist/cli.js'),
          'check',
          'fsm',
          'relay.gears.md',
          'relay.fsm.ts',
        ],
        {
          ...process.env,
          XDG_CONFIG_HOME: join(root, 'config'),
          SLC_COVERAGE_MAX_INVOCATIONS: String(coverage.maxInvocations),
          SLC_COVERAGE_MAX_ATTEMPTS: String(coverage.maxAttempts),
          SLC_COVERAGE_MAX_DURATION_MS: String(coverage.maxDurationMs),
        },
      );
      const emitted = await run(root, [
        join(repo, 'node_modules/vitest/vitest.mjs'),
        'run',
        '--root',
        root,
        '--config',
        join(root, 'vitest.config.mjs'),
        'relay.gears-fsm.test.ts',
      ]);
      const emittedOutput = emitted.stdout + emitted.stderr;
      expect(cli.stdout, cli.stderr).not.toBe('');
      const report = JSON.parse(cli.stdout) as {
        schema: string;
        status: string;
        category?: string;
        findings: string[];
      };
      const cliFindings = report.findings.join('\n');
      const expectedCode = category === undefined ? 0 : 1;
      expect(cli.code, cliFindings).toBe(expectedCode);
      expect(emitted.code, emittedOutput).toBe(expectedCode);
      expect(report.schema).toBe('sublang.slc.check.v1');
      expect(report.status).toBe(
        category === undefined ? 'verified' : 'failed',
      );
      expect(report.category, cliFindings).toBe(category);
      if (category === undefined) expect(report.findings).toEqual([]);
      else
        for (const output of [cliFindings, emittedOutput]) {
          const relay = output
            .split('\n')
            .find((line) => line.includes('CHILD-1:'));
          expect(relay, output).toContain('<evidence>');
          if (wrongCommand) {
            expect(output).toMatch(scriptDefect);
            expect(relay).not.toMatch(/exhausted|budget/i);
          }
          if (wrongCommand || category === 'unverified')
            expect(relay).toMatch(/\bunverified\b/i);
          else expect(relay).not.toMatch(/unverified/i);
          if (reason) expect(relay).toMatch(reason);
          if (typeof evidence === 'string')
            expect(output).not.toContain(evidence);
        }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
  60_000,
);

it('retains the child obligation on a cooperative deadline', async () => {
  const root = await mkdtemp(join(tmpdir(), 'slc-relay-deadline-'));
  try {
    await symlink(
      join(repo, 'node_modules'),
      join(root, 'node_modules'),
      'dir',
    );
    const fsmPath = join(root, 'relay.fsm.ts');
    await Promise.all([
      writeFile(join(root, 'package.json'), '{"type":"module"}'),
      writeFile(fsmPath, fixture({ evidence: ['Collected receipt', 17] })),
    ]);
    const fsm = await loadFsmModule(fsmPath);
    let time = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => time++);
    try {
      for (const check of [
        checkGearsFsmArtifact,
        checkGearsFsmConformanceAsync,
      ]) {
        const result = check(gears, fsm, { timeoutMs: 1 });
        await expect(result).rejects.toBeInstanceOf(FsmCoverageDeadlineError);
        await expect(result).rejects.toThrow(
          /cooperative deadline exceeded.*1 ms[^\n]*\nCHILD-1: .*unverified.*<evidence>/i,
        );
      }
    } finally {
      clock.mockRestore();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
