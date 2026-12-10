// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import {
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
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, expect, it, vi } from 'vitest';

import { runSlc, type AgentClient, type PhaseExecutor } from '../src/index.js';
import * as checker from '../src/isolated-check.js';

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

it.each(checkerExceptions)(
  'reports $description in post-link verification (compiler-10)',
  async ({ mutate }) => {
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
