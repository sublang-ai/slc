// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  readRecordedPrFsm,
  readRecordedPrGears,
  writeRecordedSevenRequestHelpers,
} from './fixtures/validating-opening/recorded-pr.js';

const run = promisify(execFile);
const repository = fileURLToPath(new URL('..', import.meta.url));
type RecordedPr = Parameters<typeof readRecordedPrFsm>[0];

async function checkRecordedPr(form: RecordedPr) {
  const root = await mkdtemp(join(tmpdir(), 'slc-recorded-pr-'));
  try {
    const [fsm, gears] = await Promise.all([
      readRecordedPrFsm(form),
      readRecordedPrGears(form),
    ]);
    await Promise.all([
      symlink(
        join(repository, 'node_modules'),
        join(root, 'node_modules'),
        'junction',
      ),
      writeFile(join(root, 'package.json'), '{"type":"module"}'),
      writeFile(join(root, 'pr.fsm.ts'), fsm),
      writeFile(join(root, 'pr.gears.md'), gears),
      writeFile(join(root, 'slc.config.yaml'), 'agent: claude-code\n'),
    ]);
    if (form === 'seven') await writeRecordedSevenRequestHelpers(root);
    const { code, stdout } = await run(
      process.execPath,
      [
        join(repository, 'dist/cli.js'),
        'check',
        'fsm',
        'pr.gears.md',
        'pr.fsm.ts',
        join(repository, 'node_modules/@sublang/playbook/src/runtime.ts'),
      ],
      {
        cwd: root,
        timeout: 15_000,
        env: {
          ...process.env,
          XDG_CONFIG_HOME: join(root, 'config'),
          XDG_STATE_HOME: join(root, 'state'),
        },
      },
    ).then(
      ({ stdout }) => ({ code: 0, stdout }),
      (error: { code: unknown; stdout: string; stderr: string }) => {
        if (error.code !== 1) throw error;
        return error;
      },
    );
    const report = JSON.parse(stdout) as {
      schema: string;
      status: string;
      category?: string;
      findings: string[];
      information: string[];
    };
    expect(report.schema).toBe('sublang.slc.check.v1');
    return { code, report };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

/** What every recorded script lacks: these machines predate `values`. */
const withoutValues = (findings: readonly string[]): string[] => {
  const rest = findings.filter(
    (finding) =>
      !finding.endsWith(
        'invoke.input.values is not an object of retained strings',
      ),
  );
  expect(rest.length).toBeLessThan(findings.length);
  return rest;
};

const unresolvedHistory = (item: string) =>
  expect.stringMatching(
    new RegExp(
      `^${item}: FSM playbook text could not prove .*<repair-history>`,
      'i',
    ),
  );

describe('recorded PR GEARS and FSM pairs (verification-89)', () => {
  it.each([
    ['seven', 'openPullRequest', 'pr-3'],
    ['eighteen', 'publish', 'pr-27'],
  ] as const)(
    'reports only the missing values of the %s-script workflow beside its opening and repair-history obligations',
    async (form, opening, childItem) => {
      const { code, report } = await checkRecordedPr(form);
      expect(code, JSON.stringify(report)).toBe(1);
      expect(report).toMatchObject({ status: 'failed', category: 'artifact' });
      expect(withoutValues(report.findings)).toEqual([]);
      expect(report.information).toEqual(
        expect.arrayContaining([
          expect.stringMatching(
            new RegExp(
              `state ${opening}:.*(?:opened|onDone).*unproved|state ${opening}:.*unproved.*opened`,
              'i',
            ),
          ),
          unresolvedHistory(childItem),
        ]),
      );
    },
    20_000,
  );

  it('retains all five verbatim-command defects from maintained PR 1eeff49 alongside information', async () => {
    const { code, report } = await checkRecordedPr('maintained');
    expect(code, JSON.stringify(report)).toBe(1);
    expect(report).toMatchObject({ status: 'failed', category: 'artifact' });
    expect(withoutValues(report.findings)).toEqual([
      ...['pr-2', 'pr-4', 'pr-5', 'pr-6', 'pr-7'].map(
        (item) =>
          `${item}: FSM script command is not the GEARS blockquote verbatim`,
      ),
      // Its package was written before milestones were declared there.
      ...['pr-1 opened', 'pr-4 fixPublished', 'pr-6 merged'].map((outcome) =>
        expect.stringMatching(
          new RegExp(
            `^FSM invents ${outcome}: (partial|complete) milestone pr,`,
          ),
        ),
      ),
    ]);
    expect(report.information).toEqual(
      expect.arrayContaining([
        unresolvedHistory('pr-3'),
        expect.stringMatching(/^state .*unproved/im),
      ]),
    );
  }, 20_000);
});
