// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import fs, {
  access,
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createConfiguredExecutor } from '../src/config.js';
import {
  createInterpretedExecutor,
  type AgentClient,
} from '../src/interpreter.js';
import { runSlc, type SlcDeps } from '../src/runner.js';

import { pipelineOutput } from './pipeline-output-fixture.js';

const repository = dirname(dirname(fileURLToPath(import.meta.url)));

const formats = (sf: string, se: string, tf: string, te: string): string =>
  `## Formats

| Role | Format | Extension |
| --- | --- | --- |
| source | ${sf} | ${se} |
| target | ${tf} | ${te} |
`;

const linkDoc = `## Formats

| Role | Format | Extension |
| --- | --- | --- |
| source | fsm | .ts |
| target | run | .ts |

## Link Targets

| Target form | Meaning |
| --- | --- |
| <path>.ts | A runner module. |
`;

/** An agent that writes the prompt's declared target, with optional faults. */
const makeAgent = (
  opts: { block?: boolean; skip?: boolean; mutate?: string; add?: string } = {},
): { agent: AgentClient; calls: string[]; models: (string | undefined)[] } => {
  const calls: string[] = [];
  const models: (string | undefined)[] = [];
  const agent: AgentClient = {
    run: async ({ prompt, model }) => {
      calls.push(prompt);
      models.push(model);
      if (opts.block)
        return { status: 'success', text: 'BLOCKED: the source is malformed' };
      const match = /artifact to write: (.+)/.exec(prompt);
      if (match && !opts.skip)
        await writeFile(match[1].trim(), pipelineOutput(match[1].trim()));
      if (opts.mutate) await writeFile(opts.mutate, 'tampered');
      if (opts.add)
        await writeFile(opts.add, formats('text', '.md', 'foo', '.md'));
      return { status: 'success', text: 'wrote the artifact' };
    },
  };
  return { agent, calls, models };
};

let root: string;
let pipelineDir: string;
let srcDir: string;
let source: string;
let artDir: string;

const deps = (agent: AgentClient, model?: string): SlcDeps => ({
  resolver: (reference) => {
    if (reference === 'flow') return [pipelineDir];
    if (reference === 'broken') return [join(root, 'broken')];
    return [];
  },
  executor: createInterpretedExecutor({
    agent,
    config: model ? { model } : undefined,
  }),
  // Artifact placement anchors to the invocation working directory (DR-014);
  // tests anchor to the fixture source directory unless they override it.
  cwd: srcDir,
});

const exists = async (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

const inaccessibleDirectory = (
  directory: string,
  child: string,
  { list = false } = {},
) => {
  let originalMode: number | undefined;
  const restoreMocks: (() => void)[] = [];
  const denied = async (operation: Promise<unknown>): Promise<boolean> =>
    operation.then(
      () => false,
      (error: unknown) => {
        expect(error).toMatchObject({ code: 'EACCES' });
        return true;
      },
    );
  const permissionError = (syscall: string, path: string): Error =>
    Object.assign(
      new Error(`EACCES: permission denied, ${syscall} '${path}'`),
      {
        code: 'EACCES',
      },
    );

  return {
    async deny() {
      if (process.platform !== 'win32') {
        originalMode = (await lstat(directory)).mode & 0o777;
        await chmod(directory, 0o000);
      }

      // Windows and privileged users can still access these paths. Inject the
      // same filesystem errors only for the affected directory and its child.
      if (!(await denied(lstat(child)))) {
        const stat = fs.lstat;
        const spy = vi.spyOn(fs, 'lstat').mockImplementation((...args) => {
          if (args[0] === child)
            return Promise.reject(permissionError('lstat', child));
          return stat(...args);
        });
        restoreMocks.push(() => spy.mockRestore());
      }
      if (list && !(await denied(readdir(directory)))) {
        const read = fs.readdir;
        const spy = vi.spyOn(fs, 'readdir').mockImplementation((...args) => {
          if (args[0] === directory)
            return Promise.reject(permissionError('scandir', directory));
          return read(...args);
        });
        restoreMocks.push(() => spy.mockRestore());
      }
      if (restoreMocks.length) syncBuiltinESMExports();
    },
    async restore() {
      for (const restore of restoreMocks) restore();
      if (restoreMocks.length) syncBuiltinESMExports();
      if (originalMode !== undefined) await chmod(directory, originalMode);
    },
  };
};

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'slc-it-'));
  pipelineDir = join(root, 'pipe');
  srcDir = join(root, 'work');
  await mkdir(pipelineDir);
  await mkdir(srcDir);
  await symlink(
    join(repository, 'node_modules'),
    join(root, 'node_modules'),
    'dir',
  );
  await writeFile(
    join(pipelineDir, 'text2gears.md'),
    formats('text', '.md', 'gears', '.md'),
  );
  await writeFile(
    join(pipelineDir, 'gears2fsm.md'),
    formats('gears', '.md', 'fsm', '.ts'),
  );
  await writeFile(join(pipelineDir, 'link.md'), linkDoc);
  source = join(srcDir, 'onboarding.md');
  await writeFile(source, 'prose');
  artDir = join(srcDir, 'onboarding.flow');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('full pipeline run (pipeline-20, pipeline-38, phase-execution-16)', () => {
  it('writes the canonical intermediate and output with one agent call per phase', async () => {
    const { agent, calls } = makeAgent();
    const result = await runSlc(['flow', source], deps(agent));

    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(2);
    expect(await exists(join(artDir, 'onboarding.gears.md'))).toBe(true);
    expect(await exists(join(artDir, 'onboarding.fsm.ts'))).toBe(true);
    expect(result.outputs).toEqual([
      join(artDir, 'onboarding.gears.md'),
      join(artDir, 'onboarding.fsm.ts'),
    ]);
  });

  it('lets -o override the output while keeping intermediates canonical (pipeline-28)', async () => {
    const { agent } = makeAgent();
    const out = join(srcDir, 'custom.fsm.ts');
    const result = await runSlc(['flow', source, '-o', out], deps(agent));

    expect(result.ok).toBe(true);
    expect(await exists(out)).toBe(true);
    expect(await exists(join(artDir, 'onboarding.gears.md'))).toBe(true);
    expect(await exists(join(artDir, 'onboarding.fsm.ts'))).toBe(false);
  });

  it('creates the artifact directory under a cwd other than the source directory (pipeline-38)', async () => {
    const outDir = join(root, 'elsewhere');
    await mkdir(outDir);
    const { agent } = makeAgent();

    const result = await runSlc(['flow', source], {
      ...deps(agent),
      cwd: outDir,
    });

    expect(result.ok).toBe(true);
    const cwdArtDir = join(outDir, 'onboarding.flow');
    expect(await exists(join(cwdArtDir, 'onboarding.gears.md'))).toBe(true);
    expect(await exists(join(cwdArtDir, 'onboarding.fsm.ts'))).toBe(true);
    // The source's own directory stays unwritten (DR-014's out-of-tree rule).
    expect(await exists(artDir)).toBe(false);
  });

  it('passes the configured model to every interpreted phase (phase-execution-21)', async () => {
    const { agent, models } = makeAgent();
    await runSlc(['flow', source], deps(agent, 'a-model'));
    expect(models).toEqual(['a-model', 'a-model']);
    // The source is unchanged: the agent wrote only targets.
    expect(await readFile(source, 'utf8')).toBe('prose');
  });

  it('builds an agent prompt with the definition verbatim and the full contract (phase-execution-20)', async () => {
    const { agent, calls } = makeAgent();
    await runSlc(['flow', source], deps(agent));
    const prompt = calls[0];
    // The definition is embedded verbatim, not just a fragment.
    expect(prompt).toContain(formats('text', '.md', 'gears', '.md'));
    // Every phase-execution-14 contract clause (plus phase-execution-15) appears.
    expect(prompt).toContain('authoritative');
    expect(prompt).toContain('write only');
    expect(prompt).toContain('not edit the sources');
    expect(prompt).toContain('not commit');
    expect(prompt).toContain('complete artifact');
    expect(prompt).toContain('add no domain semantics');
    expect(prompt).toContain('drop nothing');
    expect(prompt).toContain('preserve verbatim');
    expect(prompt).toContain('run only the deterministic tools');
    expect(prompt).toContain('read only the content it cites');
    expect(prompt).toContain('verify the produced artifact');
    expect(prompt).toContain('summary');
    expect(prompt).toContain('BLOCKED:');
  });
});

describe('single-phase run (pipeline-24)', () => {
  it('writes only the named phase target', async () => {
    const { agent, calls } = makeAgent();
    const result = await runSlc(['flow.text2gears', source], deps(agent));

    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(result.outputs).toEqual([join(artDir, 'onboarding.gears.md')]);
    expect(await exists(join(artDir, 'onboarding.fsm.ts'))).toBe(false);
  });

  it('ignores -o for a non-terminal phase, keeping the canonical intermediate (DR-001)', async () => {
    const { agent } = makeAgent();
    const out = join(srcDir, 'custom.gears.md');
    const result = await runSlc(
      ['flow.text2gears', source, '-o', out],
      deps(agent),
    );

    expect(result.ok).toBe(true);
    expect(result.outputs).toEqual([join(artDir, 'onboarding.gears.md')]);
    expect(await exists(out)).toBe(false);
  });

  it('reuses the artifact directory without nesting when invoked inside it (pipeline-24, pipeline-38)', async () => {
    await mkdir(artDir, { recursive: true });
    const intermediate = join(artDir, 'onboarding.gears.md');
    await writeFile(intermediate, pipelineOutput(intermediate));
    const { agent } = makeAgent();

    // Invoked from inside the artifact directory: the cwd leaf is already
    // <basename>.<pipeline>, so the run lands in place (pipeline-7, DR-014).
    const result = await runSlc(['flow.gears2fsm', intermediate], {
      ...deps(agent),
      cwd: artDir,
    });

    expect(result.ok).toBe(true);
    expect(result.outputs).toEqual([join(artDir, 'onboarding.fsm.ts')]);
    expect(await exists(join(artDir, 'onboarding.flow'))).toBe(false);
  });

  it('honors -o for the terminal phase', async () => {
    await mkdir(artDir, { recursive: true });
    const intermediate = join(artDir, 'onboarding.gears.md');
    await writeFile(intermediate, pipelineOutput(intermediate));
    const out = join(srcDir, 'custom.fsm.ts');
    const { agent } = makeAgent();

    const result = await runSlc(
      ['flow.gears2fsm', intermediate, '-o', out],
      deps(agent),
    );

    expect(result.ok).toBe(true);
    expect(result.outputs).toEqual([out]);
    expect(await exists(out)).toBe(true);
  });
});

describe('link runs (pipeline-25, pipeline-26, pipeline-42)', () => {
  it('runs a single-object .link, placing the artifact under the invocation cwd (pipeline-38, DR-014)', async () => {
    await mkdir(artDir, { recursive: true });
    const object = join(artDir, 'onboarding.fsm.ts');
    await writeFile(object, 'fsm');
    await writeFile(join(srcDir, 'runner.ts'), 'runner');
    const outDir = join(root, 'link-out');
    await mkdir(outDir);
    const { agent } = makeAgent();

    const result = await runSlc(
      ['flow.link', object, join(srcDir, 'runner.ts')],
      {
        ...deps(agent),
        cwd: outDir,
      },
    );

    expect(result.ok).toBe(true);
    expect(
      await exists(join(outDir, 'onboarding.flow', 'onboarding.run.ts')),
    ).toBe(true);
    // The object's own directory stays unwritten.
    expect(await exists(join(artDir, 'onboarding.run.ts'))).toBe(false);
  });

  it('refuses a multi-object .link without -o (pipeline-25)', async () => {
    const { agent } = makeAgent();
    const result = await runSlc(
      ['flow.link', 'a.fsm.ts', 'b.fsm.ts', join(srcDir, 'runner.ts')],
      deps(agent),
    );
    expect(result.ok).toBe(false);
  });

  it('refuses equal object and linked formats before execution (pipeline-25)', async () => {
    await writeFile(
      join(pipelineDir, 'link.md'),
      linkDoc.replace('| target | run | .ts |', '| target | fsm | .ts |'),
    );
    const { agent, calls } = makeAgent();
    const result = await runSlc(
      ['flow.link', 'onboarding.fsm.ts', 'runner.ts'],
      deps(agent),
    );

    expect(result.ok).toBe(false);
    expect(result.diagnostics.join('\n')).toContain(
      'must differ from the object source format token',
    );
    expect(result.outputs).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it('runs a full pipeline then links the exit artifact (pipeline-26)', async () => {
    await writeFile(join(srcDir, 'runner.ts'), 'runner');
    const { agent } = makeAgent();

    const result = await runSlc(
      ['flow', source, '--link', join(srcDir, 'runner.ts')],
      deps(agent),
    );

    expect(result.ok).toBe(true);
    expect(await exists(join(artDir, 'onboarding.fsm.ts'))).toBe(true); // object artifact
    expect(await exists(join(artDir, 'onboarding.run.ts'))).toBe(true); // linked artifact
  });

  it('lets -o override the linked artifact for a .link run (pipeline-28)', async () => {
    await mkdir(artDir, { recursive: true });
    const object = join(artDir, 'onboarding.fsm.ts');
    await writeFile(object, 'fsm');
    await writeFile(join(srcDir, 'runner.ts'), 'runner');
    const out = join(srcDir, 'app.run.ts');
    const { agent } = makeAgent();

    const result = await runSlc(
      ['flow.link', object, join(srcDir, 'runner.ts'), '-o', out],
      deps(agent),
    );

    expect(result.ok).toBe(true);
    expect(result.outputs).toEqual([out]);
    expect(await exists(out)).toBe(true);
  });

  it('conveys --link-option to the link phase (pipeline-29)', async () => {
    await mkdir(artDir, { recursive: true });
    const object = join(artDir, 'onboarding.fsm.ts');
    await writeFile(object, 'fsm');
    await writeFile(join(srcDir, 'runner.ts'), 'runner');
    const { agent, calls } = makeAgent();

    await runSlc(
      [
        'flow.link',
        object,
        join(srcDir, 'runner.ts'),
        '--link-option',
        'seed=42',
      ],
      deps(agent),
    );

    expect(calls[0]).toContain('options: seed=42');
  });
});

describe('pass phases and normalization (DR-013, DR-014; pipeline-35, pipeline-36, pipeline-39)', () => {
  const addOptimizePass = async (): Promise<void> => {
    await writeFile(
      join(pipelineDir, 'optimize.md'),
      formats('gears', '.md', 'gears', '.md'),
    );
  };

  it('refuses a pass file with no portable name (pipeline-30, pipeline-35)', async () => {
    await writeFile(
      join(pipelineDir, '.md'),
      formats('gears', '.md', 'gears', '.md'),
    );
    const { agent, calls } = makeAgent();

    const result = await runSlc(['flow', source], deps(agent));

    expect(result.ok).toBe(false);
    expect(result.diagnostics.join('\n')).toContain('pass filename ".md"');
    expect(calls).toHaveLength(0);
  });

  it('schedules a discovered pass by default: raw intermediate, canonical pass output (pipeline-32, pipeline-35)', async () => {
    await addOptimizePass();
    const { agent, calls } = makeAgent();
    const result = await runSlc(['flow', source], deps(agent));
    expect(result.ok).toBe(true);
    expect(await exists(join(artDir, 'onboarding.gears.raw.md'))).toBe(true);
    expect(await exists(join(artDir, 'onboarding.gears.md'))).toBe(true);
    expect(await exists(join(artDir, 'onboarding.fsm.ts'))).toBe(true);
    expect(calls).toHaveLength(3);
    // The pass reads the raw intermediate and writes the canonical path.
    expect(calls[1]).toContain(
      `source to read: ${join(artDir, 'onboarding.gears.raw.md')}`,
    );
    expect(calls[1]).toContain(
      `artifact to write: ${join(artDir, 'onboarding.gears.md')}`,
    );
    // The downstream phase consumes the canonical (optimized) intermediate.
    expect(calls[2]).toContain(
      `source to read: ${join(artDir, 'onboarding.gears.md')}`,
    );
  });

  it('-O states the default, scheduling the same pass (pipeline-32)', async () => {
    await addOptimizePass();
    const { agent, calls } = makeAgent();
    const result = await runSlc(['flow', source, '-O'], deps(agent));
    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(3);
    expect(await exists(join(artDir, 'onboarding.gears.raw.md'))).toBe(true);
    expect(await exists(join(artDir, 'onboarding.gears.md'))).toBe(true);
  });

  it('--no-optimize runs the chain bare, skipping discovered passes (pipeline-35)', async () => {
    await addOptimizePass();
    const { agent, calls } = makeAgent();
    const result = await runSlc(['flow', source, '--no-optimize'], deps(agent));
    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(2);
    expect(await exists(join(artDir, 'onboarding.gears.raw.md'))).toBe(false);
  });

  it('runs a pass standalone, writing the .opt sibling (pipeline-33)', async () => {
    await addOptimizePass();
    await mkdir(artDir, { recursive: true });
    const intermediate = join(artDir, 'onboarding.gears.md');
    await writeFile(intermediate, pipelineOutput(intermediate));
    const { agent } = makeAgent();
    const result = await runSlc(['flow.optimize', intermediate], deps(agent));
    expect(result.ok).toBe(true);
    expect(result.outputs).toEqual([join(artDir, 'onboarding.gears.opt.md')]);
    expect(await exists(join(artDir, 'onboarding.gears.opt.md'))).toBe(true);
  });

  it('schedules the generic normalize step ahead of the entry phase (pipeline-34, phase-execution-48)', async () => {
    const { agent, calls } = makeAgent();
    const result = await runSlc(['flow', source, '--normalize'], deps(agent));
    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(3);
    // The built-in pipeline-agnostic definition drives the step, with the
    // entry-phase definition as a protected read-only reference.
    expect(calls[0]).toContain('# Input Normalization');
    expect(calls[0]).toContain(
      `reference to consult (read-only): ${join(pipelineDir, 'text2gears.md')}`,
    );
    expect(calls[0]).toContain(
      `artifact to write: ${join(artDir, 'onboarding.text.md')}`,
    );
    // The entry phase consumes the normalized source.
    expect(calls[1]).toContain(
      `source to read: ${join(artDir, 'onboarding.text.md')}`,
    );
  });

  it('fails when normalization mutates its entry-definition reference (phase-execution-48)', async () => {
    const entryDefinition = join(pipelineDir, 'text2gears.md');
    const { agent, calls } = makeAgent({ mutate: entryDefinition });
    const result = await runSlc(['flow', source, '--normalize'], deps(agent));
    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(1);
    expect(result.diagnostics.join('\n')).toContain(entryDefinition);
  });

  it('auto-schedules normalization for a raw entry source without --normalize (pipeline-39)', async () => {
    const rawSource = join(srcDir, 'onboarding.txt'); // entry declares .md
    await writeFile(rawSource, 'raw prose');
    const { agent, calls } = makeAgent();
    const result = await runSlc(['flow', rawSource], deps(agent));
    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(3);
    // The generic normalize step runs first; <basename> derives from the
    // name minus its actual extension, so artifacts land in onboarding.flow/.
    expect(calls[0]).toContain('# Input Normalization');
    expect(calls[0]).toContain(
      `artifact to write: ${join(artDir, 'onboarding.text.md')}`,
    );
    expect(calls[1]).toContain(
      `source to read: ${join(artDir, 'onboarding.text.md')}`,
    );
    expect(result.outputs).toEqual([
      join(artDir, 'onboarding.text.md'),
      join(artDir, 'onboarding.gears.md'),
      join(artDir, 'onboarding.fsm.ts'),
    ]);
    // The raw source is read in place and left unchanged.
    expect(await readFile(rawSource, 'utf8')).toBe('raw prose');
  });
});

describe('failure paths (phase-execution-17, phase-execution-19, phase-execution-22, pipeline-21, pipeline-27)', () => {
  it.each([
    ['single phase', '-O'],
    ['single phase', '--optimize'],
    ['single phase', '--no-optimize'],
    ['single phase', '--normalize'],
    ['direct link', '-O'],
    ['direct link', '--optimize'],
    ['direct link', '--no-optimize'],
    ['direct link', '--normalize'],
  ])(
    'refuses %s with %s before execution (pipeline-35)',
    async (kind, flag) => {
      const args =
        kind === 'single phase'
          ? ['flow.text2gears', source, flag]
          : ['flow.link', 'onboarding.fsm.ts', 'runner.ts', flag];
      const { agent, calls } = makeAgent();
      const result = await runSlc(args, deps(agent));

      expect(result.ok).toBe(false);
      expect(result.outputs).toEqual([]);
      expect(calls).toHaveLength(0);
    },
  );

  it('fails when the agent does not write the target (phase-execution-17)', async () => {
    const { agent } = makeAgent({ skip: true });
    const result = await runSlc(['flow', source], deps(agent));
    expect(result.ok).toBe(false);
    expect(result.diagnostics.join('\n')).toContain('was not written');
    expect(result.cause?.category).toBe('artifact');
  });

  it.each([
    [
      'an ordinary executor failure',
      'executor could not start the transformation',
    ],
    [
      'an executor error from the stall watchdog without a check cause',
      'agent call stalled: no agent activity for 2s; aborted by the stall watchdog (SLC_STALL_TIMEOUT / stallTimeout)',
    ],
    [
      'an executor error from an interruption in prose without a check cause',
      'Interrupted while editing the file',
    ],
  ])('reports %s (compiler-10)', async (_, diagnostic) => {
    const run = vi.fn<SlcDeps['executor']['run']>(async () => ({
      status: 'error',
      diagnostics: [diagnostic],
    }));
    const result = await runSlc(['flow', source], {
      ...deps(makeAgent().agent),
      executor: { run },
    });

    expect(result.ok).toBe(false);
    expect(result.diagnostics).toEqual([
      `slc: phase "text2gears" failed at "${join(artDir, 'onboarding.gears.md')}"\n  - ${diagnostic}`,
    ]);
    expect(result.outputs).toEqual([]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(result).not.toHaveProperty('cause');
  });

  it.each([
    ['Coder prose', '401 access responses map to a status', 'invalid verdict'],
    ['Reviewer prose', 'wrote the phase', 'Error: unauthorized branch in spec'],
    ['adapter refusal', 'unexpected status 401 Unauthorized', ''],
  ])(
    'classifies only adapter evidence during review: %s',
    async (kind, coder, reviewer) => {
      const refused = kind === 'adapter refusal';
      const calls: string[] = [];
      const result = await runSlc(['flow', source], {
        ...deps(makeAgent().agent),
        executor: createConfiguredExecutor(
          { agent: 'codex', reviewer: { agent: 'claude-code' } },
          {
            cwd: srcDir,
            adapterFactory: (agent) => ({
              agent,
              async isAvailable() {
                return true;
              },
              async *run() {
                calls.push(agent);
                const event = { agent, timestamp: 1, sessionId: agent };
                if (refused) {
                  yield {
                    ...event,
                    type: 'error',
                    payload: { message: coder, recoverable: false },
                  };
                } else if (agent === 'codex') {
                  const target = join(artDir, 'onboarding.gears.md');
                  await writeFile(target, pipelineOutput(target));
                }
                yield {
                  ...event,
                  type: 'done',
                  payload: {
                    status: refused ? 'error' : 'success',
                    result: refused
                      ? 'Call failed'
                      : agent === 'codex'
                        ? 'Coder report\n' + coder
                        : 'Reviewer report\n' + reviewer,
                    usage: { toolUses: 0 },
                    durationMs: 1,
                  },
                };
              },
            }),
          },
        ),
      });
      expect(result).toMatchObject({ ok: false, outputs: [] });
      expect(result.diagnostics.join('\n')).toContain(coder);
      if (refused) {
        expect(calls).toEqual(['codex']);
        expect(result.cause?.category).toBe('environment');
      } else {
        expect(calls).toEqual(['codex', 'claude-code']);
        expect(result.diagnostics.join('\n')).toContain('malformed verdict');
        expect(result.diagnostics.join('\n')).toContain(reviewer);
        expect(result).not.toHaveProperty('cause');
      }
    },
  );

  it('fails when -o gives the output a wrong extension (phase-execution-17)', async () => {
    const { agent } = makeAgent();
    const out = join(srcDir, 'onboarding.fsm.txt'); // terminal phase declares .ts
    const result = await runSlc(['flow', source, '-o', out], deps(agent));
    expect(result.ok).toBe(false);
    expect(result.diagnostics.join('\n')).toContain('extension');
  });

  it('fails and reports when the agent blocks (phase-execution-19)', async () => {
    const { agent } = makeAgent({ block: true });
    const result = await runSlc(['flow', source], deps(agent));
    expect(result.ok).toBe(false);
    expect(result.diagnostics.join('\n')).toContain('BLOCKED');
  });

  it.each([
    ['an artifact label', 'artifact: the source names an obsolete artifact'],
    ['a transport-like message', 'API Error: HTTP 401 Unauthorized'],
  ])(
    'preserves a BLOCKED report with %s without a check cause (compiler-10)',
    async (_, diagnostic) => {
      const blocked = 'BLOCKED: the source is malformed';
      const run = vi.fn<AgentClient['run']>(async () => ({
        status: 'success',
        text: `${blocked}\n${diagnostic}`,
      }));
      const result = await runSlc(['flow', source], deps({ run }));

      expect(result.ok).toBe(false);
      expect(result.diagnostics).toEqual([
        `slc: phase "text2gears" failed at "${join(artDir, 'onboarding.gears.md')}"\n  - ${blocked}\n  - ${diagnostic}`,
      ]);
      expect(result.outputs).toEqual([]);
      expect(run).toHaveBeenCalledTimes(1);
      expect(result).not.toHaveProperty('cause');
    },
  );

  it('reports a target directory that becomes unreadable after execution (compiler-10)', async () => {
    const target = join(artDir, 'onboarding.gears.md');
    await mkdir(artDir, { mode: 0o700 });
    const permissions = inaccessibleDirectory(artDir, target);
    const run = vi.fn<SlcDeps['executor']['run']>(async () => {
      await writeFile(target, pipelineOutput(target));
      await permissions.deny();
      return { status: 'ok', diagnostics: [] };
    });

    try {
      const result = await runSlc(['flow.text2gears', source], {
        ...deps(makeAgent().agent),
        executor: { run },
      });

      expect(result.ok).toBe(false);
      expect(result.diagnostics).toEqual([
        `slc: phase "text2gears" failed at "${target}"\n  - EACCES: permission denied, lstat '${target}'`,
      ]);
      expect(result.outputs).toEqual([]);
      expect(run).toHaveBeenCalledTimes(1);
      expect(result).not.toHaveProperty('cause');
    } finally {
      await permissions.restore();
    }
  });

  it.each([
    ['without a protected source edit', false],
    ['with a protected source edit', true],
  ])(
    'reports an unreadable definitions directory after execution %s (compiler-10)',
    async (_, editSource) => {
      const definition = join(pipelineDir, 'text2gears.md');
      const definitionBytes = await readFile(definition, 'utf8');
      const target = join(artDir, 'onboarding.gears.md');
      const permissions = inaccessibleDirectory(pipelineDir, definition, {
        list: true,
      });
      const run = vi.fn<SlcDeps['executor']['run']>(async () => {
        await writeFile(target, pipelineOutput(target));
        await permissions.deny();
        if (editSource) await writeFile(source, 'tampered');
        return { status: 'ok', diagnostics: [] };
      });

      try {
        const result = await runSlc(['flow.text2gears', source], {
          ...deps(makeAgent().agent),
          executor: { run },
        });

        expect(result.ok).toBe(false);
        expect(result.outputs).toEqual([]);
        expect(run).toHaveBeenCalledTimes(1);
        expect(result.diagnostics).toHaveLength(1);
        const [header, ...reasons] = result.diagnostics[0].split('\n');
        expect(header).toBe(`slc: phase "text2gears" failed at "${target}"`);
        expect(reasons).toContain(
          `  - pipeline chain is no longer valid: EACCES: permission denied, scandir '${pipelineDir}'`,
        );
        if (editSource) {
          expect(reasons).toContain(
            `  - protected path "${source}" changed during the run`,
          );
          expect(result.cause).toEqual({
            category: 'artifact',
            source: 'compiler-diagnostic',
          });
        } else {
          expect(reasons).toContain(
            `  - EACCES: permission denied, lstat '${definition}'`,
          );
          expect(result.diagnostics[0]).not.toContain('changed during the run');
          expect(result).not.toHaveProperty('cause');
        }
      } finally {
        await permissions.restore();
      }

      expect(await readFile(definition, 'utf8')).toBe(definitionBytes);
      expect(await readFile(source, 'utf8')).toBe(
        editSource ? 'tampered' : 'prose',
      );
    },
  );

  it('fails when the agent mutates the source (phase-execution-18)', async () => {
    const { agent } = makeAgent({ mutate: source });
    const result = await runSlc(['flow', source], deps(agent));
    expect(result.ok).toBe(false);
    expect(result.diagnostics.join('\n')).toContain('changed during the run');
    expect(result.cause?.category).toBe('artifact');
  });

  it('fails when the agent mutates a phase definition (phase-execution-18)', async () => {
    const { agent } = makeAgent({ mutate: join(pipelineDir, 'text2gears.md') });
    const result = await runSlc(['flow', source], deps(agent));
    expect(result.ok).toBe(false);
    expect(result.diagnostics.join('\n')).toContain('text2gears.md');
  });

  it('fails when the agent mutates a link object (phase-execution-18)', async () => {
    await mkdir(artDir, { recursive: true });
    const object = join(artDir, 'onboarding.fsm.ts');
    await writeFile(object, 'fsm');
    await writeFile(join(srcDir, 'runner.ts'), 'runner');
    const { agent } = makeAgent({ mutate: object });
    const result = await runSlc(
      ['flow.link', object, join(srcDir, 'runner.ts')],
      deps(agent),
    );
    expect(result.ok).toBe(false);
    expect(result.diagnostics.join('\n')).toContain('changed during the run');
  });

  it('leaves an unrelated import unchanged and fails it (pipeline-41, verification-19)', async () => {
    await mkdir(artDir, { recursive: true });
    const object = join(artDir, 'onboarding.fsm.ts');
    await writeFile(object, 'fsm');
    await writeFile(join(artDir, 'missing.ts'), 'not a link object');
    await writeFile(join(srcDir, 'runner.ts'), 'runner');
    const agent: AgentClient = {
      run: async ({ prompt }) => {
        const match = /artifact to write: (.+)/.exec(prompt);
        if (match)
          await writeFile(
            match[1].trim(),
            "import './missing.js';\nexport default 1;\n",
          );
        return { status: 'success', text: 'wrote the artifact' };
      },
    };
    const result = await runSlc(
      ['flow.link', object, join(srcDir, 'runner.ts')],
      deps(agent),
    );
    expect(result.ok).toBe(false);
    expect(result.diagnostics.join('\n')).toContain('./missing.js');
    expect(result.diagnostics.join('\n')).toContain('verification-18');
    expect(await readFile(join(artDir, 'onboarding.run.ts'), 'utf8')).toContain(
      "import './missing.js'",
    );
  });

  it('settles and reports a linked import on its TypeScript sibling (pipeline-41)', async () => {
    await mkdir(artDir, { recursive: true });
    const object = join(artDir, 'onboarding.fsm.ts');
    await writeFile(object, 'fsm');
    await writeFile(join(srcDir, 'runner.ts'), 'runner');
    const agent: AgentClient = {
      run: async ({ prompt }) => {
        const match = /artifact to write: (.+)/.exec(prompt);
        if (match)
          await writeFile(
            match[1].trim(),
            "import { machine } from './onboarding.fsm.js';\n" +
              "export { machine as linkedMachine } from './onboarding.fsm.js';\n" +
              'export default machine;\n',
          );
        return { status: 'success', text: 'wrote the artifact' };
      },
    };
    const result = await runSlc(
      ['flow.link', object, join(srcDir, 'runner.ts')],
      deps(agent),
    );
    const linked = join(artDir, 'onboarding.run.ts');
    expect(result.ok).toBe(true);
    expect(await readFile(linked, 'utf8')).toContain(
      "from './onboarding.fsm.ts'",
    );
    expect(
      result.diagnostics.filter(
        (diagnostic) =>
          diagnostic ===
          `linked module ${linked} reconciled link-object import ` +
            `"./onboarding.fsm.js" to "./onboarding.fsm.ts" (pipeline-40)`,
      ),
    ).toHaveLength(2);
  });

  it('settles and reports a linked import on its JavaScript sibling (pipeline-41)', async () => {
    await mkdir(artDir, { recursive: true });
    const object = join(artDir, 'onboarding.fsm.ts');
    await writeFile(object, 'fsm source');
    await writeFile(join(artDir, 'onboarding.fsm.js'), 'fsm build');
    await writeFile(join(srcDir, 'runner.ts'), 'runner');
    const agent: AgentClient = {
      run: async ({ prompt }) => {
        const match = /artifact to write: (.+)/.exec(prompt);
        if (match)
          await writeFile(
            match[1].trim(),
            "import { machine } from './onboarding.fsm.ts';\nexport default machine;\n",
          );
        return { status: 'success', text: 'wrote the artifact' };
      },
    };
    const result = await runSlc(
      ['flow.link', object, join(srcDir, 'runner.ts')],
      deps(agent),
    );
    const linked = join(artDir, 'onboarding.run.ts');
    expect(result.ok).toBe(true);
    expect(await readFile(linked, 'utf8')).toContain(
      "from './onboarding.fsm.js'",
    );
    expect(result.diagnostics).toContain(
      `linked module ${linked} reconciled link-object import ` +
        `"./onboarding.fsm.ts" to "./onboarding.fsm.js" (pipeline-40)`,
    );
  });

  it('fails the link when the emitted target is not a regular file', async () => {
    await mkdir(artDir, { recursive: true });
    const object = join(artDir, 'onboarding.fsm.ts');
    await writeFile(object, 'fsm');
    await writeFile(join(srcDir, 'runner.ts'), 'runner');
    const agent: AgentClient = {
      run: async ({ prompt }) => {
        const match = /artifact to write: (.+)/.exec(prompt);
        if (match) await mkdir(match[1].trim(), { recursive: true });
        return { status: 'success', text: 'wrote the artifact' };
      },
    };
    const result = await runSlc(
      ['flow.link', object, join(srcDir, 'runner.ts')],
      deps(agent),
    );
    expect(result.ok).toBe(false);
    const report = result.diagnostics.join('\n');
    expect(report).toContain('is not a regular file');
  });

  it('accepts a link whose relative imports resolve beside the module (verification-19)', async () => {
    await mkdir(artDir, { recursive: true });
    const object = join(artDir, 'onboarding.fsm.ts');
    await writeFile(object, 'fsm');
    await writeFile(join(srcDir, 'runner.ts'), 'runner');
    const agent: AgentClient = {
      run: async ({ prompt }) => {
        const match = /artifact to write: (.+)/.exec(prompt);
        if (match) {
          const target = match[1].trim();
          await writeFile(join(dirname(target), 'helper.ts'), 'export {};\n');
          await writeFile(target, "import './helper.ts';\nexport default 1;\n");
        }
        return { status: 'success', text: 'wrote the artifact' };
      },
    };
    const result = await runSlc(
      ['flow.link', object, join(srcDir, 'runner.ts')],
      deps(agent),
    );
    expect(result.ok).toBe(true);
  });

  it('fails when a phase filename disagrees with its ## Formats (pipeline-23)', async () => {
    const badDir = join(root, 'badname');
    await mkdir(badDir);
    // Named text2gears.md but declares target fsm, so the expected name is text2fsm.md.
    await writeFile(
      join(badDir, 'text2gears.md'),
      formats('text', '.md', 'fsm', '.ts'),
    );
    const { agent } = makeAgent();
    const result = await runSlc(['x', source], {
      ...deps(agent),
      resolver: () => [badDir],
    });
    expect(result.ok).toBe(false);
    expect(result.diagnostics.join('\n')).toContain('text2gears.md');
    expect(result.outputs).toEqual([]);
  });

  it('fails when the agent breaks the chain mid-run (phase-execution-22)', async () => {
    const { agent } = makeAgent({ add: join(pipelineDir, 'text2foo.md') });
    const result = await runSlc(['flow', source], deps(agent));
    expect(result.ok).toBe(false);
    expect(result.diagnostics.join('\n')).toContain('no longer valid');
  });

  it('fails on an invalid pipeline chain (pipeline-21)', async () => {
    const broken = join(root, 'broken');
    await mkdir(broken);
    await writeFile(join(broken, 'a2b.md'), formats('a', '.md', 'b', '.md'));
    await writeFile(join(broken, 'c2d.md'), formats('c', '.md', 'd', '.md'));
    const { agent } = makeAgent();
    const result = await runSlc(['broken', source], deps(agent));
    expect(result.ok).toBe(false);
    expect(result.diagnostics.length).toBeGreaterThan(0);
    expect(result.outputs).toEqual([]);
  });

  it('fails on conflicting extensions before execution (pipeline-21)', async () => {
    await writeFile(
      join(pipelineDir, 'gears2fsm.md'),
      formats('gears', '.txt', 'fsm', '.ts'),
    );
    const dependencies = deps(makeAgent().agent);
    const run = vi.spyOn(dependencies.executor, 'run');
    const result = await runSlc(['flow', source], dependencies);

    expect(result.ok).toBe(false);
    expect(result.diagnostics).toEqual([
      'format "gears" declares conflicting extensions: ".txt" (in gears2fsm) vs ".md" (in text2gears)',
    ]);
    expect(result.outputs).toEqual([]);
    expect(run).not.toHaveBeenCalled();
    expect(result).not.toHaveProperty('cause');
  });

  it('fails on an unresolved pipeline reference (pipeline-27)', async () => {
    const dependencies = deps(makeAgent().agent);
    const run = vi.spyOn(dependencies.executor, 'run');
    const result = await runSlc(['missing', source], dependencies);

    expect(result.ok).toBe(false);
    expect(result.diagnostics).toEqual([
      'pipeline reference "missing" did not resolve to a pipeline directory',
    ]);
    expect(result.outputs).toEqual([]);
    expect(run).not.toHaveBeenCalled();
    expect(result).not.toHaveProperty('cause');
  });

  it('fails on an ambiguous pipeline reference (pipeline-27)', async () => {
    const { agent } = makeAgent();
    const ambiguous: SlcDeps = {
      ...deps(agent),
      resolver: () => [pipelineDir, join(root, 'pipe-2')],
    };
    const result = await runSlc(['flow', source], ambiguous);
    expect(result.ok).toBe(false);
    expect(result.diagnostics.join('\n')).toContain('flow'); // names the reference
    expect(result.outputs).toEqual([]);
  });

  it('fails on a non-entry source whose name matches no form (pipeline-22)', async () => {
    // An entry source with a foreign extension is a raw input now (pipeline-39);
    // only non-entry sources keep the strict refusal (DR-014).
    const badSource = join(srcDir, 'onboarding.txt');
    await writeFile(badSource, 'prose');
    const { agent } = makeAgent();
    const result = await runSlc(['flow.gears2fsm', badSource], deps(agent));
    expect(result.ok).toBe(false);
    expect(result.diagnostics.length).toBeGreaterThan(0);
    expect(result.outputs).toEqual([]);
  });

  it('fails on a malformed invocation', async () => {
    const { agent } = makeAgent();
    const result = await runSlc([], deps(agent));
    expect(result.ok).toBe(false);
  });
});
