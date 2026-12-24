// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import {
  access,
  link,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  createConfiguredExecutor,
  type AdapterFactory,
} from '../src/config.js';
import type { PhaseExecutor } from '../src/execution.js';
import {
  createPipelineResolver,
  withReservedPipelines,
} from '../src/resolver.js';
import { runSlc, type SlcDeps } from '../src/runner.js';

import { GEARS as FSM_GEARS, fsm, repository } from './task-fsm-fixture.js';

type Decl = readonly [format: string, ext: string];
const definition = (name: string, source: Decl, target: Decl) =>
  `# Phase ${name}\n\n## Formats\n\n| Role | Format | Extension |\n| --- | --- | --- |\n| source | ${source[0]} | ${source[1]} |\n| target | ${target[0]} | ${target[1]} |\n`;
const TEXT: Decl = ['text', '.md'];
const GEARS_MD: Decl = ['gears', '.md'];
const FSM_TS: Decl = ['fsm', '.ts'];
const PLAYBOOK: Decl = ['playbook', '.ts'];

const envelope = (reason: string) =>
  JSON.stringify({
    dispositions: [{ finding: 1, decision: 'accept', reason }],
    result: 'Wrote the corrected artifact.',
  });
const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

/** A configured interpreted Coder whose every call is one scripted write. */
function scripted(
  root: string,
  write: (call: {
    phase: string;
    occurrence: number;
    prompt: string;
    target: string;
  }) => Promise<void>,
): PhaseExecutor {
  const byPhase = new Map<string, number>();
  const factory: AdapterFactory = (agent) => ({
    agent,
    async isAvailable() {
      return true;
    },
    async *run(prompt) {
      const phase = prompt.match(/^# Phase (\S+)/m)![1];
      const target = prompt.match(/^- artifact to write: (.+)$/m)![1];
      const occurrence = (byPhase.get(phase) ?? 0) + 1;
      byPhase.set(phase, occurrence);
      await write({ phase, occurrence, prompt, target });
      yield {
        type: 'done',
        agent,
        timestamp: 1,
        sessionId: `session-${phase}`,
        payload: {
          status: 'success',
          result:
            occurrence === 1 ? 'Wrote the artifact.' : envelope('Restored it.'),
          usage: { inputTokens: 0, outputTokens: 0, toolUses: 0 },
          durationMs: 1,
        },
      } as never;
    },
  });
  return createConfiguredExecutor(
    { agent: 'codex' },
    { cwd: root, adapterFactory: factory },
  );
}

describe('format checks follow the format (DR-075)', () => {
  let root: string;
  let pipeline: string;
  const calls: string[] = [];
  const deps = (executor: PhaseExecutor): SlcDeps => ({
    cwd: root,
    resolver: () => [pipeline],
    executor,
  });
  const phase = (name: string, source: Decl, target: Decl) =>
    writeFile(join(pipeline, `${name}.md`), definition(name, source, target));
  /** A custom executor writing one fixed artifact per phase definition. */
  const writing = (
    artifacts: Record<string, string>,
    effect?: (name: string) => Promise<void>,
  ): PhaseExecutor => ({
    async run(request) {
      const name = basename(request.definitionPath, '.md');
      calls.push(name);
      await effect?.(name);
      await writeFile(
        request.kind === 'compile' ? request.target : request.linked,
        artifacts[name],
      );
      return { status: 'ok' };
    },
  });

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'slc-format-checks-'));
    pipeline = join(root, 'pipeline');
    await mkdir(pipeline);
    await symlink(
      join(repository, 'node_modules'),
      join(root, 'node_modules'),
      'dir',
    );
    calls.length = 0;
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  describe('the chain exit a full-pipeline link accepts (pipeline-44)', () => {
    let source: string;
    beforeEach(async () => {
      await phase('gears2fsm', GEARS_MD, FSM_TS);
      source = join(root, 'task.gears.md');
      await writeFile(source, FSM_GEARS);
      await writeFile(join(root, 'target.ts'), 'export {};\n');
    });
    const artifacts = {
      gears2fsm: fsm(),
      fsm2diagram: 'work --> done\n',
      link: 'export {};\n',
    };

    it.each([
      {
        mismatch: 'format token',
        chain: '"diagram" (.md)',
        link: '"fsm" (.ts)',
        arrange: async () => {
          await phase('fsm2diagram', FSM_TS, ['diagram', '.md']);
          await phase('link', FSM_TS, PLAYBOOK);
        },
      },
      {
        mismatch: 'extension alone',
        chain: '"fsm" (.ts)',
        link: '"fsm" (.js)',
        arrange: () => phase('link', ['fsm', '.js'], PLAYBOOK),
      },
    ])(
      'refuses a link source differing by $mismatch before any phase runs',
      async ({ chain, link, arrange }) => {
        await arrange();
        const result = await runSlc(
          ['flow', source, '--link', join(root, 'target.ts')],
          deps(writing(artifacts)),
        );
        expect(result.ok).toBe(false);
        const report = result.diagnostics.join('\n');
        expect(report).toContain(chain);
        expect(report).toContain(link);
        expect(calls).toEqual([]);
        expect(await exists(join(root, 'task.flow'))).toBe(false);
      },
    );

    it('leaves a direct link of the chain-exit object to the link phase', async () => {
      await phase('fsm2diagram', FSM_TS, ['diagram', '.md']);
      await phase('link', FSM_TS, PLAYBOOK);
      const object = join(root, 'task.diagram.md');
      await writeFile(object, artifacts.fsm2diagram);
      const result = await runSlc(
        ['flow.link', object, join(root, 'target.ts')],
        deps(writing(artifacts)),
      );
      expect(result, JSON.stringify(result.diagnostics)).toMatchObject({
        ok: true,
      });
      expect(calls).toEqual(['link']);
    });
  });

  describe('Source fidelity after a GEARS pass (phase-execution-75)', () => {
    const SOURCE =
      'Repeat the workflow.\n\n```markdown\nDo the work exactly as authored.\n```\n';
    const CONSERVANT =
      '# Task\n\n### TASK-1\n\nWhen work starts, Captain shall act:\n\n> Do the work exactly as authored.\n\nResults:\n- `done`: The work completed.\n';
    const ALTERED = CONSERVANT.replace('exactly', 'roughly');
    const FINDING =
      'source instruction fragment at line 3 was dropped or changed';
    const artifacts = {
      normalize: SOURCE,
      text2gears: CONSERVANT,
      optimize: ALTERED,
      gears2output: 'output\n',
    };
    let source: string;
    beforeEach(async () => {
      await phase('text2gears', TEXT, GEARS_MD);
      await phase('optimize', GEARS_MD, GEARS_MD);
      await phase('gears2output', GEARS_MD, ['output', '.md']);
      source = join(root, 'task.md');
      await writeFile(source, SOURCE);
    });

    it('returns an altered authored fragment to the pass that made it', async () => {
      const prompts: string[] = [];
      const result = await runSlc(
        ['flow', source],
        deps(
          scripted(root, async (call) => {
            calls.push(call.phase);
            if (call.phase === 'optimize') prompts.push(call.prompt);
            await writeFile(
              call.target,
              call.phase === 'optimize' && call.occurrence > 1
                ? CONSERVANT
                : artifacts[call.phase as keyof typeof artifacts],
            );
          }),
        ),
      );
      expect(result, JSON.stringify(result.diagnostics)).toMatchObject({
        ok: true,
      });
      expect(calls).toEqual([
        'text2gears',
        'optimize',
        'optimize',
        'gears2output',
      ]);
      expect(prompts[1]).toContain('FINDINGS:');
      expect(prompts[1]).toContain(FINDING);
      expect(await readFile(source, 'utf8')).toBe(SOURCE);
    });

    it('fails the pass on a surviving alteration before its consumer', async () => {
      const result = await runSlc(['flow', source], deps(writing(artifacts)));
      expect(result.ok).toBe(false);
      const report = result.diagnostics.join('\n');
      expect(report).toContain('phase "optimize" failed');
      expect(report).toContain(FINDING);
      // The report names the file the finding was made against
      // (phase-execution-78).
      expect(report).toContain(
        `this pass's output is checked against ${source}`,
      );
      expect(calls).toEqual(['text2gears', 'optimize']);
    });

    it('resumes a stopped pass against the Source the run checked it against (incremental-compilation-34)', async () => {
      const failed = await runSlc(['flow', source], deps(writing(artifacts)));
      const resume = `resume from the last accepted target with: slc flow.optimize ${join(root, 'task.flow', 'task.gears.raw.md')} -o ${join(root, 'task.flow', 'task.gears.md')} --upstream ${source}`;
      expect(failed.diagnostics).toContain(resume);
      const argv = resume.slice(resume.indexOf('slc ') + 4).split(' ');
      const replayed = await runSlc(argv, deps(writing(artifacts)));
      expect(replayed.ok).toBe(false);
      expect(replayed.diagnostics.join('\n')).toContain(FINDING);
      const repaired = await runSlc(
        argv,
        deps(writing({ ...artifacts, optimize: CONSERVANT })),
      );
      expect(repaired, JSON.stringify(repaired.diagnostics)).toMatchObject({
        ok: true,
      });
    });

    it('checks the pass against the normalized Source of a raw input', async () => {
      const raw = join(root, 'task.txt');
      await writeFile(raw, 'Do the work, then repeat the workflow.\n');
      const result = await runSlc(['flow', raw], deps(writing(artifacts)));
      expect(result.ok).toBe(false);
      const report = result.diagnostics.join('\n');
      expect(report).toContain(FINDING);
      expect(report).toContain(
        `this pass's output is checked against ${join(root, 'task.flow', 'task.text.md')}`,
      );
      expect(calls).toEqual(['normalize', 'text2gears', 'optimize']);
    });

    it('names the Source where a configured Coder leaves the alteration', async () => {
      const result = await runSlc(
        ['flow', source],
        deps(
          scripted(root, async (call) => {
            calls.push(call.phase);
            await writeFile(
              call.target,
              artifacts[call.phase as keyof typeof artifacts],
            );
          }),
        ),
      );
      expect(result.ok).toBe(false);
      const report = result.diagnostics.join('\n');
      expect(report).toContain('phase "optimize" failed');
      expect(report).toContain(FINDING);
      expect(report).toContain(
        `this pass's output is checked against ${source}`,
      );
      expect(calls).not.toContain('gears2output');
    });

    it('names the Source where a retained pass output fails its recheck', async () => {
      // Authoring the quoted line as a fragment changes the Source but not
      // the GEARS written from it, so the pass output is reused.
      await writeFile(source, 'Repeat the workflow.\n');
      const first = await runSlc(['flow', source], deps(writing(artifacts)));
      expect(first, first.diagnostics.join('\n')).toMatchObject({ ok: true });
      calls.length = 0;
      await writeFile(source, SOURCE);
      const result = await runSlc(['flow', source], {
        ...deps(writing(artifacts)),
        revalidateReuse: true,
      });
      expect(result.ok).toBe(false);
      const report = result.diagnostics.join('\n');
      expect(report).toContain('phase "optimize" failed');
      expect(report).toContain('retained artifact revalidation failed');
      expect(report).toContain(FINDING);
      expect(report).toContain(
        `this pass's output is checked against ${source}`,
      );
      expect(calls).toEqual(['text2gears']);
    });

    it('refuses a pass that edits the Source it is checked against', async () => {
      const raw = join(root, 'task.txt');
      await writeFile(raw, 'Do the work, then repeat the workflow.\n');
      const normalized = join(root, 'task.flow', 'task.text.md');
      const result = await runSlc(
        ['flow', raw],
        deps(
          writing(artifacts, async (name) => {
            if (name === 'optimize')
              await writeFile(normalized, SOURCE.replace('exactly', 'roughly'));
          }),
        ),
      );
      expect(result.ok).toBe(false);
      expect(result.diagnostics.join('\n')).toContain(
        `protected path "${normalized}" changed during the run`,
      );
      expect(calls).toEqual(['normalize', 'text2gears', 'optimize']);
    });

    it('keeps the reserved slc pipeline and a standalone pass ungated', async () => {
      const reserved = await runSlc(['slc', source], deps(writing(artifacts)));
      expect(reserved, JSON.stringify(reserved.diagnostics)).toMatchObject({
        ok: true,
      });
      const input = join(root, 'task.gears.md');
      await writeFile(input, CONSERVANT);
      const standalone = await runSlc(
        ['flow.optimize', input],
        deps(writing(artifacts)),
      );
      expect(standalone, JSON.stringify(standalone.diagnostics)).toMatchObject({
        ok: true,
      });
    });
  });

  describe('the file a pass run alone is checked against (pipeline-46)', () => {
    const SOURCE =
      'Repeat the workflow.\n\n```markdown\nDo the work exactly as authored.\n```\n';
    const ALTERED =
      '# Task\n\n### TASK-1\n\nWhen work starts, Captain shall act:\n\n> Do the work roughly as authored.\n\nResults:\n- `done`: The work completed.\n';
    let text: string;
    let gears: string;
    beforeEach(async () => {
      await phase('text2gears', TEXT, GEARS_MD);
      await phase('optimize', GEARS_MD, GEARS_MD);
      await phase('gears2fsm', GEARS_MD, FSM_TS);
      await phase('tidy', FSM_TS, FSM_TS);
      await phase('fsm2output', FSM_TS, ['output', '.md']);
      await phase('polish', ['output', '.md'], ['output', '.md']);
      text = join(root, 'authored.md');
      gears = join(root, 'task.gears.md');
      await writeFile(text, SOURCE);
      await writeFile(gears, ALTERED);
    });

    it('checks a gears pass for Source fidelity against the named Source', async () => {
      const result = await runSlc(
        ['flow.optimize', gears, '--upstream', text],
        deps(writing({ optimize: ALTERED })),
      );
      expect(result.ok).toBe(false);
      const report = result.diagnostics.join('\n');
      expect(report).toContain(
        'source instruction fragment at line 3 was dropped or changed',
      );
      expect(report).toContain(`this pass's output is checked against ${text}`);
      expect(calls).toEqual(['optimize']);
    });

    it('checks an fsm pass against the named GEARS in place of its sibling', async () => {
      const named = join(root, 'elsewhere.md');
      const input = join(root, 'task.fsm.ts');
      await writeFile(named, FSM_GEARS);
      await writeFile(input, fsm());
      const stated: (string | undefined)[] = [];
      const result = await runSlc(['flow.tidy', input, '--upstream', named], {
        ...deps(writing({})),
        executor: {
          async run(request) {
            stated.push(request.outputContract);
            if (request.kind === 'compile')
              await writeFile(
                request.target,
                fsm(false, 'Carry out <boss-intent> at once.'),
              );
            return { status: 'ok' };
          },
        },
      });
      expect(result.ok).toBe(false);
      const report = result.diagnostics.join('\n');
      expect(report).toContain('TASK-1');
      expect(report).toContain(
        `this pass's output is checked against ${named}`,
      );
      expect(stated[0]).toContain(`'check' 'fsm' '${named}'`);
    });

    it.each([
      {
        refused: 'a missing file',
        argv: () => [
          'flow.optimize',
          gears,
          '--upstream',
          join(root, 'absent'),
        ],
        names: 'absent',
        category: 'unverified',
      },
      {
        refused: 'a directory',
        argv: () => ['flow.optimize', gears, '--upstream', pipeline],
        names: 'pipeline',
        category: 'unverified',
      },
      {
        refused: "a gears pass's own source",
        argv: () => ['flow.optimize', gears, '--upstream', gears],
        names: `--upstream names the pass's own source`,
        expects: 'the Source',
      },
      {
        refused: "a link to a gears pass's own source",
        argv: async () => {
          await symlink(gears, join(root, 'alias.md'));
          return ['flow.optimize', gears, '--upstream', join(root, 'alias.md')];
        },
        names: `--upstream names the pass's own source`,
        expects: 'the Source',
      },
      {
        refused: "a hard link to a gears pass's own source",
        argv: async () => {
          await link(gears, join(root, 'twin.md'));
          return ['flow.optimize', gears, '--upstream', join(root, 'twin.md')];
        },
        names: `--upstream names the pass's own source`,
        expects: 'the Source',
      },
      {
        refused: "a link to an fsm pass's own source",
        argv: async () => {
          await writeFile(join(root, 'task.fsm.ts'), fsm());
          await symlink(join(root, 'task.fsm.ts'), join(root, 'alias.ts'));
          return [
            'flow.tidy',
            join(root, 'task.fsm.ts'),
            '--upstream',
            join(root, 'alias.ts'),
          ];
        },
        names: `--upstream names the pass's own source`,
        expects: 'the GEARS',
      },
      {
        refused: "an fsm pass's own source",
        argv: async () => {
          await writeFile(join(root, 'task.fsm.ts'), fsm());
          return [
            'flow.tidy',
            join(root, 'task.fsm.ts'),
            '--upstream',
            join(root, 'task.fsm.ts'),
          ];
        },
        names: `--upstream names the pass's own source`,
        expects: 'the GEARS',
      },
      {
        refused: 'a pass of the reserved slc meta-pipeline',
        argv: () => ['slc.optimize', gears, '--upstream', text],
        names: '--upstream is not valid for pass "optimize"',
      },
      {
        refused: 'a pass of a format checked against no other file',
        argv: () => [
          'flow.polish',
          join(root, 'task.output.md'),
          '--upstream',
          text,
        ],
        names: '--upstream is not valid for pass "polish"',
      },
      {
        refused: 'a phase that is not a pass',
        argv: () => ['flow.text2gears', text, '--upstream', text],
        names: '--upstream is only valid for a pass',
      },
      {
        refused: 'a full invocation',
        argv: () => ['flow', text, '--upstream', text],
        names: '--upstream is only valid for a single pass invocation',
      },
      {
        refused: 'a full-link invocation',
        argv: () => ['flow', text, '--link', text, '--upstream', text],
        names: '--upstream is only valid for a single pass invocation',
      },
      {
        refused: 'a direct-link invocation',
        argv: () => ['flow.link', gears, text, '--upstream', text],
        names: '--upstream is only valid for a single pass invocation',
      },
      {
        refused: 'a --complete invocation',
        argv: () => ['playbook', text, '--complete', '--upstream', text],
        names: '--upstream is only valid for a single pass invocation',
      },
      {
        refused: 'a repeated option',
        argv: () => [
          'flow.optimize',
          gears,
          '--upstream',
          text,
          '--upstream',
          text,
        ],
        names: 'repeated --upstream',
      },
    ])('refuses the option on $refused', async (refusal) => {
      const { names, category, expects } = refusal as {
        names: string;
        category?: string;
        expects?: string;
      };
      await writeFile(join(root, 'task.output.md'), 'output\n');
      const argv = await refusal.argv();
      const before = await readdir(root);
      const result = await runSlc(
        argv,
        deps(writing({ optimize: ALTERED, polish: 'output\n' })),
      );
      expect(result.ok).toBe(false);
      expect(result.diagnostics.join('\n')).toContain(names);
      // The refusal says which file the option expects instead.
      if (expects !== undefined)
        expect(result.diagnostics.join('\n')).toContain(expects);
      expect(calls).toEqual([]);
      // A refusal decided from the invocation alone leaves nothing behind.
      if (category === undefined) expect(await readdir(root)).toEqual(before);
      else expect(result.cause?.category).toBe(category);
    });

    it('snapshots the named file in a managed attempt and refuses a directory (standalone-compilation-13)', async () => {
      const managed = (upstream: string) =>
        runSlc(['playbook.optimize', gears, '--upstream', upstream], {
          cwd: root,
          resolver: withReservedPipelines(
            createPipelineResolver([join(repository, 'pipelines')]),
          ),
          executor: writing({ optimize: ALTERED }),
        });
      const result = await managed(text);
      expect(result.ok).toBe(false);
      expect(calls).toEqual(['optimize']);
      const attempts = join(root, 'task.playbook', '.slc', 'attempts');
      const [attempt] = await readdir(attempts);
      expect(
        await readFile(
          join(attempts, attempt, '0002-upstream-authored.md'),
          'utf8',
        ),
      ).toBe(SOURCE);
      calls.length = 0;
      const refused = await managed(pipeline);
      expect(refused.ok).toBe(false);
      expect(refused.cause?.category).toBe('unverified');
      expect(refused.diagnostics.join('\n')).toContain(pipeline);
      expect(calls).toEqual([]);
    }, 60_000);
  });

  describe('an FSM pass is checked as its producer is (phase-execution-76)', () => {
    const DRIFTED = fsm(false, 'Carry out <boss-intent> at once.');
    const operation = (gears: string, target: string) =>
      `'check' 'fsm' '${gears}' '${target}'`;
    let source: string;
    let canonical: string;
    let raw: string;
    beforeEach(async () => {
      await phase('gears2fsm', GEARS_MD, FSM_TS);
      await phase('tidy', FSM_TS, FSM_TS);
      source = join(root, 'task.gears.md');
      canonical = join(root, 'task.flow', 'task.fsm.ts');
      raw = join(root, 'task.flow', 'task.fsm.raw.ts');
      await writeFile(source, FSM_GEARS);
    });

    it('names the producing GEARS and fails a surviving nonconformant pass output before any link call', async () => {
      await phase('link', FSM_TS, PLAYBOOK);
      await writeFile(join(root, 'target.ts'), 'export {};\n');
      const artifacts: Record<string, string> = {
        gears2fsm: fsm(),
        tidy: DRIFTED,
        link: 'export {};\n',
      };
      const stated: (string | undefined)[] = [];
      const result = await runSlc(
        ['flow', source, '--link', join(root, 'target.ts')],
        deps({
          async run(request) {
            const name = basename(request.definitionPath, '.md');
            calls.push(name);
            if (name === 'tidy') stated.push(request.outputContract);
            if (request.kind !== 'compile')
              throw new Error('link must never run');
            await writeFile(request.target, artifacts[name]);
            return { status: 'ok' };
          },
        }),
      );
      expect(result.ok).toBe(false);
      const report = result.diagnostics.join('\n');
      expect(report).toContain('phase "tidy" failed');
      expect(report).toContain('TASK-1');
      expect(report).toContain(
        `this pass's output is checked against ${source}`,
      );
      expect(calls).toEqual(['gears2fsm', 'tidy']);
      expect(stated[0]).toContain(operation(source, canonical));
      expect(stated[0]).not.toContain(`'check' 'fsm' '${raw}'`);
      // The Source of a `gears`-entry pipeline is no sibling of the FSM, so the
      // resume line has to name it (incremental-compilation-34).
      expect(result.diagnostics).toContain(
        `resume from the last accepted target with: slc flow.tidy ${raw} -o ${canonical} --upstream ${source}`,
      );
    });

    it('repairs a nonconformant standalone pass output against its GEARS sibling', async () => {
      const input = join(root, 'task.fsm.ts');
      const output = join(root, 'task.flow', 'task.fsm.opt.ts');
      await writeFile(input, fsm());
      const prompts: string[] = [];
      const result = await runSlc(
        ['flow.tidy', input],
        deps(
          scripted(root, async (call) => {
            calls.push(call.phase);
            prompts.push(call.prompt);
            await writeFile(
              call.target,
              call.occurrence === 1 ? DRIFTED : fsm(),
            );
          }),
        ),
      );
      expect(result, JSON.stringify(result.diagnostics)).toMatchObject({
        ok: true,
      });
      expect(calls).toEqual(['tidy', 'tidy']);
      expect(prompts[0]).toContain(operation(source, output));
      expect(prompts[1]).toContain('FINDINGS:');
      expect(prompts[1]).toContain('TASK-1');
      expect(await readFile(output, 'utf8')).toBe(fsm());
      expect(await readFile(input, 'utf8')).toBe(fsm());
    });

    it('resumes a stopped pass against the GEARS no sibling supplies (incremental-compilation-34)', async () => {
      const failed = await runSlc(
        ['flow', source],
        deps(writing({ gears2fsm: fsm(), tidy: DRIFTED })),
      );
      const resume = `resume from the last accepted target with: slc flow.tidy ${raw} -o ${canonical} --upstream ${source}`;
      expect(failed.diagnostics).toContain(resume);
      expect(await exists(join(root, 'task.flow', 'task.gears.md'))).toBe(
        false,
      );
      calls.length = 0;
      const replayed = await runSlc(
        resume.slice(resume.indexOf('slc ') + 4).split(' '),
        deps(writing({ tidy: DRIFTED })),
      );
      expect(replayed.ok).toBe(false);
      const report = replayed.diagnostics.join('\n');
      expect(report).toContain('phase "tidy" failed');
      expect(report).toContain('TASK-1');
      expect(calls).toEqual(['tidy']);
    }, 60_000);

    it('fails a pass that edits the GEARS it is checked against', async () => {
      const input = join(root, 'task.fsm.ts');
      await writeFile(input, fsm());
      const result = await runSlc(
        ['flow.tidy', input],
        deps(
          writing({ tidy: DRIFTED }, () =>
            writeFile(source, FSM_GEARS.replace('.\n', ' at once.\n')),
          ),
        ),
      );
      expect(result.ok).toBe(false);
      expect(result.diagnostics.join('\n')).toContain(
        `protected path "${source}" changed during the run`,
      );
    });

    it('refuses a standalone pass whose GEARS sibling is malformed', async () => {
      const input = join(root, 'task.fsm.ts');
      await writeFile(input, fsm());
      await writeFile(
        source,
        '### TASK-1\n\nWhen work starts, Captain shall act:\n\n> Do the work.\n\nResults:\n- `done`: The work completed.\n\nRepeat the workflow twice.\n',
      );
      const result = await runSlc(
        ['flow.tidy', input],
        deps(writing({ tidy: fsm() })),
      );
      expect(result.ok).toBe(false);
      expect(result.diagnostics.join('\n')).toContain(
        `invalid GEARS source: ${source}`,
      );
      expect(calls).toEqual([]);
    });

    it('refuses a standalone pass whose GEARS sibling is absent', async () => {
      const input = join(root, 'task.fsm.ts');
      await writeFile(input, fsm());
      await rm(source);
      const result = await runSlc(
        ['flow.tidy', input],
        deps(writing({ tidy: fsm() })),
      );
      expect(result.ok).toBe(false);
      expect(result.cause?.category).toBe('unverified');
      const report = result.diagnostics.join('\n');
      expect(report).toContain(source);
      expect(report).toContain('--upstream');
      expect(calls).toEqual([]);
    });

    it('states no check operation where no phase produces FSM from GEARS', async () => {
      await rm(join(pipeline, 'gears2fsm.md'));
      await phase('text2fsm', TEXT, FSM_TS);
      const text = join(root, 'task.md');
      await writeFile(text, 'Carry out the intent.\n');
      const prompts: string[] = [];
      const result = await runSlc(
        ['flow', text],
        deps(
          scripted(root, async (call) => {
            calls.push(call.phase);
            prompts.push(call.prompt);
            await writeFile(
              call.target,
              call.phase === 'tidy' ? DRIFTED : fsm(),
            );
          }),
        ),
      );
      expect(result, JSON.stringify(result.diagnostics)).toMatchObject({
        ok: true,
      });
      expect(calls).toEqual(['text2fsm', 'tidy']);
      for (const prompt of prompts) expect(prompt).not.toContain("'check'");
    });
  });
});
