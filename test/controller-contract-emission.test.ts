// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';
import {
  mkdir,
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
import { promisify } from 'node:util';

import { describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_CONTROLLER_COMPLETION_CONTRACT,
  type ControllerCompletionContract,
} from '../src/controller-contract-value.js';
import {
  checkFsmCoverage,
  checkGearsFsmArtifact,
  checkGearsFsmConformanceAsync,
  emitFsmCoverageTest,
  emitGearsFsmConformanceTest,
} from '../src/verify.js';
import {
  emitVerifierSupport,
  VERIFIER_SUPPORT_MODULE,
} from '../src/verify-support.js';
import { readCaptainFixtures } from './captain-controller-fixture.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const markedContract = 'sublang.playbook.controller-completion.v1';
const unknownContract =
  'sublang.playbook.controller-completion.v999' as unknown as ControllerCompletionContract;

describe('portable controller completion contract', () => {
  it('captures the marked, unmarked, and default selections in relocated suites', async () => {
    const root = await mkdtemp(join(tmpdir(), 'slc-controller-suites-'));
    try {
      const origin = join(root, 'origin');
      const destination = join(root, 'relocated');
      const config = join(root, 'vitest.config.mjs');
      await Promise.all([
        mkdir(origin),
        symlink(
          join(repo, 'node_modules'),
          join(root, 'node_modules'),
          'junction',
        ),
        writeFile(join(root, 'package.json'), '{"type":"module"}'),
        writeFile(
          config,
          `export default ${JSON.stringify({ cacheDir: join(root, '.vite'), test: { cache: false, maxWorkers: 1, include: ['*.test.ts'] } })};\n`,
        ),
      ]);
      await emitVerifierSupport(origin);
      const captain = import.meta.resolve('@sublang/playbook/captain/playbook');
      const [recorded, gears, fsm] = await Promise.all([
        readCaptainFixtures(),
        readFile(new URL('./captain.gears.md', captain)),
        readFile(new URL('./captain.fsm.ts', captain)),
      ]);
      const installed = { gears, fsm };
      for (const { basename, pair, selection, captured } of [
        {
          basename: 'marked',
          // The recorded Captain has the settlement this contract describes.
          pair: { gears: recorded.gears, fsm: recorded.reconciled },
          selection: { controllerCompletionContract: markedContract },
          captured: markedContract,
        },
        {
          basename: 'unmarked',
          pair: installed,
          selection: { controllerCompletionContract: null },
          captured: null,
        },
        {
          basename: 'default',
          pair: installed,
          selection: {},
          captured: DEFAULT_CONTROLLER_COMPLETION_CONTRACT,
        },
      ] as const) {
        await Promise.all([
          writeFile(join(origin, `${basename}.gears.md`), pair.gears),
          writeFile(join(origin, `${basename}.fsm.ts`), pair.fsm),
        ]);
        const options = {
          artifactDir: origin,
          basename,
          verifyModule: VERIFIER_SUPPORT_MODULE,
          ...selection,
        };
        const [coverage, conformance] = await Promise.all([
          emitFsmCoverageTest(options),
          emitGearsFsmConformanceTest(options),
        ]);
        expect(coverage.diagnostics).toEqual([]);
        expect(await readFile(coverage.path, 'utf8')).toContain(
          `controllerCompletionContract: ${JSON.stringify(captured)},`,
        );
        expect(await readFile(conformance, 'utf8')).toContain(
          `const controllerCompletionContract = ${JSON.stringify(captured)};`,
        );
      }

      await rename(origin, destination);
      const { stdout } = await promisify(execFile)(
        process.execPath,
        [
          join(repo, 'node_modules/vitest/vitest.mjs'),
          'run',
          '--root',
          destination,
          '--config',
          config,
        ],
        { cwd: destination, timeout: 15_000 },
      );
      expect(stdout).toContain('9 passed');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects an unsupported selection before looking at the machine or emitting a test', async () => {
    const artifactAccess = vi.fn(() => {
      throw new Error('unexpected machine access');
    });
    const fsmModule = new Proxy(
      {},
      { get: artifactAccess, ownKeys: artifactAccess },
    );
    const options = { controllerCompletionContract: unknownContract };
    for (const result of [
      checkFsmCoverage(fsmModule, options),
      checkGearsFsmArtifact('', fsmModule, options),
      checkGearsFsmConformanceAsync('', fsmModule, options),
    ]) {
      await expect(result).rejects.toThrow(/controller.*contract.*v999/i);
    }
    expect(artifactAccess).not.toHaveBeenCalled();

    const write = vi.fn();
    const emissionOptions = {
      ...options,
      artifactDir: tmpdir(),
      basename: 'unavailable-controller',
      write,
    };
    await expect(emitFsmCoverageTest(emissionOptions)).rejects.toThrow(
      /controller.*contract.*v999/i,
    );
    await expect(emitGearsFsmConformanceTest(emissionOptions)).rejects.toThrow(
      /controller.*contract.*v999/i,
    );
    expect(write).not.toHaveBeenCalled();
  });
});
