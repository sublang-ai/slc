// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs, {
  access,
  appendFile,
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { runSlc, type AgentClient, type PhaseExecutor } from '../src/index.js';
import * as checker from '../src/isolated-check.js';
import { reservedSlcPipelineDir } from '../src/resolver.js';

import { pipelineOutput } from './pipeline-output-fixture.js';

const repository = fileURLToPath(new URL('../', import.meta.url));
const definition = `## Formats

| Role | Format | Extension |
| --- | --- | --- |
| source | gears | .md |
| target | fsm | .ts |
`;
const linkDefinition = `## Formats

| Role | Format | Extension |
| --- | --- | --- |
| source | fsm | .ts |
| target | playbook | .ts |
`;
const gears = `# Task

Roles:

- Agent

### TASK-1

Captain shall prompt Agent:

> Carry out <boss-intent>.
`;

let root: string;
let compiler: typeof import('../src/index.js');

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'slc-checker-failure-'));
  await Promise.all([
    copyFile(join(repository, 'package.json'), join(root, 'package.json')),
    cp(join(repository, 'dist'), join(root, 'dist'), { recursive: true }),
    symlink(
      join(repository, 'node_modules'),
      join(root, 'node_modules'),
      'junction',
    ),
  ]);
  // This fixture's checker starts as a real child and exits without reporting.
  await writeFile(
    join(root, 'dist', 'verification-worker.js'),
    "console.error('Last check output:\\nenvironment: dependency warning'); process.exitCode = 23;\n",
  );
  compiler = createRequire(import.meta.url)(join(root, 'dist', 'index.js'));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

it('reports a worker exit to the script without artifact findings (cli-58)', async () => {
  const target = join(root, 'valid.ts');
  await writeFile(target, 'export const n = 1;');
  await expect(
    promisify(execFile)(
      process.execPath,
      [join(root, 'dist', 'cli.js'), 'check', 'types', target],
      { cwd: root },
    ),
  ).rejects.toMatchObject({
    code: 2,
    stdout: expect.stringMatching(/^(?!.*findings).*worker exited 23.*\n?$/),
  });
});

it.each(['reviewed Coder', 'custom executor'] as const)(
  'reports the checker exit through runSlc after a %s (compiler-10)',
  async (path) => {
    const cwd = await mkdtemp(join(root, 'compile-'));
    const pipeline = join(cwd, 'pipeline');
    const definitionPath = join(pipeline, 'gears2fsm.md');
    const source = join(cwd, 'task.gears.md');
    const target = join(cwd, 'task.flow', 'task.fsm.ts');
    await mkdir(pipeline);
    await Promise.all([
      writeFile(definitionPath, definition),
      writeFile(source, gears),
    ]);

    const writeArtifact = () => writeFile(target, 'export {};\n');
    const reviewer = vi.fn(() => {
      throw new Error('checker failure must stop before review');
    });
    const coder = vi.fn<AgentClient['run']>(async ({ prompt }) => {
      expect(prompt).toContain(`artifact to write: ${target}`);
      await writeArtifact();
      return { status: 'success', text: 'Wrote the artifact.' };
    });
    const custom = vi.fn<PhaseExecutor['run']>(async (request) => {
      expect(request).toMatchObject({ kind: 'compile', target });
      await writeArtifact();
      return { status: 'ok', diagnostics: [] };
    });
    const reviewed = path === 'reviewed Coder';
    const result = await compiler.runSlc(['flow.gears2fsm', source], {
      cwd,
      resolver: () => [pipeline],
      executor: reviewed
        ? compiler.createInterpretedExecutor({
            agent: compiler.createReviewingAgent({
              coder: { run: coder },
              reviewer,
            }),
          })
        : { run: custom },
    });

    expect(reviewed ? coder : custom).toHaveBeenCalledTimes(1);
    expect(reviewer).not.toHaveBeenCalled();
    expect(result.ok).toBe(false);
    expect(result.outputs).toEqual([]);
    const diagnostic = result.diagnostics.join('\n');
    expect(diagnostic).toContain(`phase "gears2fsm" failed at "${target}"`);
    expect(diagnostic).toContain(
      'worker exited 23 without a complete authenticated report',
    );
    expect(result.cause, diagnostic).toEqual({
      category: 'checker-failed',
      source: 'compiler-diagnostic',
    });
    expect(await readFile(source, 'utf8')).toBe(gears);
    expect(await readFile(definitionPath, 'utf8')).toBe(definition);
  },
);

const checkerFailure =
  'fixture verifier could not allocate a working directory';
const concurrentEdit = '\n// changed concurrently during verification\n';

async function withCheckerException(
  job: 'fsm' | 'linked',
  compile: () => ReturnType<typeof runSlc>,
  edit?: string,
): ReturnType<typeof runSlc> {
  const isolatedCheck = checker.isolatedCheck;
  const fault = vi.fn(async () => {
    if (edit !== undefined) await appendFile(edit, concurrentEdit);
    throw new Error(checkerFailure);
  });
  const checked = vi
    .spyOn(checker, 'isolatedCheck')
    .mockImplementation((...args) =>
      args[0] === job ? fault() : isolatedCheck(...args),
    );
  try {
    const result = await compile();
    expect(fault, result.diagnostics.join('\n')).toHaveBeenCalledTimes(1);
    return result;
  } finally {
    checked.mockRestore();
  }
}

function expectCheckFailure(
  result: Awaited<ReturnType<typeof runSlc>>,
  phase: string,
  target: string,
  changed?: string,
): void {
  expect(result).toMatchObject({
    ok: false,
    outputs: [],
  });
  const diagnostic = result.diagnostics.join('\n');
  expect(diagnostic).toContain(`phase "${phase}" failed at "${target}"`);
  expect(diagnostic).toContain(
    changed === undefined
      ? checkerFailure
      : `protected path "${changed}" changed during the run`,
  );
  expect(result.cause, diagnostic).toEqual({
    category: changed === undefined ? 'checker-failed' : 'artifact',
    source: 'compiler-diagnostic',
  });
}

const checkerExceptions = [
  { description: 'a checker exception', mutate: false },
  {
    description: 'a protected-input change during a checker exception',
    mutate: true,
  },
];

async function postLinkFixture() {
  const cwd = await mkdtemp(join(root, 'link-'));
  const pipeline = join(cwd, 'pipeline');
  const object = join(cwd, 'task.fsm.ts');
  const engine = join(cwd, 'engine.ts');
  const target = join(cwd, 'task.flow', 'task.playbook.ts');
  const fsm = pipelineOutput(object);
  await mkdir(pipeline);
  await Promise.all([
    writeFile(join(pipeline, 'gears2fsm.md'), definition),
    writeFile(join(pipeline, 'link.md'), linkDefinition),
    writeFile(object, fsm),
    writeFile(engine, 'export {};\n'),
  ]);
  const link = vi.fn<PhaseExecutor['run']>(async (request) => {
    expect(request).toMatchObject({ kind: 'link', linked: target });
    await writeFile(target, 'export {};\n');
    return { status: 'ok', diagnostics: [] };
  });
  return { cwd, pipeline, object, engine, target, fsm, link };
}

it.each(checkerExceptions)(
  'reports $description in post-link verification (compiler-10)',
  async ({ mutate }) => {
    const { cwd, pipeline, object, engine, target, fsm, link } =
      await postLinkFixture();

    const changed = mutate ? object : undefined;
    const result = await withCheckerException(
      'linked',
      () =>
        runSlc(['flow.link', object, engine], {
          cwd,
          resolver: () => [pipeline],
          executor: { run: link },
        }),
      changed,
    );

    expect(link).toHaveBeenCalledTimes(1);
    expect(await readFile(object, 'utf8')).toBe(
      fsm + (mutate ? concurrentEdit : ''),
    );
    expectCheckFailure(result, 'link', target, changed);
  },
);

async function completionFixture() {
  const cwd = await mkdtemp(join(root, 'completion-'));
  const bundle = join(cwd, 'workflow.playbook');
  await mkdir(bundle);
  await Promise.all(
    ['text.md', 'gears.md', 'fsm.ts', 'playbook.ts'].map((suffix) => {
      const file = `workflow.${suffix}`;
      return copyFile(
        join(repository, 'demo', 'reference', 'workflow.playbook', file),
        join(bundle, file),
      );
    }),
  );
  const source = join(bundle, 'workflow.text.md');
  const target = join(cwd, 'workflow.mjs');
  return {
    args: ['playbook', source, '--complete'],
    cwd,
    // Completion ignores the caller's resolver and protects the installed definitions.
    pipeline: join(cwd, 'unused'),
    target,
    denied: join(reservedSlcPipelineDir(), 'text2gears.md'),
    changed: source,
    executor: vi.fn<PhaseExecutor['run']>(),
    outputs: [
      target,
      join(bundle, '.slc-verify'),
      join(bundle, 'workflow.fsm.coverage.test.ts'),
    ],
  };
}

it('reports written files and preserves the previous manifest on publication failure', async () => {
  const fixture = await completionFixture();
  const manifest = join(
    fixture.cwd,
    'workflow.playbook',
    'build-manifest.json',
  );
  await writeFile(manifest, 'prior manifest');
  const rename = fs.rename;
  const publish = vi
    .spyOn(fs, 'rename')
    .mockImplementation(async (from, to) => {
      if (to === manifest) throw new Error('manifest publication failed');
      return rename(from, to);
    });
  syncBuiltinESMExports();
  try {
    const result = await runSlc(fixture.args, {
      cwd: fixture.cwd,
      resolver: () => [],
      executor: { run: fixture.executor },
    });
    expect(result.ok).toBe(false);
    expect(result.outputs).toContain(fixture.target);
    expect(result.outputs).not.toContain(manifest);
    expect(result.diagnostics.join('\n')).toContain(
      'manifest publication failed',
    );
    for (const path of result.outputs) {
      await access(path);
      expect(result.diagnostics).toContain(`completion already wrote ${path}`);
    }
    expect(await readFile(manifest, 'utf8')).toBe('prior manifest');
  } finally {
    publish.mockRestore();
    syncBuiltinESMExports();
  }
});

async function postLinkAuditFixture() {
  const { cwd, pipeline, object, engine, target, link } =
    await postLinkFixture();
  return {
    args: ['flow.link', object, engine],
    cwd,
    pipeline,
    target,
    denied: engine,
    changed: object,
    executor: link,
    outputs: [],
  };
}

const protectedAuditCases = [
  { refusal: false, audit: 'clean', category: undefined },
  { refusal: true, audit: 'clean', category: 'unverified' },
  { refusal: false, audit: 'unreadable', category: 'checker-failed' },
  { refusal: true, audit: 'unreadable', category: 'unverified' },
  { refusal: false, audit: 'canceled', category: 'canceled' },
  { refusal: true, audit: 'mutation', category: 'artifact' },
] as const;

describe.each(['link', 'complete'] as const)(
  '%s protected-input audit',
  (phase) => {
    it.each(protectedAuditCases)(
      'reports $category with refusal=$refusal and audit=$audit (compiler-10)',
      async ({ refusal, audit, category }) => {
        const completion = phase === 'complete';
        const fixture = await (completion
          ? completionFixture()
          : postLinkAuditFixture());
        const { target, denied, changed, executor } = fixture;
        const originalFinding =
          'unverified: fixture found no linked prompt witness';
        const denial = Object.assign(
          new Error(`EACCES: permission denied, open '${denied}'`),
          { code: 'EACCES' },
        );
        const cancellation = new AbortController();
        const deny = vi.fn(() => {
          if (audit === 'canceled')
            cancellation.abort('fixture caller aborted');
          return Promise.reject(denial);
        });
        const isolatedCheck = checker.isolatedCheck;
        let restorePermissions: (() => void) | undefined;
        const check = vi.fn(async () => {
          if (audit === 'mutation') await appendFile(changed, concurrentEdit);
          if (audit !== 'clean') {
            const read = fs.readFile;
            const permissions = vi
              .spyOn(fs, 'readFile')
              .mockImplementation((...args) => {
                // The post-check identity audit reads only bytes. Other filesystem
                // reads still see the original fixture.
                if (args[0] !== denied || args.length !== 1)
                  return read(...args);
                return deny();
              });
            syncBuiltinESMExports();
            restorePermissions = () => {
              permissions.mockRestore();
              syncBuiltinESMExports();
            };
          }
          return refusal ? [originalFinding] : [];
        });
        const checked = vi
          .spyOn(checker, 'isolatedCheck')
          .mockImplementation((...args) =>
            args[0] === 'linked' ? check() : isolatedCheck(...args),
          );
        try {
          const result = await runSlc(fixture.args, {
            cwd: fixture.cwd,
            resolver: () => [fixture.pipeline],
            executor: { run: executor },
            coverage: {
              maxInvocations: 64,
              maxAttempts: 1024,
              maxDurationMs: 900_000,
            },
            signal: cancellation.signal,
          });
          const diagnostic = result.diagnostics.join('\n');
          expect(check, diagnostic).toHaveBeenCalledTimes(1);
          expect(deny, diagnostic).toHaveBeenCalledTimes(
            audit === 'clean' ? 0 : 1,
          );
          expect(executor).toHaveBeenCalledTimes(completion ? 0 : 1);
          if (category === undefined) {
            expect(result.ok, diagnostic).toBe(true);
            expect(result.outputs).toContain(target);
            expect(result).not.toHaveProperty('cause');
            return;
          }
          expect(result, diagnostic).toMatchObject({
            ok: false,
            outputs: [],
            cause: { category, source: 'compiler-diagnostic' },
          });
          expect(diagnostic).toContain(
            `phase "${phase}" failed at "${target}"`,
          );
          if (refusal && audit !== 'mutation')
            expect(diagnostic).toContain(originalFinding);
          if (audit === 'unreadable' || audit === 'canceled')
            expect(diagnostic).toContain(
              `protected-input audit could not finish: ${denial.message}`,
            );
          if (refusal && audit === 'unreadable')
            expect(diagnostic.indexOf(originalFinding)).toBeLessThan(
              diagnostic.indexOf(denial.message),
            );
          if (audit === 'mutation') {
            expect(diagnostic).toContain(
              `protected path "${changed}" changed during the run`,
            );
            expect(diagnostic).not.toContain(originalFinding);
          }
          for (const output of fixture.outputs)
            await expect(access(output)).rejects.toMatchObject({
              code: 'ENOENT',
            });
        } finally {
          restorePermissions?.();
          checked.mockRestore();
        }
      },
    );
  },
);

it.each(checkerExceptions)(
  'reports $description in retained artifact revalidation (compiler-10)',
  async ({ mutate }) => {
    const cwd = await mkdtemp(join(root, 'reuse-'));
    const pipeline = join(cwd, 'pipeline');
    const artifactDir = join(cwd, 'task.flow');
    const source = join(cwd, 'task.gears.md');
    const target = join(artifactDir, 'task.fsm.ts');
    const gears = pipelineOutput(source);
    await mkdir(pipeline);
    await Promise.all([
      writeFile(join(pipeline, 'gears2fsm.md'), definition),
      writeFile(source, gears),
    ]);
    const compile = vi.fn<PhaseExecutor['run']>(async (request) => {
      expect(request).toMatchObject({ kind: 'compile', target });
      await writeFile(target, pipelineOutput(target));
      return { status: 'ok', diagnostics: [] };
    });
    const args = ['flow', source];
    const deps = {
      cwd,
      resolver: () => [pipeline],
      executor: { run: compile },
    };
    const accepted = await runSlc(args, deps);
    expect(accepted, accepted.diagnostics.join('\n')).toMatchObject({
      ok: true,
      outputs: [target],
    });
    expect(compile).toHaveBeenCalledTimes(1);
    const latest = join(artifactDir, '.slc', 'latest');
    const recorded = await readFile(latest, 'utf8');

    const changed = mutate ? source : undefined;
    const result = await withCheckerException(
      'fsm',
      () => runSlc(args, { ...deps, revalidateReuse: true }),
      changed,
    );

    expect(compile).toHaveBeenCalledTimes(1);
    expect(await readFile(latest, 'utf8')).toBe(recorded);
    expect(await readFile(source, 'utf8')).toBe(
      gears + (mutate ? concurrentEdit : ''),
    );
    expectCheckFailure(result, 'gears2fsm', target, changed);
  },
);
