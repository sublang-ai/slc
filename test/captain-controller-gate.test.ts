// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';
import {
  cp,
  mkdtemp,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify, stripVTControlCharacters } from 'node:util';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  checkGearsFsmArtifact,
  emitFsmCoverageTest,
  loadFsmModule,
} from '@sublang/slc/verify';

import {
  controllerContractEvidencePath,
  resolveArtifactControllerContract,
} from '../src/controller-contract-evidence.js';
import { CONTROLLER_COMPLETION_V1 } from '../src/controller-contract-value.js';
import { hashBytes } from '../src/hash.js';
import { reservedSlcPipelineDir } from '../src/resolver.js';
import { runSlc } from '../src/runner.js';
import {
  emitVerifierSupport,
  VERIFIER_SUPPORT_MODULE,
} from '../src/verify-support.js';
import { readCaptainFixtures } from './captain-controller-fixture.js';

const repository = fileURLToPath(new URL('../', import.meta.url));
const lockedDefinitions = reservedSlcPipelineDir();
const invoke = promisify(execFile);
const declaration = `## Controller completion contract\n\n${CONTROLLER_COMPLETION_V1}`;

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
  let root: string;
  let fixtures: Awaited<ReturnType<typeof readCaptainFixtures>>;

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

  async function definitionsWith(addition: string) {
    const definitions = join(root, 'definitions', 'playbook');
    await cp(lockedDefinitions, definitions, { recursive: true });
    if (addition)
      await Promise.all(
        ['gears2fsm.md', 'link.md'].map(async (name) => {
          const path = join(definitions, name);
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
          return { status: 'ok' };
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
    );
    expect(JSON.parse(stdout)).toMatchObject({
      status: 'verified',
      findings: [],
    });
  }, 60_000);

  it('rejects the fresh witness before controller replay under the marked pair', async () => {
    const definitions = await definitionsWith(declaration);
    const { result, target } = await produce(fixtures.fresh, definitions);
    expect(result.ok).toBe(false);
    expect(result.diagnostics.join('\n')).toContain(startupOverrideFinding);
    const fsm = await loadFsmModule(target);
    const controllerCompletionContract =
      await resolveArtifactControllerContract(
        target,
        fixtures.fresh,
        definitions,
      );
    expect(controllerCompletionContract).toBe(CONTROLLER_COMPLETION_V1);
    for (const schema of [{}, { artifactSchema: 3 }] as const) {
      const findings = await checkGearsFsmArtifact(
        fixtures.gears.toString(),
        fsm,
        {
          ...schema,
          controllerCompletionContract,
          sourceText: fixtures.fresh.toString(),
        },
      );
      expect(findings).toEqual([startupOverrideFinding]);
    }
  });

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

  it('reproduces all twelve recorded findings through the real unmarked emitter and its generated suite', async () => {
    const definitions = await definitionsWith('');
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
    const { result } = await produce(fixtures.reconciled, definitions);
    expect(result.ok).toBe(false);
    for (const finding of legacyFindings)
      expect(result.diagnostics.join('\n')).toContain(finding);
  }, 60_000);
});
