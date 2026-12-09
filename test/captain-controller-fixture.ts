// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { readFile } from 'node:fs/promises';
import { expect } from 'vitest';

import { hashBytes } from '../src/hash.js';

const fixtures = new URL('./fixtures/captain-controller/', import.meta.url);

// verification-87 records these digests for the three incident archive inputs.
export async function readCaptainFixtures() {
  const [gears, reconciled, fresh] = await Promise.all([
    readFixture(
      'captain.gears.md',
      'ed9ec192cb4db19aa92891fd0646ee773be2ffdd018b92d880741611356c1169',
    ),
    readFixture(
      'reconciled.fsm.ts',
      '05c72963b6239ae1f098090a259c58be4ceaaacc90b73390d81962e66d85ad5b',
    ),
    readFixture(
      'fresh.fsm.ts',
      '8a7aafad250becbcd91cb02220616cbf037e1806d6e3354d43d478e2fd905fdd',
    ),
  ]);
  return { gears, reconciled, fresh };
}

async function readFixture(filename: string, digest: string) {
  const bytes = await readFile(new URL(filename, fixtures));
  expect(hashBytes(bytes), filename).toBe(`sha256:${digest}`);
  return bytes;
}
