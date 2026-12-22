// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { verifyInstalledSdks } from './verify-installed-sdks.mjs';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const manifest = JSON.parse(
  readFileSync(join(repoRoot, 'package.json'), 'utf8'),
);
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'slc-package-')));

function verifyFreshGlobalCompilation(installArgs) {
  const prefix = join(scratch, 'global');
  execFileSync('npm', [...installArgs, '--global', '--prefix', prefix], {
    cwd: scratch,
    stdio: 'pipe',
  });
  const globalModules = execFileSync(
    'npm',
    ['root', '--global', '--prefix', prefix],
    { cwd: scratch, encoding: 'utf8' },
  ).trim();
  const compiler = join(globalModules, '@sublang', 'slc');
  const { sdks } = verifyInstalledSdks(compiler, globalModules);
  const claude = sdks.find(
    ({ name }) => name === '@anthropic-ai/claude-agent-sdk',
  );
  const codex = sdks.find(({ name }) => name === '@openai/codex-sdk');
  const dist = join(compiler, 'dist');
  const fixture = join(repoRoot, 'demo', 'reference', 'workflow.playbook');
  const cwd = join(scratch, 'fresh workflow');
  const source = join(cwd, 'workflow.text.md');
  const artifactDir = join(cwd, 'workflow.playbook');
  const linked = join(scratch, 'fresh-workflow.playbook.ts');
  const gears = join(fixture, 'workflow.gears.raw.md');
  const fixtures = {
    text2gears: ['workflow.gears.raw.md', gears],
    optimize: ['workflow.gears.opt1.md', gears],
    prefix: ['workflow.gears.md', join(fixture, 'workflow.gears.md')],
    gears2fsm: ['workflow.fsm.ts', join(fixture, 'workflow.fsm.ts')],
    link: ['workflow.playbook.ts', linked],
  };
  const adapterHook = join(scratch, 'fixture-adapter.mjs');
  const calls = join(scratch, 'fixture-agent-calls.jsonl');
  mkdirSync(cwd);
  cpSync(join(fixture, 'workflow.text.md'), source);
  // The retained demo predates artifact-owned entry options. Give this new
  // linked output the current public validator backed by its snapshot helper.
  const legacyNullCheck = 'value === undefined || value === null';
  const demoLinked = readFileSync(
    join(fixture, 'workflow.playbook.ts'),
    'utf8',
  );
  assert.ok(demoLinked.includes(legacyNullCheck));
  writeFileSync(
    linked,
    demoLinked.replace(legacyNullCheck, 'value === undefined') +
      '\nexport { snapshotOptions as validateOptions };\n',
  );

  // Keep the installed built-in adapters and their actual readiness probes;
  // replace only run(), so no provider can be called. Verifier workers still
  // load the actual artifacts and installed engine.
  writeFileSync(
    adapterHook,
    `import { appendFile, copyFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
const config = pathToFileURL(${JSON.stringify(join(dist, 'config.js'))}).href;
const { CodexAdapter } = await import(import.meta.resolve('@sublang/cligent/adapters/codex', config));
const { ClaudeCodeAdapter } = await import(import.meta.resolve('@sublang/cligent/adapters/claude-code', config));
const fixtures = ${JSON.stringify(fixtures)};
for (const Adapter of [CodexAdapter, ClaudeCodeAdapter]) {
  Adapter.prototype.run = async function* (prompt) {
    await appendFile(${JSON.stringify(calls)}, JSON.stringify({ agent: this.agent }) + '\\n');
    const definition = /^- definition file: (.+)$/m.exec(prompt)?.[1];
    const target = /^- artifact to write: (.+)$/m.exec(prompt)?.[1];
    const phase = definition && basename(JSON.parse(definition), '.md');
    const fixture = Object.hasOwn(fixtures, phase) && fixtures[phase];
    if (!fixture || target !== join(${JSON.stringify(artifactDir)}, fixture[0])) {
      throw new Error('Unexpected fixture phase or target: ' + phase + ' ' + target);
    }
    await copyFile(fixture[1], target);
    yield {
      type: 'done',
      agent: this.agent,
      timestamp: Date.now(),
      sessionId: phase,
      payload: {
        status: 'success',
        result: 'Wrote the fixture for ' + phase,
        usage: { inputTokens: 0, outputTokens: 0, toolUses: 0 },
        durationMs: 0,
      },
    };
  };
}
`,
  );
  const compile = (directory, env = {}) =>
    spawnSync(
      process.execPath,
      [
        '--experimental-import-meta-resolve',
        '--import',
        pathToFileURL(adapterHook).href,
        join(dist, 'cli.js'),
        'playbook',
        join(directory, 'workflow.text.md'),
      ],
      {
        cwd: directory,
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH,
          HOME: join(scratch, 'global-home'),
          XDG_CONFIG_HOME: join(scratch, 'global-config'),
          XDG_STATE_HOME: join(scratch, 'global-state'),
          SLC_AGENT: 'codex',
          ...env,
        },
      },
    );
  // Cligent observes Claude's SDK version, but Codex's exact SDK-selected
  // @openai/codex version. Change that authority and its declaration together;
  // changing only the SDK version would not exercise the Codex floor at all.
  function withRuntimeVersion(sdk, version, run) {
    const originals = new Map();
    const edit = (root, update) => {
      const path = join(root, 'package.json');
      const original = readFileSync(path, 'utf8');
      originals.set(path, original);
      const manifest = JSON.parse(original);
      update(manifest);
      writeFileSync(path, JSON.stringify(manifest));
    };
    try {
      edit(sdk.root, (manifest) => {
        manifest.version = version;
        if (sdk.authority) {
          const dependencies = Object.hasOwn(
            manifest.dependencies ?? {},
            sdk.authority.name,
          )
            ? manifest.dependencies
            : manifest.optionalDependencies;
          dependencies[sdk.authority.name] = version;
        }
      });
      if (sdk.authority)
        edit(sdk.authority.root, (manifest) => {
          manifest.version = version;
        });
      return run();
    } finally {
      for (const [path, original] of originals) writeFileSync(path, original);
    }
  }
  const tested = codex.target.tested.split('.').map(Number);
  const untested = [tested[0], tested[1], tested[2] + 1].join('.');
  renameSync(claude.root, claude.root + '.hidden');
  const result = withRuntimeVersion(codex, untested, () => compile(cwd));
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const entry = join(cwd, 'workflow.mjs');
  const manifestPath = join(artifactDir, 'build-manifest.json');
  for (const output of [entry, manifestPath])
    assert.ok(result.stdout.trim().split('\n').includes(output), output);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.schema, 'sublang.slc.build.v1');
  assert.equal(manifest.entry.format, 'esm-javascript');
  const lifecycle = manifest.verification.checks.find(
    ({ name }) => name === 'entry-initialize-dispose',
  );
  assert.equal(lifecycle?.status, 'passed');
  const events = readFileSync(join(artifactDir, lifecycle.evidence), 'utf8')
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line));
  const advisory = events.findIndex(
    ({ kind, data }) =>
      kind === 'checker-report' &&
      data.job === 'fsm' &&
      data.information.some((finding) => /state .*unproved/i.test(finding)),
  );
  assert.ok(advisory >= 0, 'expected an informational FSM checker obligation');
  const accepted = events
    .slice(advisory + 1)
    .find(({ kind, data }) => kind === 'checker-finish' && data.job === 'fsm');
  assert.deepEqual(accepted?.data.findings, []);
  const operations = events
    .find(
      ({ kind, data }) => kind === 'checker-report' && data.job === 'lifecycle',
    )
    ?.data.observations.filter(({ status }) => status === 'passed')
    .map(({ operation }) => operation);
  assert.ok(operations?.includes('initialize'));
  assert.ok(operations.includes('dispose'));
  assert.match(
    result.stderr,
    /FSM coverage information for .*workflow\.fsm\.ts/,
  );
  // A deliberately newer usable runtime and an absent unselected built-in
  // must both admit fresh generation through the ordinary selection path.
  const preflight = events.find(({ kind }) => kind === 'agent-preflight');
  const [runtime] = preflight.data.readiness;
  assert.equal(runtime.target.package, codex.name);
  assert.equal(runtime.state, 'untested');
  assert.equal(runtime.installed, untested);
  assert.ok(
    !events.some(
      ({ kind, data }) =>
        kind === 'agent-preflight' && data.agent === 'claude-code',
    ),
  );
  const priorCalls = readFileSync(calls, 'utf8');
  function refusedBeforePhase(label, sdk, env = {}, version) {
    const fresh = join(scratch, label);
    mkdirSync(fresh);
    cpSync(source, join(fresh, 'workflow.text.md'));
    const failed = compile(fresh, env);
    assert.ifError(failed.error);
    assert.equal(failed.status, 1, failed.stdout + failed.stderr);
    const agent = sdk === claude ? 'claude-code' : 'codex';
    assert.ok(
      failed.stderr.includes(
        `environment: selected ${agent} adapter is unavailable`,
      ),
      failed.stderr,
    );
    assert.ok(
      failed.stderr.includes(sdk.target.bundles ?? sdk.name),
      failed.stderr,
    );
    if (version) {
      assert.ok(failed.stderr.includes(version), failed.stderr);
      assert.match(failed.stderr, /older than|too old/i);
      assert.ok(
        failed.stderr.includes(sdk.target.supportedFrom),
        failed.stderr,
      );
    }
    assert.match(failed.stderr, /repair|reinstall|restore/i);
    assert.ok(failed.stderr.includes(prefix), failed.stderr);
    assert.doesNotMatch(
      failed.stderr,
      /\b(?:change|edit|rewrite|revise|modify)\b[^\n]*(?:workflow|semantics|source|GEARS|FSM)/i,
    );
    assert.equal(readFileSync(calls, 'utf8'), priorCalls);
    assert.equal(
      readFileSync(join(fresh, 'workflow.text.md'), 'utf8'),
      readFileSync(source, 'utf8'),
    );
    assert.ok(
      !existsSync(join(fresh, 'workflow.playbook', 'workflow.gears.raw.md')),
    );
  }
  refusedBeforePhase('missing-reviewer', claude, {
    SLC_REVIEWER_AGENT: 'claude-code',
  });
  renameSync(claude.root + '.hidden', claude.root);
  for (const [role, sdk, env] of [
    ['coder', codex, {}],
    ['reviewer', claude, { SLC_REVIEWER_AGENT: 'claude-code' }],
  ]) {
    const floor = sdk.target.supportedFrom.split('.').map(Number);
    const last = floor.findLastIndex((part) => part > 0);
    assert.ok(last >= 0, 'runtime floor must have a lower numeric version');
    floor[last] -= 1;
    floor.fill(0, last + 1);
    const unsupported = floor.join('.');
    withRuntimeVersion(sdk, unsupported, () =>
      refusedBeforePhase('unsupported-' + role, sdk, env, unsupported),
    );
  }
  renameSync(claude.root, claude.root + '.hidden');
  renameSync(codex.executable, codex.executable + '.hidden');
  refusedBeforePhase('missing-coder', codex);
  // Reuse does not need either SDK, a native executable or provider access.
  const reuse = compile(cwd);
  assert.ifError(reuse.error);
  assert.equal(reuse.status, 0, reuse.stderr);
  assert.equal(reuse.stdout, 'up to date\n');
}

try {
  const cache = join(scratch, 'npm-cache');
  const packs = join(scratch, 'packs');
  mkdirSync(packs);

  const packed = JSON.parse(
    execFileSync(
      'npm',
      [
        'pack',
        '--json',
        '--ignore-scripts',
        '--pack-destination',
        packs,
        '--cache',
        cache,
      ],
      { cwd: repoRoot, encoding: 'utf8' },
    ),
  );
  if (!Array.isArray(packed) || packed.length !== 1) {
    throw new Error('npm pack did not report exactly one tarball');
  }
  const report = packed[0];
  if (report.name !== manifest.name || report.version !== manifest.version) {
    throw new Error(
      `packed identity ${String(report.name)}@${String(report.version)} does not match package.json`,
    );
  }

  const paths = new Set(report.files.map((file) => file.path));
  for (const required of [
    'LICENSE',
    'README.md',
    'package.json',
    'dist/cli.js',
    'dist/index.js',
    'dist/index.d.ts',
    'dist/verify.js',
    'dist/verify.d.ts',
    'dist/normalize.md',
    'dist/slc.config.template.yaml',
  ]) {
    if (!paths.has(required)) {
      throw new Error(`publishable tarball is missing ${required}`);
    }
  }
  for (const path of paths) {
    if (
      ['src/', 'test/', 'demo/', 'specs/', 'scripts/', '.github/'].some(
        (prefix) => path.startsWith(prefix),
      )
    ) {
      throw new Error(`publishable tarball contains development file ${path}`);
    }
  }

  const tarball = join(packs, report.filename);
  const installArgs = [
    'install',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    '--package-lock=false',
    '--cache',
    cache,
    tarball,
  ];
  // A consumer installs no SLC devDependencies: npm must supply the required
  // peer even when the consumer names only the compiler (release-26).
  const standalone = join(scratch, 'standalone');
  mkdirSync(standalone);
  writeFileSync(
    join(standalone, 'package.json'),
    JSON.stringify({ name: 'slc-standalone-smoke', private: true }),
  );
  execFileSync('npm', installArgs, { cwd: standalone, stdio: 'pipe' });
  const standalonePackage = join(standalone, 'node_modules', '@sublang', 'slc');
  verifyInstalledSdks(standalonePackage, join(standalone, 'node_modules'));
  const installedManifest = JSON.parse(
    readFileSync(join(standalonePackage, 'package.json'), 'utf8'),
  );
  assert.equal(
    installedManifest.peerDependencies?.['@sublang/playbook'],
    /^\d+\.\d+\.\d+-rc\.(?:0|[1-9]\d*)$/.test(manifest.version)
      ? manifest.devDependencies['@sublang/playbook']
      : `^${manifest.devDependencies['@sublang/playbook']}`,
  );
  assert.equal(
    installedManifest.dependencies?.['@sublang/playbook'],
    undefined,
  );
  assert.equal(
    installedManifest.optionalDependencies?.['@sublang/playbook'],
    undefined,
  );
  assert.notEqual(
    installedManifest.peerDependenciesMeta?.['@sublang/playbook']?.optional,
    true,
  );
  assert.equal(
    execFileSync(
      process.execPath,
      [join(standalonePackage, 'dist', 'cli.js'), '--version'],
      { cwd: standalone, encoding: 'utf8' },
    ).trim(),
    `slc ${manifest.version}`,
  );
  assert.ok(
    existsSync(join(standalone, 'node_modules', '@sublang', 'playbook')),
    'standalone npm installation must install the required Playbook peer',
  );

  const incompatible = join(scratch, 'incompatible');
  mkdirSync(incompatible);
  writeFileSync(
    join(incompatible, 'package.json'),
    JSON.stringify({
      name: 'slc-incompatible-peer-smoke',
      private: true,
      dependencies: { '@sublang/playbook': '17.11.0' },
    }),
  );
  const conflict = spawnSync('npm', installArgs, {
    cwd: incompatible,
    encoding: 'utf8',
  });
  assert.ifError(conflict.error);
  assert.notEqual(conflict.status, 0, 'incompatible explicit peer must fail');
  assert.match(conflict.stderr, /ERESOLVE/);
  assert.match(conflict.stderr, /peer @sublang\/playbook/);

  const consumer = join(scratch, 'consumer');
  mkdirSync(consumer);
  writeFileSync(
    join(consumer, 'package.json'),
    `${JSON.stringify(
      {
        name: 'slc-package-smoke',
        private: true,
        type: 'module',
        dependencies: {
          '@sublang/playbook': manifest.devDependencies['@sublang/playbook'],
        },
      },
      null,
      2,
    )}\n`,
  );
  execFileSync('npm', installArgs, { cwd: consumer, stdio: 'pipe' });
  verifyInstalledSdks(
    join(consumer, 'node_modules', '@sublang', 'slc'),
    join(consumer, 'node_modules'),
  );

  const bin = join(
    consumer,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'slc.cmd' : 'slc',
  );
  const reportedVersion = execFileSync(bin, ['--version'], {
    cwd: consumer,
    encoding: 'utf8',
  }).trim();
  if (reportedVersion !== `slc ${manifest.version}`) {
    throw new Error(
      `installed executable reported ${JSON.stringify(reportedVersion)}`,
    );
  }

  cpSync(
    join(repoRoot, 'demo', 'reference', 'workflow.playbook'),
    join(consumer, 'workflow.playbook'),
    { recursive: true },
  );
  // Completion is an installed, credential-free public path: derive a fresh
  // entry from retained inputs, rather than copying the reference entry.
  const configHome = join(scratch, 'completion-config');
  const completed = execFileSync(
    bin,
    ['playbook', 'workflow.playbook/workflow.text.md', '--complete'],
    {
      cwd: consumer,
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: join(scratch, 'completion-home'),
        XDG_CONFIG_HOME: configHome,
        SLC_AGENT: 'unused-unsupported-agent',
      },
    },
  );
  if (
    !completed.trim().split('\n').includes(join(consumer, 'workflow.mjs')) ||
    existsSync(join(configHome, 'slc', 'config.yaml'))
  ) {
    throw new Error(
      'installed completion did not emit its entry without seeding configuration',
    );
  }
  // Exercise the quiescent schema-3 consumer lifecycle from the installed
  // project (release-18): import the freshly emitted entry through its
  // artifact-local dependencies, construct its runtime once with validated
  // configured options and exact live host capabilities, initialize one
  // causal-root session, and dispose it. No compiled Boss turn runs here —
  // SLC does not substitute for Playbook's governed repository and
  // effect-ledger protocol (DR-024); compiled-turn execution belongs to the
  // opt-in acceptance gate. This still proves the *published* dependency
  // closure resolves the shared engine beside the artifact, loads the
  // emitted entry, and honors the exact two-argument schema-3 boundary.
  mkdirSync(join(consumer, 'work'));
  writeFileSync(
    join(consumer, 'smoke.mjs'),
    [
      "import assert from 'node:assert/strict';",
      "import { realpathSync } from 'node:fs';",
      "import { createRequire } from 'node:module';",
      "import { dirname, join } from 'node:path';",
      "const slc = await import('@sublang/slc');",
      "await import('@sublang/slc/verify');",
      'const consumerRequire = createRequire(import.meta.url);',
      "const compilerRequire = createRequire(consumerRequire.resolve('@sublang/slc'));",
      "const artifactRequire = createRequire(join(process.cwd(), 'workflow.playbook', 'workflow.playbook.ts'));",
      "const engine = '@sublang/playbook/xstate-runtime';",
      'const enginePath = realpathSync(consumerRequire.resolve(engine));',
      'assert.equal(realpathSync(compilerRequire.resolve(engine)), enginePath);',
      'assert.equal(realpathSync(artifactRequire.resolve(engine)), enginePath);',
      'assert.equal(',
      '  realpathSync(slc.reservedSlcPipelineDir()),',
      "  realpathSync(dirname(consumerRequire.resolve('@sublang/playbook/slc/link.md'))),",
      ');',
      'assert.equal(',
      '  realpathSync(slc.defaultPlaybookLinkTarget()),',
      "  realpathSync(join(dirname(consumerRequire.resolve('@sublang/playbook/runtime')), 'runtime.ts')),",
      ');',
      "const entry = (await import('./workflow.mjs')).default;",
      "if (entry.id !== 'workflow') throw new Error('external entry did not load');",
      "const factory = (await import('./workflow.playbook/workflow.playbook.ts')).default;",
      'const profile = entry.runtimeProfile;',
      'if (',
      '  entry.artifactSchema !== 3 ||',
      "  profile?.kind !== 'shared-factory' ||",
      '  profile.compat !== factory.compat ||',
      '  profile.compat?.artifactSchema !== 3',
      ') {',
      "  throw new Error('installed entry does not advertise the shared-factory schema-3 runtime profile');",
      '}',
      'if (entry.createRuntime.length !== 2) {',
      "  throw new Error('installed entry does not separate configured options from host capabilities');",
      '}',
      "const workdir = join(process.cwd(), 'work');",
      'const governedUses = [];',
      'const failGoverned = (name) => async () => {',
      '  governedUses.push(name);',
      '  throw new Error(`${name} must not be used without a Boss turn`);',
      '};',
      'const runtime = entry.createRuntime(',
      '  { cwd: workdir },',
      '  {',
      '    repository: {',
      "      runExclusive: failGoverned('repository.runExclusive'),",
      "      runDeferred: failGoverned('repository.runDeferred'),",
      '    },',
      '    effectLedger: {',
      '      snapshot: () => ({',
      '        schemaVersion: 1,',
      '        revision: 0,',
      '        boundaries: [],',
      '        logicalOperations: [],',
      '      }),',
      "      writeAhead: failGoverned('effectLedger.writeAhead'),",
      '    },',
      '  },',
      ');',
      "if (typeof runtime.handleBossInput !== 'function' || typeof runtime.dispose !== 'function') {",
      "  throw new Error('constructed runtime is missing its required surface');",
      '}',
      'const callPortUses = [];',
      'const failCallPort = (name) => async () => {',
      '  callPortUses.push(name);',
      '  throw new Error(`${name} must not be used without a Boss turn`);',
      '};',
      "const sessionId = 'package-smoke';",
      'await runtime.init({',
      '  sessionId,',
      '  playbookId: entry.id,',
      '  rootSessionId: sessionId,',
      '  depth: 0,',
      '  ports: {',
      "    callPlayer: failCallPort('callPlayer'),",
      "    callCaptain: failCallPort('callCaptain'),",
      "    callJudge: failCallPort('callJudge'),",
      "    callPlaybook: failCallPort('callPlaybook'),",
      '    emitStatus: async () => {},',
      '    emitTelemetry: async () => {},',
      '  },',
      '});',
      'await runtime.dispose();',
      'if (callPortUses.length > 0 || governedUses.length > 0) {',
      "  throw new Error(`quiescent lifecycle used ${[...callPortUses, ...governedUses].join(', ')}`);",
      '}',
    ].join('\n'),
  );
  execFileSync(process.execPath, ['smoke.mjs'], {
    cwd: consumer,
    stdio: 'pipe',
  });

  verifyFreshGlobalCompilation(installArgs);

  // The release publishes these checked bytes (release-7).
  if (process.env.CHECKED_PACKAGE)
    copyFileSync(tarball, process.env.CHECKED_PACKAGE);

  console.log(
    `package smoke passed: ${manifest.name}@${manifest.version} (${paths.size} files; production SDKs; automatic, shared, and incompatible Playbook peers)`,
  );
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
