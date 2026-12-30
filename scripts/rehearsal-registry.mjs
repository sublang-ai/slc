// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { fileCredentialStore } from '@sublang/spex-publisher/git-host';
import { startStandinRegistry } from '@sublang/spex-publisher/testing';

// Only the loopback registry recognizes this grant. The reader has no grant.
export async function rehearsalRegistry(work) {
  const publisherHome = mkdtempSync(join(work, 'publisher-'));
  const registry = await startStandinRegistry({
    dir: mkdtempSync(join(work, 'registry-')),
  });
  try {
    const access = 'fixture-publisher';
    registry.script.setOrgs(access, [
      { name: 'sublang', path: 'sublang', role: 'owner' },
    ]);
    await fileCredentialStore(publisherHome, registry.url).replace(null, {
      access,
      refresh: 'fixture-refresh',
      accessExpiresAt: Date.now() + 86_400_000,
    });
    return { ...registry, publisherHome };
  } catch (error) {
    await registry.close();
    throw error;
  }
}
