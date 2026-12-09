// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import {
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

import type { AgentClient, PhaseExecutor } from '../src/index.js';

const repository = fileURLToPath(new URL('../', import.meta.url));
const definition = `## Formats

| Role | Format | Extension |
| --- | --- | --- |
| source | gears | .md |
| target | fsm | .ts |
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
      return { status: 'ok' };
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
