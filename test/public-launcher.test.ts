// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { spawnSync } from 'node:child_process';
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProgressEvent, SlcResult } from '../src/index.js';
import {
  rolelessSource,
  rolelessGears,
  rolelessFsm,
  rolelessLinked,
} from './fixtures/roleless-script-artifact.js';

const consumer = process.env.SLC_TEST_CONSUMER;
const project = consumer ?? fileURLToPath(new URL('../', import.meta.url));
const cli = join(
  consumer ? join(project, 'node_modules/@sublang/slc') : project,
  'dist/cli.js',
);
const hook = new URL('./fixtures/public-agents.mjs', import.meta.url).href;
const source = rolelessSource('');
const gears = rolelessGears('');
const config = {
  captain: { adapter: 'claude' },
  players: {
    'dev.coder': { adapter: 'codex', model: 'base' },
    'dev.reviewer': { adapter: 'claude', model: 'reviewer' },
  },
};
const named = ['playbook.text2gears', 'flow.md'];
let cwd: string;
const path = (file: string) => join(cwd, file);
const artifact = (suffix: string) => path('flow.playbook/flow.' + suffix);
const write = (file: string, data: unknown) =>
  writeFileSync(path(file), JSON.stringify(data));
const settings = 'spex/config/playbook.config.yaml';

beforeEach(() => {
  cwd = realpathSync(mkdtempSync(join(tmpdir(), 'public launcher-')));
  mkdirSync(path('spex/config'), { recursive: true });
  mkdirSync(path('tmp'));
  write(settings, config);
  write('products.json', {
    normalize: source,
    text2gears: gears,
    prefix: gears,
    gears2fsm: rolelessFsm,
    link: rolelessLinked,
  });
  writeFileSync(path('flow.md'), source);
  writeFileSync(path('slc.config.yaml'), 'invalid: [');
  // Even if an unrelated slc is first on PATH the scripts need the installed one.
  writeFileSync(path('slc'), '#!/bin/sh\nexit 78\n', { mode: 0o755 });
});
afterEach(() => rmSync(cwd, { recursive: true, force: true }));

function invoke(args: string[], mode = '', script?: string) {
  const log = path('calls');
  writeFileSync(log, '');
  const run = spawnSync(
    process.execPath,
    [
      '--experimental-import-meta-resolve',
      '--import',
      hook,
      ...(script ? ['--input-type=module', '--eval', script, '--'] : [cli]),
      ...args,
    ],
    {
      cwd: script ? project : cwd,
      encoding: 'utf8',
      timeout: 150_000,
      env: {
        HOME: cwd,
        TMPDIR: path('tmp'),
        SPEX_HOME: path('spex'),
        PATH: cwd + ':' + process.env.PATH,
        SLC_AGENT: 'unsupported',
        SLC_REVIEWER_AGENT: 'unsupported',
        TEST_SLC_CLI: cli,
        TEST_SLC_MODE: mode,
        TEST_SLC_CALLS: log,
        TEST_SLC_PRODUCTS: path('products.json'),
      },
    },
  );
  expect(run.error).toBeUndefined();
  expect(run.signal, run.stderr).toBeNull();
  expect(existsSync(path('.config/slc/config.yaml'))).toBe(false);
  expect(readdirSync(path('tmp')), run.status + ' ' + run.stderr).toEqual([]);
  expect(existsSync(path('.claude'))).toBe(false);
  const calls = readFileSync(log, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  return { ...run, calls };
}

function library(args: string[], mode = '') {
  const run = invoke(
    args,
    mode,
    `
 import {runSlc} from '@sublang/slc';
 import {writeFileSync} from 'node:fs';
 const controller = new AbortController();
 process.on('SIGINT',()=>controller.abort());
 const events=[];
 const options={cwd:process.env.HOME,signal:controller.signal,progress:event=>events.push(event)};
 if(process.env.TEST_SLC_MODE==='injected'){
 options.executor=options.resolver=()=>{throw new Error('unexpected directory execution')};
 }
 const result=await runSlc(process.argv.slice(1),options);
 writeFileSync(process.env.HOME+'/result.json',JSON.stringify({result,events}));
 `,
  );
  expect(run.status, run.stderr).toBe(0);
  expect(run.stdout + run.stderr).toBe('');
  const output: {
    result: SlcResult;
    events: Extract<ProgressEvent, { phase: string }>[];
  } = JSON.parse(readFileSync(path('result.json'), 'utf8'));
  return { ...output, calls: run.calls };
}

// Leave a real, adoptable, parked session for the same cwd in the user's store.
function parkUserSession() {
  writeFileSync(path('slc'), '#!/bin/sh\nexec node "$TEST_SLC_CLI" "$@"\n');
  const run = invoke(
    [],
    'pending',
    `
    import assert from 'node:assert/strict';
    import {compilerModules} from '@sublang/slc';
    import {normalizeLaunchPlan,openSessionHost} from '@sublang/playbook/session-host';
    const ids=['slc-compile','slc-gears2fsm','slc-link','slc-normalize','slc-prefix','slc-text2gears'];
    assert.deepEqual(Object.keys(compilerModules).sort(),ids);
    for(const id of ids){
      const url=new URL(compilerModules[id]);
      assert.equal(url.protocol,'file:');
      assert.equal((await import(url)).default.id,id);
    }
    const plan=await normalizeLaunchPlan({
      ...${JSON.stringify(config)},
      playbooks:Object.fromEntries(ids.map(id=>[id,{
        roles:id==='slc-compile'?{}:{coder:'dev.coder',reviewer:'dev.reviewer'},
      }])),
    },{modules:compilerModules});
    const user=await openSessionHost({plan,cwd:process.env.HOME});
    try {
      const saved=await user.handleBossTurn('/slc-text2gears Source: flow.md\\nTarget: old.md');
      assert.equal(saved.snapshot.pendingBossQuestions[0].questionId,'coder');
    }finally{await user.dispose();}
  `,
  );
  expect(run.status, run.stderr).toBe(0);
  writeFileSync(path('slc'), '#!/bin/sh\nexit 78\n');
}

function userFiles() {
  const sessions = path('spex/sessions');
  return readdirSync(sessions, { recursive: true, withFileTypes: true })
    .filter((file) => file.isFile())
    .map((file) => join(file.parentPath, file.name))
    .sort()
    .map((file) => [file, readFileSync(file)]);
}

function success(args: string[], outputs: string[]) {
  const run = invoke(args);
  expect(run.status, run.stderr).toBe(0);
  expect(run.stdout.trim().split('\n')).toEqual(outputs);
  for (const output of outputs) expect(existsSync(output)).toBe(true);
  return run;
}

describe('installed compiler launcher (compiler-playbooks-13)', () => {
  it('runs a full build with only an explicit IDE configuration', () => {
    rmSync(path(settings));
    const repo = 'spex/workspace/alex/alex-spex/config';
    mkdirSync(path(repo), { recursive: true });
    const ide = repo + '/playbook.config.yaml';
    write(ide, config);
    const args = ['playbook', 'flow.md', '--with'];
    const missing = invoke([...args, 'missing.yaml']);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('missing.yaml');
    expect(missing.calls).toEqual([]);
    const run = invoke([...args, ide]);
    expect(run.status, run.stderr).toBe(0);
    expect(run.calls.map((call) => call.phase)).toEqual([
      'text2gears',
      'prefix',
      'gears2fsm',
      'link',
    ]);
    expect(run.stdout.trim().split('\n')).toContain(path('flow.mjs'));
    expect(existsSync(path('flow.mjs'))).toBe(true);
    expect(existsSync(path(settings))).toBe(false);
  }, 180_000);

  it('rejects extra modules with roles or bundled ids before agent calls', () => {
    const root = new URL('./fixtures/launcher-root.mjs', import.meta.url);
    const module = path('roleful.mjs');
    writeFileSync(
      module,
      `import wrapper from ${JSON.stringify(root.href)};
       export default { ...wrapper, requiredRoleIds: ['coder'] };`,
    );
    write(settings, {
      ...config,
      playbooks: { wrapper: { roles: { coder: 'dev.coder' } } },
    });
    const run = invoke(
      [module],
      'agentless',
      `
        import assert from 'node:assert/strict';
        import {runCompilerPlaybook} from '@sublang/slc';
        for (const [id, reason] of [
          ['wrapper', /Extra playbook wrapper must declare no roles/],
          ['slc-link', /Cannot replace bundled playbook slc-link/],
        ]) {
          const result = await runCompilerPlaybook({
            id, text: 'Source: flow.md', modules: {[id]: process.argv[1]},
            cwd: process.env.HOME,
          });
          assert.equal(result.kind, 'failed');
          assert.match(result.reason, reason);
        }
      `,
    );
    expect(run.status, run.stderr).toBe(0);
    expect(run.calls).toEqual([]);
  });

  it.each(['success', 'pending', 'closing-error', 'interrupt'])(
    'settles a roleless wrapper around slc-compile on %s',
    (mode) => {
      rmSync(path(settings));
      write('only.yaml', config);
      const root = new URL('./fixtures/launcher-root.mjs', import.meta.url);
      const phase = new URL('./fixtures/launcher-phase.mjs', import.meta.url);
      const run = invoke(
        [root.href, phase.href],
        mode,
        `
        import {runCompilerPlaybook} from '@sublang/slc';
        import {writeFileSync} from 'node:fs';
        const controller = new AbortController();
        process.on('SIGINT', () => controller.abort());
        const events = [];
        const result = await runCompilerPlaybook({
          id: 'wrapper',
          text: 'Source: flow.md\\nOptimize: no\\nTarget: flow.playbook/custom.ts',
          modules: {wrapper: process.argv[1], 'package-files': process.argv[2]},
          withPaths: ['only.yaml'],
          cwd: process.env.HOME,
          signal: controller.signal,
          progress: event => events.push([event.kind, event.phase]),
        });
        writeFileSync(process.env.HOME+'/result.json', JSON.stringify({result, events}));
      `,
      );
      expect(run.status, run.stderr).toBe(0);
      expect(run.stdout + run.stderr).toBe('');
      const { result, events } = JSON.parse(
        readFileSync(path('result.json'), 'utf8'),
      );
      const linked = path('flow.playbook/custom.ts');
      if (mode === 'success') {
        expect(result).toMatchObject({
          kind: 'terminal',
          terminal: { kind: 'success', stateId: 'done' },
          output: { status: 'packaged', linked },
        });
        const phases = ['text2gears', 'gears2fsm', 'link'];
        expect(run.calls.map((call) => call.phase)).toEqual(phases);
        expect(events).toEqual(
          phases.flatMap((phase) => [
            ['phase-start', phase],
            ['phase-finish', phase],
          ]),
        );
        expect(readFileSync(linked, 'utf8')).toBe(rolelessLinked);
      } else {
        expect(run.calls).toMatchObject([{ phase: 'text2gears' }]);
        expect(existsSync(linked)).toBe(false);
        if (mode === 'pending')
          expect(result).toMatchObject({
            kind: 'pending',
            questions: [
              { questionId: 'coder', question: 'Which Source should I use?' },
            ],
          });
        else if (mode === 'closing-error')
          expect(result).toMatchObject({
            kind: 'terminal',
            terminal: { kind: 'failure', stateId: 'refused' },
            output: { status: 'refused', reason: 'Source is ambiguous' },
          });
        else expect(result).toEqual({ kind: 'failed', reason: 'canceled' });
      }
    },
    180_000,
  );

  it('rejects obsolete flags, bad operands and unusable roles before work', () => {
    const reject = (args: string[], reason: RegExp) => {
      const run = invoke(args);
      expect(run.status, run.stderr).toBe(1);
      expect(run.stdout).toBe('');
      expect(run.stderr).toMatch(reason);
      expect(run.calls).toEqual([]);
    };
    reject([...named, '--config', 'slc.config.yaml'], /--with/);
    reject(['playbook', 'flow.md', '--rebuild'], /fresh|always|remove|omit/i);
    const prefix = ['playbook.prefix', 'flow.gears.md'];
    writeFileSync(path('flow.gears.md'), gears);
    linkSync(path('flow.gears.md'), path('alias.md'));
    reject(prefix, /--upstream/);
    reject([...prefix, '--upstream', 'missing.md'], /missing\.md/);
    reject([...prefix, '--upstream', 'alias.md'], /Source/i);
    reject([...named, '--upstream', 'flow.md'], /--upstream/);
    reject(
      [
        'playbook.link',
        'flow.fsm.ts',
        'other.fsm.ts',
        'runtime.ts',
        '-o',
        'link.ts',
      ],
      /one|single|object/i,
    );
    reject([...named, '--no-optimize'], /optimize|full/i);
    reject([...named, '-o', 'out\nSource: other'], /line|newline/i);
    write(settings, {
      ...config,
      playbooks: {
        'slc-text2gears': { review: true, roles: { reviewer: 'dev.coder' } },
      },
    });
    reject(named, /distinct|different|same/i);
    write(settings, {
      ...config,
      players: { 'dev.coder': config.players['dev.coder'] },
    });
    reject(named, /reviewer/);
    rmSync(path(settings));
    reject(named, /playbook\.config\.yaml/);
    expect(existsSync(path(settings))).toBe(false);
  });

  it('uses ordered fragments and independent reviewer settings on direct success', () => {
    parkUserSession();
    const before = userFiles();
    expect(before.length).toBeGreaterThan(0);
    write('first.yaml', {
      players: {
        'dev.coder': {
          model: 'first',
          effort: 'medium',
          subagentModel: 'child',
          subagentEffort: 'low',
        },
      },
    });
    write('last.yaml', {
      players: {
        'dev.coder': { model: 'last' },
        qa: { adapter: 'claude', model: 'audit' },
      },
      playbooks: {
        'slc-text2gears': { review: true, roles: { reviewer: 'qa' } },
      },
    });
    const target = "译 '$HOME' ; test.md";
    const run = success(
      [...named, '--with', 'first.yaml', '--with', 'last.yaml', '-o', target],
      [path(target)],
    );
    expect(run.calls).toMatchObject([
      {
        agent: 'codex',
        role: 'coder',
        model: 'last',
        effort: 'medium',
        subagentModel: 'child',
        subagentEffort: 'low',
        cwd,
      },
      { agent: 'claude-code', role: 'reviewer', model: 'audit', cwd },
    ]);
    expect(run.calls[1].resume).toBeUndefined();
    expect(run.stderr).toContain('text2gears');
    expect(run.stderr).toContain(target);
    expect(userFiles()).toEqual(before);
  });

  it('uses named defaults, checks upstream and reports library progress in the selected cwd', () => {
    writeFileSync(path('flow.txt'), source);
    success(['playbook.normalize', 'flow.txt'], [artifact('text.md')]);
    const { result, events, calls } = library(named);
    const target = artifact('gears.md');
    expect(result).toMatchObject({ ok: true, outputs: [target] });
    expect(calls).toMatchObject([{ cwd, target }]);
    expect(events).toMatchObject([
      { kind: 'phase-start', phase: 'text2gears', target },
      {
        kind: 'phase-finish',
        phase: 'text2gears',
        target,
        elapsedMs: expect.any(Number),
      },
    ]);
    success(
      ['playbook.prefix', target, '--upstream', 'flow.md'],
      [artifact('gears.opt.md')],
    );
    const injected = library(named, 'injected');
    expect(injected.result).toMatchObject({ ok: false, outputs: [] });
    expect(injected.result.diagnostics.join('\n')).toMatch(/directory|inject/i);
    expect(injected.calls).toEqual([]);
  });

  it('returns ordered library outputs and skips completion on a link override', () => {
    const linked = artifact('custom.ts');
    const { result, events } = library(['playbook', 'flow.md', '-o', linked]);
    expect(result).toMatchObject({
      ok: true,
      outputs: [
        artifact('gears.raw.md'),
        artifact('gears.md'),
        artifact('fsm.ts'),
        linked,
      ],
    });
    expect(events.map(({ kind, phase }) => [kind, phase])).toEqual(
      ['text2gears', 'prefix', 'gears2fsm', 'link'].flatMap((phase) => [
        ['phase-start', phase],
        ['phase-finish', phase],
      ]),
    );
    expect(existsSync(path('flow.mjs'))).toBe(false);
    expect(existsSync(path('flow.playbook/build-manifest.json'))).toBe(false);
  }, 180_000);

  it.each([false, true])(
    'settles the resumed root after a child succeeds (completion blocked %s)',
    (blocked) => {
      if (blocked)
        mkdirSync(artifact('gears-fsm.test.ts'), { recursive: true });
      const run = invoke(['playbook', 'flow.md', '--no-optimize'], 'resume');
      expect(run.status, run.stderr).toBe(blocked ? 1 : 0);
      expect(run.calls.map((c) => c.phase)).toEqual([
        'text2gears',
        'text2gears',
        'gears2fsm',
        'link',
      ]);
      expect(run.calls[0].resume).toBeUndefined();
      expect(run.calls[1].prompt).toMatch(/Boss ⟶\nSource: .*flow\.md/);
      for (const call of run.calls.slice(1))
        expect(call.resume).toBe('coder-session');
      expect(readFileSync(artifact('playbook.ts'), 'utf8')).toBe(
        rolelessLinked,
      );
      const manifest = path('flow.playbook/build-manifest.json');
      expect(existsSync(manifest)).toBe(!blocked);
      if (blocked) {
        expect(run.stdout).toBe('');
        expect(run.stderr).toContain('flow.gears-fsm.test.ts');
      } else {
        const outputs = run.stdout.trim().split('\n');
        expect(outputs.slice(0, 3)).toEqual([
          artifact('gears.md'),
          artifact('fsm.ts'),
          artifact('playbook.ts'),
        ]);
        expect(outputs).toContain(path('flow.mjs'));
        expect(outputs.at(-1)).toBe(manifest);
        for (const output of outputs) expect(existsSync(output)).toBe(true);
      }
    },
    180_000,
  );

  it.each([
    [named[0], 'pending'],
    ['playbook', 'pending'],
    [named[0], 'parallel'],
  ])(
    'preserves %s %s questions in CLI and library (clarification-12)',
    (command, mode) => {
      const args = [command, 'flow.md'];
      const run = invoke(args, mode);
      expect(run.status, run.stderr).toBe(2);
      expect(run.stdout).toBe('');
      expect(run.calls).toHaveLength(1);
      expect(run.stderr).toMatch(/edit/i);
      expect(run.stderr).toMatch(/repeat|rerun|again/i);
      const lines = run.stderr
        .split('\n')
        .filter((line) => line.startsWith('SLC_CLARIFICATION: '));
      expect(lines).toHaveLength(1);
      const report = JSON.parse(lines[0].slice('SLC_CLARIFICATION: '.length));
      const target = artifact(
        command === 'playbook' ? 'gears.raw.md' : 'gears.md',
      );
      const questions = [['coder', 'Which Source should I use?']];
      if (mode === 'parallel')
        questions.push(['reviewer', 'Keep both outcomes?']);
      expect(report).toEqual({
        schema: 'sublang.slc.clarification.v1',
        phase: 'text2gears',
        target,
        sources: [path('flow.md')],
        questions: questions.map(([id, question]) => ({
          id,
          question,
          reason: expect.stringMatching(/\S/),
          evidence: expect.stringContaining(id),
        })),
      });
      const { result, calls } = library(args, mode);
      expect(result).toMatchObject({
        ok: false,
        outputs: [],
        outcome: 'clarification-required',
        clarification: report,
      });
      expect(result.cause).toBeUndefined();
      expect(calls).toHaveLength(1);
      expect(existsSync(target)).toBe(false);
      expect(existsSync(path('flow.playbook/build-manifest.json'))).toBe(false);
    },
  );

  it('refuses raw input to named text2gears before work', () => {
    writeFileSync(path('flow.txt'), source);
    const args = ['playbook.text2gears', 'flow.txt'];
    const run = invoke(args);
    expect(run.status, run.stderr).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toMatch(/flow\.txt.*raw.*full pipeline.*normalize/i);
    expect(run.calls).toEqual([]);
    const { result, events, calls } = library(args);
    expect(result).toMatchObject({ ok: false, outputs: [] });
    expect(events).toEqual([]);
    expect(calls).toEqual([]);
    expect(existsSync(path('flow.playbook'))).toBe(false);
  });

  it('keeps the authored refusal when the closing Captain reply fails', () => {
    const run = invoke(named, 'closing-error');
    expect(run.status, run.stderr).toBe(1);
    expect(run.stdout).toBe('');
    const reason = 'slc-text2gears: Source is ambiguous';
    expect(run.stderr).toContain(reason);
    const { result } = library(named, 'closing-error');
    expect(result).toMatchObject({ ok: false, outputs: [] });
    expect(result.diagnostics.join('\n')).toContain(reason);
    expect(result.diagnostics.join('\n')).toContain(artifact('gears.md'));
    expect(result.cause).toBeUndefined();
  });

  it.each(['refusal', 'provider'])(
    'reports raw normalization %s without treating prose as transport evidence',
    (mode) => {
      writeFileSync(path('flow.txt'), source);
      const args = ['playbook', 'flow.txt'];
      const run = invoke(args, mode);
      expect(run.status, run.stderr).toBe(1);
      expect(run.stdout).toBe('');
      expect(run.calls.map((call) => call.phase)).toEqual(['normalize']);
      const { result } = library(args, mode);
      expect(result).toMatchObject({ ok: false, outputs: [] });
      expect(run.stderr, JSON.stringify(result)).toMatch(/401/);
      if (mode === 'refusal') expect(result.cause).toBeUndefined();
      else
        expect(result.cause, run.stderr).toMatchObject({
          category: 'environment',
        });
    },
  );

  it('cancels in-flight work on SIGINT or library abort without reporting success', () => {
    const run = invoke(named, 'interrupt');
    expect(run.status, run.stderr).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.calls).toHaveLength(1);
    const { result, events, calls } = library(named, 'interrupt');
    expect(result).toMatchObject({
      ok: false,
      outputs: [],
      cause: { category: 'canceled' },
    });
    expect(calls).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({
      kind: 'phase-fail',
      phase: 'text2gears',
      target: artifact('gears.md'),
      elapsedMs: expect.any(Number),
    });
  });
});
