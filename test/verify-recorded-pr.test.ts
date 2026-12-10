// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import {
  correctRecordedPrRenderer,
  eraseSevenRepairHistory,
  readRecordedPrFsm,
  readRecordedPrGears,
  replaceOnce,
  writeRecordedSevenRequestHelpers,
} from './fixtures/validating-opening/recorded-pr.js';
import { checkFailureCategory } from '../src/check-report.js';
import {
  checkGearsFsmArtifact,
  generateFsmCoverageTest,
} from '../src/verify-coverage.js';
import {
  emitVerifierSupport,
  VERIFIER_SUPPORT_MODULE,
} from '../src/verify-support.js';
import {
  generateGearsFsmConformanceTest,
  loadFsmModule,
} from '../src/verify.js';

const run = promisify(execFile);
const repository = fileURLToPath(new URL('..', import.meta.url));
const coverage = {
  maxInvocations: 24,
  maxAttempts: 512,
  maxDurationMs: 600_000,
};
const processTimeout = coverage.maxDurationMs + 30_000;
const variants = [
  {
    form: 'seven',
    childItem: 'pr-3',
    opening: 'openPullRequest',
    requestRoutes: ['requestMerge'],
    childState: 'fixChecks',
    history: 'repairHistory',
  },
  {
    form: 'eighteen',
    childItem: 'pr-27',
    opening: 'publish',
    requestRoutes: [
      'mergeRequestMerge',
      'mergeRequestRebase',
      'mergeRequestRepository',
      'mergeRequestSquash',
    ],
    childState: 'repairCode',
    history: 'repairs',
  },
] as const;

type RecordedPr = Parameters<typeof readRecordedPrFsm>[0];
type Fixture = { root: string; sourceText: string; gears: string };

async function withFixture<T>(
  form: RecordedPr,
  derive: (source: string) => string,
  check: (fixture: Fixture) => Promise<T>,
): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), 'slc-recorded-pr-'));
  vi.stubEnv('XDG_STATE_HOME', join(root, 'state'));
  try {
    const [fsm, gears] = await Promise.all([
      readRecordedPrFsm(form),
      readRecordedPrGears(form),
    ]);
    const sourceText = derive(fsm);
    await Promise.all([
      mkdir(join(root, 'state')),
      symlink(
        join(repository, 'node_modules'),
        join(root, 'node_modules'),
        'junction',
      ),
      writeFile(join(root, 'package.json'), '{"type":"module"}'),
      writeFile(join(root, 'pr.fsm.ts'), sourceText),
      writeFile(join(root, 'pr.gears.md'), gears),
      // Avoid reading a caller's coverage policy or compiler configuration.
      writeFile(join(root, 'slc.config.yaml'), 'agent: claude-code\n'),
    ]);
    if (form === 'seven') await writeRecordedSevenRequestHelpers(root);
    return await check({ root, sourceText, gears });
  } finally {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
}

type OpeningOutput = { pullRequest?: unknown; mergePolicy?: unknown };
type Observer = (
  args: {
    context: Record<string, unknown>;
    event: { output?: OpeningOutput };
    self: object;
  },
  params: { source: string; target: string; acceptedOutcome: string },
) => void;

async function observeCombinedCheck(
  variant: (typeof variants)[number],
  { root, sourceText, gears }: Fixture,
): Promise<string[]> {
  const artifact = (await loadFsmModule(join(root, 'pr.fsm.ts'))) as {
    prMachine: {
      provide(options: {
        actions: { 'playbook.acceptedOutcome': Observer };
      }): unknown;
    };
  };
  const routes = new Set<string>();
  const openings: (OpeningOutput | undefined)[] = [];
  const emptyHistory = new WeakSet<object>();
  let revisitedWithHistory = false;
  const prMachine = artifact.prMachine.provide({
    actions: {
      // Replace only the archive's no-op receipt action. Watch the original
      // guards, assignments, ordered arms and re-entry through the same actor.
      'playbook.acceptedOutcome': (
        { context, event, self },
        { source, target, acceptedOutcome },
      ) => {
        if (source === variant.opening && acceptedOutcome === 'opened') {
          openings.push(event.output);
          routes.add(target);
        }
        if (target !== variant.childState) return;
        const history = context[variant.history];
        if (!Array.isArray(history)) return;
        if (history.length === 0) emptyHistory.add(self);
        if (history.length > 0 && emptyHistory.has(self))
          revisitedWithHistory = true;
      },
    },
  });
  const findings = await checkGearsFsmArtifact(
    gears,
    { ...artifact, prMachine },
    { artifactSchema: 3, sourceText, coverage },
  );
  expect([...routes].sort()).toEqual(variant.requestRoutes);
  for (const opening of openings) {
    expect(opening?.pullRequest).toMatch(/^[0-9]+$/);
    expect(['repository', 'merge', 'squash', 'rebase']).toContain(
      opening?.mergePolicy,
    );
  }
  expect(revisitedWithHistory).toBe(true);
  return findings;
}

async function runEmittedSuites(root: string) {
  const config = join(root, 'vitest.config.mjs');
  await writeFile(
    config,
    `export default { cacheDir: ${JSON.stringify(join(root, '.vite'))}, test: { cache: false, maxWorkers: 1 } };\n`,
  );
  await emitVerifierSupport(root);
  const options = {
    basename: 'pr',
    fsmModule: './pr.fsm.js',
    fsmSourceFile: './pr.fsm.ts',
    gearsFile: './pr.gears.md',
    verifyModule: VERIFIER_SUPPORT_MODULE,
    coverage,
  };
  const files = ['pr.gears-fsm.test.ts', 'pr.fsm.coverage.test.ts'];
  await Promise.all([
    writeFile(join(root, files[0]), generateGearsFsmConformanceTest(options)),
    writeFile(join(root, files[1]), generateFsmCoverageTest(options)),
  ]);
  const { stdout } = await run(
    process.execPath,
    [
      join(repository, 'node_modules/vitest/vitest.mjs'),
      'run',
      '--root',
      root,
      '--config',
      config,
      ...files,
    ],
    { cwd: root, timeout: 2 * processTimeout },
  );
  expect(stdout).toMatch(/2 passed/);
}

async function checkCli(root: string, budget = coverage) {
  const result = await run(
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
      timeout: processTimeout,
      env: {
        ...process.env,
        SLC_COVERAGE_MAX_INVOCATIONS: String(budget.maxInvocations),
        SLC_COVERAGE_MAX_ATTEMPTS: String(budget.maxAttempts),
        SLC_COVERAGE_MAX_DURATION_MS: String(budget.maxDurationMs),
      },
    },
  ).then(
    ({ stdout }) => ({ code: 0, stdout }),
    (error: { code: number | string; stdout: string; stderr: string }) => {
      expect(error.code, error.stderr).toBe(1);
      return error;
    },
  );
  expect(result.code).toBe(1);
  const report = JSON.parse(result.stdout) as {
    schema: string;
    status: string;
    category: string;
    findings: string[];
  };
  expect(report).toMatchObject({
    schema: 'sublang.slc.check.v1',
    status: 'failed',
  });
  return report;
}

function expectReachedDefect(findings: string[], item: string, relay: string) {
  expect(checkFailureCategory(findings)).toBe('artifact');
  expect(findings).toHaveLength(1);
  expect(findings[0]).toMatch(
    new RegExp(
      `^${item}: FSM playbook text does not preserve (?:the complete expanded GEARS child-input composition at reached entry|literal substitutions and quoted continuation lines)`,
    ),
  );
  expect(findings[0]).toContain(`<${relay}>`);
}

const skippedRepairHistory =
  /^pr-3: FSM playbook text remains unverified: .*<repair-history>; conformance stopped before replay$/;

const sevenRendererDefects = [
  [
    'insertion-order history keys',
    'repair-history',
    'JSON.stringify(context.repairHistory.map(({ confirmedRevision, diagnosis, priorHead }) => ({ confirmedRevision, diagnosis, priorHead })))',
    'JSON.stringify(context.repairHistory)',
  ],
  [
    'CRLF normalized to LF',
    'caller-input',
    "return separator + (empty ? '>' : '> ');",
    String.raw`return '\n' + (empty ? '>' : '> ');`,
  ],
  [
    'unmarked blank continuation',
    'caller-input',
    "return separator + (empty ? '>' : '> ');",
    "return separator + (empty ? '' : '> ');",
  ],
  [
    'whitespace-only continuation lost',
    'caller-input',
    String.raw`const quoted = value.replace(/\r?\n/g,`,
    String.raw`const quoted = value.replace(/(?<=\n)[ \t]+(?=\r?\n|$)/g, '').replace(/\r?\n/g,`,
  ],
  [
    'dropped history field',
    'repair-history',
    '({ confirmedRevision, diagnosis, priorHead }) => ({ confirmedRevision, diagnosis, priorHead })',
    '({ diagnosis, priorHead }) => ({ diagnosis, priorHead })',
  ],
] as const;

describe('recorded PR GEARS and FSM pairs', () => {
  it.each(variants)(
    'covers the original $form-script routes and refuses reached repair history',
    async (variant) => {
      await withFixture(
        variant.form,
        (source) => source,
        async (fixture) => {
          expectReachedDefect(
            await observeCombinedCheck(variant, fixture),
            variant.childItem,
            'repair-history',
          );
        },
      );
    },
    processTimeout,
  );

  it.each(variants)(
    'accepts the $form-script renderer correction in the combined and emitted checks',
    async (variant) => {
      await withFixture(
        variant.form,
        (source) => correctRecordedPrRenderer(source, variant.form),
        async (fixture) => {
          expect(await observeCombinedCheck(variant, fixture)).toEqual([]);
          await runEmittedSuites(fixture.root);
        },
      );
    },
    3 * processTimeout,
  );

  it.each(sevenRendererDefects)(
    'refuses %s at reached child entry',
    async (_, relay, before, after) => {
      await withFixture(
        'seven',
        (source) =>
          replaceOnce(
            correctRecordedPrRenderer(source, 'seven'),
            before,
            after,
          ),
        async ({ root, gears, sourceText }) => {
          const artifact = await loadFsmModule(join(root, 'pr.fsm.ts'));
          expectReachedDefect(
            await checkGearsFsmArtifact(gears, artifact, {
              artifactSchema: 3,
              coverage,
              sourceText,
            }),
            'pr-3',
            relay,
          );
        },
      );
    },
    processTimeout,
  );

  it.each(['original', 'corrected'] as const)(
    'refuses constant repair history on the %s renderer',
    async (renderer) => {
      await withFixture(
        'seven',
        (source) =>
          eraseSevenRepairHistory(
            renderer === 'original'
              ? source
              : correctRecordedPrRenderer(source, 'seven'),
          ),
        async ({ root }) => {
          const report = await checkCli(root);
          expect(report.category).toBe('artifact');
          expectReachedDefect(report.findings, 'pr-3', 'repair-history');
        },
      );
    },
    processTimeout,
  );

  it(
    'refuses a change to only the request script body',
    async () => {
      await withFixture(
        'seven',
        (source) =>
          replaceOnce(
            correctRecordedPrRenderer(source, 'seven'),
            String.raw`const REQUEST_MERGE_COMMAND = "node -e '\n`,
            String.raw`const REQUEST_MERGE_COMMAND = "node -e '\nvoid 0;\n`,
          ),
        async ({ root }) => {
          const report = await checkCli(root);
          expect(report.category).toBe('artifact');
          expect(report.findings).toEqual([
            'pr-42: FSM script command is not the GEARS blockquote verbatim',
            expect.stringMatching(skippedRepairHistory),
          ]);
        },
      );
    },
    processTimeout,
  );

  it(
    'identifies the corrected seven-script obligations that remain unverified at 8 invocations and 64 attempts',
    async () => {
      await withFixture(
        'seven',
        (source) => correctRecordedPrRenderer(source, 'seven'),
        async ({ root }) => {
          const report = await checkCli(root, {
            maxInvocations: 8,
            maxAttempts: 64,
            maxDurationMs: 300_000,
          });
          expect(report.category).toBe('unverified');
          expect(report.findings.join('\n')).toMatch(
            /^(?:state [^:]+: onDone arm \d+|pr-\d+: FSM playbook text) remains un(?:proved|verified).*?exhausted (?:8-invocation path depth|64-attempt path budget)/m,
          );
        },
      );
    },
    processTimeout,
  );

  it(
    'reports the maintained PR script defects and the pending repair history',
    async () => {
      await withFixture(
        'maintained',
        (source) => source,
        async ({ root }) => {
          const report = await checkCli(root);
          expect(report.category).toBe('artifact');
          expect(report.findings).toHaveLength(6);
          expect(report.findings).toEqual(
            expect.arrayContaining([
              ...['pr-2', 'pr-4', 'pr-5', 'pr-6', 'pr-7'].map(
                (item) =>
                  `${item}: FSM script command is not the GEARS blockquote verbatim`,
              ),
              expect.stringMatching(skippedRepairHistory),
            ]),
          );
        },
      );
    },
    processTimeout,
  );
});
