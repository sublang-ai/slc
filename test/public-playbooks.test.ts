// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { existsSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import type { PlaybookRunResult } from '@sublang/playbook/runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  rolelessSource,
  rolelessGears,
  rolelessFsm,
  rolelessLinked,
} from './fixtures/roleless-script-artifact.js';
import {
  cli,
  CompilerHost,
  written,
  type Work,
} from './public-playbooks-host.js';

const source = rolelessSource('');
const gears = rolelessGears('');
const phases = [
  'slc-normalize',
  'slc-text2gears',
  'slc-prefix',
  'slc-gears2fsm',
  'slc-link',
];
const quote = (text: string) =>
  text
    .split('\n')
    .map((line) => '> ' + line)
    .join('\n');

let cwd: string;
const path = (file: string) => resolve(cwd, file);
const artifact = (suffix: string) => path('flow.playbook/flow.' + suffix);

beforeEach(async () => {
  cwd = await realpath(await mkdtemp(join(tmpdir(), 'public slc-')));
  await writeFile(path('slc'), `#!/bin/sh\nexec node "$TEST_SLC_CLI" "$@"\n`, {
    mode: 0o755,
  });
  vi.stubEnv('TEST_SLC_CLI', cli);
  vi.stubEnv('PATH', cwd + delimiter + process.env.PATH);
  await writeFile(path('flow.md'), source);
  await writeFile(path('flow.txt'), source);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(cwd, { recursive: true, force: true });
});

async function produce(target: string, content: string) {
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content);
  return written;
}

function pipeline(optimized = true) {
  const products: Record<string, [string, string]> = {
    'slc-normalize': ['text.md', source],
    'slc-text2gears': [optimized ? 'gears.raw.md' : 'gears.md', gears],
    'slc-prefix': ['gears.md', gears],
    'slc-gears2fsm': ['fsm.ts', rolelessFsm],
    'slc-link': ['playbook.ts', rolelessLinked],
  };
  return async ({ phase }: Work) => {
    const [suffix, content] = products[phase];
    return produce(artifact(suffix), content);
  };
}

function success(result: PlaybookRunResult, fields: Record<string, string>) {
  expect(result).toMatchObject({
    outcome: 'terminal',
    terminal: { kind: 'success' },
  });
  expect(result.outcome === 'terminal' && result.output).toEqual({
    status: 'compiled',
    ...fields,
  });
}

function refused(
  result: PlaybookRunResult,
  reason: RegExp,
): asserts result is Extract<PlaybookRunResult, { outcome: 'terminal' }> {
  expect(result).toMatchObject({
    outcome: 'terminal',
    terminal: { kind: 'failure' },
    output: {
      status: 'refused',
      phase: expect.stringMatching(/\S/),
      reason: expect.stringMatching(reason),
    },
  });
  expect(existsSync(path('package'))).toBe(false);
}

describe('public compiler calls (compiler-playbooks-12)', () => {
  it('runs every phase directly with literal paths, first labels and ordered link options', async () => {
    const raw = `资料 ' " $(touch injected); $HOME.txt`;
    await writeFile(path(raw), source);
    const normalized = `Source ' " 一 ; $HOME.md`;
    const options = [`label=文 ' " ; $(touch injected)`, 'label=second value'];
    const steps = [
      ['slc-normalize', raw, normalized, source, ''],
      ['slc-text2gears', normalized, 'raw gears.md', gears, ''],
      [
        'slc-prefix',
        'raw gears.md',
        artifact('gears.md'),
        gears,
        '\nUpstream: ' + normalized,
      ],
      [
        'slc-gears2fsm',
        artifact('gears.md'),
        artifact('fsm.ts'),
        rolelessFsm,
        '',
      ],
      [
        'slc-link',
        artifact('fsm.ts'),
        artifact('playbook.ts'),
        rolelessLinked,
        options.map((value) => '\nLink option: ' + value).join(''),
      ],
    ];
    for (const [id, input, target, content, extra] of steps) {
      const host = new CompilerHost(cwd, async () =>
        produce(path(target), content),
      );
      const request = `Source: ${input}\nTarget: ${target}\nSource: ignored${extra}`;
      success(
        await host.run(
          id,
          id === 'slc-link' || id === 'slc-normalize'
            ? quote(request)
            : request,
        ),
        { target: path(target) },
      );
      expect(host.work).toHaveLength(1);
      const { prompt } = host.work[0];
      expect(prompt).toContain(path(input));
      expect(prompt).toContain(path(target));
      expect(prompt).toContain(id.slice(4) + '.md');
      if (id === 'slc-link') {
        expect(prompt).toContain(options[0]);
        expect(prompt.indexOf(options[1])).toBeGreaterThan(
          prompt.indexOf(options[0]),
        );
      }
    }
    expect(existsSync(path('injected'))).toBe(false);
  }, 120_000);

  it('requires phase paths and the prefix upstream before work', async () => {
    for (const id of phases) {
      const host = new CompilerHost(cwd, pipeline());
      const extra = id === 'slc-prefix' ? '\nUpstream: flow.md' : '';
      refused(
        await host.run(id, 'Source: flow.md\nTarget: ' + extra),
        /target/i,
      );
      refused(await host.run(id, quote('Target: file' + extra)), /source/i);
      if (id === 'slc-prefix')
        refused(
          await host.run(id, 'Source: flow.md\nTarget: file'),
          /upstream/i,
        );
      expect(host.work).toHaveLength(0);
    }
  });

  it('reenters the invoking Coder step with the exact classified BOSS_INTERRUPT text', async () => {
    const target = path('output.md');
    const question = 'Which exit code?';
    let calls = 0;
    const host = new CompilerHost(cwd, async () => {
      if (++calls === 1) return { guard: 'needsBossReply', verbatim: question };
      return produce(target, gears);
    });
    host.answer = '  Reconsider “exit”.\nUse the Source exactly.  ';
    host.interruptTarget = 'coder';
    success(
      await host.run('slc-text2gears', 'Source: flow.md\nTarget: output.md'),
      { target },
    );
    expect(host.questions).toEqual([question]);
    expect(host.transitions).toContainEqual(
      expect.objectContaining({
        from: 'awaitBossReply',
        to: 'coder',
        event: {
          type: 'BOSS_INTERRUPT',
          targetId: 'coder',
          bossIntent: host.answer,
        },
      }),
    );
    expect(host.work.map((work) => work.role)).toEqual(['coder', 'coder']);
    expect(host.work[1].prompt).toBe(host.work[0].prompt);
  });

  it('reenters the packaging script for each file across two fresh raw builds and resumes a nested Boss question', async () => {
    const build = pipeline();
    let ask = true;
    const host = new CompilerHost(cwd, async (work) => {
      if (ask && work.phase === 'slc-text2gears') {
        ask = false;
        return { guard: 'needsBossReply', verbatim: 'Which exit code?' };
      }
      return build(work);
    });
    host.answer = 'Use exit 0, exactly.';
    const bundle = {
      source: artifact('text.md'),
      gears: artifact('gears.md'),
      fsm: artifact('fsm.ts'),
      linked: artifact('playbook.ts'),
      entry: path('flow.mjs'),
      manifest: path('flow.playbook/build-manifest.json'),
    };
    for (const request of ['Source: flow.txt', quote('Source: flow.txt')]) {
      const start = host.calls.length;
      const before = host.transitions.length;
      success(await host.wrap(request), bundle);
      expect(host.transitions.slice(before)).toContainEqual(
        expect.objectContaining({ from: 'pack', to: 'pack' }),
      );
      expect(host.calls.slice(start).map((call) => call.id)).toEqual([
        'slc-compile',
        ...phases,
      ]);
      expect(await readFile(artifact('gears.raw.md'), 'utf8')).toBe(gears);
      expect(host.work.at(-1)!.prompt).not.toContain('original=');
      expect(host.calls.at(-1)!.text).toContain(
        'Original: ' + path('flow.txt'),
      );
      expect((await readdir(path('package'))).sort()).toEqual(
        Object.values(bundle)
          .map((file) => basename(file))
          .sort(),
      );
    }
    expect(host.questions).toEqual(['Which exit code?']);
    expect(host.work[2].prompt).toContain(host.answer);
    expect(host.work.map((w) => w.phase)).toEqual([
      ...phases.slice(0, 2),
      ...phases.slice(1),
      ...phases,
    ]);
  }, 240_000);

  it('reuses the artifact directory and skips completion at an explicit canonical target', async () => {
    const directory = path('flow.playbook');
    await mkdir(directory);
    const host = new CompilerHost(directory, pipeline(false));
    const result = await host.wrap(
      'Source: ../flow.md\nOptimize: no\nTarget: flow.playbook.ts\nLink option: a=文\nLink option: a=second value',
    );
    success(result, {
      source: path('flow.md'),
      gears: artifact('gears.md'),
      fsm: artifact('fsm.ts'),
      linked: artifact('playbook.ts'),
    });
    expect(host.work.map((w) => w.phase)).toEqual([
      'slc-text2gears',
      'slc-gears2fsm',
      'slc-link',
    ]);
    expect(existsSync(artifact('gears.raw.md'))).toBe(false);
    expect(existsSync(path('flow.playbook/flow.mjs'))).toBe(false);
    expect(host.calls.at(-1)!.text).not.toContain('Original: ');
    expect(host.calls.at(-1)!.text).toContain(
      'Link option: a=文\nLink option: a=second value',
    );
    expect(host.work.at(-1)!.prompt).toContain('a=文\na=second value');
    expect(existsSync(path('flow.playbook/build-manifest.json'))).toBe(false);
    expect(
      await readFile(join(directory, 'package/flow.playbook.ts'), 'utf8'),
    ).toBe(rolelessLinked);
  }, 120_000);

  it('protects a custom runtime before dispatch', async () => {
    await writeFile(path('engine.ts'), 'original');
    const host = new CompilerHost(cwd, pipeline());
    refused(
      await host.wrap(
        'Source: flow.txt\nRuntime: engine.ts\nTarget: engine.ts',
      ),
      /alias|engine\.ts/i,
    );
    expect(host.calls).toHaveLength(1);
    expect(await readFile(path('engine.ts'), 'utf8')).toBe('original');
  });

  it('refuses a directory that would split a child argument across lines', async () => {
    const directory = path('line\nbreak');
    await mkdir(directory);
    const host = new CompilerHost(directory, pipeline());
    refused(await host.run('slc-compile', 'Source: ../flow.md'), /line break/);
    expect(host.calls).toHaveLength(1);
  });
});

describe('real phase checks (compiler-playbooks-14)', () => {
  const request = 'Source: flow.md\nTarget: output.md';
  const output = () => path('output.md');
  const lost = gears.replace('exit 0', 'exit 1');

  it('reports a silent script failure and relays the child refusal unchanged', async () => {
    // Let the pipeline prepare its inputs, then fail the phase's lookup as
    // a shell would for a missing slc, with no diagnostic on stdout.
    await writeFile(
      path('slc'),
      `#!/bin/sh
if [ "$2" = definition ] && [ "$3" != runtime ]; then exit 127; fi
exec node "$TEST_SLC_CLI" "$@"
`,
    );
    const host = new CompilerHost(cwd, pipeline());
    for (const id of ['slc-normalize', 'slc-text2gears', 'slc-link']) {
      const result = await host.run(id, request);
      refused(result, /127/);
      expect(result.output).toMatchObject({
        phase: id,
        reason: expect.stringMatching(/definition/i),
      });
      if (id === 'slc-text2gears') {
        const nested = await host.wrap('Source: flow.md');
        refused(nested, /127/);
        expect(nested.output).toEqual(result.output);
      }
    }
    expect(host.work).toHaveLength(0);
  });

  it('rejects invalid inputs and aliased targets before work', async () => {
    const host = new CompilerHost(cwd, pipeline());
    refused(
      await host.run('slc-text2gears', 'Source: flow.md\nTarget: ./flow.md'),
      /alias|flow\.md/i,
    );
    await writeFile(path('flow.md'), 'Roles:\n- Risk Officer\n');
    refused(await host.run('slc-text2gears', request), /RiskOfficer/);
    expect(host.work).toHaveLength(0);
  });

  it('stops before repair on a mutated input and preserves the defective product', async () => {
    const host = new CompilerHost(cwd, async () => {
      await writeFile(path('flow.md'), source + '\nChanged.');
      return produce(output(), lost);
    });
    refused(await host.run('slc-text2gears', request), /input changed/i);
    expect(host.work).toHaveLength(1);
    expect(await readFile(output(), 'utf8')).toBe(lost);
  });

  it('checks prefix fidelity against the upstream Source', async () => {
    const prefix =
      '# Task\n\n### TASK-1\n\nWhen work starts, Captain shall act:\n\n> Do the work exactly as authored.\n';
    await writeFile(
      path('flow.md'),
      '# Task\n\n```markdown\nDo the work exactly as authored.\n```\n',
    );
    await writeFile(path('raw.md'), prefix);
    const host = new CompilerHost(cwd, async () =>
      produce(output(), prefix + '> Adapter requires @example.\n'),
    );
    refused(
      await host.run(
        'slc-prefix',
        'Source: raw.md\nUpstream: flow.md\nTarget: output.md',
      ),
      /@example/,
    );
    expect(host.work).toHaveLength(3);
  });

  it.each([true, false])(
    'shares two corrections between mechanical and review findings, final clean = %s',
    async (clean) => {
      let round = 0;
      const host = new CompilerHost(cwd, async ({ role }) => {
        if (role === 'coder')
          return produce(output(), ++round === 1 ? lost : gears);
        if (clean && round === 3) return { guard: 'clean' };
        return {
          guard: 'changes',
          findings: 'Clarify the purpose, round ' + round,
        };
      });
      host.review = true;
      const result = await host.run('slc-text2gears', request);
      if (clean) success(result, { target: output() });
      else refused(result, /Clarify the purpose, round 3/);
      expect(host.work.map((w) => w.role)).toEqual([
        'coder',
        'coder',
        'reviewer',
        'coder',
        'reviewer',
      ]);
      expect(host.work[1].prompt).toMatch(/source command at line/i);
      expect(host.work[3].prompt).toContain('Clarify the purpose, round 2');
      expect(
        host.work.filter((w) => w.role === 'coder').map((w) => w.resume),
      ).toEqual([false, 'coder-session', 'coder-session']);
    },
  );

  it('returns a bounded oversized check report to the same Coder', async () => {
    const many = Array.from({ length: 300 }, (_, i) => '- 无效 角色' + i).join(
      '\n',
    );
    let round = 0;
    const host = new CompilerHost(cwd, async () =>
      produce(output(), ++round === 1 ? 'Roles:\n' + many : source),
    );
    success(await host.run('slc-normalize', request), { target: output() });
    expect(host.work).toHaveLength(2);
    expect(host.work[1].resume).toBe('coder-session');
    const report = host.work[1].prompt.match(
      /\{"schema".*?"omitted":\d+\}/,
    )?.[0];
    expect(report).toBeDefined();
    expect(Buffer.byteLength(report!)).toBeLessThanOrEqual(16_384);
    expect(JSON.parse(report!).omitted).toBeGreaterThan(0);
  });

  it('stops immediately on an unreadable product or a review edit', async () => {
    const missing = new CompilerHost(cwd, async () => written);
    refused(await missing.run('slc-text2gears', request), /output\.md/);
    expect(missing.work).toHaveLength(1);
    const editing = new CompilerHost(cwd, async ({ role }) => {
      if (role === 'coder') return produce(output(), gears);
      await writeFile(output(), gears + '\n');
      return { guard: 'clean' };
    });
    editing.review = true;
    refused(await editing.run('slc-text2gears', request), /input changed/i);
    expect(editing.work.map((w) => w.role)).toEqual(['coder', 'reviewer']);
  });

  it('treats an unresolved package as a checker fault and never links a defective FSM', async () => {
    const build = pipeline(false);
    const host = new CompilerHost(cwd, async (work) =>
      work.phase === 'slc-gears2fsm'
        ? produce(
            artifact('fsm.ts'),
            "import 'absent-public-compiler-fixture';\n" + rolelessFsm,
          )
        : build(work),
    );
    refused(
      await host.wrap('Source: flow.md\nOptimize: no'),
      /absent-public-compiler-fixture/,
    );
    expect(host.work.map((w) => w.phase)).toEqual([
      'slc-text2gears',
      'slc-gears2fsm',
    ]);
  });

  it('repairs a bad FSM and a link importing the shadowing JavaScript sibling', async () => {
    const build = pipeline(false);
    let fsm = false,
      link = false;
    const host = new CompilerHost(cwd, async (work) => {
      if (work.phase === 'slc-gears2fsm' && !fsm) {
        fsm = true;
        return produce(
          artifact('fsm.ts'),
          rolelessFsm + '\nconst wrong: string = 0;',
        );
      }
      if (work.phase === 'slc-link' && !link) {
        link = true;
        await writeFile(artifact('fsm.js'), 'export const flowMachine = {};');
        return produce(
          artifact('playbook.ts'),
          rolelessLinked.replace('./flow.fsm.ts', './flow.fsm.js'),
        );
      }
      return build(work);
    });
    success(
      await host.wrap(
        'Source: flow.md\nOptimize: no\nTarget: flow.playbook/flow.playbook.ts',
      ),
      {
        source: path('flow.md'),
        gears: artifact('gears.md'),
        fsm: artifact('fsm.ts'),
        linked: artifact('playbook.ts'),
      },
    );
    expect(host.work.map((w) => w.phase)).toEqual([
      'slc-text2gears',
      'slc-gears2fsm',
      'slc-gears2fsm',
      'slc-link',
      'slc-link',
    ]);
    expect(host.work[2].prompt).toMatch(/TS2322|not assignable/);
    expect(host.work[4].prompt).toMatch(/JavaScript FSM|flow\.fsm\.js/);
  }, 120_000);

  it('propagates a nested refusal unchanged and rejects an unexpected target', async () => {
    const refusal = { guard: 'refused', verbatim: 'No agreed output dialect.' };
    const host = new CompilerHost(cwd, async () => refusal);
    const result = await host.wrap('Source: flow.md');
    refused(result, /No agreed output dialect/);
    expect(result).toMatchObject({
      output: { phase: 'slc-text2gears', reason: refusal.verbatim },
    });
    expect(host.work).toHaveLength(1);

    const wrong = new CompilerHost(cwd, pipeline());
    wrong.wrongTarget = path('other.md');
    refused(await wrong.wrap('Source: flow.md'), /target|other\.md/i);
    expect(wrong.calls).toHaveLength(2);
    expect(await readFile(artifact('gears.raw.md'), 'utf8')).toBe(gears);
  });

  it('retains the specific completion diagnostic and leaves checked files in place', async () => {
    await mkdir(artifact('gears-fsm.test.ts'), { recursive: true });
    const host = new CompilerHost(cwd, pipeline(false));
    refused(
      await host.wrap('Source: flow.md\nOptimize: no'),
      /flow\.gears-fsm\.test\.ts/,
    );
    expect(await readFile(artifact('playbook.ts'), 'utf8')).toBe(
      rolelessLinked,
    );
    expect(existsSync(path('flow.playbook/build-manifest.json'))).toBe(false);
  }, 120_000);

  it('aborts without a terminal or packaging the partial artifacts', async () => {
    const host: CompilerHost = new CompilerHost(cwd, async () => {
      await produce(artifact('gears.raw.md'), gears);
      host.controller.abort();
      return written;
    });
    const result = await host.wrap('Source: flow.md');
    expect(result.outcome).toBe('aborted');
    expect(result).not.toHaveProperty('output');
    expect(host.work).toHaveLength(1);
    expect(existsSync(path('package'))).toBe(false);
    expect(await readFile(artifact('gears.raw.md'), 'utf8')).toBe(gears);
  });
});
