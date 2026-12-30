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
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { verifyInstalledSdks } from './verify-installed-sdks.mjs';
import { publishCompilerPackages } from './publish-compiler-playbooks.mjs';
import { rehearsalRegistry } from './rehearsal-registry.mjs';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const manifest = JSON.parse(
  readFileSync(join(repoRoot, 'package.json'), 'utf8'),
);
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'slc-package-')));

/** Requires the build record's entry lifecycle check to have passed. */
function passedLifecycle(build) {
  const lifecycle = build.verification.checks.find(
    ({ name }) => name === 'entry-initialize-dispose',
  );
  assert.equal(lifecycle?.status, 'passed');
  assert.equal(build.verification.attemptRecord, 'build-manifest.json');
  for (const check of build.verification.checks)
    assert.equal(check.evidence, 'build-manifest.json');
}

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
  // Only directory pipelines use SLC's adapter selection and build history.
  const pipeline = join(scratch, 'drafts');
  const definition = join(pipeline, 'text2draft.md');
  const target = join(cwd, 'workflow.drafts', 'workflow.draft.md');
  mkdirSync(pipeline);
  writeFileSync(
    definition,
    `## Formats

| Role | Format | Extension |
| --- | --- | --- |
| source | text | .md |
| target | draft | .md |
`,
  );
  const adapterHook = join(scratch, 'fixture-adapter.mjs');
  const calls = join(scratch, 'fixture-agent-calls.jsonl');
  mkdirSync(cwd);
  cpSync(join(fixture, 'workflow.text.md'), source);

  // Start with the Source alone. Only the scripted players can supply the
  // phase products, and the installed workflow must prepare its own runtime.
  const cli = join(dist, 'cli.js');
  const spex = join(scratch, 'global-spex');
  const products = join(scratch, 'products.json');
  const playerCalls = join(scratch, 'player-calls.jsonl');
  mkdirSync(join(spex, 'config'), { recursive: true });
  writeFileSync(
    join(spex, 'config', 'playbook.config.yaml'),
    JSON.stringify({
      captain: { adapter: 'claude' },
      players: {
        'dev.coder': { adapter: 'codex', model: 'base' },
        'dev.reviewer': { adapter: 'claude', model: 'reviewer' },
      },
    }),
  );
  const product = (suffix) =>
    readFileSync(join(fixture, 'workflow.' + suffix), 'utf8');
  writeFileSync(
    products,
    JSON.stringify({
      text2gears: product('gears.raw.md'),
      prefix: product('gears.md'),
      gears2fsm: product('fsm.ts'),
      link: product('playbook.ts'),
    }),
  );
  const fresh = spawnSync(
    process.execPath,
    [
      '--experimental-import-meta-resolve',
      '--import',
      new URL('../test/fixtures/public-agents.mjs', import.meta.url).href,
      cli,
      'playbook',
      source,
    ],
    {
      cwd,
      encoding: 'utf8',
      timeout: 150_000,
      env: {
        PATH: process.env.PATH,
        HOME: join(scratch, 'global-home'),
        SPEX_HOME: spex,
        TEST_SLC_CLI: cli,
        TEST_SLC_CALLS: playerCalls,
        TEST_SLC_PRODUCTS: products,
      },
    },
  );
  verifyBundle(fresh);
  assert.deepEqual(
    readFileSync(playerCalls, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line).phase),
    ['text2gears', 'prefix', 'gears2fsm', 'link'],
  );
  function verifyBundle(run) {
    const entry = join(cwd, 'workflow.mjs');
    const manifestPath = join(artifactDir, 'build-manifest.json');
    assert.ifError(run.error);
    assert.equal(run.status, 0, run.stdout + run.stderr);
    for (const output of [entry, manifestPath])
      assert.ok(run.stdout.trim().split('\n').includes(output), output);
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    assert.equal(manifest.schema, 'sublang.slc.build.v1');
    assert.equal(manifest.entry.format, 'esm-javascript');
    passedLifecycle(manifest);
    assert.equal(existsSync(join(artifactDir, '.slc', 'attempts')), false);
  }
  const engine = createRequire(cli).resolve('@sublang/playbook/xstate-runtime');
  const artifactRequire = createRequire(
    join(artifactDir, 'workflow.playbook.ts'),
  );
  assert.equal(
    artifactRequire.resolve('@sublang/playbook/xstate-runtime'),
    engine,
  );
  assert.equal(
    artifactRequire.resolve('xstate'),
    createRequire(engine).resolve('xstate'),
  );
  assert.ok(!existsSync(join(cwd, 'node_modules')));
  assert.ok(!existsSync(join(cwd, 'package.json')));

  // Keep the installed built-in adapters and their actual readiness probes;
  // replace only run(), so no provider can be called.
  writeFileSync(
    adapterHook,
    `import { appendFile, copyFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
const config = pathToFileURL(${JSON.stringify(join(dist, 'config.js'))}).href;
const { CodexAdapter } = await import(import.meta.resolve('@sublang/cligent/adapters/codex', config));
const { ClaudeCodeAdapter } = await import(import.meta.resolve('@sublang/cligent/adapters/claude-code', config));
for (const Adapter of [CodexAdapter, ClaudeCodeAdapter]) {
  Adapter.prototype.run = async function* (prompt) {
    await appendFile(${JSON.stringify(calls)}, JSON.stringify({ agent: this.agent }) + '\\n');
    const definition = /^- definition file: (.+)$/m.exec(prompt)?.[1];
    const target = /^- artifact to write: (.+)$/m.exec(prompt)?.[1];
    if (!definition || JSON.parse(definition) !== ${JSON.stringify(definition)} || target !== ${JSON.stringify(target)}) {
      throw new Error('Unexpected fixture definition or target: ' + definition + ' ' + target);
    }
    await copyFile(${JSON.stringify(join(fixture, 'workflow.gears.raw.md'))}, target);
    yield {
      type: 'done',
      agent: this.agent,
      timestamp: Date.now(),
      sessionId: 'text2draft',
      payload: {
        status: 'success',
        result: 'Wrote the fixture draft',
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
        'drafts',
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
          SLC_PIPELINE_PATH: scratch,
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
  assert.equal(result.stdout.trim(), target);
  assert.deepEqual(
    readFileSync(target),
    readFileSync(join(fixture, 'workflow.gears.raw.md')),
  );

  // Recheck the freshly compiled bundle without players or their config.
  const completed = spawnSync(
    process.execPath,
    [cli, 'playbook', source, '--complete'],
    {
      cwd,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: join(scratch, 'global-home') },
    },
  );
  verifyBundle(completed);
  assert.match(completed.stderr, /state .*unproved/i);
  assert.match(
    completed.stderr,
    /FSM coverage information for .*workflow\.fsm\.ts/,
  );
  // A deliberately newer usable runtime and an absent unselected built-in
  // must both admit fresh generation through the ordinary selection path.
  const priorCalls = readFileSync(calls, 'utf8');
  for (const line of priorCalls.trim().split('\n'))
    assert.equal(JSON.parse(line).agent, 'codex');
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
    assert.ok(!existsSync(join(fresh, 'workflow.drafts', 'workflow.draft.md')));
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
  assert.equal(readFileSync(calls, 'utf8'), priorCalls);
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

  // The checked tarball and a fresh, anonymous Spex install both run on
  // the consumer's exact Playbook peer, with the same wrapper and players.
  const registry = await rehearsalRegistry(scratch);
  let installed;
  try {
    const head = 'a'.repeat(40);
    installed = await publishCompilerPackages({
      version: manifest.version,
      head,
      tagCommit: head,
      run: {
        path: '.github/workflows/release.yml',
        event: 'workflow_dispatch',
        status: 'completed',
        conclusion: 'success',
        head_sha: head,
      },
      release: { tag_name: 'v' + manifest.version, draft: false },
      packages: join(repoRoot, 'dist/packages'),
      npmPackages: join(consumer, 'node_modules/@sublang/slc/dist/packages'),
      registry: registry.url,
      publisherHome: registry.publisherHome,
      work: consumer,
    });
  } finally {
    await registry.close();
  }

  for (const spex of [false, true]) {
    console.log(`Checking public workflows from ${spex ? 'Spex' : 'npm'}`);
    const env = { ...process.env, SLC_TEST_CONSUMER: consumer };
    if (spex) env.SLC_TEST_SPEX_PACKAGES = installed;
    else delete env.SLC_TEST_SPEX_PACKAGES;
    execFileSync(
      process.execPath,
      [
        join(repoRoot, 'node_modules/vitest/vitest.mjs'),
        'run',
        'test/public-playbooks.test.ts',
        ...(spex
          ? []
          : ['test/check-cli.test.ts', 'test/public-launcher.test.ts']),
      ],
      { cwd: repoRoot, stdio: 'inherit', env },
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
  const completedManifest = join(
    consumer,
    'workflow.playbook',
    'build-manifest.json',
  );
  const emitted = completed.trim().split('\n');
  if (
    !emitted.includes(join(consumer, 'workflow.mjs')) ||
    !emitted.includes(completedManifest) ||
    existsSync(join(configHome, 'slc', 'config.yaml'))
  ) {
    throw new Error(
      'installed completion did not emit its entry without seeding configuration',
    );
  }
  // The completion's own lifecycle check initialized and disposed the entry on
  // the consumer's engine. No turn runs here: that belongs to the opt-in
  // acceptance gate.
  passedLifecycle(JSON.parse(readFileSync(completedManifest, 'utf8')));
  // The published dependency closure resolves one shared engine for the
  // consumer, the compiler and the artifact, and the emitted entry loads.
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
