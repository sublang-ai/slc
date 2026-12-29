// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  checkGearsFsmArtifact,
  emitFsmCoverageTest,
  loadFsmModule,
} from '@sublang/slc/verify';

import {
  controllerContractEvidencePath,
  resolveArtifactControllerContract,
  serializeControllerContractEvidence,
} from '../src/controller-contract-evidence.js';
import { CONTROLLER_COMPLETION_V1 } from '../src/controller-contract-value.js';
import { hashBytes } from '../src/hash.js';
import {
  defaultPlaybookLinkTarget,
  reservedSlcPipelineDir,
} from '../src/resolver.js';
import { runSlc } from '../src/runner.js';
import {
  emitVerifierSupport,
  VERIFIER_SUPPORT_MODULE,
} from '../src/verify-support.js';
import {
  readCaptainFixtures,
  stageMarkedControllerCompiler,
} from './captain-controller-fixture.js';

const repository = fileURLToPath(new URL('../', import.meta.url));
const lockedDefinitions = reservedSlcPipelineDir();
const runtime = defaultPlaybookLinkTarget();
const invoke = promisify(execFile);
const heading = '## Controller completion contract';
const declaration = `${heading}\n\n${CONTROLLER_COMPLETION_V1}`;
const unknownIdentifier = 'sublang.playbook.controller-completion.v999';
const unknownDeclaration = `${heading}\n\n${unknownIdentifier}`;

describe('recorded Captain coverage (verification-87)', () => {
  let compilerRoot: string;
  let markedCompiler: string;
  let root: string;
  let fixtures: Awaited<ReturnType<typeof readCaptainFixtures>>;

  beforeAll(async () => {
    compilerRoot = await mkdtemp(join(tmpdir(), 'slc-marked-captain-checker-'));
    ({ compiler: markedCompiler } =
      await stageMarkedControllerCompiler(compilerRoot));
  });

  afterAll(async () => {
    if (compilerRoot) await rm(compilerRoot, { recursive: true, force: true });
  });

  beforeEach(async () => {
    fixtures = await readCaptainFixtures();
    root = await mkdtemp(join(tmpdir(), 'slc-recorded-captain-'));
    await Promise.all([
      symlink(
        join(repository, 'node_modules'),
        join(root, 'node_modules'),
        'junction',
      ),
      writeFile(join(root, 'package.json'), '{"type":"module"}'),
    ]);
  });

  afterEach(async () => {
    if (root) await rm(root, { recursive: true, force: true });
  });

  async function definitionsWith(
    producerAddition: string | null,
    linkerAddition = producerAddition,
  ) {
    const definitions = join(root, 'definitions', 'playbook');
    await cp(lockedDefinitions, definitions, { recursive: true });
    await Promise.all(
      (
        [
          ['gears2fsm.md', producerAddition],
          ['link.md', linkerAddition],
        ] as const
      ).map(async ([name, addition]) => {
        const path = join(definitions, name);
        if (addition === null) await rm(path);
        else if (addition)
          await writeFile(
            path,
            `${await readFile(path, 'utf8')}\n\n${addition}\n`,
          );
      }),
    );
    return definitions;
  }

  async function produce(fsm: Buffer, definitions: string) {
    const source = join(root, 'captain.gears.md');
    await writeFile(source, fixtures.gears);
    let target: string | undefined;
    const result = await runSlc(['playbook.gears2fsm', source], {
      cwd: root,
      resolver: () => [definitions],
      executor: {
        async run(request) {
          if (request.kind !== 'compile')
            throw new Error('Unexpected link request');
          expect(request.definitionPath).toBe(
            join(definitions, 'gears2fsm.md'),
          );
          target = request.target;
          await writeFile(target, fsm);
          return { status: 'ok', diagnostics: [] };
        },
      },
    });
    if (!target)
      throw new Error(
        `The producer did not write a target: ${result.diagnostics.join('\n')}`,
      );
    expect(hashBytes(await readFile(target)), target).toBe(hashBytes(fsm));
    return { result, target };
  }

  async function stageStandalone(fsm: Buffer) {
    const source = join(root, 'captain.gears.md');
    const target = join(root, 'standalone.fsm.ts');
    await Promise.all([
      writeFile(source, fixtures.gears),
      writeFile(target, fsm),
    ]);
    return { source, target };
  }

  async function standalone(
    target: string,
    args: string[] = [],
    compiler = repository,
  ) {
    const { code, stdout } = await invoke(
      process.execPath,
      [
        join(compiler, 'dist', 'cli.js'),
        'check',
        'fsm',
        join(root, 'captain.gears.md'),
        target,
        ...args,
      ],
      {
        cwd: root,
        env: { ...process.env, XDG_CONFIG_HOME: join(root, 'config') },
        timeout: 30_000,
      },
    ).then(
      ({ stdout }) => ({ code: 0, stdout }),
      (error: { code: unknown; stdout: string }) => {
        if (error.code !== 1) throw error;
        return { code: 1, stdout: error.stdout };
      },
    );
    return { code, report: JSON.parse(stdout) };
  }

  async function expectStandaloneRefusal(target: string, definitions: string) {
    const { stdout } = await invoke(
      process.execPath,
      [
        join(repository, 'dist', 'cli.js'),
        'check',
        'fsm',
        join(root, 'captain.gears.md'),
        target,
        '--definitions',
        definitions,
      ],
      { cwd: root, timeout: 30_000 },
    ).then(
      () => {
        throw new Error('accepted invalid controller definitions');
      },
      (error) => {
        expect(error.code).toBe(2);
        return error;
      },
    );
    expect(stdout).toMatch(
      /^.*unsupported controller completion contract.*compatible (?:.+ )?definition pair and checker\.\n?$/,
    );
    return stdout.trimEnd() as string;
  }

  it('uses either selected pair without creating or changing a receipt (cli-55)', async () => {
    const definitions = await definitionsWith(declaration);
    const { target } = await stageStandalone(fixtures.reconciled);
    const receipt = controllerContractEvidencePath(target);
    const evidence = serializeControllerContractEvidence(
      fixtures.reconciled,
      null,
    );
    for (const stale of [false, true]) {
      if (stale) {
        await mkdir(dirname(receipt), { recursive: true });
        await writeFile(receipt, evidence);
      }
      for (const option of ['--definitions', '--producer-definitions']) {
        expect(await standalone(target, [option, definitions])).toMatchObject({
          code: 0,
          report: {
            status: 'verified',
            findings: [],
            information: expect.arrayContaining([
              expect.stringMatching(
                /state deciding:.*result "runtime".*settlement rejected.*unproved/i,
              ),
            ]),
          },
        });
        if (stale) expect(await readFile(receipt, 'utf8')).toBe(evidence);
        else
          await expect(readFile(receipt)).rejects.toMatchObject({
            code: 'ENOENT',
          });
      }
    }
  }, 90_000);

  it('explains both definition spellings on usage errors (cli-55)', async () => {
    const definitions = lockedDefinitions;
    const { source, target } = await stageStandalone(fixtures.reconciled);
    const fsm = ['fsm', source, target];
    const link = ['link', join(root, 'captain.playbook.ts'), target];
    for (const args of [
      [
        ...fsm,
        '--definitions',
        definitions,
        '--producer-definitions',
        definitions,
      ],
      [...fsm, '--definitions'],
      [...fsm, '--producer-definitions'],
      [...link, '--definitions', definitions],
      [...link, '--producer-definitions', definitions],
    ]) {
      await expect(
        invoke(
          process.execPath,
          [join(repository, 'dist', 'cli.js'), 'check', ...args],
          { cwd: root, timeout: 30_000 },
        ),
        args.join(' '),
      ).rejects.toMatchObject({
        code: 2,
        stdout: expect.stringMatching(
          /^usage: .*--definitions .*--producer-definitions .*\n?$/i,
        ),
      });
    }
  });

  it('accepts the recorded reconciled FSM at the marked producer gate and standalone check', async () => {
    const definitions = await definitionsWith(declaration);
    const { result, target } = await produce(fixtures.reconciled, definitions);
    expect(result.ok, result.diagnostics.join('\n')).toBe(true);
    const receipt = controllerContractEvidencePath(target);
    expect(result.outputs).toContain(receipt);
    expect(JSON.parse(await readFile(receipt, 'utf8'))).toEqual({
      schema: 'sublang.slc.controller-contract.v1',
      fsmSha256: hashBytes(fixtures.reconciled),
      controllerCompletionContract: CONTROLLER_COMPLETION_V1,
    });
    for (const schema of [[], [runtime]]) {
      expect(
        await standalone(target, [...schema, '--definitions', definitions]),
      ).toMatchObject({
        code: 0,
        report: { status: 'verified', findings: [] },
      });
    }
  }, 60_000);

  it('uses the unmarked and marked checker defaults on the same FSM without provenance', async () => {
    const { target } = await stageStandalone(fixtures.reconciled);
    const unmarked = await standalone(target);
    const marked = await standalone(target, [], markedCompiler);
    for (const check of [unmarked, marked]) {
      expect(check).toMatchObject({
        code: 0,
        report: { status: 'verified', findings: [] },
      });
      expect(check.report.information).toContainEqual(
        expect.stringMatching(/state deciding:.*unproved/i),
      );
    }
    const markedCase = expect.stringMatching(
      /state deciding:.*result "runtime".*settlement rejected.*unproved/i,
    );
    expect(marked.report.information).toContainEqual(markedCase);
    expect(unmarked.report.information).not.toContainEqual(markedCase);
  }, 60_000);

  it.each([
    {
      name: 'identifier on the producer alone',
      additions: [declaration, ''],
      problems: [JSON.stringify(CONTROLLER_COMPLETION_V1), 'unmarked'],
    },
    {
      name: 'identifier on the linker alone',
      additions: ['', declaration],
      problems: ['unmarked', JSON.stringify(CONTROLLER_COMPLETION_V1)],
    },
    {
      name: 'different identifiers',
      additions: [declaration, unknownDeclaration],
      problems: [
        JSON.stringify(CONTROLLER_COMPLETION_V1),
        JSON.stringify(unknownIdentifier),
      ],
    },
    {
      name: 'matching unknown identifiers',
      additions: [unknownDeclaration, unknownDeclaration],
      problems: [
        JSON.stringify(unknownIdentifier),
        JSON.stringify(unknownIdentifier),
      ],
    },
    {
      name: 'duplicate section',
      additions: [`${declaration}\n\n${declaration}`, declaration],
      problems: [
        'duplicate contract section',
        JSON.stringify(CONTROLLER_COMPLETION_V1),
      ],
    },
    {
      name: 'empty section',
      additions: [declaration, heading],
      problems: [
        JSON.stringify(CONTROLLER_COMPLETION_V1),
        'contract section must contain one bare identifier',
      ],
    },
    {
      name: 'unreadable selected linker',
      additions: [declaration, null],
      problems: [JSON.stringify(CONTROLLER_COMPLETION_V1), 'unreadable'],
    },
  ] as const)(
    'refuses $name before checking the controller',
    async ({ additions, problems }) => {
      const [producerAddition, linkerAddition] = additions;
      const definitions = await definitionsWith(
        producerAddition,
        linkerAddition,
      );
      const { source, target } = await stageStandalone(fixtures.reconciled);
      const finding = await expectStandaloneRefusal(target, definitions);
      expect(finding).toContain(
        `${join(definitions, 'gears2fsm.md')}: ${problems[0]}`,
      );
      expect(finding).toContain(
        `${join(definitions, 'link.md')}: ${problems[1]}`,
      );

      const run = vi.fn();
      const result = await runSlc(['playbook.gears2fsm', source], {
        cwd: root,
        resolver: () => [definitions],
        executor: { run },
      });
      expect(run).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        ok: false,
        cause: { category: 'environment', source: 'compiler-diagnostic' },
      });
      expect(result.diagnostics.join('\n')).toContain(finding);
    },
    60_000,
  );

  it('keeps unproved obligations beside a contradictory local guard (cli-55)', async () => {
    const mixed = fixtures.reconciled
      .toString()
      .replace('onDone: [', "onDone: [{ guard: () => false, target: 'hub' },");
    const { target } = await stageStandalone(Buffer.from(mixed));
    expect(await standalone(target)).toMatchObject({
      code: 1,
      report: {
        status: 'failed',
        findings: expect.arrayContaining([
          expect.stringMatching(/state deciding:.*guard cannot accept/i),
        ]),
        information: expect.arrayContaining([
          expect.stringMatching(/state deciding:.*unproved/i),
        ]),
      },
    });
  }, 30_000);

  async function runRelocatedEmission(artifactDir: string) {
    const relocated = join(root, 'relocated');
    const config = join(root, 'vitest.config.mjs');
    const report = join(root, 'emitted-results.json');
    await rename(artifactDir, relocated);
    await writeFile(
      config,
      `export default ${JSON.stringify({ cacheDir: join(root, '.vite'), test: { maxWorkers: 1, include: ['*.test.ts'] } })};\n`,
    );
    const { stdout, stderr } = await invoke(
      process.execPath,
      [
        join(repository, 'node_modules/vitest/vitest.mjs'),
        'run',
        '--root',
        relocated,
        '--config',
        config,
        '--reporter=verbose',
        '--disableConsoleIntercept',
        '--reporter=json',
        `--outputFile=${report}`,
      ],
      { cwd: relocated, timeout: 15_000 },
    );
    expect(stdout + stderr).toMatch(
      /"disposition":"informational","finding":"state deciding:.*unproved/i,
    );
    return JSON.parse(await readFile(report, 'utf8'));
  }

  it('accepts inferred and explicit schema 4 and runs both emitted suites after relocation', async () => {
    const definitions = await definitionsWith(declaration);
    const artifactDir = join(root, 'origin');
    await emitVerifierSupport(artifactDir);
    for (const [basename, schema] of [
      ['inferred', {}],
      ['explicit', { artifactSchema: 4 }],
    ] as const) {
      const target = join(artifactDir, `${basename}.fsm.ts`);
      await writeFile(target, fixtures.reconciled);
      const controllerCompletionContract =
        await resolveArtifactControllerContract(
          target,
          fixtures.reconciled,
          definitions,
        );
      expect(controllerCompletionContract).toBe(CONTROLLER_COMPLETION_V1);
      const fsm = await loadFsmModule(target);
      expect(
        await checkGearsFsmArtifact(fixtures.gears.toString(), fsm, {
          ...schema,
          controllerCompletionContract,
          sourceText: fixtures.reconciled.toString(),
        }),
      ).toEqual([]);
      const emission = await emitFsmCoverageTest({
        ...schema,
        artifactDir,
        basename,
        verifyModule: VERIFIER_SUPPORT_MODULE,
        controllerCompletionContract,
      });
      const suite = await readFile(emission.path, 'utf8');
      expect(suite).toContain(JSON.stringify(CONTROLLER_COMPLETION_V1));
    }
    await rm(definitions, { recursive: true, force: true });
    const report = await runRelocatedEmission(artifactDir);
    expect(report).toMatchObject({ numPassedTests: 2, numFailedTests: 0 });
  }, 120_000);

  it.each(['', `\`\`\`md\n${declaration}\n\`\`\``])(
    'selects the unmarked contract when the definition addition is %j',
    async (addition) => {
      const definitions = await definitionsWith(addition);
      const { result, target } = await produce(
        fixtures.reconciled,
        definitions,
      );
      expect(result.ok, result.diagnostics.join('\n')).toBe(true);
      const receipt = JSON.parse(
        await readFile(controllerContractEvidencePath(target), 'utf8'),
      );
      expect(receipt.controllerCompletionContract).toBeNull();
      const explicit = await standalone(target, ['--definitions', definitions]);
      expect(explicit).toEqual(await standalone(target));
      expect(explicit).toMatchObject({
        code: 0,
        report: { status: 'verified', findings: [] },
      });
      expect(explicit.report.information).toContainEqual(
        expect.stringMatching(/state deciding:.*unproved/i),
      );
    },
    30_000,
  );
});
