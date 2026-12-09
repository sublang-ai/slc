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
import { promisify, stripVTControlCharacters } from 'node:util';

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

const legacyFindings = [
  'state deciding: result "respond" has no reachable accepting transition',
  'state deciding: controller result "resume" reached neither the session hub nor a shutdown final',
  'state deciding: result "start" has no reachable accepting transition',
  'state deciding: result "switch" has no reachable accepting transition',
  'state deciding: controller result "dismiss" reached neither the session hub nor a shutdown final',
  'state deciding: controller result "deliver" reached neither the session hub nor a shutdown final',
  'state deciding: controller result "runtime" reached neither the session hub nor a shutdown final',
  'state deciding: controller result "recover" reached neither the session hub nor a shutdown final',
  'state deciding: onDone arm 0 (target hub) remains unverified after bounded probing',
  'state deciding: onDone arm 3 (target reporting) remains unverified after bounded probing',
  'state deciding: onDone arm 4 (target reporting) remains unverified after bounded probing',
  'state reporting: controller result "done" did not reach its declared direct action target hub',
];

const startupOverrideFinding =
  'artifact: invalid public coverageWitnesses: startup options must not override compiler-owned host authority or private runtime state';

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
    const options = ['--definitions', definitions];
    const refusal = await standalone(target, options);
    expect(refusal).toMatchObject({
      code: 1,
      report: {
        status: 'failed',
        category: 'environment',
        findings: [
          expect.stringContaining(
            'environment: unsupported controller completion contract',
          ),
        ],
      },
    });
    expect(await standalone(target, [runtime, ...options])).toEqual(refusal);
    expect(await standalone(target, options, markedCompiler)).toEqual(refusal);
    expect(
      await standalone(target, [runtime, ...options], markedCompiler),
    ).toEqual(refusal);
    const [finding] = refusal.report.findings;
    expect(finding).toMatch(/compatible (?:.+ )?definition pair and checker/);
    expect(finding).not.toContain(startupOverrideFinding);
    return finding as string;
  }

  it('enforces the CLI definition modes and their usage rules (cli-55)', async () => {
    const definitions = await definitionsWith(declaration);
    const { source, target } = await stageStandalone(fixtures.reconciled);
    const receipt = controllerContractEvidencePath(target);
    const evidence = serializeControllerContractEvidence(
      fixtures.reconciled,
      null,
    );
    await mkdir(join(root, '.slc-verify'));
    await writeFile(receipt, evidence);

    expect(
      await standalone(target, ['--producer-definitions', definitions]),
    ).toMatchObject({
      code: 0,
      report: { status: 'verified', findings: [] },
    });
    expect(await readFile(receipt, 'utf8')).toBe(evidence);
    expect(
      await standalone(target, ['--definitions', definitions]),
    ).toMatchObject({
      code: 1,
      report: {
        category: 'environment',
        findings: [expect.stringContaining('conflicting with')],
      },
    });
    expect(await readFile(receipt, 'utf8')).toBe(evidence);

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
        code: 1,
        stdout: '',
        stderr: expect.stringContaining(
          'usage: slc check fsm accepts either --definitions <directory> or --producer-definitions <directory>',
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

  it('rejects the fresh witness before controller replay under the marked pair', async () => {
    const definitions = await definitionsWith(declaration);
    const { result, target } = await produce(fixtures.fresh, definitions);
    expect(result.ok).toBe(false);
    expect(result.diagnostics.join('\n')).toContain(startupOverrideFinding);
    for (const schema of [[], [runtime]]) {
      expect(
        await standalone(target, [...schema, '--definitions', definitions]),
      ).toMatchObject({
        code: 1,
        report: { status: 'failed', findings: [startupOverrideFinding] },
      });
    }
  }, 60_000);

  it('uses the unmarked and marked checker defaults on the same FSM without provenance', async () => {
    const { target } = await stageStandalone(fixtures.reconciled);
    expect(await standalone(target)).toMatchObject({
      code: 1,
      report: { status: 'failed', findings: legacyFindings },
    });
    expect(await standalone(target, [], markedCompiler)).toMatchObject({
      code: 0,
      report: { status: 'verified', findings: [] },
    });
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
    'refuses $name before checking the fresh controller witness',
    async ({ additions, problems }) => {
      const [producerAddition, linkerAddition] = additions;
      const definitions = await definitionsWith(
        producerAddition,
        linkerAddition,
      );
      const { source, target } = await stageStandalone(fixtures.fresh);
      // The fresh fixture fails witness validation under a compatible pair.
      // These cases must stop before the checker gets to that witness.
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
      expect(result.diagnostics.join('\n')).not.toContain(
        startupOverrideFinding,
      );
    },
    60_000,
  );

  it('refuses recorded evidence conflicting with the target definitions before checking the fresh witness', async () => {
    const definitions = await definitionsWith(declaration);
    const { target } = await stageStandalone(fixtures.fresh);
    const receipt = controllerContractEvidencePath(target);
    await mkdir(dirname(receipt), { recursive: true });
    await writeFile(
      receipt,
      serializeControllerContractEvidence(fixtures.fresh, null),
    );
    const finding = await expectStandaloneRefusal(target, definitions);
    const producer = join(definitions, 'gears2fsm.md');
    const linker = join(definitions, 'link.md');
    expect(finding).toContain(
      `${receipt} declares unmarked, conflicting with ${producer} and ${linker} (both "${CONTROLLER_COMPLETION_V1}")`,
    );
  }, 60_000);

  async function replayEmission(artifactDir: string, expected: string[]) {
    const relocated = join(root, 'relocated');
    const config = join(root, 'vitest.config.mjs');
    const report = join(root, 'emitted-results.json');
    await rename(artifactDir, relocated);
    await writeFile(
      config,
      `export default ${JSON.stringify({ cacheDir: join(root, '.vite'), test: { maxWorkers: 1, include: ['*.test.ts'] } })};\n`,
    );
    const result = await invoke(
      process.execPath,
      [
        join(repository, 'node_modules/vitest/vitest.mjs'),
        'run',
        '--root',
        relocated,
        '--config',
        config,
        '--reporter=verbose',
        '--reporter=json',
        `--outputFile=${report}`,
      ],
      { cwd: relocated, timeout: 60_000 },
    ).then(
      () => ({ code: 0, stderr: '' }),
      (error: { code: unknown; stderr: string }) => {
        if (error.code !== 1) throw error;
        return { code: 1, stderr: error.stderr };
      },
    );
    expect(result.code, result.stderr).toBe(expected.length ? 1 : 0);
    // Vitest's JSON summary gives the result counts. Its diff prints the
    // serialized assertion values, which the JSON report omits.
    const findings = [
      ...stripVTControlCharacters(result.stderr).matchAll(
        /^\+ {3}("(?:[^"\\]|\\.)*"),\r?$/gm,
      ),
    ].map(([, finding]) => JSON.parse(finding));
    expect(findings).toEqual(expected);
    return JSON.parse(await readFile(report, 'utf8'));
  }

  it('accepts inferred and explicit schema 3 and runs both emitted suites after relocation', async () => {
    const definitions = await definitionsWith(declaration);
    const artifactDir = join(root, 'origin');
    await emitVerifierSupport(artifactDir);
    for (const [basename, schema] of [
      ['inferred', {}],
      ['explicit', { artifactSchema: 3 }],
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
      expect(emission.diagnostics).toEqual([]);
    }
    await rm(definitions, { recursive: true, force: true });
    const report = await replayEmission(artifactDir, []);
    expect(report).toMatchObject({ numPassedTests: 2, numFailedTests: 0 });
  }, 120_000);

  it('requires the witnessed public close at the producer gate and in relocated emitted coverage', async () => {
    const definitions = await definitionsWith(declaration);
    const witness = {
      schema: 'sublang.slc.coverage-witnesses.v1',
      entries: [
        {
          events: [
            {
              type: 'PARSED_ACTION',
              bossText: 'Close delivered',
              decision: { action: 'runtime', actionId: 'close-delivered' },
            },
          ],
        },
      ],
    };
    const witnessed = `${fixtures.reconciled}\nexport const coverageWitnesses = ${JSON.stringify(witness)};\n`;
    const { result, target } = await produce(
      Buffer.from(witnessed),
      definitions,
    );
    expect(result.ok, result.diagnostics.join('\n')).toBe(true);
    expect(
      await standalone(target, ['--definitions', definitions]),
    ).toMatchObject({
      code: 0,
      report: { status: 'verified', findings: [] },
    });

    const ignoredEntry =
      "  PARSED_ACTION: { guard: 'parsedAction', target: 'deciding', actions: 'receiveTurn' },";
    expect(witnessed.split(ignoredEntry)).toHaveLength(2);
    const artifactDir = join(root, 'origin');
    await emitVerifierSupport(artifactDir);
    const findings: string[] = [];
    for (const [basename, source] of [
      ['witnessed', witnessed],
      ['ignored-event', witnessed.replace(ignoredEntry, '')],
    ]) {
      await writeFile(join(artifactDir, `${basename}.fsm.ts`), source);
      const emission = await emitFsmCoverageTest({
        artifactDir,
        basename,
        verifyModule: VERIFIER_SUPPORT_MODULE,
        controllerCompletionContract: CONTROLLER_COMPLETION_V1,
      });
      if (basename === 'witnessed') expect(emission.diagnostics).toEqual([]);
      else {
        expect(emission.diagnostics).toHaveLength(3);
        expect(emission.diagnostics).toEqual(
          expect.arrayContaining(
            ['ok', 'rejected', 'failed'].map((status) =>
              expect.stringMatching(
                new RegExp(
                  `^fsm coverage: .*witness.*"runtime".*\\b${status}\\b.*PARSED_ACTION`,
                  'i',
                ),
              ),
            ),
          ),
        );
        findings.push(
          ...emission.diagnostics.map((message) =>
            message.replace(/^fsm coverage: /, ''),
          ),
        );
      }
    }
    await rm(definitions, { recursive: true, force: true });
    const report = await replayEmission(artifactDir, findings);
    expect(report).toMatchObject({ numPassedTests: 1, numFailedTests: 1 });
  }, 120_000);

  it('reproduces all twelve recorded findings through the real unmarked emitter and its generated suite', async () => {
    const definitions = await definitionsWith('');
    const producer = await produce(fixtures.reconciled, definitions);
    expect(producer.result.ok).toBe(false);
    for (const finding of legacyFindings)
      expect(producer.result.diagnostics.join('\n')).toContain(finding);
    const defaultCheck = await standalone(producer.target);
    expect(defaultCheck).toEqual(
      await standalone(producer.target, ['--definitions', definitions]),
    );
    expect(defaultCheck).toMatchObject({
      code: 1,
      report: { status: 'failed', findings: legacyFindings },
    });
    const artifactDir = join(root, 'origin');
    await emitVerifierSupport(artifactDir);
    const target = join(artifactDir, 'captain.fsm.ts');
    await writeFile(target, fixtures.reconciled);
    const controllerCompletionContract =
      await resolveArtifactControllerContract(
        target,
        fixtures.reconciled,
        definitions,
      );
    expect(controllerCompletionContract).toBeNull();
    const emission = await emitFsmCoverageTest({
      artifactDir,
      basename: 'captain',
      verifyModule: VERIFIER_SUPPORT_MODULE,
      controllerCompletionContract,
    });
    expect(emission.diagnostics).toEqual(
      legacyFindings.map((finding) => `fsm coverage: ${finding}`),
    );
    const report = await replayEmission(artifactDir, legacyFindings);
    expect(report).toMatchObject({ numPassedTests: 0, numFailedTests: 1 });
  }, 120_000);

  it('keeps the recorded producer findings when the definitions quote the declaration', async () => {
    const definitions = await definitionsWith(
      `\`\`\`md\n${declaration}\n\`\`\``,
    );
    const { result, target } = await produce(fixtures.reconciled, definitions);
    expect(result.ok).toBe(false);
    for (const finding of legacyFindings)
      expect(result.diagnostics.join('\n')).toContain(finding);
    expect(
      await standalone(target, ['--definitions', definitions]),
    ).toMatchObject({
      code: 1,
      report: { status: 'failed', findings: legacyFindings },
    });
  }, 60_000);
});
