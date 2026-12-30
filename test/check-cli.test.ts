// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';
import {
  chmod,
  cp,
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

import { createXStatePlaybookRuntime } from '@sublang/playbook/xstate-runtime';
import { fromPromise, setup } from 'xstate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { emitEntryModule } from '../src/entry-module.js';
import {
  HISTORICAL_DECLARATION,
  rolelessFsm,
  rolelessGears,
  rolelessLinked,
  rolelessSource,
  runRolelessEntry,
  withPrivateValidator,
  withoutCompat,
} from './fixtures/roleless-script-artifact.js';

const repository = fileURLToPath(new URL('../', import.meta.url));
const consumer = process.env.SLC_TEST_CONSUMER;
const modules = join(consumer ?? repository, 'node_modules');
const compiler = consumer ? join(modules, '@sublang/slc') : repository;
const cli = join(compiler, 'dist', 'cli.js');
const peer = join(modules, '@sublang/playbook');
const invoke = promisify(execFile);

describe('agentless file checks (cli-58)', () => {
  let cwd: string;
  let nodeArgs: string[];
  let extraEnv: NodeJS.ProcessEnv;
  beforeEach(async () => {
    nodeArgs = [];
    extraEnv = {};
    cwd = await mkdtemp(join(tmpdir(), 'slc check-'));
    await writeFile(join(cwd, 'slc.config.yaml'), 'stale: [');
  });
  afterEach(async () => rm(cwd, { recursive: true, force: true }));

  async function check(code: number, ...args: string[]) {
    const command = [...nodeArgs, cli, 'check', ...args];
    const result = await invoke(process.execPath, command, {
      cwd,
      env: {
        ...process.env,
        ...extraEnv,
        SLC_AGENT: 'invalid',
        SLC_PIPELINE_PATH: cwd,
        XDG_CONFIG_HOME: join(cwd, 'config'),
      },
      timeout: 30_000,
    }).then(
      ({ stdout, stderr }) => ({ code: 0, stdout, stderr }),
      (error) => {
        if (error.code !== 1 && error.code !== 2) throw error;
        return {
          code: error.code,
          stdout: error.stdout as string,
          stderr: error.stderr as string,
        };
      },
    );
    expect(
      result.code,
      [...args, result.stdout, result.stderr].join('\n'),
    ).toBe(code);
    expect(Buffer.byteLength(result.stdout)).toBeLessThanOrEqual(16_384);
    return result;
  }

  async function report(code: 0 | 1, ...args: string[]) {
    const { stdout } = await check(code, ...args);
    const json = JSON.parse(stdout);
    expect(json).toMatchObject({
      schema: 'sublang.slc.check.v1',
      status: code ? 'failed' : 'verified',
      findings: code ? expect.arrayContaining([expect.any(String)]) : [],
      information: expect.any(Array),
    });
    return json.findings.join('\n') as string;
  }

  async function refusal(reason: RegExp | string, ...args: string[]) {
    const { stdout } = await check(2, ...args);
    expect(stdout).toMatch(/^[^\r\n]+\n?$/);
    expect(stdout).not.toContain('findings');
    expect(stdout).toMatch(reason);
  }

  it('resolves the installed definitions and their adjacent helpers verbatim', async () => {
    const definitions = join(peer, 'slc');
    for (const [phase, path] of [
      ['normalize', join(compiler, 'dist', 'normalize.md')],
      ...['text2gears', 'prefix', 'gears2fsm', 'link'].map((name) => [
        name,
        join(definitions, name + '.md'),
      ]),
      ['runtime', join(peer, 'src/runtime.ts')],
    ]) {
      const { stdout } = await check(0, 'definition', phase);
      expect(stdout).toBe(await realpath(path));
    }
    expect(await readdir(definitions)).toEqual(
      expect.arrayContaining([
        'prefix-prompts.mjs',
        'scaffold-fsm.mjs',
        'materialize-link.mjs',
      ]),
    );
  });

  it('compares ordered files and rejects unsafe destinations, including aliases via parents', async () => {
    const first = "raw '稿' $.md",
      second = 'extra.md';
    await writeFile(join(cwd, first), 'one');
    await writeFile(join(cwd, second), 'two');
    await mkdir(join(cwd, 'outputs'));
    await symlink(join(cwd, 'outputs'), join(cwd, 'alias'), 'junction');
    await writeFile(join(cwd, 'existing'), 'keep');
    const { stdout: fingerprint } = await check(
      0,
      'input',
      '--target',
      'outputs/new',
      '--target',
      'existing',
      first,
      second,
    );
    expect(fingerprint).toMatch(/^\S+$/);
    expect(
      (await check(0, 'input', '--same', fingerprint, first, second)).stdout,
    ).toBe('');
    const changed = (...files: string[]) =>
      refusal(/chang|differ|match/i, 'input', '--same', fingerprint, ...files);
    await changed(second, first);
    await writeFile(join(cwd, second), 'new');
    await changed(first, second);
    await rm(join(cwd, second));
    await refusal(/extra\.md/, 'input', '--same', fingerprint, first, second);
    await refusal(/extra\.md/, 'input', first, second);
    await link(join(cwd, 'existing'), join(cwd, 'hardlink'));
    await symlink(join(cwd, first), join(cwd, 'symbolic'));
    for (const path of [
      first,
      'hardlink',
      'symbolic',
      'outputs',
      '.slc/new',
      '.slc-verify/new',
    ]) {
      await refusal(
        /target|destination|reserved|alias|link|regular/i,
        'input',
        '--target',
        path,
        first,
      );
    }
    await refusal(
      /target|destination|alias|same/i,
      'input',
      '--target',
      'alias/new',
      '--target',
      'outputs/new',
      first,
    );
    expect(await readdir(join(cwd, 'outputs'))).toEqual([]);
    expect(await readFile(join(cwd, 'existing'), 'utf8')).toBe('keep');
  });

  it('identifies Source, normalization, GEARS and prefix defects against the supplied files', async () => {
    const raw = join(cwd, 'raw.md'),
      source = join(cwd, 'flow.text.md'),
      gears = join(cwd, 'flow.gears.md');
    await writeFile(raw, rolelessSource(''));
    await writeFile(
      source,
      'Roles:\n- Risk Officer\n- Adapter requires @example\n\nRun this (`$`):\n',
    );
    const invalid = await report(1, 'source', source);
    expect(invalid).toContain('RiskOfficer');
    expect(invalid).toMatch(/command/i);
    expect(await report(1, 'normalized', raw, source)).toContain(
      'Adapter requires @example',
    );
    await writeFile(source, '# Flow\n\nOmitted the command.\n');
    expect(await report(1, 'normalized', raw, source)).toMatch(/command/i);
    await writeFile(source, rolelessSource(''));
    await report(0, 'source', source);
    await report(0, 'normalized', raw, source);
    await writeFile(gears, rolelessGears('') + '\nRepeat until done.\n');
    expect(await report(1, 'gears', gears)).toMatch(
      /FLOW-1.*malformed Results/,
    );
    await writeFile(
      source,
      '# Task\n\n```markdown\nDo the work exactly as authored.\n```\n',
    );
    const prefix =
      '# Task\n\n### TASK-1\n\nWhen work starts, Captain shall act:\n\n> Do the work exactly as authored.\n';
    await writeFile(gears, prefix);
    await report(0, 'gears', gears, source);
    await writeFile(gears, prefix + '> Adapter requires @example.\n');
    await report(0, 'gears', gears);
    expect(await report(1, 'gears', gears, source)).toMatch(
      /TASK-1.*Adapter requires @example/,
    );
    await writeFile(source, '# Task\n\n```markdown\nUnclosed.\n');
    const unclosed = await report(1, 'source', source);
    expect(unclosed).toMatch(/unclosed markdown instruction fence at line 3/);
    expect(await report(1, 'gears', gears, source)).toBe(unclosed);
  });

  async function bundle(directory = 'flow.playbook') {
    const dir = join(cwd, directory);
    await mkdir(dir);
    const fsm = join(dir, 'flow.fsm.ts'),
      linked = join(dir, 'flow.playbook.ts'),
      gears = join(dir, 'flow.gears.md'),
      source = join(dir, 'flow.text.md');
    await Promise.all([
      writeFile(fsm, rolelessFsm),
      writeFile(linked, rolelessLinked),
      writeFile(gears, rolelessGears('')),
      writeFile(source, rolelessSource('')),
    ]);
    return { dir, fsm, linked, gears, source };
  }

  it('prepares a fresh canonical environment and checks the bundle through the real entry', async () => {
    const { dir, fsm, linked, gears, source } = await bundle();
    await report(0, 'types', fsm);
    for (const name of ['xstate', '@sublang/playbook'])
      expect(await realpath(join(dir, 'node_modules', name))).toBe(
        await realpath(join(modules, name)),
      );
    await report(0, 'fsm', gears, fsm);
    await report(0, 'link', linked, fsm, '--original', source);
    const entry = await emitEntryModule({
      cwd,
      basename: 'flow',
      pipeline: 'playbook',
      gearsPath: gears,
      textPath: source,
    });
    await report(0, 'entry', entry, fsm);
    expect((await readdir(cwd)).sort()).toEqual([
      'flow.mjs',
      'flow.playbook',
      'slc.config.yaml',
    ]);
    await writeFile(gears, rolelessGears('').replace('exit 0', 'exit 1'));
    expect(await report(1, 'fsm', fsm)).toMatch(/FLOW-1|command/);
  }, 90_000);

  it('checks a current link with a CommonJS temporary directory', async () => {
    const { linked, fsm, source } = await bundle();
    const scratch = join(cwd, 'scratch');
    await mkdir(scratch);
    await writeFile(join(scratch, 'package.json'), '{"type":"commonjs"}');
    extraEnv = { TMPDIR: scratch, TEMP: scratch, TMP: scratch };
    await report(0, 'link', linked, fsm, '--original', source);
  });

  it('follows ESM imports in external files with no manifest or no declared module type', async () => {
    const { dir, fsm, linked, gears, source } = await bundle('project');
    await symlink(modules, join(dir, 'node_modules'), 'junction');
    await report(0, 'types', fsm);
    await writeFile(
      fsm,
      rolelessFsm + '\nexport const wrong: number = "text";\n',
    );
    expect(await report(1, 'types', fsm)).toContain('TS2322');
    expect(await readdir(dir)).not.toContain('package.json');

    await writeFile(fsm, rolelessFsm);
    await writeFile(join(dir, 'package.json'), '{}');
    await writeFile(join(dir, 'helper.ts'), "export const label = 'flow';\n");
    await writeFile(
      linked,
      "import { label } from './helper.ts';\n" +
        rolelessLinked.replace("label: 'flow',", 'label,'),
    );
    const entry = await emitEntryModule({
      cwd,
      basename: 'flow',
      pipeline: 'playbook',
      artifactDir: dir,
      gearsPath: gears,
      textPath: source,
    });
    await report(0, 'types', linked);
    await report(0, 'link', linked, fsm);
    await report(0, 'link', linked, fsm, '--original', source);
    await report(0, 'entry', entry, fsm);
    expect(await readFile(join(dir, 'package.json'), 'utf8')).toBe('{}');
  }, 90_000);

  it.each(['foo', '', 'Module'])(
    'infers ESM for an unrecognized package type %j',
    async (type) => {
      const target = join(cwd, 'main.ts');
      await writeFile(join(cwd, 'package.json'), JSON.stringify({ type }));
      await writeFile(target, 'export const value = 1;');
      await report(0, 'types', target);
    },
  );

  it('leaves a CommonJS helper under a malformed manifest to Node at load time', async () => {
    const { dir, fsm } = await bundle();
    const helpers = join(dir, 'helpers');
    await mkdir(helpers);
    await writeFile(join(helpers, 'package.json'), '{bad');
    const helper = join(helpers, 'value.ts');
    await writeFile(helper, 'module.exports = 1;');
    await writeFile(fsm, "import './helpers/value.ts';\n" + rolelessFsm);
    await report(0, 'types', helper);
    expect(await report(1, 'fsm', fsm)).toMatch(
      /Invalid package config.*package\.json/,
    );
  });

  it('accepts a CommonJS helper imported by default in an untyped project', async () => {
    const target = join(cwd, 'main.ts');
    await writeFile(join(cwd, 'package.json'), '{}');
    await writeFile(join(cwd, 'helper.js'), "module.exports = 'flow';\n");
    await writeFile(
      target,
      "import label from './helper.js';\nexport const name: string = label;\n",
    );
    await report(0, 'types', target);
  });

  it('checks an erased default interface export as ESM in an untyped project', async () => {
    await writeFile(join(cwd, 'package.json'), '{}');
    await writeFile(join(cwd, 'helper.ts'), 'export type T = string;');
    const target = join(cwd, 'main.ts');
    // CommonJS would allow this extensionless type import.
    await writeFile(
      target,
      "export default interface X { value: import('./helper').T }",
    );
    expect(await report(1, 'types', target)).toMatch(/TS2835.*helper/);
  });

  describe.each(['value.cts', 'value.ts'])('CommonJS helper %s', (file) => {
    it.each([
      ['export const value = 1;', 1],
      ['export {};', 1],
      ["import type { Stats } from 'node:fs'; export type Value = Stats;", 0],
    ] as const)('checks %s', async (source, exit) => {
      const { dir, fsm } = await bundle();
      const helpers = join(dir, 'helpers');
      await mkdir(helpers);
      if (file === 'value.ts')
        await writeFile(join(helpers, 'package.json'), '{"type":"commonjs"}');
      await writeFile(join(helpers, file), source);
      await writeFile(fsm, `import './helpers/${file}';\n` + rolelessFsm);
      await report(exit, 'fsm', fsm);
    });
  });

  it('accepts async CommonJS functions and reports syntax errors', async () => {
    await writeFile(join(cwd, 'package.json'), '{"type":"commonjs"}');
    const target = join(cwd, 'helper.js');
    await writeFile(target, 'module.exports = async () => await 1;');
    await report(0, 'types', target);
    await writeFile(target, 'module.exports = ;');
    expect(await report(1, 'types', target)).toMatch(/TS1109/);
  });

  it('distinguishes missing relative and package type references', async () => {
    const target = join(cwd, 'main.ts');
    await writeFile(target, '/// <reference types="./absent" />\n');
    expect(await report(1, 'types', target)).toMatch(/TS2688.*absent/);
    await writeFile(target, '/// <reference types="absent-package" />\n');
    await refusal(/TS2688.*absent-package/, 'types', target);
  });

  it('distinguishes missing relative and package side-effect imports', async () => {
    const target = join(cwd, 'main.ts');
    await writeFile(target, "import './absent.ts';\n");
    expect(await report(1, 'types', target)).toMatch(/TS2882.*absent\.ts/);
    await writeFile(target, "import 'absent-package';\n");
    await refusal(/TS2882.*absent-package/, 'types', target);
  });

  it('reports a missing relative FSM edge but stops on a missing package', async () => {
    const { linked, fsm } = await bundle();
    const wrong = rolelessLinked.replace('./flow.fsm.ts', './other.fsm.ts');
    await writeFile(linked, wrong);
    const findings = await report(1, 'link', linked, fsm);
    expect(findings).toMatch(/TS2307.*other\.fsm\.ts/);
    expect(findings).toContain('value import of the checked TypeScript FSM');
    expect(await readFile(linked, 'utf8')).toBe(wrong);
    await writeFile(linked, wrong + "\nexport * from 'absent-package';\n");
    await refusal(/TS2307.*absent-package/, 'link', linked, fsm);
  });

  it('ignores import examples in comments and strings when checking a link', async () => {
    const { linked, fsm } = await bundle();
    const example = `// import { flowMachine } from './flow.fsm.js';
/* import './missing.ts'; */
export const example = "import('./missing.js')";
`;
    await writeFile(linked, example + rolelessLinked);
    await report(0, 'link', linked, fsm);
    expect(await readFile(linked, 'utf8')).toBe(example + rolelessLinked);
  });

  it('checks entry requirements only for eligible current links and never rewrites an incorrect edge', async () => {
    const { dir, linked, fsm, gears, source } = await bundle();
    const args = ['link', linked, fsm];
    await writeFile(linked, withoutCompat(rolelessLinked));
    expect(await report(1, ...args, '--original', source)).toMatch(/compat/i);
    await writeFile(linked, withPrivateValidator(rolelessLinked));
    expect(await report(1, ...args, '--original', source)).toMatch(
      /validateOptions/,
    );
    await report(0, ...args);
    await link(source, join(cwd, 'flow.mjs'));
    await report(0, ...args, '--original', source);
    await rm(join(cwd, 'flow.mjs'));
    await writeFile(gears, rolelessGears(HISTORICAL_DECLARATION));
    await report(0, ...args, '--original', source);
    const wrong = rolelessLinked.replace('./flow.fsm.ts', './flow.fsm.js');
    await writeFile(linked, wrong);
    await writeFile(join(dir, 'flow.fsm.js'), 'export const flowMachine = {};');
    expect(await report(1, ...args)).toMatch(/JavaScript FSM|flow\.fsm\.js/);
    expect(await readFile(linked, 'utf8')).toBe(wrong);
  }, 120_000);

  it('checks standalone files in place and refuses unresolved imports without provisioning the project', async () => {
    const manifest = join(cwd, 'package.json'),
      fsm = join(cwd, 'external.fsm.ts');
    const pkg = '{"type":"module"}';
    await writeFile(manifest, pkg);
    const mistyped = rolelessFsm + '\nexport const wrong: number = "text";\n';
    // Missing dependencies take precedence over a local TypeScript defect.
    await writeFile(fsm, mistyped);
    await refusal(/xstate/i, 'fsm', fsm);
    await writeFile(fsm, rolelessFsm);
    expect(await readdir(cwd)).not.toContain('node_modules');
    const dependencies = join(cwd, 'node_modules');
    const xstate = join(dependencies, 'xstate');
    await mkdir(join(dependencies, '@sublang'), { recursive: true });
    await symlink(
      join(modules, '@sublang/playbook'),
      join(dependencies, '@sublang/playbook'),
      'junction',
    );
    await cp(join(modules, 'xstate'), xstate, { recursive: true });
    await refusal(/xstate/i, 'fsm', fsm);
    expect(await realpath(xstate)).not.toBe(
      await realpath(join(modules, 'xstate')),
    );
    await rm(xstate, { recursive: true });
    await symlink(join(modules, 'xstate'), xstate, 'junction');
    const runtime = join(cwd, 'custom-runtime.ts');
    await symlink(join(peer, 'src/runtime.ts'), runtime);
    await report(0, 'fsm', fsm, '--runtime', runtime);
    const otherRuntime = join(cwd, 'other-runtime.ts');
    const changed =
      (await readFile(runtime, 'utf8')) + '\n// changed runtime\n';
    await writeFile(otherRuntime, changed);
    await refusal(/runtime identity/i, 'fsm', fsm, '--runtime', otherRuntime);
    expect(await readFile(otherRuntime, 'utf8')).toBe(changed);
    await refusal(
      /missing-runtime/i,
      'fsm',
      fsm,
      '--runtime',
      'missing-runtime.ts',
    );
    const busyChild = rolelessFsm
      .replace('script: fromPromise', 'playbook: fromPromise')
      .replace("src: 'script'", "src: 'playbook'");
    await writeFile(fsm, busyChild);
    expect(await report(1, 'fsm', fsm, '--runtime', runtime)).toMatch(
      /probe: playbook\.busy.*suspended child call/,
    );
    expect(await readFile(fsm, 'utf8')).toBe(busyChild);
    await writeFile(fsm, mistyped);
    expect(await report(1, 'types', fsm)).toMatch(/TS2322/);
    expect(await readFile(fsm, 'utf8')).toBe(mistyped);
    expect(await readFile(manifest, 'utf8')).toBe(pkg);
    expect(await realpath(xstate)).toBe(
      await realpath(join(modules, 'xstate')),
    );
    await writeFile(manifest, '{"type":"commonjs"}');
    expect(await report(1, 'types', fsm)).toContain('TS1287');
    expect(await readFile(manifest, 'utf8')).toBe('{"type":"commonjs"}');
  });

  it('distinguishes failed I/O and attempted exit during validation from missing startup data', async () => {
    const { linked, fsm, gears, source } = await bundle();
    const fs = "import { writeFileSync } from 'node:fs';\n";
    const write = `writeFileSync(${JSON.stringify(source)}, 'changed');\n`;
    const denied = 'forbidden verification side effect';
    await writeFile(fsm, fs + write + rolelessFsm);
    expect(await report(1, 'link', linked, fsm)).toContain(denied);

    await writeFile(fsm, rolelessFsm);
    await writeFile(
      linked,
      fs + rolelessLinked.replace('if (options', write + 'if (options'),
    );
    const entry = await emitEntryModule({
      cwd,
      basename: 'flow',
      pipeline: 'playbook',
      gearsPath: gears,
      textPath: source,
    });
    expect(
      await report(1, 'link', linked, fsm, '--original', source),
    ).toContain(denied);
    expect(await report(1, 'entry', entry, fsm)).toContain(denied);
    expect(await readFile(source, 'utf8')).toBe(rolelessSource(''));

    await writeFile(
      linked,
      "import { readFileSync } from 'node:fs';\n" +
        rolelessLinked.replace(
          'if (options',
          "readFileSync(new URL('./absent.txt', import.meta.url));\n  if (options",
        ),
    );
    expect(
      await report(1, 'link', linked, fsm, '--original', source),
    ).toContain('absent.txt');
    expect(await report(1, 'entry', entry, fsm)).toContain('absent.txt');

    await writeFile(
      linked,
      rolelessLinked.replace(
        'if (options === undefined) return {};',
        'if (options === undefined) process.exit(3);',
      ),
    );
    expect(
      await report(1, 'link', linked, fsm, '--original', source),
    ).toContain('process.exit(3)');
    expect(await report(1, 'entry', entry, fsm)).toContain('process.exit(3)');

    await writeFile(
      linked,
      rolelessLinked.replace(
        'if (options === undefined) return {};',
        "if (options === undefined) throw new Error('label required');",
      ),
    );
    await refusal(/unverified: .*label required/, 'entry', entry, fsm);
  });

  it('reports continuation defects even when state names match diagnostic categories', async () => {
    const { fsm, gears } = await bundle();
    await rm(gears);
    const states = [
      'cancelled',
      'canceled',
      'environment',
      'unverified',
      'checker-failed',
    ];
    await writeFile(
      fsm,
      `import { createMachine } from 'xstate';
export const flowMachine = createMachine({
  initial: 'cancelled',
  states: Object.fromEntries(${JSON.stringify(states)}.map(stateId => [stateId, {
    meta: { playbook: { stateId } },
    invoke: {
      src: 'captain',
      input: () => ({
        stateId, sourceItem: 'FLOW-1', prompt: 'Review the outcome.',
        result: { done: 'Reviewed.', needsBossReply: 'Ask Boss for details.' },
      }),
    },
  }])),
});`,
    );
    const findings = await report(1, 'fsm', fsm);
    for (const state of states)
      expect(findings).toContain(state + ': invoke.input does not carry');
  });

  it.for([
    ['types', 'fsm'],
    ['fsm', 'fsm'],
    ['fsm', 'gears'],
    ['gears', 'gears'],
    ['link', 'linked'],
  ] as const)(
    'refuses an unreadable input for %s (%s)',
    async ([operation, file], { skip }) => {
      const files = await bundle();
      const target = files[file];
      await chmod(target, 0);
      try {
        // Windows and privileged accounts may still be able to read the file.
        const denied = await readFile(target).catch((error) => error.code);
        skip(Buffer.isBuffer(denied), 'File mode does not restrict reads');
        expect(denied).toBe('EACCES');
        const args = {
          types: [files.fsm],
          fsm: [files.fsm],
          gears: [files.gears],
          link: [files.linked, files.fsm],
        };
        await refusal(basename(target), operation, ...args[operation]);
      } finally {
        await chmod(target, 0o600);
      }
    },
  );

  // Advance only the parent's clock after a real worker event. Keep the
  // import, reporting channel and worker shutdown on their normal paths.
  async function expireDeadlineAfter(event: 'spawn' | 'message') {
    const preload = join(cwd, 'deadline.mjs');
    await writeFile(
      preload,
      `
import { subscribe } from 'node:diagnostics_channel';
import { mock } from 'node:test';
subscribe('child_process', ({ process: child }) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  child.once('${event}', () => queueMicrotask(() => mock.timers.tick(300_000)));
});
`,
    );
    nodeArgs = ['--import', pathToFileURL(preload).href];
  }

  it('reports a checker timeout before a completed report', async () => {
    const { fsm } = await bundle();
    await expireDeadlineAfter('spawn');
    await refusal(
      /checker-failed: isolated verification exceeded 300000ms/,
      'fsm',
      fsm,
    );
  });

  describe.each(['fsm', 'link'])('%s load failures', (operation) => {
    async function loadFixture(code: string) {
      const { dir, fsm, linked } = await bundle();
      if (operation === 'fsm') {
        await writeFile(fsm, code + '\n' + rolelessFsm);
        return [operation, fsm];
      }
      await writeFile(join(dir, 'loader.ts'), code);
      await writeFile(linked, "import './loader.ts';\n" + rolelessLinked);
      return [operation, linked, fsm];
    }

    it('reports a live handle after a completed report as a file defect', async () => {
      const args = await loadFixture('setInterval(() => {}, 1000);');
      await expireDeadlineAfter('message');
      expect(await report(1, ...args)).toMatch(/kept.*running.*300000ms/);
    });

    it('reports a missing JavaScript import even when TypeScript resolves its sibling', async () => {
      const args = await loadFixture("import './helper.js';");
      await writeFile(
        join(cwd, 'flow.playbook', 'helper.ts'),
        'export const value = 1;',
      );
      expect(await report(1, ...args)).toContain('helper.js');
    });

    it.each([
      [
        'a synchronous read',
        "import { readFileSync } from 'node:fs';\n" +
          "readFileSync(new URL('./absent.txt', import.meta.url));",
        /absent\.txt/,
      ],
      [
        'an unawaited read',
        "import { readFile } from 'node:fs/promises';\n" +
          "export const text = readFile(new URL('./absent.txt', import.meta.url), 'utf8');",
        /absent\.txt/,
      ],
      [
        'a read stream',
        "import { createReadStream } from 'node:fs';\n" +
          "createReadStream(new URL('./absent.txt', import.meta.url));",
        /absent\.txt/,
      ],
      [
        'an unhandled rejection',
        "void Promise.reject(new Error('loader rejected'));",
        /loader rejected/,
      ],
      ['an explicit exit', 'process.exit(3);', /exit.*\b3\b/i],
      [
        'a nonzero exit code at shutdown',
        "process.once('beforeExit', () => { process.exitCode = 3; });",
        /exit.*\b3\b/i,
      ],
      [
        'work scheduled at shutdown',
        "process.once('beforeExit', () => setImmediate(() => { throw new Error('late failure'); }));",
        /late failure/,
      ],
    ] as const)(
      'reports a failure from %s during import',
      async (_, code, reason) => {
        const args = await loadFixture(code);
        expect(await report(1, ...args)).toMatch(reason);
      },
    );

    it('refuses a missing package in an unawaited dynamic import', async () => {
      const args = await loadFixture(
        "const specifier: string = 'absent-package';\nvoid import(specifier);",
      );
      await refusal(/absent-package/, ...args);
    });

    it('requires a dynamically loaded helper to resolve its own XState import', async () => {
      const args = await loadFixture(
        "const helper: string = '../helper.mjs';\nawait import(helper);",
      );
      await writeFile(join(cwd, 'helper.mjs'), "import 'xstate';");
      await refusal(/xstate/i, ...args);
      const local = join(cwd, 'node_modules', 'xstate');
      await cp(join(modules, 'xstate'), local, { recursive: true });
      await refusal(/xstate/i, ...args);
      await writeFile(join(cwd, 'helper.mjs'), "import 'xstate/actions';");
      await refusal(/xstate\/actions/i, ...args);
      await rm(local, { recursive: true });
      await symlink(join(modules, 'xstate'), local, 'junction');
      await report(0, ...args);
    });

    it('refuses a dependency with declarations but no JavaScript', async () => {
      const pkg = join(cwd, 'node_modules', 'probe-adapter');
      await mkdir(pkg, { recursive: true });
      await writeFile(
        join(pkg, 'package.json'),
        '{"type":"module","types":"index.d.ts","main":"index.js"}',
      );
      await writeFile(join(pkg, 'index.d.ts'), 'export const version: string;');
      const args = await loadFixture(
        "export { version } from 'probe-adapter';",
      );
      await refusal(/probe-adapter/, ...args);
    });
  });

  it('keeps a bounded UTF-8 report through Playbook scripts and sends all findings to stderr', async () => {
    const path = join(cwd, "角色 '一'.md");
    const roles = Array.from({ length: 300 }, (_, i) => '无效 角色' + i);
    await writeFile(
      path,
      'Roles:\n' + roles.map((role) => '- ' + role).join('\n'),
    );
    const { stdout, stderr } = await check(1, 'source', path);
    for (const role of roles) expect(stderr).toContain(role);
    const summary = JSON.parse(stdout);
    expect(summary.findings.length).toBeGreaterThan(0);
    expect(summary.omitted).toBeGreaterThan(0);
    expect(summary.omitted + summary.findings.length).toBe(roles.length);

    // Consume the actor's retained stdout, independently of the telemetry tail.
    type Output = { exitStatus: number; stdout: string };
    let retained: Output | undefined;
    const machine = setup({
      actors: {
        script: fromPromise<Output>(async () => {
          throw new Error('unbound script');
        }),
      },
    }).createMachine({
      id: 'flow',
      initial: 'ready',
      states: {
        ready: {
          tags: ['playbook.parked'],
          meta: { playbook: { stateId: 'ready' } },
          on: { START: 'probe' },
        },
        probe: {
          tags: ['playbook.busy'],
          meta: { playbook: { stateId: 'probe' } },
          invoke: {
            src: 'script',
            input: {
              stateId: 'probe',
              sourceItem: 'FLOW-1',
              command: "'<node>' '<cli>' check source '<source>'",
              values: { node: process.execPath, cli, source: path },
              keepStdout: true,
              result: { ok: 'Succeeded', failed: 'Failed' },
            },
            onDone: {
              target: 'done',
              actions: ({ event }) => {
                retained = event.output;
              },
            },
            onError: 'done',
          },
        },
        done: {
          type: 'final',
          meta: { playbook: { stateId: 'done', terminal: 'success' } },
        },
      },
    });
    const factory = createXStatePlaybookRuntime(machine, {
      label: 'flow',
      compat: { artifactSchema: 4, runtimeAbi: 1 },
      snapshotOptions: () => ({}),
      machineInput: () => ({}),
      entryEvent: { type: 'START', textField: 'task' },
      roleStates: {},
      outcomeAuthority: { governedPlayerStates: {} },
    });
    const run = () =>
      runRolelessEntry(
        { validateOptions: () => ({}), createRuntime: () => factory({}) },
        cwd,
      );
    await run();
    expect(retained).toMatchObject({ exitStatus: 1, stdout });
    await rm(path);
    const missing = await check(2, 'source', path);
    expect(missing.stdout).toContain(path);
    await run();
    expect(retained).toMatchObject({ exitStatus: 2, stdout: missing.stdout });
  });
});
