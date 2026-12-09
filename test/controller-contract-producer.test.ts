// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';
import {
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { afterAll, beforeAll, expect, it } from 'vitest';

import { controllerContractEvidencePath } from '../src/controller-contract-evidence.js';
import { CONTROLLER_COMPLETION_V1 } from '../src/controller-contract-value.js';
import { hashBytes } from '../src/hash.js';
import { reservedSlcPipelineDir } from '../src/resolver.js';
import { readCaptainFixtures } from './captain-controller-fixture.js';

const repository = fileURLToPath(new URL('../', import.meta.url));
const lockedDefinitions = reservedSlcPipelineDir();
const lockedPeer = dirname(lockedDefinitions);
const invoke = promisify(execFile);
const definitionNames = ['gears2fsm.md', 'link.md'];
const verified = { code: 0, report: { status: 'verified', findings: [] } };

// Run the real compiler with a deterministic executor, using the dependencies
// resolved by that copy of the built compiler. Execute its advertised check
// before the performing call returns and before the compiler writes a receipt.
const producerHarness = String.raw`import { execFile } from 'node:child_process';
import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const [compiler, source, fixture, searchRoot] = process.argv.slice(2);
const built = (name) => pathToFileURL(join(compiler, 'dist', name + '.js'));
const { runSlc } = await import(built('runner'));
const { createPipelineResolver, withReservedPipelines } = await import(built('resolver'));
const invoke = promisify(execFile);
let producerDefinition, advertised, standalone;
const run = await runSlc(['playbook.gears2fsm', source], {
  cwd: process.cwd(),
  resolver: withReservedPipelines(createPipelineResolver(searchRoot ? [searchRoot] : [])),
  executor: {
    async run(request) {
      if (request.kind !== 'compile') throw new Error('expected a compile call');
      producerDefinition = request.definitionPath;
      advertised = request.outputContract;
      const command = advertised.split('\n')[1];
      await copyFile(fixture, request.target);
      const windows = process.platform === 'win32';
      const { stdout } = await invoke(windows ? 'powershell.exe' : '/bin/sh',
        windows ? ['-NoProfile', '-NonInteractive', '-Command', command] : ['-c', command],
        { timeout: 30_000 }).catch((error) => {
          throw new Error(error.stdout || error.message);
        });
      standalone = JSON.parse(stdout);
      return { status: 'ok', diagnostics: [] };
    },
  },
});
process.stdout.write(JSON.stringify({ run, producerDefinition, advertised, standalone }));
`;

let root: string;
let markedCompiler: string;
let markedPeer: string;
let checkout: string;
let harness: string;
let recordedFsm: string;
let captain: Awaited<ReturnType<typeof readCaptainFixtures>>;

async function markDefinitions(definitions: string, note: string) {
  await Promise.all(
    definitionNames.map(async (name) => {
      const path = join(definitions, name);
      const original = await readFile(path, 'utf8');
      await writeFile(
        path,
        `${original}\n## Controller completion contract\n\n${CONTROLLER_COMPLETION_V1}\n\n## Fixture provenance\n\n${note}\n`,
      );
    }),
  );
}

beforeAll(async () => {
  captain = await readCaptainFixtures();
  root = await mkdtemp(join(tmpdir(), 'slc-controller-producer-'));
  markedCompiler = join(root, 'compiler');
  markedPeer = join(markedCompiler, 'node_modules', '@sublang', 'playbook');
  checkout = join(root, 'checkout', 'playbook');
  harness = join(root, 'produce.mjs');
  recordedFsm = join(root, 'reconciled.fsm.ts');
  const manifestPath = join(repository, 'package.json');
  const dependencyNames = new Set(
    (
      await Promise.all(
        [manifestPath, join(lockedPeer, 'package.json')].map(async (path) =>
          JSON.parse(await readFile(path, 'utf8')),
        ),
      )
    ).flatMap(({ dependencies }) => Object.keys(dependencies)),
  );
  await mkdir(dirname(markedPeer), { recursive: true });
  await Promise.all([
    copyFile(manifestPath, join(markedCompiler, 'package.json')),
    cp(join(repository, 'dist'), join(markedCompiler, 'dist'), {
      recursive: true,
    }),
    cp(lockedPeer, markedPeer, { recursive: true }),
    cp(lockedDefinitions, checkout, { recursive: true }),
    writeFile(harness, producerHarness),
    writeFile(recordedFsm, captain.reconciled),
    ...Array.from(dependencyNames, async (name) => {
      const path = join(markedCompiler, 'node_modules', name);
      await mkdir(dirname(path), { recursive: true });
      await symlink(join(repository, 'node_modules', name), path, 'junction');
    }),
  ]);
  // Only the Playbook fixture is physically copied and modified. Other runtime
  // dependencies resolve to the locked installation, including the same XState.
  const installedDefinitions = join(markedPeer, 'slc');
  await Promise.all([
    markDefinitions(installedDefinitions, 'Installed peer definition fixture.'),
    markDefinitions(
      checkout,
      'Explicit development checkout definition fixture.',
    ),
  ]);
  for (const name of definitionNames) {
    expect(
      hashBytes(await readFile(join(installedDefinitions, name))),
    ).not.toEqual(hashBytes(await readFile(join(checkout, name))));
  }
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

it.each(['installed peer', 'explicit checkout'] as const)(
  'binds an FSM-only producer and its advertised check to the marked %s',
  async (selection) => {
    const explicit = selection === 'explicit checkout';
    const compiler = explicit ? repository : markedCompiler;
    const definitions = explicit ? checkout : join(markedPeer, 'slc');
    const cwd = await mkdtemp(join(root, 'workflow-'));
    const source = join(cwd, 'captain.gears.md');
    const artifact = join(cwd, 'captain.playbook');
    const target = join(artifact, 'captain.fsm.ts');
    await writeFile(source, captain.gears);
    const env = { ...process.env, XDG_CONFIG_HOME: join(root, 'config') };
    const { stdout } = await invoke(
      process.execPath,
      [
        harness,
        compiler,
        source,
        recordedFsm,
        ...(explicit ? [dirname(checkout)] : []),
      ],
      { cwd, env, timeout: 60_000 },
    );
    const { run, producerDefinition, advertised, standalone } =
      JSON.parse(stdout);
    expect(run.ok, run.diagnostics.join('\n')).toBe(true);
    expect(await realpath(producerDefinition)).toBe(
      await realpath(join(definitions, 'gears2fsm.md')),
    );
    expect(advertised).toContain('--producer-definitions');
    expect(advertised).toContain(dirname(producerDefinition));
    expect(standalone).toMatchObject(verified.report);
    expect(
      await realpath(join(artifact, 'node_modules', '@sublang', 'playbook')),
    ).toBe(await realpath(explicit ? lockedPeer : markedPeer));

    const receipt = controllerContractEvidencePath(target);
    expect(await readFile(target)).toEqual(captain.reconciled);
    const outputs = await Promise.all(
      run.outputs.map((path: string) => realpath(path)),
    );
    expect(outputs).toContain(await realpath(receipt));
    expect(JSON.parse(await readFile(receipt, 'utf8'))).toEqual({
      schema: 'sublang.slc.controller-contract.v1',
      fsmSha256: hashBytes(captain.reconciled),
      controllerCompletionContract: CONTROLLER_COMPLETION_V1,
    });

    async function check(...options: string[]) {
      const args = [
        join(compiler, 'dist', 'cli.js'),
        'check',
        'fsm',
        source,
        target,
        ...options,
      ];
      try {
        const result = await invoke(process.execPath, args, {
          cwd,
          env,
          timeout: 30_000,
        });
        return { code: 0, report: JSON.parse(result.stdout) };
      } catch (error) {
        const failure = error as { code: number; stdout: string };
        if (failure.code !== 1) throw error;
        return { code: failure.code, report: JSON.parse(failure.stdout) };
      }
    }

    if (explicit) {
      // The unmarked link target is real and shares the selected peer version,
      // but it supplies a different contract from the explicit build pair.
      expect(await check(join(lockedPeer, 'src', 'runtime.ts'))).toMatchObject({
        code: 1,
        report: {
          status: 'failed',
          category: 'environment',
          findings: [expect.stringMatching(/conflicting with.*both unmarked/s)],
        },
      });
    } else {
      await rm(join(definitions, 'link.md'));
      expect(await check('--definitions', definitions)).toMatchObject({
        code: 1,
        report: {
          status: 'failed',
          category: 'environment',
          findings: [
            expect.stringMatching(/gears2fsm\.md.*link\.md.*unreadable/s),
          ],
        },
      });
    }
    // A bare check still uses the captured default even if the peer's live
    // definition pair has become unavailable.
    await rm(receipt);
    const unmarked = await check('--definitions', lockedDefinitions);
    expect(unmarked).toMatchObject({
      code: 1,
      report: {
        status: 'failed',
        findings: expect.arrayContaining([
          'state deciding: result "respond" has no reachable accepting transition',
        ]),
      },
    });
    expect(await check()).toEqual(unmarked);
  },
  120_000,
);
