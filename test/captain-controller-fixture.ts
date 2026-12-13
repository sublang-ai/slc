// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { existsSync } from 'node:fs';
import {
  copyFile,
  cp,
  mkdir,
  readFile,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';

import { CONTROLLER_COMPLETION_V1 } from '../src/controller-contract-value.js';
import { hashBytes } from '../src/hash.js';
import { reservedSlcPipelineDir } from '../src/resolver.js';

const fixtures = new URL('./fixtures/captain-controller/', import.meta.url);

// verification-87 records these digests for the incident archive inputs.
export async function readCaptainFixtures() {
  const [gears, reconciled] = await Promise.all([
    readFixture(
      'captain.gears.md',
      'ed9ec192cb4db19aa92891fd0646ee773be2ffdd018b92d880741611356c1169',
    ),
    readFixture(
      'reconciled.fsm.ts',
      '05c72963b6239ae1f098090a259c58be4ceaaacc90b73390d81962e66d85ad5b',
    ),
  ]);
  return { gears, reconciled };
}

async function readFixture(filename: string, digest: string) {
  const bytes = await readFile(new URL(filename, fixtures));
  expect(hashBytes(bytes), filename).toBe(`sha256:${digest}`);
  return bytes;
}

export async function markControllerDefinitions(
  definitions: string,
  note: string,
): Promise<void> {
  await Promise.all(
    ['gears2fsm.md', 'link.md'].map(async (name) => {
      const path = join(definitions, name);
      const original = await readFile(path, 'utf8');
      await writeFile(
        path,
        `${original}\n## Controller completion contract\n\n${CONTROLLER_COMPLETION_V1}\n\n## Fixture provenance\n\n${note}\n`,
      );
    }),
  );
}

export async function stageMarkedControllerCompiler(root: string) {
  const repository = fileURLToPath(new URL('../', import.meta.url));
  const lockedPeer = dirname(reservedSlcPipelineDir());
  const nestedModules = join(lockedPeer, 'node_modules');
  const compiler = join(root, 'compiler');
  const peer = join(compiler, 'node_modules', '@sublang', 'playbook');
  const manifestPath = join(repository, 'package.json');
  const dependencyNames = new Set(
    (
      await Promise.all(
        [manifestPath, join(lockedPeer, 'package.json')].map(async (path) =>
          JSON.parse(await readFile(path, 'utf8')),
        ),
      )
    ).flatMap(({ dependencies }) => Object.keys(dependencies)),
  );
  await mkdir(dirname(peer), { recursive: true });
  await Promise.all([
    copyFile(manifestPath, join(compiler, 'package.json')),
    cp(join(repository, 'dist'), join(compiler, 'dist'), { recursive: true }),
    cp(lockedPeer, peer, {
      recursive: true,
      filter: (path) => path !== nestedModules,
    }),
    ...Array.from(dependencyNames, async (name) => {
      const path = join(compiler, 'node_modules', name);
      await mkdir(dirname(path), { recursive: true });
      await symlink(join(repository, 'node_modules', name), path, 'junction');
    }),
  ]);
  // Copy the definitions we modify, but let Playbook's nested dependencies
  // resolve their own hoisted imports from the original installation.
  if (existsSync(nestedModules)) {
    await symlink(nestedModules, join(peer, 'node_modules'), 'junction');
  }
  await markControllerDefinitions(
    join(peer, 'slc'),
    'Installed peer definition fixture.',
  );

  // A checker release captures its own reviewed pair's selection at build time.
  const contractModule = join(compiler, 'dist', 'controller-contract-value.js');
  const source = await readFile(contractModule, 'utf8');
  const capturedDefault =
    'export const DEFAULT_CONTROLLER_COMPLETION_CONTRACT = null;';
  expect(source.split(capturedDefault)).toHaveLength(2);
  await writeFile(
    contractModule,
    source.replace(
      capturedDefault,
      'export const DEFAULT_CONTROLLER_COMPLETION_CONTRACT = CONTROLLER_COMPLETION_V1;',
    ),
  );
  return { compiler, peer };
}
