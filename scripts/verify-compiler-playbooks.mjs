// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// Run after npm run build. Keep completion outputs out of the release build
// and staged JavaScript out of the TypeScript checks.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { compareTrees, ids } from './compiler-packages.mjs';

const repo = resolve(import.meta.dirname, '..');
const readJson = (path) => JSON.parse(readFileSync(join(repo, path), 'utf8'));
const { packages } = readJson('package-lock.json');
const { devDependencies } = readJson('package.json');
function locked(name, published = name) {
  const path = 'node_modules/' + name;
  const installed = readJson(path + '/package.json');
  const { version } = packages[path];
  assert.equal(installed.name, published);
  assert.equal(installed.version, version, name);
  assert.equal(
    devDependencies[name],
    name === published ? version : `npm:${published}@${version}`,
  );
  return join(repo, path);
}
const bootstrap = locked('@sublang/slc-bootstrap', '@sublang/slc');
locked('@sublang/playbook');
const engine = '@sublang/playbook/runtime';
assert.equal(
  createRequire(join(bootstrap, 'package.json')).resolve(engine),
  createRequire(import.meta.url).resolve(engine),
  'The bootstrap compiler and candidate must use the same locked Playbook',
);
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'slc-playbooks-')));
const reviewed = join(scratch, 'packages');
const completion = join(scratch, 'completion');

function run(cwd, script, ...args) {
  execFileSync(process.execPath, [join(repo, script), ...args], {
    cwd,
    stdio: 'inherit',
  });
}

function reproduce(id) {
  const path = join(id, 'playbooks', id);
  const dir = join(reviewed, path);
  const bundle = `${id}.playbook`;
  mkdirSync(join(dir, bundle), { recursive: true });
  const inputs = [
    `${id}.md`,
    join(bundle, `${id}.gears.md`),
    join(bundle, `${id}.fsm.ts`),
    join(bundle, `${id}.playbook.ts`),
  ];
  for (const file of inputs)
    copyFileSync(join('packages', path, file), join(dir, file));
  const registry = `${id}.registry.mjs`;
  copyFileSync(join('packages', path, registry), join(dir, registry));
  const marker = `// @sublang/slc-build-manifest "./${bundle}/build-manifest.json"\n`;
  const expected = Buffer.concat([
    Buffer.from(marker),
    readFileSync(join(dir, registry)),
  ]);
  for (const compiler of [bootstrap, repo]) {
    // Start each compiler with just the retained inputs. Keep successful
    // completion paths and informational coverage off the CI log.
    const cwd = join(
      compiler === repo ? completion : join(scratch, 'bootstrap'),
      id,
    );
    mkdirSync(join(cwd, bundle), { recursive: true });
    for (const file of inputs) copyFileSync(join(dir, file), join(cwd, file));
    const cli = join(compiler, 'dist/cli.js');
    console.log(`Reproducing ${id} with ${cli}`);
    execFileSync(
      process.execPath,
      [cli, 'playbook', `${id}.md`, '--complete'],
      {
        cwd,
        stdio: 'pipe',
        encoding: 'utf8',
      },
    );
    assert.deepEqual(
      readFileSync(join(cwd, `${id}.mjs`)),
      expected,
      `${id}: generated entry differs from ${registry}`,
    );
  }
  copyFileSync(
    join('packages', id, 'meta.yaml'),
    join(reviewed, id, 'meta.yaml'),
  );
}

function testGeneratedSuites() {
  const report = join(scratch, 'results.json');
  run(
    completion,
    'node_modules/vitest/vitest.mjs',
    'run',
    '--no-cache',
    '--silent=passed-only',
    '--maxWorkers=2',
    '--reporter=default',
    '--reporter=json',
    `--outputFile.json=${report}`,
  );
  const { testResults } = JSON.parse(readFileSync(report, 'utf8'));
  const expected = ids.flatMap((id) =>
    ['fsm.coverage', 'fsm.introspect', 'gears-fsm', 'prompt-contract'].map(
      (suite) =>
        join(completion, id, `${id}.playbook`, `${id}.${suite}.test.ts`),
    ),
  );
  assert.deepEqual(testResults.map(({ name }) => name).sort(), expected.sort());
  for (const suite of testResults) {
    assert.equal(suite.status, 'passed', suite.name);
    assert.ok(suite.assertionResults.length, `No tests ran in ${suite.name}`);
    for (const test of suite.assertionResults) {
      assert.equal(test.status, 'passed', `${suite.name}: ${test.fullName}`);
    }
  }
}

try {
  symlinkSync(join(repo, 'node_modules'), join(scratch, 'node_modules'), 'dir');
  for (const id of ids) reproduce(id);
  compareTrees(reviewed, 'packages');
  testGeneratedSuites();
  run(scratch, 'scripts/build-compiler-playbooks.mjs');
  compareTrees(join(scratch, 'dist/packages'), 'dist/packages');
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
