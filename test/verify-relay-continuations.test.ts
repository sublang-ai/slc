// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { createActor, fromPromise } from 'xstate';
import { checkFailureCategory } from '../src/check-report.js';
import { checkGearsFsmArtifact } from '../src/verify-coverage.js';
import { emitVerifierSupport } from '../src/verify-support.js';
import {
  checkGearsFsmConformance,
  generateGearsFsmConformanceTest,
} from '../src/verify.js';
import { fixture, gears } from './fixtures/relay-continuations.js';

describe('literal child-input quote continuations', () => {
  it.each(['bare', 'spaced', 'mixed'] as const)(
    'accepts %s blank markers in static and reached proofs',
    async (markers) => {
      expect(
        checkGearsFsmConformance(
          gears(),
          fixture({ markers, reached: false }).config,
        ),
      ).toEqual([]);
      expect(
        await checkGearsFsmArtifact(gears(), { machine: fixture({ markers }) }),
      ).toEqual([]);
    },
  );

  it('preserves mixed separators, whitespace and repeat mappings beside reached JSON and joined lists', async () => {
    const machine = fixture({ structured: true });
    let inputText: string | undefined;
    const actor = createActor(
      machine.provide({
        actors: {
          playbook: fromPromise(async ({ input }) => {
            inputText = (input as { text: string }).text;
          }),
        },
      }),
    );
    actor.start();
    actor.send({ type: 'START' });
    await Promise.resolve();
    actor.stop();
    const first =
      'Private report <report> $& $$\n>\n> second\r\n>\r\n>  \t\n> last\r\n> ';
    const repeated =
      'Private report <report> $& $$\n> \n> second\r\n> \r\n>  \t\n> last\r\n>';
    expect(inputText).toBe(
      [
        'Inspect exactly.',
        `> Report: ${first}`,
        `> Again: ${repeated}`,
        `> Inline ${repeated} suffix.`,
        '> History: {"a":"Earlier receipt\\r\\nDetails","z":[false]}',
        '> Entries: First entry, Second entry\r\n>\r\n>  \t\n> last',
        '> ',
        'Stop here.',
      ].join('\n'),
    );
    expect(await checkGearsFsmArtifact(gears(true), { machine })).toEqual([]);
  });

  it.each([
    'normalize-crlf',
    'unmarked-empty',
    'discard-whitespace',
    'missing-required-space',
    'authored-space',
  ] as const)('refuses %s in static and reached proofs', async (fault) => {
    expect(
      checkGearsFsmConformance(
        gears(),
        fixture({ reached: false, fault }).config,
      ).join('\n'),
    ).toContain('CHILD-1: FSM playbook text');
    const findings = await checkGearsFsmArtifact(gears(), {
      machine: fixture({ fault }),
    });
    expect(checkFailureCategory(findings)).toBe('artifact');
    expect(findings.join('\n')).toContain('CHILD-1: FSM playbook text');
    expect(findings.join('\n')).not.toContain('Private report');
  });

  it('uses exact reached continuation proof in emitted conformance', async () => {
    const root = await mkdtemp(join(tmpdir(), 'slc-relay-continuations-'));
    const repo = fileURLToPath(new URL('..', import.meta.url));
    try {
      await symlink(join(repo, 'node_modules'), join(root, 'node_modules'));
      await writeFile(join(root, 'package.json'), '{"type":"module"}');
      const config = join(root, 'vitest.config.mjs');
      await writeFile(
        config,
        `export default { cacheDir: ${JSON.stringify(join(root, '.vite'))}, test: { cache: false } };`,
      );
      await emitVerifierSupport(root);
      for (const fault of [
        undefined,
        'normalize-crlf',
        'unmarked-empty',
      ] as const) {
        const basename = fault ?? 'faithful';
        await writeFile(
          join(root, `${basename}.fsm.ts`),
          `import { fixture } from ${JSON.stringify(join(repo, 'test/fixtures/relay-continuations.ts'))}; export const machine = fixture({ structured: true, fault: ${JSON.stringify(fault)} });`,
        );
        await writeFile(join(root, `${basename}.gears.md`), gears(true));
        await writeFile(
          join(root, `${basename}.gears-fsm.test.ts`),
          generateGearsFsmConformanceTest({
            basename,
            fsmModule: `./${basename}.fsm.js`,
            gearsFile: `./${basename}.gears.md`,
            verifyModule: './.slc-verify/verify.js',
          }),
        );
        const result = await promisify(execFile)(
          process.execPath,
          [
            join(repo, 'node_modules/vitest/vitest.mjs'),
            'run',
            '--root',
            root,
            '--config',
            config,
            `${basename}.gears-fsm.test.ts`,
          ],
          { cwd: root, timeout: 15_000 },
        ).then(
          ({ stdout, stderr }) => ({ ok: true, output: stdout + stderr }),
          (error: { stdout?: string; stderr?: string }) => ({
            ok: false,
            output: (error.stdout ?? '') + (error.stderr ?? ''),
          }),
        );
        expect(result.ok, result.output).toBe(fault === undefined);
        if (fault !== undefined)
          expect(result.output).toContain('CHILD-1: FSM playbook text');
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);
});
