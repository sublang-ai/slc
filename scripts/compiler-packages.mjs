// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import assert from 'node:assert/strict';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  preparePublication,
  sha256Hex,
} from '@sublang/spex-publisher/environment';
import { releaseChannel } from './prepare-release.mjs';

export const phaseIds = [
  'slc-normalize',
  'slc-text2gears',
  'slc-prefix',
  'slc-gears2fsm',
  'slc-link',
];
export const pipeline = 'slc-compile';
export const ids = [...phaseIds, pipeline];
export const qualified = (id) => 'sublang/' + id;

// Include even files Spex would omit from a release. A link, an extra file,
// or a missing execute bit must fail before either distribution is accepted.
function inventory(dir, prefix = '') {
  assert.ok(lstatSync(dir).isDirectory(), `Expected a directory: ${dir}`);
  return readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const path = join(dir, name);
      const relative = prefix + name;
      const stat = lstatSync(path);
      if (stat.isDirectory()) return inventory(path, relative + '/');
      assert.ok(stat.isFile(), `Expected a regular file: ${path}`);
      return [
        {
          path: relative,
          size: stat.size,
          sha256: sha256Hex(readFileSync(path)),
          executable: Boolean(stat.mode & 0o100),
        },
      ];
    });
}

export function compareTrees(expectedDir, actualDir) {
  assert.deepEqual(
    inventory(actualDir),
    inventory(expectedDir),
    `Different release trees: ${actualDir} and ${expectedDir}`,
  );
}

export function compareFiles(expected, actual, label) {
  const byPath = (a, b) =>
    Buffer.compare(Buffer.from(a.path), Buffer.from(b.path));
  assert.deepEqual(actual.toSorted(byPath), expected.toSorted(byPath), label);
}

// Validate every package before the first upload, including the last one.
export async function capturePackages(packages, version) {
  releaseChannel(version);
  assert.deepEqual(readdirSync(packages).sort(), ids.toSorted());
  const releases = [];
  for (const id of ids) {
    const dir = join(packages, id);
    const { manifest, files } = await preparePublication(dir);
    assert.equal(manifest.format, 3);
    assert.equal(manifest.org, 'sublang');
    assert.equal(manifest.name, id);
    assert.equal(manifest.version, version, id);
    assert.equal(manifest.license, 'Apache-2.0');
    assert.ok(manifest.description?.trim(), id);
    assert.deepEqual(manifest.main, [`playbooks/${id}`]);
    const dependencies =
      id === pipeline
        ? Object.fromEntries(
            phaseIds.map((phase) => [qualified(phase), version]),
          )
        : {};
    assert.deepEqual(
      manifest.dependencies,
      dependencies,
      `${id}: expected exact phase dependencies`,
    );
    const base = `playbooks/${id}/${id}`;
    const bundle = `${base}.playbook/${id}`;
    const paths = [
      'meta.yaml',
      base + '.md',
      base + '.registry.mjs',
      bundle + '.gears.md',
      bundle + '.fsm.ts',
      bundle + '.fsm.js',
      bundle + '.playbook.ts',
      bundle + '.playbook.js',
    ];
    assert.deepEqual(
      files.map((f) => f.path).sort(),
      paths.sort(),
      `${id}: unexpected release paths`,
    );
    compareFiles(
      files,
      inventory(dir),
      `${id}: Spex capture differs from the staged package`,
    );
    releases.push({ name: qualified(id), id, files, manifest });
  }
  return releases;
}
