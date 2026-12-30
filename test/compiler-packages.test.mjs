// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { preparePublication } from '@sublang/spex-publisher/environment';
import { expect, onTestFinished, test } from 'vitest';
import {
  compareTrees,
  ids,
  phaseIds,
  pipeline,
} from '../scripts/compiler-packages.mjs';
import { publishCompilerPackages } from '../scripts/publish-compiler-playbooks.mjs';
import { rehearsalRegistry } from '../scripts/rehearsal-registry.mjs';

const head = 'a'.repeat(40);
const phase = 'slc-normalize';
const index = (id) => '/api/v1/packages/sublang/' + id;
const uploads = (requests) =>
  new Set(requests.filter((r) => r.method === 'PUT').map((r) => r.path));

function expectDownloads(requests, paths) {
  const anonymous = requests.filter((r) => r.method === 'GET' && !r.bearer);
  expect(anonymous.map((r) => r.path)).toEqual(expect.arrayContaining(paths));
}

function scratch() {
  const work = mkdtempSync(join(tmpdir(), 'slc-release-'));
  onTestFinished(() => rmSync(work, { recursive: true, force: true }));
  return work;
}

test.each([
  [
    '.md',
    '\n> echo unnoticed\n',
    /source prompt fragment .* dropped or changed/i,
  ],
  ['.registry.mjs', '\n// stale\n', /generated entry differs/],
])('continuous-integration-17 rejects a stale %s', (suffix, edit, reason) => {
  const cwd = scratch();
  const packages = join(cwd, 'packages');
  cpSync('packages', packages, { recursive: true });
  appendFileSync(
    join(packages, phase, 'playbooks', phase, phase + suffix),
    edit,
  );
  const result = spawnSync(
    process.execPath,
    [resolve('scripts/verify-compiler-playbooks.mjs')],
    { cwd, encoding: 'utf8' },
  );
  expect(result.status).toBe(1);
  expect(result.stderr).toMatch(reason);
});

test('continuous-integration-17 fails the host fixture on a broken installed phase', () => {
  const work = scratch();
  const packages = join(work, 'packages');
  cpSync('dist/packages', packages, { recursive: true });
  symlinkSync(resolve('node_modules'), join(work, 'node_modules'), 'dir');
  appendFileSync(
    join(packages, phase, 'playbooks', phase, phase + '.registry.mjs'),
    "\nthrow new Error('broken normalization fixture');\n",
  );
  const result = spawnSync(
    process.execPath,
    [
      'node_modules/vitest/vitest.mjs',
      'run',
      'test/public-playbooks.test.ts',
      '-t',
      'runs every phase directly',
    ],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        SLC_TEST_CONSUMER: process.cwd(),
        SLC_TEST_SPEX_PACKAGES: packages,
      },
    },
  );
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('broken normalization fixture');
});

async function rehearsal(version = '0.26.0') {
  const work = scratch();
  const { url, publisherHome, script, close } = await rehearsalRegistry(work);
  onTestFinished(close);

  const packages = join(work, 'packages');
  const npmPackages = join(work, 'npm');
  cpSync('dist/packages', packages, { recursive: true });
  for (const id of ids) {
    const path = join(packages, id, 'meta.yaml');
    const manifest = readFileSync(path, 'utf8');
    const current = manifest.match(/^version: (.+)$/m)[1];
    writeFileSync(path, manifest.replaceAll(current, version));
  }
  cpSync(packages, npmPackages, { recursive: true });

  const input = {
    version,
    head,
    tagCommit: head,
    run: {
      status: 'completed',
      conclusion: 'success',
      event: 'workflow_dispatch',
      path: '.github/workflows/release.yml',
      head_sha: head,
    },
    release: { tag_name: 'v' + version, draft: false },
    npmPackages,
    packages,
    registry: url,
    publisherHome,
    work,
  };
  const resource = (id) => index(id) + '/' + version;
  const download = (id) => resource(id) + '/download';
  return {
    input,
    script,
    resource,
    download,
    publish: () => publishCompilerPackages(input),
  };
}

test.each(['0.26.0', '0.27.0-rc.2'])(
  'release-37 verifies each phase before publishing the pipeline at %s',
  async (version) => {
    const { input, script, resource, download, publish } =
      await rehearsal(version);
    const installed = await publish();
    compareTrees(input.npmPackages, installed);
    const requests = script.received;
    expect(uploads(requests)).toEqual(new Set(ids.map(resource)));
    const put = (id) =>
      requests.findIndex((r) => r.method === 'PUT' && r.path === resource(id));
    const pipelineUpload = put(pipeline);
    for (const id of phaseIds) {
      expectDownloads(requests.slice(put(id) + 1, pipelineUpload), [
        download(id),
      ]);
    }
    const start = requests.findIndex((r) => r.path === index(pipeline));
    expect(start).toBeGreaterThan(pipelineUpload);
    expectDownloads(requests.slice(pipelineUpload + 1, start), [
      download(pipeline),
    ]);
    const install = requests.slice(start);
    expect(install.every((r) => !r.bearer)).toBe(true);
    expectDownloads(install, ids.map(download));
  },
  120_000,
);

test.each([
  ['failed workflow', (i) => (i.run.conclusion = 'failure')],
  ['wrong workflow', (i) => (i.run.path = '.github/workflows/ci.yml')],
  ['wrong event', (i) => (i.run.event = 'push')],
  ['wrong release tag', (i) => (i.release.tag_name = 'v0.0.1')],
  ['wrong commit', (i) => (i.run.head_sha = 'b'.repeat(40))],
  ['wrong tag', (i) => (i.tagCommit = 'b'.repeat(40))],
  ['draft release', (i) => (i.release.draft = true)],
  [
    'missing npm phase',
    (i) => rmSync(join(i.npmPackages, phase), { recursive: true }),
  ],
  [
    'changed npm execute bit',
    (i) =>
      chmodSync(
        join(i.npmPackages, phase, 'playbooks', phase, phase + '.md'),
        0o755,
      ),
  ],
  [
    'changed npm bytes',
    (i) =>
      appendFileSync(
        join(i.npmPackages, pipeline, 'playbooks', pipeline, pipeline + '.md'),
        '\n',
      ),
  ],
  [
    'differing packed JavaScript companion',
    (i) =>
      appendFileSync(
        join(
          i.npmPackages,
          phase,
          'playbooks',
          phase,
          phase + '.playbook',
          phase + '.fsm.js',
        ),
        '\n',
      ),
  ],
  [
    'wrong dependency in both copies',
    (i) => {
      for (const dir of [i.packages, i.npmPackages]) {
        const path = join(dir, pipeline, 'meta.yaml');
        writeFileSync(
          path,
          readFileSync(path, 'utf8').replace(
            'sublang/slc-link: ',
            'sublang/slc-link: ^',
          ),
        );
      }
    },
  ],
])('release-37 refuses %s before contacting Spex', async (_, change) => {
  const { input, script, publish } = await rehearsal();
  change(input);
  await expect(publish()).rejects.toThrow();
  expect(script.received).toEqual([]);
});

test.each(['phase verification', 'final install'])(
  'release-37 reuses verified uploads after interrupted %s',
  async (stage) => {
    const { input, script, resource, download, publish } = await rehearsal();
    const early = stage === 'phase verification';
    const path = early ? download(phase) : index(pipeline);
    script.answer(path, {
      status: 500,
      body: { error: { code: 'internal_error', message: 'interrupted' } },
    });
    await expect(publish()).rejects.toThrow();
    expect(script.received.map((r) => r.path)).toContain(path);
    const published = uploads(script.received);
    expect(published.has(resource(phase))).toBe(true);
    if (early) expect(published.has(resource(pipeline))).toBe(false);
    else expect(published).toEqual(new Set(ids.map(resource)));

    script.answer(path, null);
    script.clearRequests();
    compareTrees(input.npmPackages, await publish());
    expect(uploads(script.received)).toEqual(
      new Set(ids.map(resource).filter((p) => !published.has(p))),
    );
    const start = script.received.findIndex((r) => r.path === index(pipeline));
    expect(start).toBeGreaterThan(0);
    expectDownloads(script.received.slice(0, start), ids.map(download));
  },
  120_000,
);

test.each([
  ['file set', (file) => writeFileSync(file + '.extra', 'extra')],
  ['bytes', (file) => appendFileSync(file, '\n')],
  ['execute bit', (file) => chmodSync(file, 0o755)],
])(
  'release-37 requires a new version for an existing phase with different %s',
  async (_, change) => {
    const { input, script, resource, download, publish } = await rehearsal();
    const dir = join(input.work, 'historical');
    cpSync(join(input.packages, phase), dir, { recursive: true });
    change(join(dir, 'playbooks', phase, phase + '.md'));
    const { archive } = await preparePublication(dir);
    script.seed('sublang/' + phase, input.version, archive);
    await expect(publish()).rejects.toThrow(/new (SLC )?version/i);
    expectDownloads(script.received, [download(phase)]);
    expect(uploads(script.received).has(resource(phase))).toBe(false);
    expect(uploads(script.received).has(resource(pipeline))).toBe(false);
    expect(script.received.some((r) => r.method === 'DELETE')).toBe(false);
  },
);
