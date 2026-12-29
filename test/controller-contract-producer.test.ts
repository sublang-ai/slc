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

import { createConfiguredExecutor } from '../src/config.js';
import {
  controllerContractEvidencePath,
  serializeControllerContractEvidence,
} from '../src/controller-contract-evidence.js';
import { CONTROLLER_COMPLETION_V1 } from '../src/controller-contract-value.js';
import { hashBytes } from '../src/hash.js';
import {
  createPipelineResolver,
  reservedSlcPipelineDir,
  withReservedPipelines,
} from '../src/resolver.js';
import { runSlc, type SlcDeps } from '../src/runner.js';
import {
  markControllerDefinitions,
  readCaptainFixtures,
  stageMarkedControllerCompiler,
} from './captain-controller-fixture.js';

const repository = fileURLToPath(new URL('../', import.meta.url));
const lockedDefinitions = reservedSlcPipelineDir();
const lockedPeer = dirname(lockedDefinitions);
const invoke = promisify(execFile);
const definitionNames = ['gears2fsm.md', 'link.md'];
const verified = { status: 'verified', findings: [] };
const rejectedSettlement = expect.stringMatching(
  /state deciding:.*result "runtime".*settlement rejected.*unproved/i,
);
const verifiedMarked = {
  ...verified,
  information: expect.arrayContaining([rejectedSettlement]),
};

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

beforeAll(async () => {
  captain = await readCaptainFixtures();
  root = await mkdtemp(join(tmpdir(), 'slc-controller-producer-'));
  checkout = join(root, 'checkout', 'playbook');
  harness = join(root, 'produce.mjs');
  recordedFsm = join(root, 'reconciled.fsm.ts');
  const [{ compiler, peer }] = await Promise.all([
    stageMarkedControllerCompiler(root),
    cp(lockedDefinitions, checkout, { recursive: true }),
    writeFile(harness, producerHarness),
    writeFile(recordedFsm, captain.reconciled),
  ]);
  markedCompiler = compiler;
  markedPeer = peer;
  const installedDefinitions = join(markedPeer, 'slc');
  await markControllerDefinitions(
    checkout,
    'Explicit development checkout definition fixture.',
  );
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
    async function produce() {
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
      return JSON.parse(stdout);
    }
    const { run, producerDefinition, advertised, standalone } = await produce();
    expect(run.ok, run.diagnostics.join('\n')).toBe(true);
    expect(await realpath(producerDefinition)).toBe(
      await realpath(join(definitions, 'gears2fsm.md')),
    );
    expect(advertised).toContain('--producer-definitions');
    expect(advertised).toContain(dirname(producerDefinition));
    expect(standalone).toMatchObject(verifiedMarked);
    expect(
      await realpath(join(artifact, 'node_modules', '@sublang', 'playbook')),
    ).toBe(await realpath(explicit ? lockedPeer : markedPeer));

    const receipt = controllerContractEvidencePath(target);
    expect(await readFile(target)).toEqual(captain.reconciled);
    const expectedReceipt = {
      schema: 'sublang.slc.controller-contract.v1',
      fsmSha256: hashBytes(captain.reconciled),
      controllerCompletionContract: CONTROLLER_COMPLETION_V1,
    };
    async function check(...options: string[]) {
      const { stdout } = await invoke(
        process.execPath,
        [
          join(compiler, 'dist', 'cli.js'),
          'check',
          'fsm',
          source,
          target,
          ...options,
        ],
        { cwd, env, timeout: 30_000 },
      );
      return JSON.parse(stdout);
    }

    if (explicit) {
      const outputs = await Promise.all(
        run.outputs.map((path: string) => realpath(path)),
      );
      expect(outputs).toContain(await realpath(receipt));
      expect(JSON.parse(await readFile(receipt, 'utf8'))).toEqual(
        expectedReceipt,
      );
      await writeFile(
        receipt,
        serializeControllerContractEvidence(captain.reconciled, null),
      );
      expect(await check('--definitions', definitions)).toMatchObject(
        verifiedMarked,
      );
      const repeated = await produce();
      expect(repeated.run.ok, repeated.run.diagnostics.join('\n')).toBe(true);
      expect(repeated.standalone).toMatchObject(verifiedMarked);
      expect(repeated.run.outputs).toContain(await realpath(receipt));
      expect(await readFile(target)).toEqual(captain.reconciled);
      expect(JSON.parse(await readFile(receipt, 'utf8'))).toEqual(
        expectedReceipt,
      );
      const installed = await check(join(lockedPeer, 'src', 'runtime.ts'));
      expect(installed).toMatchObject(verified);
      expect(installed.information).not.toContainEqual(rejectedSettlement);
      expect(await check()).toEqual(installed);
    } else {
      await expect(readFile(receipt)).rejects.toMatchObject({ code: 'ENOENT' });
      expect(await check()).toMatchObject(verifiedMarked);
      const stale = serializeControllerContractEvidence(
        captain.reconciled,
        null,
      );
      await mkdir(dirname(receipt), { recursive: true });
      await writeFile(receipt, stale);
      const repeated = await produce();
      expect(repeated.run.ok, repeated.run.diagnostics.join('\n')).toBe(true);
      expect(repeated.run.outputs).not.toContain(await realpath(receipt));
      expect(await readFile(receipt, 'utf8')).toBe(stale);
      await rm(join(definitions, 'link.md'));
      const stopped = await produce();
      expect(stopped.run).toMatchObject({
        ok: false,
        outputs: [],
        cause: { category: 'environment' },
        diagnostics: [
          expect.stringMatching(/gears2fsm\.md.*link\.md.*unreadable/s),
        ],
      });
      expect(stopped.producerDefinition).toBeUndefined();
      await expect(check()).rejects.toMatchObject({
        code: 2,
        stdout: expect.stringMatching(/^.*link\.md.*\n?$/),
      });
      await expect(
        invoke(
          process.execPath,
          [
            join(compiler, 'dist', 'cli.js'),
            'check',
            'definition',
            'gears2fsm',
          ],
          { cwd, env },
        ),
      ).rejects.toMatchObject({
        code: 2,
        stdout: expect.stringMatching(/^.*link\.md.*\n?$/),
      });
    }
  },
  120_000,
);

it('reports directory producer and pass receipts and refuses a conflicting receipt at link (verification-87)', async () => {
  const cwd = await mkdtemp(join(root, 'directory-'));
  const definitions = join(cwd, 'controller');
  const source = join(cwd, 'captain.gears.md');
  const artifact = join(cwd, 'captain.controller');
  const raw = join(artifact, 'captain.fsm.raw.ts');
  const target = join(artifact, 'captain.fsm.ts');
  await mkdir(definitions);
  for (const name of definitionNames)
    await copyFile(join(checkout, name), join(definitions, name));
  await writeFile(
    join(definitions, 'tidy.md'),
    `# Tidy

## Formats

| Role | Format | Extension |
| --- | --- | --- |
| source | fsm | .ts |
| target | fsm | .ts |
`,
  );
  await writeFile(source, captain.gears);
  await symlink(
    join(repository, 'node_modules'),
    join(cwd, 'node_modules'),
    'junction',
  );
  const calls: string[] = [];
  const deps: SlcDeps = {
    cwd,
    resolver: createPipelineResolver([cwd]),
    executor: {
      async run(request) {
        calls.push(request.kind);
        if (request.kind !== 'compile') throw new Error('unexpected link');
        if (request.source === raw) {
          const input = await readFile(request.source, 'utf8');
          await writeFile(request.target, `${input}\n// Tidied.\n`);
        } else await writeFile(request.target, captain.reconciled);
        return { status: 'ok' };
      },
    },
  };
  const built = await runSlc(['controller', source], deps);
  expect(built.ok, built.diagnostics.join('\n')).toBe(true);
  const passed = await readFile(target);
  expect(passed).not.toEqual(captain.reconciled);
  for (const fsm of [raw, target]) {
    const receipt = controllerContractEvidencePath(fsm);
    expect(built.outputs).toContain(receipt);
    expect(JSON.parse(await readFile(receipt, 'utf8'))).toEqual({
      schema: 'sublang.slc.controller-contract.v1',
      fsmSha256: hashBytes(await readFile(fsm)),
      controllerCompletionContract: CONTROLLER_COMPLETION_V1,
    });
  }
  await writeFile(
    controllerContractEvidencePath(target),
    serializeControllerContractEvidence(passed, null),
  );
  const linked = await runSlc(
    ['controller.link', target, join(lockedPeer, 'src', 'runtime.ts')],
    deps,
  );
  expect(linked.diagnostics.join('\n')).toContain(
    'declares unmarked, conflicting with',
  );
  expect(linked).toMatchObject({
    ok: false,
    outputs: [],
    cause: { category: 'environment' },
  });
  expect(calls).toEqual(['compile', 'compile']);
}, 30_000);

it.each([
  {
    name: 'one marked definition',
    phase: 'playbook.gears2fsm',
    linker: '',
    producerFinding: CONTROLLER_COMPLETION_V1,
    linkerFinding: 'unmarked',
  },
  {
    name: 'a marked meta-pipeline missing its linker',
    phase: 'slc',
    linker: null,
    producerFinding: CONTROLLER_COMPLETION_V1,
    linkerFinding: 'unreadable',
  },
  {
    name: 'an unreadable producer',
    phase: 'slc.gears2fsm',
    linker: `\n\n## Controller completion contract\n\n${CONTROLLER_COMPLETION_V1}\n`,
    producerFinding: 'unreadable',
    linkerFinding: CONTROLLER_COMPLETION_V1,
  },
])('refuses $name before opening a Coder session', async (fixture) => {
  const cwd = await mkdtemp(join(root, 'refusal-'));
  const definitions = join(cwd, 'pipelines', 'playbook');
  const [producer, linker] = definitionNames.map((name) =>
    join(definitions, name),
  );
  await cp(lockedDefinitions, definitions, { recursive: true });
  const declaration = '\n\n## Controller completion contract\n\n';
  if (fixture.producerFinding === 'unreadable') {
    await rm(producer);
    await mkdir(producer);
  } else {
    await writeFile(
      producer,
      `${await readFile(producer, 'utf8')}${declaration}${fixture.producerFinding}\n`,
    );
  }
  if (fixture.linker === null) await rm(linker);
  else
    await writeFile(
      linker,
      `${await readFile(linker, 'utf8')}${fixture.linker}`,
    );
  const source = join(cwd, 'captain.gears.md');
  await writeFile(source, captain.gears);
  let adapterCalls = 0;
  const result = await runSlc([fixture.phase, source], {
    cwd,
    resolver: withReservedPipelines(
      createPipelineResolver([dirname(definitions)]),
    ),
    executor: createConfiguredExecutor(
      { agent: 'codex' },
      {
        cwd,
        adapterFactory: (agent) => ({
          agent,
          async isAvailable() {
            adapterCalls++;
            return true;
          },
          run() {
            adapterCalls++;
            throw new Error(
              'a refused environment must never open a Coder session',
            );
          },
        }),
      },
    ),
  });
  expect(adapterCalls).toBe(0);
  expect(result).toMatchObject({
    ok: false,
    outputs: [],
    cause: { category: 'environment', source: 'compiler-diagnostic' },
    diagnostics: [
      expect.stringContaining('Use a compatible definition pair and checker.'),
    ],
  });
  const [finding] = result.diagnostics;
  const [producerDiagnostic, linkerDiagnostic] = finding.split('; ');
  expect(producerDiagnostic).toContain(producer);
  expect(producerDiagnostic).toContain(fixture.producerFinding);
  expect(linkerDiagnostic).toContain(linker);
  expect(linkerDiagnostic).toContain(fixture.linkerFinding);
});

it('reports an incompatible custom definition pair after the Coder without requesting repair', async () => {
  const cwd = await mkdtemp(join(root, 'post-coder-'));
  const definitions = join(cwd, 'controller');
  const producer = join(definitions, 'gears2fsm.md');
  const linker = join(definitions, 'link.md');
  const source = join(cwd, 'captain.gears.md');
  const target = join(cwd, 'captain.controller', 'captain.fsm.ts');
  const lockedProducer = await readFile(
    join(lockedDefinitions, 'gears2fsm.md'),
    'utf8',
  );
  await mkdir(definitions);
  await Promise.all([
    writeFile(
      producer,
      `${lockedProducer}\n\n## Controller completion contract\n\n${CONTROLLER_COMPLETION_V1}\n`,
    ),
    copyFile(join(lockedDefinitions, 'link.md'), linker),
    writeFile(source, captain.gears),
    symlink(
      join(repository, 'node_modules'),
      join(cwd, 'node_modules'),
      'junction',
    ),
  ]);

  const calls: string[] = [];
  const result = await runSlc(['controller.gears2fsm', source], {
    cwd,
    resolver: createPipelineResolver([cwd]),
    executor: createConfiguredExecutor(
      { agent: 'codex', reviewer: { agent: 'claude-code' } },
      {
        cwd,
        adapterFactory: (agent) => ({
          agent,
          async isAvailable() {
            return true;
          },
          async *run() {
            calls.push(agent);
            if (agent === 'codex') await writeFile(target, captain.reconciled);
            yield {
              type: 'done',
              agent,
              timestamp: 1,
              sessionId: agent,
              payload: {
                status: 'success',
                result:
                  agent === 'codex' ? 'Wrote the Captain FSM.' : 'NO_FINDINGS',
                usage: { toolUses: 0 },
                durationMs: 1,
              },
            };
          },
        }),
      },
    ),
  });

  expect(calls, result.diagnostics.join('\n')).toEqual(['codex']);
  expect(await readFile(target)).toEqual(captain.reconciled);
  await expect(
    readFile(controllerContractEvidencePath(target)),
  ).rejects.toMatchObject({ code: 'ENOENT' });
  expect(result, result.diagnostics.join('\n')).toMatchObject({
    ok: false,
    outputs: [],
    cause: { category: 'environment', source: 'compiler-diagnostic' },
    diagnostics: [
      expect.stringContaining(
        `environment: unsupported controller completion contract: ${producer}: "${CONTROLLER_COMPLETION_V1}"; ${linker}: unmarked. Use a compatible definition pair and checker.`,
      ),
    ],
  });
});
