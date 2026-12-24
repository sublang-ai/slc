// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';
import {
  access,
  copyFile,
  cp,
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { loadBuildHistory, recordBuild } from '../src/build-history.js';
import { verifierSupportFiles } from '../src/verify-support.js';
import { hashBytes } from '../src/hash.js';
import { readCaptainFixtures } from './captain-controller-fixture.js';
import { relayFsm, relayGears } from './fixtures/local-relay-artifact.js';
import {
  HISTORICAL_DECLARATION,
  type RolelessDeclaration,
  requiredOptionLinked,
  rolelessFsm,
  rolelessGears,
  rolelessLinked,
  rolelessSource,
  runRolelessEntry,
  schema1Linked,
  withoutCompat,
  withPrivateValidator,
} from './fixtures/roleless-script-artifact.js';

const exec = promisify(execFile);
const repository = fileURLToPath(new URL('..', import.meta.url));
const cli = join(repository, 'dist', 'cli.js');

describe('public retained-bundle completion (completion-6/7)', () => {
  let root: string;
  let cwd: string;
  let bundle: string;
  let name: string;
  let env: NodeJS.ProcessEnv;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'slc-completion-'));
    cwd = join(root, 'demo', 'reference');
    await mkdir(cwd, { recursive: true });
    await symlink(
      join(repository, 'node_modules'),
      join(root, 'node_modules'),
      'dir',
    );
    env = {
      ...process.env,
      HOME: join(root, 'home'),
      XDG_CONFIG_HOME: join(root, 'config'),
      SLC_PIPELINE_PATH: '',
      SLC_AGENT: 'unused-unsupported-agent',
      SLC_MODEL: '',
      SLC_EFFORT: '',
      SLC_REVIEWER_AGENT: '',
      SLC_REVIEWER_MODEL: '',
      SLC_REVIEWER_EFFORT: '',
      SLC_COVERAGE_MAX_INVOCATIONS: '',
      SLC_COVERAGE_MAX_ATTEMPTS: '',
      SLC_COVERAGE_MAX_DURATION_MS: '',
    };
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function fixture(lang = 'en') {
    name = lang === 'en' ? 'workflow' : 'workflow.zh';
    bundle = join(cwd, `${name}.playbook`);
    await mkdir(bundle);
    for (const suffix of [
      'text.md',
      'gears.md',
      'gears.raw.md',
      'fsm.ts',
      'playbook.ts',
    ]) {
      await copyFile(
        join(
          repository,
          'demo',
          'reference',
          `${name}.playbook`,
          `${name}.${suffix}`,
        ),
        join(bundle, `${name}.${suffix}`),
      );
    }
  }

  async function invoke(args: string[] = [], from = cwd) {
    try {
      const result = await exec(
        process.execPath,
        [
          cli,
          'playbook',
          join(bundle, `${name}.text.md`),
          '--complete',
          ...args,
        ],
        { cwd: from, env },
      );
      return { ok: true, ...result };
    } catch (error) {
      const result = error as { stdout: string; stderr: string };
      return { ok: false, stdout: result.stdout, stderr: result.stderr };
    }
  }

  async function noDerivedFiles() {
    const files = await readdir(bundle);
    expect(files).not.toContain('.slc-verify');
    expect(files.some((file) => file.endsWith('.test.ts'))).toBe(false);
    await expect(access(join(cwd, `${name}.mjs`))).rejects.toThrow();
  }

  /** Records a usable complete build; the result checks its bytes are kept. */
  async function recordHistory() {
    const source = join(bundle, `${name}.text.md`);
    const steps = [];
    for (const [kind, phase, suffix] of [
      ['compile', 'text2gears', 'gears.md'],
      ['compile', 'gears2fsm', 'fsm.ts'],
      ['link', 'link', 'playbook.ts'],
    ] as const) {
      const target = join(bundle, `${name}.${suffix}`);
      const bytes = await readFile(target);
      steps.push({
        kind,
        name: phase,
        target,
        inputs: [hashBytes(bytes)],
        output: hashBytes(bytes),
        bytes,
      });
    }
    await recordBuild({
      artDir: bundle,
      pipeline: 'playbook',
      sourcePath: source,
      sourceBytes: await readFile(source),
      steps,
    });
    expect(await loadBuildHistory(bundle)).not.toBeNull();
    const manifest = join(bundle, '.slc', 'builds', '1', 'manifest.json');
    const before = await readFile(manifest);
    return async () => {
      expect(await readFile(manifest)).toEqual(before);
      expect(await readFile(join(bundle, '.slc', 'latest'), 'utf8')).toBe(
        '1\n',
      );
      expect(await readdir(join(bundle, '.slc', 'builds'))).toEqual(['1']);
    };
  }

  /** Runs every emitted verification file in `dir`; all four must pass. */
  async function runEmittedSuites(dir: string) {
    const config = join(root, 'vitest.config.mjs');
    await writeFile(
      config,
      `export default ${JSON.stringify({ cacheDir: join(root, '.vite'), test: { maxWorkers: 1, include: ['*.test.ts'] } })};\n`,
    );
    const { stdout } = await exec(
      process.execPath,
      [
        join(repository, 'node_modules/vitest/vitest.mjs'),
        'run',
        '--root',
        dir,
        '--config',
        config,
        '--reporter=json',
      ],
      { cwd: dir, env, timeout: 60_000 },
    ).catch((error) => {
      throw new Error(String(error.stdout) + '\n' + String(error.stderr));
    });
    const suites: { name: string; status: string }[] =
      JSON.parse(stdout).testResults;
    expect(suites.map(({ name }) => basename(name)).sort()).toEqual([
      `${name}.fsm.coverage.test.ts`,
      `${name}.fsm.introspect.test.ts`,
      `${name}.gears-fsm.test.ts`,
      `${name}.prompt-contract.test.ts`,
    ]);
    expect(suites.map(({ status }) => status)).toEqual(Array(4).fill('passed'));
  }

  /** Writes the script-only `flow` bundle into the current directory. */
  async function rolelessFixture(
    declaration: RolelessDeclaration | typeof HISTORICAL_DECLARATION,
    linked = rolelessLinked,
  ) {
    name = 'flow';
    bundle = join(cwd, `${name}.playbook`);
    await mkdir(bundle);
    const inputs = {
      'text.md': rolelessSource(declaration),
      'gears.md': rolelessGears(declaration),
      'fsm.ts': rolelessFsm,
      'playbook.ts': linked,
    };
    for (const [suffix, content] of Object.entries(inputs))
      await writeFile(join(bundle, `${name}.${suffix}`), content);
    return async () => {
      for (const [suffix, content] of Object.entries(inputs))
        expect(await readFile(join(bundle, `${name}.${suffix}`), 'utf8')).toBe(
          content,
        );
    };
  }

  it.each(['information', 'defect', 'mixed'] as const)(
    'keeps %s separate in standalone verification and managed completion',
    async (variant) => {
      name = 'relays';
      bundle = join(cwd, `${name}.playbook`);
      await mkdir(bundle);
      const source = join(bundle, `${name}.text.md`);
      const gears = join(bundle, `${name}.gears.md`);
      const fsm = join(bundle, `${name}.fsm.ts`);
      const linked = join(bundle, `${name}.playbook.ts`);
      await Promise.all([
        writeFile(
          source,
          '# Review relays\n\nRoles:\n\nReview the supplied receipts.\n',
        ),
        writeFile(gears, relayGears(variant)),
        writeFile(
          fsm,
          relayFsm(variant).replace(
            "onDone: 'done',",
            variant === 'defect'
              ? "onDone: 'done',"
              : `onDone: [
                  { guard: ({ context }) => context.receipt === 'after the predecessor', target: 'done' },
                  ${variant === 'mixed' ? "{ guard: () => false, target: 'failed' }," : ''}
                  'done',
                ],`,
          ),
        ),
        writeFile(
          linked,
          `import { createXStatePlaybookRuntime } from '@sublang/playbook/xstate-runtime';
import { relayMachine } from './relays.fsm.ts';

export function validateOptions(options: unknown) {
  if (options !== undefined &&
      (options === null || typeof options !== 'object' || Reflect.ownKeys(options).length !== 0))
    throw new TypeError('Review relays declares no options');
  return {};
}
export default createXStatePlaybookRuntime(relayMachine, {
  label: 'Review relays',
  compat: { artifactSchema: 3, runtimeAbi: 1 },
  snapshotOptions: validateOptions,
  machineInput: () => ({}),
  entryEvent: { type: 'CALL_DYNAMIC', textField: 'receipt' },
  roleStates: {},
  outcomeAuthority: { governedPlayerStates: {} },
});
`,
        ),
      ]);
      const standalone = await exec(
        process.execPath,
        [cli, 'check', 'fsm', gears, fsm],
        { cwd, env },
      )
        .then((result) => ({ ...result, code: 0 }))
        .catch(
          (error: { code: number; stdout: string; stderr: string }) => error,
        );
      const accepted = variant === 'information';
      const information =
        variant === 'defect'
          ? []
          : [
              expect.stringContaining('RELAY-1:'),
              expect.stringMatching(/state dynamic:.*onDone arm.*unproved/i),
            ];
      const findings = accepted
        ? []
        : [
            expect.stringContaining('RELAY-2:'),
            ...(variant === 'mixed'
              ? [
                  expect.stringMatching(
                    /state dynamic:.*onDone arm.*impossible/i,
                  ),
                ]
              : []),
          ];
      expect(standalone.code, standalone.stdout + standalone.stderr).toBe(
        accepted ? 0 : 1,
      );
      expect(JSON.parse(standalone.stdout)).toMatchObject({
        status: accepted ? 'verified' : 'failed',
        ...(accepted ? {} : { category: 'artifact' }),
        findings: expect.arrayContaining(findings),
        information: expect.arrayContaining(information),
      });
      expect(standalone.stdout).not.toContain('known only at runtime');

      const result = await invoke();
      expect(result.ok, result.stderr).toBe(accepted);
      const checkedFsm = await realpath(fsm);
      if (accepted) {
        expect(result.stdout).toContain(
          join(await realpath(cwd), `${name}.mjs`),
        );
        await exec(
          process.execPath,
          [
            join(repository, 'node_modules', 'vitest', 'vitest.mjs'),
            'run',
            `${name}.gears-fsm.test.ts`,
            `${name}.fsm.coverage.test.ts`,
          ],
          { cwd: bundle, env },
        );
      } else {
        expect(result.stdout).toBe('');
        expect(result.stderr).toContain('RELAY-2:');
        await noDerivedFiles();
      }
      expect(
        result.stderr.includes(
          `FSM coverage information for ${checkedFsm}: RELAY-1:`,
        ),
      ).toBe(variant !== 'defect');
      const attempts = join(bundle, '.slc', 'attempts');
      const [attempt] = await readdir(attempts);
      const saved = JSON.parse(
        await readFile(join(attempts, attempt, 'result.json'), 'utf8'),
      );
      expect(saved.ok).toBe(accepted);
      expect(saved.coverageInformation).toEqual(
        variant === 'defect'
          ? undefined
          : expect.arrayContaining(
              information.map((finding) => ({
                fsm: checkedFsm,
                finding,
              })),
            ),
      );
      if (!accepted) expect(saved.cause?.category).toBe('artifact');
    },
    30_000,
  );

  it('emits the same current entry for an omitted and an empty role declaration (completion-6)', async () => {
    const emitted: string[] = [];
    // Each case completes and runs in a directory of its own, so neither can
    // read an entry the other left.
    for (const [directory, declaration] of [
      ['empty', 'Roles:\n\n'],
      ['omitted', ''],
    ] as const) {
      cwd = join(root, 'demo', directory);
      await mkdir(cwd);
      const entry = join(cwd, 'flow.mjs');
      const inputsKept = await rolelessFixture(declaration);
      const historyKept = await recordHistory();
      const result = await invoke();
      expect(result.ok, result.stderr).toBe(true);
      emitted.push(await readFile(entry, 'utf8'));
      await runEmittedSuites(bundle);
      await inputsKept();
      await historyKept();
      const actual = (await import(entry)).default;
      expect(actual).toMatchObject({
        intent: 'Probe — Run the probe command, then finish.',
        artifactSchema: 3,
        runtimeProfile: {
          kind: 'shared-factory',
          compat: { artifactSchema: 3, runtimeAbi: 1 },
        },
        concurrentRoleSets: [],
        requiredRoleIds: [],
      });
      const statuses = await runRolelessEntry(actual, cwd);
      expect(statuses).toContain('Executed script for probe (exit 0).');
      expect(statuses).toContain('◇ /flow finished');
    }
    await expect(
      access(join(root, 'config', 'slc', 'config.yaml')),
    ).rejects.toThrow();
    expect(emitted[1]).toBe(emitted[0]);
  }, 120_000);

  it.each([
    ['no', ''],
    ['an empty', 'Roles:\n\n'],
  ] as const)(
    'refuses a malformed retained validator under %s role declaration (completion-7)',
    async (_case, declaration) => {
      // Only the exported validator is malformed. Without its own check the
      // later entry lifecycle gate would refuse the bundle, but only after the
      // entry and the verification files had been written.
      const linked = rolelessLinked
        .replace(
          'export function validateOptions(',
          "export const validateOptions = (_options: unknown): any => 'not a record';\nfunction snapshotOptions(",
        )
        .replace(
          'snapshotOptions: validateOptions',
          'snapshotOptions: snapshotOptions',
        );
      const inputsKept = await rolelessFixture(declaration, linked);
      const result = await invoke();
      expect(result.ok, result.stderr).toBe(false);
      expect(result.stdout).toBe('');
      expect(result.stderr).toContain(
        'validateOptions must synchronously return a plain JSON option record',
      );
      await noDerivedFiles();
      await inputsKept();
    },
  );

  it.each([
    ...(['', 'Roles:\n\n'] as const).map(
      (declaration) =>
        [
          'a factory that lost its compat',
          declaration,
          withoutCompat(rolelessLinked),
        ] as const,
    ),
    ['a schema-1 factory', '', schema1Linked] as const,
  ])(
    'refuses %s for a schema-3 entry before derived writes under %j (completion-7)',
    async (_case, declaration, linked) => {
      const inputsKept = await rolelessFixture(declaration, linked);
      const result = await invoke();
      expect(result.ok, result.stderr).toBe(false);
      expect(result.stdout).toBe('');
      expect(result.stderr).toContain('entry compatibility contract:');
      await noDerivedFiles();
      await inputsKept();
    },
  );

  it.each([
    ['no', ''],
    ['an empty', 'Roles:\n\n'],
  ] as const)(
    'refuses an option fallback its factory cannot take, under %s role declaration, and changes no derived file (completion-7)',
    async (_case, declaration) => {
      await rolelessFixture(declaration, requiredOptionLinked);
      const completed = await invoke();
      expect(completed.ok, completed.stderr).toBe(true);
      const support = join(bundle, '.slc-verify');
      const derived = [
        join(cwd, 'flow.mjs'),
        ...(await readdir(bundle))
          .filter((file) => file.endsWith('.test.ts'))
          .map((file) => join(bundle, file)),
        ...(await readdir(support)).map((file) => join(support, file)),
      ];
      const state = () =>
        Promise.all(
          derived.map(async (file) => [
            file,
            (await stat(file)).mtimeMs,
            await readFile(file, 'utf8'),
          ]),
        );
      const before = await state();
      expect(before.length).toBeGreaterThan(5);
      const linked = withPrivateValidator(requiredOptionLinked);
      await writeFile(join(bundle, 'flow.playbook.ts'), linked);

      const result = await invoke();
      expect(result.ok, result.stderr).toBe(false);
      expect(result.stdout).toBe('');
      expect(result.stderr).toContain('entry type contract:');
      expect(result.stderr).toContain('TS2741');
      expect(await state()).toEqual(before);
      expect(await readFile(join(bundle, 'flow.playbook.ts'), 'utf8')).toBe(
        linked,
      );
    },
    60_000,
  );

  it('refuses declared players that collide by case as an artifact failure (completion-7, compiler-10)', async () => {
    const inputsKept = await rolelessFixture(
      'Players:\n\n- Writer\n- writer\n\n' as typeof HISTORICAL_DECLARATION,
      schema1Linked,
    );
    const result = await invoke();
    expect(result.ok, result.stderr).toBe(false);
    expect(result.stderr).toContain(
      'entry emission failed: declared players "Writer" and "writer" collide',
    );
    const attempts = join(bundle, '.slc', 'attempts');
    const [attempt] = await readdir(attempts);
    const record = await readFile(
      join(attempts, attempt, 'result.json'),
      'utf8',
    );
    expect(JSON.parse(record).cause).toEqual({
      category: 'artifact',
      source: 'compiler-diagnostic',
    });
    await noDerivedFiles();
    await inputsKept();
  });

  it('keeps the historical entry of a Players bundle over a schema-1 factory (completion-6)', async () => {
    const inputsKept = await rolelessFixture(
      HISTORICAL_DECLARATION,
      schema1Linked,
    );
    const result = await invoke();
    expect(result.ok, result.stderr).toBe(true);
    const entry = (await import(join(cwd, 'flow.mjs'))).default;
    expect(entry.requiredRoleIds).toEqual(['Writer']);
    expect(entry).not.toHaveProperty('artifactSchema');
    await inputsKept();
  });

  it('keeps the option fallback of a compatible roleless bundle without a public validator (completion-6)', async () => {
    const inputsKept = await rolelessFixture(
      '',
      withPrivateValidator(rolelessLinked),
    );
    const result = await invoke();
    expect(result.ok, result.stderr).toBe(true);
    const entry = (await import(join(cwd, 'flow.mjs'))).default;
    expect(entry.artifactSchema).toBe(3);
    expect(entry.validateOptions({ cwd })).toEqual({ cwd });
    expect(() => entry.validateOptions({ other: 'x' })).toThrow(
      'unknown option',
    );
    await inputsKept();
  });

  it.each(['en', 'zh'])(
    'checks and performs the actual %s retained entry without credentials or history',
    async (lang) => {
      await fixture(lang);
      const before = await readFile(join(bundle, `${name}.fsm.ts`));
      const result = await invoke();
      expect(result.ok, result.stderr).toBe(true);
      if (lang === 'en') {
        const coverage = join(bundle, `${name}.fsm.coverage.test.ts`);
        const originalCoverage = await readFile(coverage);
        env.SLC_COVERAGE_MAX_INVOCATIONS = '64';
        env.SLC_COVERAGE_MAX_ATTEMPTS = '1';
        env.SLC_COVERAGE_MAX_DURATION_MS = '1';
        const repeated = await invoke();
        expect(repeated.ok, repeated.stderr).toBe(true);
        expect(await readFile(coverage)).toEqual(originalCoverage);
      }
      expect(result.stdout.trim().split('\n')).toHaveLength(
        verifierSupportFiles(bundle).length + 6,
      );
      expect(result.stderr).toContain(
        'no phases executed or build history published',
      );
      expect(await readFile(join(bundle, `${name}.fsm.ts`))).toEqual(before);
      await expect(
        access(join(root, 'config', 'slc', 'config.yaml')),
      ).rejects.toThrow();
      await expect(access(join(bundle, '.slc', 'latest'))).rejects.toThrow();
      // The unchanged maintained checker exercises real shared-factory runtime
      // success/failure paths with Git commits, installed registry validation,
      // all four emitted suites and independent artifact review; no agent call.
      await copyFile(
        join(repository, 'demo', 'reference', 'check.mjs'),
        join(cwd, 'check.mjs'),
      );
      await mkdir(join(root, 'scripts'));
      await copyFile(
        join(repository, 'scripts', 'verify-artifacts.mjs'),
        join(root, 'scripts', 'verify-artifacts.mjs'),
      );
      await symlink(join(repository, 'dist'), join(root, 'dist'), 'dir');
      const checked = await exec(
        process.execPath,
        [join(cwd, 'check.mjs'), lang],
        { cwd: root, env },
      ).catch((error) => {
        throw new Error(String(error.stdout) + '\n' + String(error.stderr));
      });
      expect(checked.stdout).toContain(`all stages pass for ${lang}`);
    },
    // This integrates compiler checks, Git effects and four emitted suites.
    // Keep a finite case budget with room for ordinary CI scheduling variation.
    60_000,
  );

  it('completes, reviews and relocates the recorded Captain with the selected contract', async () => {
    const captain = await readCaptainFixtures();
    name = 'captain';
    bundle = join(cwd, `${name}.playbook`);
    const checkout = join(root, 'checkout');
    const definitions = join(checkout, 'playbook');
    const target = join(checkout, 'runtime.ts');
    const identifier = 'sublang.playbook.controller-completion.v1';
    const fsm = join(bundle, `${name}.fsm.ts`);
    const source = join(bundle, `${name}.text.md`);
    const gears = join(bundle, `${name}.gears.md`);
    const linked = join(bundle, `${name}.playbook.ts`);
    const support = join(bundle, '.slc-verify');
    const receipt = join(support, `${name}.fsm.ts.controller-contract.json`);
    const coverage = join(bundle, `${name}.fsm.coverage.test.ts`);
    const conformance = join(bundle, `${name}.gears-fsm.test.ts`);
    const entry = join(cwd, `${name}.mjs`);
    await Promise.all([mkdir(bundle), mkdir(definitions, { recursive: true })]);
    env.SLC_PIPELINE_PATH = checkout;
    // The incident archive preserves the GEARS and FSM. Author a retained
    // Source from their acting prompts so completion can check Source fidelity.
    const prompts =
      captain.gears.toString('utf8').match(/^>.*(?:\n>.*)*/gm) ?? [];
    // This roleless bundle keeps the recorded FSM and GEARS, which declare no
    // roles, verbatim.
    const retainedGears = captain.gears.toString('utf8');
    await Promise.all([
      writeFile(
        source,
        `# Captain\n\nCaptain handles Boss turns.\n\n${prompts.join('\n\n')}\n`,
      ),
      writeFile(fsm, captain.reconciled),
      copyFile(
        new URL(
          './runtime.ts',
          import.meta.resolve('@sublang/playbook/runtime'),
        ),
        target,
      ),
      ...['text2gears.md', 'gears2fsm.md', 'link.md'].map(async (file) => {
        const published = await readFile(
          new URL(import.meta.resolve(`@sublang/playbook/slc/${file}`)),
          'utf8',
        );
        await writeFile(
          join(definitions, file),
          file === 'text2gears.md'
            ? published
            : `${published}\n\n## Controller completion contract\n\n${identifier}\n`,
        );
      }),
      writeFile(gears, retainedGears),
      writeFile(
        linked,
        `import {
  createXStatePlaybookRuntime,
  defaultComposeCaptainPrompt,
} from '@sublang/playbook/xstate-runtime';
import { captainMachine } from './captain.fsm.ts';

export const _internal = { composeCaptainPrompt: defaultComposeCaptainPrompt };
export function validateOptions(options: unknown) {
  if (options !== undefined &&
      (options === null || typeof options !== 'object' || Reflect.ownKeys(options).length !== 0))
    throw new TypeError('Captain declares no options');
  return {};
}
export default createXStatePlaybookRuntime(captainMachine, {
  label: 'Captain',
  compat: { artifactSchema: 3, runtimeAbi: 1 },
  snapshotOptions: validateOptions,
  machineInput: () => ({ enabledPlaybooks: [] }),
  entryEvent: { type: 'BOSS_TURN', textField: 'bossText' },
  roleStates: {},
  outcomeAuthority: { governedPlayerStates: {} },
});
`,
      ),
    ]);
    const result = await invoke(['--link', target]);
    expect(result.ok, result.stderr).toBe(true);
    expect(result.stdout).toContain(receipt);
    expect(await readFile(fsm)).toEqual(captain.reconciled);
    expect(await readFile(gears, 'utf8')).toBe(retainedGears);
    const receiptText = await readFile(receipt, 'utf8');
    const recorded = JSON.parse(receiptText);
    expect(recorded).toEqual({
      schema: 'sublang.slc.controller-contract.v1',
      fsmSha256: hashBytes(captain.reconciled),
      controllerCompletionContract: identifier,
    });
    expect(await readFile(coverage, 'utf8')).toContain(
      `controllerCompletionContract: ${JSON.stringify(identifier)},`,
    );
    expect(await readFile(conformance, 'utf8')).toContain(
      `const controllerCompletionContract = ${JSON.stringify(identifier)};`,
    );

    function review(...args: string[]) {
      return exec(
        process.execPath,
        [
          join(repository, 'scripts', 'verify-artifacts.mjs'),
          bundle,
          name,
          ...args,
        ],
        { cwd, env, timeout: 30_000 },
      );
    }

    for (const args of [[], ['--definitions', definitions]]) {
      const { stdout } = await review(...args);
      expect(stdout).toContain(`controller completion contract: ${identifier}`);
      expect(stdout).toContain('PASS: no findings');
    }
    await rm(receipt);
    const { stdout: defaultReview } = await review();
    expect(defaultReview).toContain('controller completion contract: unmarked');
    expect(defaultReview).toContain('PASS: no findings');
    expect(defaultReview).toMatch(
      /"information":\s*\[.*state deciding:.*unproved/i,
    );
    await writeFile(receipt, receiptText);
    const relocated = join(root, 'relocated');
    await cp(bundle, relocated, { recursive: true });
    await rm(join(relocated, '.slc-verify', basename(receipt)));

    const conflict = JSON.stringify({
      ...recorded,
      controllerCompletionContract: null,
    });
    await Promise.all([
      writeFile(receipt, conflict),
      rm(coverage),
      rm(conformance),
      rm(entry),
    ]);
    const refused = await invoke(['--link', target]);
    expect(refused.ok, refused.stderr).toBe(false);
    expect(refused.stdout).toBe('');
    expect(refused.stderr).toContain(
      'environment: unsupported controller completion contract',
    );
    expect(refused.stderr).toContain(
      `${receipt} declares unmarked, conflicting with`,
    );
    expect(refused.stderr).toContain(join(definitions, 'gears2fsm.md'));
    expect(refused.stderr).toContain(join(definitions, 'link.md'));
    expect(await readFile(receipt, 'utf8')).toBe(conflict);
    await expect(access(coverage)).rejects.toThrow();
    await expect(access(conformance)).rejects.toThrow();
    await expect(access(entry)).rejects.toThrow();

    await Promise.all([
      rm(checkout, { recursive: true, force: true }),
      rm(bundle, { recursive: true, force: true }),
    ]);
    await runEmittedSuites(relocated);
  }, 120_000);

  it.each([false, true])(
    'preserves a non-finding prompt diagnostic without accepting composer drift=%s (verification-5/28)',
    async (drift) => {
      await fixture();
      const fsm = join(bundle, `${name}.fsm.ts`);
      const linked = join(bundle, `${name}.playbook.ts`);
      const machine = (await readFile(fsm, 'utf8'))
        .replace(
          'export type WorkflowMachineInput = Record<string, never>;',
          'export type WorkflowMachineInput = { readonly enabledPlaybooks: readonly unknown[] };',
        )
        .replace(
          'context: { reviewLoops: 0, judgmentCount: 0 },',
          `context: ({ input }) => {
    if (!Array.isArray(input.enabledPlaybooks)) throw new Error('A catalog is required');
    return { reviewLoops: 0, judgmentCount: 0 };
  },`,
        );
      await writeFile(fsm, machine);
      const originalLinked = await readFile(linked, 'utf8');
      let adapted = originalLinked.replace(
        'machineInput: () => ({}),',
        'machineInput: () => ({ enabledPlaybooks: [] }),',
      );
      expect(adapted).not.toBe(originalLinked);
      if (drift)
        adapted = adapted.replace(
          'composePlayerPrompt: defaultComposePlayerPrompt,',
          'composePlayerPrompt: () => "wrong prompt",',
        );
      await writeFile(linked, adapted);
      const before = await Promise.all(
        ['text.md', 'gears.md', 'fsm.ts', 'playbook.ts'].map((suffix) =>
          readFile(join(bundle, `${name}.${suffix}`)),
        ),
      );
      const result = await invoke();
      expect(result.ok, result.stderr).toBe(!drift);
      expect(
        await Promise.all(
          ['text.md', 'gears.md', 'fsm.ts', 'playbook.ts'].map((suffix) =>
            readFile(join(bundle, `${name}.${suffix}`)),
          ),
        ),
      ).toEqual(before);
      if (drift) {
        expect(result.stderr).toContain('does not preserve the body line');
        await noDerivedFiles();
      } else {
        expect(result.stderr).toContain('no resolvable initial context');
        expect(result.stderr).toContain(
          'no phases executed or build history published',
        );
        await access(join(cwd, `${name}.mjs`));
        await access(join(bundle, `${name}.prompt-contract.test.ts`));
        await expect(access(join(bundle, '.slc', 'latest'))).rejects.toThrow();
      }
    },
  );

  it('preserves an actual usable complete build byte for byte', async () => {
    await fixture();
    const historyKept = await recordHistory();
    const result = await invoke();
    expect(result.ok, result.stderr).toBe(true);
    await historyKept();
  });

  it('emits a loadable canonical local import when invoked inside the bundle', async () => {
    await fixture();
    const result = await invoke([], bundle);
    expect(result.ok, result.stderr).toBe(true);
    const entry = join(bundle, `${name}.mjs`);
    expect(await readFile(entry, 'utf8')).toContain(
      "from './workflow.playbook.ts'",
    );
    const loaded = await exec(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `const entry = (await import(${JSON.stringify(entry)})).default; console.log(entry.id, entry.requiredRoleIds.join(','));`,
      ],
      { cwd: root, env },
    );
    expect(loaded.stdout.trim()).toBe('workflow coder,reviewer');
  });

  it.each([false, true])(
    'permits a harmless stale JS sibling but refuses its runtime object edge=%s',
    async (importsJavaScript) => {
      await fixture();
      const fsm = join(bundle, `${name}.fsm.ts`);
      const linked = join(bundle, `${name}.playbook.ts`);
      const original = await readFile(linked, 'utf8');
      const stale = (await readFile(fsm, 'utf8')).replace(
        "scriptSucceeded: ({ event }) => scriptOutputOf(event)?.guard === 'ok'",
        'scriptSucceeded: () => false',
      );
      const javascript = ts.transpileModule(stale, {
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.ESNext,
        },
      }).outputText;
      await writeFile(join(bundle, `${name}.fsm.js`), javascript);
      if (importsJavaScript)
        await writeFile(
          linked,
          original.replace(
            "from './workflow.fsm.ts'",
            "from './workflow.fsm.js'",
          ),
        );
      const before = await readFile(linked);
      const result = await invoke();
      expect(result.ok, result.stderr).toBe(!importsJavaScript);
      expect(await readFile(linked)).toEqual(before);
      expect(await readFile(join(bundle, `${name}.fsm.js`), 'utf8')).toBe(
        javascript,
      );
      if (importsJavaScript) {
        expect(result.stderr).toContain(
          'completion cannot verify JavaScript FSM import ./workflow.fsm.js',
        );
        expect(result.stderr).toContain('review and correct');
        await noDerivedFiles();
      } else {
        const loaded = await exec(
          process.execPath,
          [
            '--input-type=module',
            '-e',
            `console.log((await import(${JSON.stringify(join(cwd, `${name}.mjs`))})).default.id);`,
          ],
          { cwd: root, env },
        );
        expect(loaded.stdout.trim()).toBe('workflow');
      }
    },
  );

  it.each(['ordinary', 'stale TypeScript copy', 'type-only checked import'])(
    'requires a value import of the checked TypeScript FSM: %s',
    async (form) => {
      await fixture();
      const fsm = join(bundle, `${name}.fsm.ts`);
      const linked = join(bundle, `${name}.playbook.ts`);
      const original = await readFile(linked, 'utf8');
      const checkedImport =
        "import { workflowMachine } from './workflow.fsm.ts';";
      expect(original).toContain(checkedImport);
      // A divergent machine completion never checks: its script guard never
      // succeeds, so an entry loading it would run unverified machine bytes.
      const checked = await readFile(fsm, 'utf8');
      const stale = checked.replace(
        "scriptSucceeded: ({ event }) => scriptOutputOf(event)?.guard === 'ok'",
        'scriptSucceeded: () => false',
      );
      expect(stale).not.toBe(checked);
      if (form === 'stale TypeScript copy') {
        await writeFile(join(bundle, `${name}.fsm.old.ts`), stale);
        await writeFile(
          linked,
          original.replace(
            checkedImport,
            "import { workflowMachine } from './workflow.fsm.old.ts';",
          ),
        );
      }
      if (form === 'type-only checked import') {
        await writeFile(join(bundle, `${name}.machine.ts`), stale);
        await writeFile(
          linked,
          original.replace(
            checkedImport,
            "import type { workflowMachine as checkedMachine } from './workflow.fsm.ts';\nimport { workflowMachine } from './workflow.machine.ts';",
          ),
        );
      }
      const before = await readFile(linked);
      const result = await invoke();
      expect(await readFile(linked)).toEqual(before);
      if (form === 'ordinary') {
        expect(result.ok, result.stderr).toBe(true);
        await access(join(cwd, `${name}.mjs`));
        return;
      }
      expect(result.ok, result.stderr).toBe(false);
      expect(result.stdout).toBe('');
      expect(result.stderr).toContain(
        'completion found no value import of the checked',
      );
      expect(result.stderr).toContain(`${name}.fsm.ts in linked module`);
      expect(result.stderr).toContain('review and correct');
      await noDerivedFiles();
    },
  );

  it.each([
    'Source',
    'GEARS',
    'TypeScript',
    'composition',
    'validator',
    'import',
    'missing',
    'coverage',
    'schema',
    'continuation',
  ])('refuses %s defects before derived writes', async (fault) => {
    await fixture();
    const text = join(bundle, `${name}.text.md`);
    const gears = join(bundle, `${name}.gears.md`);
    const fsm = join(bundle, `${name}.fsm.ts`);
    const linked = join(bundle, `${name}.playbook.ts`);
    if (fault === 'Source')
      await writeFile(
        text,
        `${await readFile(text, 'utf8')}\n\n\`\`\`markdown\nThis newly authored fragment must survive.\n\`\`\`\n`,
      );
    if (fault === 'GEARS')
      await writeFile(
        gears,
        `${await readFile(gears, 'utf8')}\n\n### EXTRA-1\n\nCaptain shall prompt Coder:\n\n> This item has no compiled state.\n`,
      );
    if (fault === 'TypeScript')
      await writeFile(
        fsm,
        `${await readFile(fsm, 'utf8')}\nexport const bad: string = 42;\n`,
      );
    if (fault === 'composition')
      await writeFile(
        linked,
        (await readFile(linked, 'utf8')).replace(
          'composePlayerPrompt: defaultComposePlayerPrompt',
          'composePlayerPrompt: () => "wrong prompt"',
        ),
      );
    if (fault === 'validator')
      await writeFile(
        linked,
        `${await readFile(linked, 'utf8')}\nexport const validateOptions = "not callable";\n`,
      );
    if (fault === 'import')
      await writeFile(
        linked,
        `${await readFile(linked, 'utf8')}\nimport "./missing.ts";\n`,
      );
    if (fault === 'missing') await rm(fsm);
    if (fault === 'continuation')
      await writeFile(
        fsm,
        (await readFile(fsm, 'utf8')).replaceAll(
          '{ bossReply: context.bossReply }',
          '{ bossReply: undefined }',
        ),
      );
    if (fault === 'coverage')
      await writeFile(
        fsm,
        (await readFile(fsm, 'utf8')).replace(
          "{ guard: 'scriptSucceeded', target: 'implement' }",
          "{ guard: () => false, target: 'implement' }",
        ),
      );
    if (fault === 'schema')
      await writeFile(
        linked,
        (await readFile(linked, 'utf8')).replace(
          'artifactSchema: 3, runtimeAbi: RUNTIME_ABI',
          'artifactSchema: 3, runtimeAbi: 999',
        ),
      );
    const result = await invoke();
    expect(result.ok, result.stderr).toBe(false);
    expect(result.stdout).toBe('');
    expect(result.stderr).not.toBe('');
    await noDerivedFiles();
  });

  it.each([false, true])(
    'refuses a protected mutation before output, including probe error=%s',
    async (throws) => {
      await fixture();
      const linked = join(bundle, `${name}.playbook.ts`);
      const original = await readFile(linked, 'utf8');
      // Every check now has fresh module state. Mutate on the observed property
      // read rather than relying on counters shared by older cached modules;
      // both a completed and a throwing probe must preserve the Source.
      const modified = original.replace(
        'composePlayerPrompt: defaultComposePlayerPrompt,',
        `get composePlayerPrompt() {\n    composerReads++;\n    if (composerReads >= 1) {\n      writeFileSync(new URL('./workflow.text.md', import.meta.url), 'mutated Source');\n      ${throws ? "throw new Error('probe stopped');" : ''}\n    }\n    return defaultComposePlayerPrompt;\n  },`,
      );
      expect(modified).not.toBe(original);
      await writeFile(
        linked,
        `import { writeFileSync } from 'node:fs';\nlet composerReads = 0;\n${modified}`,
      );
      const result = await invoke();
      expect(result.ok, result.stderr).toBe(false);
      expect(result.stderr).toContain('forbidden verification side effect');
      expect(await readFile(join(bundle, 'workflow.text.md'), 'utf8')).not.toBe(
        'mutated Source',
      );
      await noDerivedFiles();
    },
  );

  it('refuses physical entry aliases before writing support', async () => {
    await fixture();
    await symlink(join(bundle, `${name}.text.md`), join(cwd, `${name}.mjs`));
    const result = await invoke();
    expect(result.ok).toBe(false);
    expect(result.stderr).toMatch(/alias|symbolic|regular file/);
    expect(await readdir(bundle)).not.toContain('.slc-verify');
  });

  it('refuses compile flags, other forms, and raw Source without seeding config', async () => {
    await fixture();
    for (const args of [
      ['-o', 'elsewhere.ts'],
      ['--normalize'],
      ['-O'],
      ['--no-optimize'],
      ['--rebuild'],
      ['--link-option', 'a=b'],
    ]) {
      const result = await invoke(args);
      expect(result.ok).toBe(false);
      expect(result.stderr).toContain('--complete requires');
    }
    for (const args of [
      ['other', 'source.md', '--complete'],
      ['playbook.gears2fsm', 'source.md', '--complete'],
      ['playbook.link', 'object.ts', 'runtime.ts', '--complete'],
      ['playbook', 'source.txt', '--complete'],
    ]) {
      await expect(
        exec(process.execPath, [cli, ...args], { cwd, env }),
      ).rejects.toMatchObject({ stdout: '' });
    }
    await noDerivedFiles();
    await expect(
      access(join(root, 'config', 'slc', 'config.yaml')),
    ).rejects.toThrow();
  });

  it('uses a retained callable validator and rejects non-object options', async () => {
    await fixture();
    const linked = join(bundle, `${name}.playbook.ts`);
    await writeFile(
      linked,
      `${await readFile(linked, 'utf8')}\nexport const validateOptions = (value: unknown): PlaybookRuntimeOptions => {\n  if (value === null) throw new Error('null is not an option record');\n  return snapshotOptions(value);\n};\n`,
    );
    const result = await invoke();
    expect(result.ok, result.stderr).toBe(true);
    const loaded = await exec(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `const e = (await import(${JSON.stringify(join(cwd, `${name}.mjs`))})).default; console.log(JSON.stringify(e.validateOptions({cwd:'/tmp'}))); try { e.validateOptions(null); process.exit(2); } catch {}`,
      ],
      { cwd: root, env },
    );
    expect(loaded.stdout.trim()).toBe('{"cwd":"/tmp"}');
  });

  it('reports actual partial writes when flushing the entry fails', async () => {
    await fixture();
    const entry = join(cwd, `${name}.mjs`);
    await writeFile(entry, 'prior entry');
    await chmod(entry, 0o400);
    const result = await invoke();
    expect(result.ok, result.stderr).toBe(false);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('completion output write failed');
    expect(result.stderr.match(/completion already wrote /g)).toHaveLength(
      verifierSupportFiles(bundle).length + 4,
    );
    expect(await readFile(entry, 'utf8')).toBe('prior entry');
    expect(await readdir(join(bundle, '.slc-verify'))).toHaveLength(
      verifierSupportFiles(bundle).length,
    );
  });
});
