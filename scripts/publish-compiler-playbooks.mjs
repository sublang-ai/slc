// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// Maintainer step after the tagged GitHub and npm release. Never run as
// part of the release workflow. Tests use a loopback registry and a fake home.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  PUBLIC_REGISTRY_ORIGIN,
  RegistryClient,
  RegistryError,
  installedDir,
  readLock,
  sha256Hex,
  unpackRelease,
  writeRequests,
} from '@sublang/spex-publisher/environment';
import {
  capturePackages,
  compareFiles,
  compareTrees,
  pipeline,
  qualified,
} from './compiler-packages.mjs';
import { releaseChannel } from './prepare-release.mjs';

const cli = join(
  dirname(
    createRequire(import.meta.url).resolve(
      '@sublang/spex-publisher/package.json',
    ),
  ),
  'dist/cli.js',
);
const runFile = promisify(execFile);
async function spex(cwd, home, ...args) {
  await runFile(process.execPath, [cli, ...args], {
    cwd,
    env: { PATH: process.env.PATH, HOME: home, SPEX_HOME: home },
  });
}

async function present(client, name, version) {
  try {
    return await client.version(name, version);
  } catch (error) {
    if (
      error instanceof RegistryError &&
      error.status === 404 &&
      error.code === 'not_found'
    )
      return undefined;
    throw error;
  }
}

async function verifyDownload(client, expected, version, resource) {
  const { name, id, manifest, files } = expected;
  const archive = await client.archive(name, version);
  const downloaded = unpackRelease(archive, id);
  const mismatch = `${name}@${version} differs from the checked release. Use a new SLC version.`;
  assert.equal(
    sha256Hex(archive),
    resource.checksum,
    `Invalid download checksum for ${name}`,
  );
  assert.deepEqual(downloaded.issues, [], mismatch);
  assert.deepEqual(downloaded.manifest, manifest, mismatch);
  compareFiles(files, downloaded.files, mismatch);
  assert.deepEqual(resource.dependencies, manifest.dependencies, mismatch);
}

// The exact pipeline request is the only input. Use a new empty home on
// every retry so neither authorization nor cached packages can mask failure.
async function install(work, registry, version, releases, packages) {
  const root = mkdtempSync(join(work, 'consumer-'));
  const home = mkdtempSync(join(work, 'anonymous-'));
  await writeRequests(join(root, 'spex.yaml'), {
    format: 2,
    registry,
    packages: { [qualified(pipeline)]: { version } },
  });
  await spex(root, home, 'install');
  const lock = await readLock(join(root, 'spex.lock'));
  const names = releases.map((r) => r.name);
  assert.deepEqual(Object.keys(lock.packages).sort(), names.sort());
  for (const name of names) {
    const { source } = lock.packages[name];
    assert.equal(source.registry, registry);
    assert.equal(source.version, version);
  }
  const installed = join(installedDir(root), 'sublang');
  compareTrees(packages, installed);
  return installed;
}

export async function publishCompilerPackages({
  version,
  head,
  run,
  tagCommit,
  release,
  npmPackages,
  packages,
  registry,
  publisherHome,
  work,
}) {
  releaseChannel(version);
  assert.ok(
    head && head === tagCommit && head === run.head_sha,
    'The run, tag and checkout must name the same commit',
  );
  assert.ok(
    run.path === '.github/workflows/release.yml' &&
      run.event === 'workflow_dispatch' &&
      run.status === 'completed' &&
      run.conclusion === 'success',
    'The npm and GitHub release workflow must succeed first',
  );
  assert.ok(
    release.tag_name === 'v' + version && release.draft === false,
    'Expected the published GitHub release',
  );
  const stage = mkdtempSync(join(work, 'publication-'));
  const staged = join(stage, 'packages');
  cpSync(packages, staged, { recursive: true });
  compareTrees(npmPackages, staged);
  const releases = await capturePackages(staged, version);
  await writeRequests(join(stage, 'spex.yaml'), {
    format: 2,
    registry,
    packages: Object.fromEntries(
      releases.map(({ name, id }) => [name, { path: 'packages/' + id }]),
    ),
  });
  const client = new RegistryClient({ url: registry });
  for (const expected of releases) {
    const { name } = expected;
    let resource = await present(client, name, version);
    if (!resource) {
      await spex(stage, publisherHome, 'publish', name, '--registry', registry);
      resource = await client.version(name, version);
    }
    await verifyDownload(client, expected, version, resource);
  }
  return install(work, registry, version, releases, staged);
}

async function main() {
  const [runId, ...others] = process.argv.slice(2);
  if (!/^\d+$/.test(runId) || others.length)
    throw new Error(
      'Usage: node scripts/publish-compiler-playbooks.mjs <successful-release-run-id>',
    );
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
  releaseChannel(version);
  const tag = 'v' + version;
  const head = execFileSync('git', ['rev-parse', 'HEAD'], {
    encoding: 'utf8',
  }).trim();
  const github = (path) =>
    JSON.parse(
      execFileSync('gh', ['api', 'repos/sublang-ai/slc/' + path], {
        encoding: 'utf8',
      }),
    );
  const run = github('actions/runs/' + runId);
  const tagCommit = github('commits/refs/tags/' + tag).sha;
  const release = github('releases/tags/' + tag);
  const work = mkdtempSync(join(tmpdir(), 'slc-publish-'));
  try {
    // The published npm tarball is the durable copy of what the gate checked.
    const filename = execFileSync(
      'npm',
      [
        'pack',
        '@sublang/slc@' + version,
        '--registry=https://registry.npmjs.org',
        '--ignore-scripts',
        '--silent',
        '--cache',
        join(work, 'cache'),
      ],
      { cwd: work, encoding: 'utf8' },
    ).trim();
    execFileSync('tar', ['-xzf', filename, 'package/dist/packages'], {
      cwd: work,
    });
    await publishCompilerPackages({
      version,
      head,
      run,
      tagCommit,
      release,
      packages: resolve('dist/packages'),
      npmPackages: join(work, 'package/dist/packages'),
      registry: PUBLIC_REGISTRY_ORIGIN,
      publisherHome: resolve(process.env.SPEX_HOME || join(homedir(), '.spex')),
      work,
    });
    console.log(`Verified all six public compiler packages at ${version}.`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
