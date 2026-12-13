// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { findPackageJSON } from 'node:module';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../', import.meta.url));
const adoptionScript = 'scripts/verify-playbook-definitions.mjs';

function copyAdoptionCheck(dir) {
  mkdirSync(join(dir, 'scripts'));
  copyFileSync(join(root, adoptionScript), join(dir, adoptionScript));
  copyFileSync(join(root, 'package-lock.json'), join(dir, 'package-lock.json'));
  symlinkSync(join(root, 'src'), join(dir, 'src'), 'dir');
}

function runAdoptionCheck(dir) {
  return spawnSync(process.execPath, [join(dir, adoptionScript)], {
    encoding: 'utf8',
  });
}

describe('definition adoption (self-hosting-12)', () => {
  it('resolves the locked Cligent independently for SLC and Playbook', () => {
    // npm ci verifies the dependency ranges. Check the physical resolution
    // for each importer, whether the lock shares or nests Cligent.
    const { packages } = JSON.parse(
      readFileSync(join(root, 'package-lock.json'), 'utf8'),
    );
    for (const owner of ['', 'node_modules/@sublang/playbook']) {
      const from = join(root, owner, 'package.json');
      const declared = JSON.parse(readFileSync(from, 'utf8')).dependencies;
      expect(packages[owner].dependencies['@sublang/cligent']).toBe(
        declared['@sublang/cligent'],
      );
      const path = findPackageJSON('@sublang/cligent', from);
      const key = relative(root, dirname(path)).split(sep).join('/');
      const installed = JSON.parse(readFileSync(path, 'utf8'));
      expect(installed.name).toBe('@sublang/cligent');
      expect(installed.version).toBe(packages[key].version);
    }
  });

  it.each([
    ['0.24.0', '^0.41.0', true],
    ['0.24.0-rc.1', '0.41.0-rc.1', true],
    ['0.24.0', '0.41.0-rc.1', false],
    ['0.24.0-rc.1', '0.40.0-rc.1', false],
    ['0.24.0', '^0.40.0', false],
    ['0.24.0', '^0.40.0 || ^0.41.0', false],
    ['0.24.0', '>=0.41.0', false],
    ['0.24.0', '^0.041.0', false],
    ['0.24.0', undefined, false],
  ])(
    'checks the Cligent requirement for SLC %s with %s',
    (version, range, accepted) => {
      const dir = mkdtempSync(join(tmpdir(), 'slc-definition-adoption-'));
      try {
        copyAdoptionCheck(dir);
        symlinkSync(
          join(root, 'node_modules'),
          join(dir, 'node_modules'),
          'dir',
        );
        symlinkSync(join(root, 'pipelines'), join(dir, 'pipelines'), 'dir');
        const manifest = JSON.parse(
          readFileSync(join(root, 'package.json'), 'utf8'),
        );
        manifest.version = version;
        manifest.dependencies['@sublang/cligent'] = range;
        writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest));
        const run = runAdoptionCheck(dir);
        if (accepted) {
          expect(run.stderr).toBe('');
          expect(run.status).toBe(0);
          expect(run.stdout).toContain('text2gears.md: matches');
          expect(run.stdout).toContain('prefix.md: matches');
        } else {
          expect(run.status).not.toBe(0);
          expect(run.stderr).toContain(
            'single caret range with minimum at least 0.41.0',
          );
          expect(run.stdout).toBe('');
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});

describe.sequential('controller contract adoption (self-hosting-22)', () => {
  const identifier = 'sublang.playbook.controller-completion.v1';
  const heading = '## Controller completion contract';
  const supported = `${heading}\n\n${identifier}`;
  const unknown = `${heading}\n\nsublang.playbook.controller-completion.v2`;
  const playbookPackage = 'node_modules/@sublang/playbook';
  const upstreamDefinitions = join(playbookPackage, 'slc');
  const vendoredDefinitions = 'pipelines/playbook';
  let dir;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'slc-controller-contract-adoption-'));
    copyAdoptionCheck(dir);
    copyFileSync(join(root, 'package.json'), join(dir, 'package.json'));
    mkdirSync(join(dir, playbookPackage), { recursive: true });
    copyFileSync(
      join(root, playbookPackage, 'package.json'),
      join(dir, playbookPackage, 'package.json'),
    );
    for (const definitions of [upstreamDefinitions, vendoredDefinitions]) {
      cpSync(join(root, definitions), join(dir, definitions), {
        recursive: true,
        dereference: true,
      });
    }
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function writeDefinitionPair(producerSuffix, linkerSuffix, withBom = false) {
    for (const definitions of [upstreamDefinitions, vendoredDefinitions]) {
      for (const [filename, suffix] of [
        ['gears2fsm.md', producerSuffix],
        ['link.md', linkerSuffix],
      ]) {
        const original = readFileSync(
          join(root, definitions, filename),
          'utf8',
        );
        // Keep the fixture's initial declaration state independent of later
        // Playbook adoptions. The locked 20.0.0 files are already unmarked.
        const base = original.replaceAll(heading, '## Previous contract');
        const text = suffix ? `${base}\n\n${suffix}\n` : base;
        writeFileSync(
          join(dir, definitions, filename),
          withBom ? '\uFEFF' + text : text,
        );
      }
    }
  }

  function expectAdopted(run, contract) {
    expect(run.status, run.stderr).toBe(0);
    expect(run.stderr).toBe('');
    expect(run.stdout).toContain('gears2fsm.md: matches');
    expect(run.stdout).toContain('link.md: matches');
    expect(run.stdout).toContain(`controller completion contract: ${contract}`);
  }

  it('leaves a definition pair without either declaration unmarked', () => {
    writeDefinitionPair('', '');
    expectAdopted(runAdoptionCheck(dir), 'unmarked');
  });

  it('accepts the supported pair before and after an unrelated prose edit', () => {
    writeDefinitionPair(`Use the reviewer notes.\n\n${supported}`, supported);
    expectAdopted(runAdoptionCheck(dir), identifier);

    writeDefinitionPair(
      `Use the latest reviewer notes.\n\n${supported}`,
      supported,
    );
    expectAdopted(runAdoptionCheck(dir), identifier);
  });

  it('reads the section before another heading with a BOM and CRLF', () => {
    const section =
      `${supported}\n\n## Following section\n\nOther text.`.replaceAll(
        '\n',
        '\r\n',
      );
    writeDefinitionPair(section, section, true);
    expectAdopted(runAdoptionCheck(dir), identifier);
  });

  it.each([
    ['a backtick fence', `\`\`\`markdown\n${supported}\n\`\`\``],
    ['a tilde fence', `~~~markdown\n${supported}\n~~~`],
    ['a block quote', `> ${heading}\n>\n> ${identifier}`],
    ['a multiline HTML comment', `<!--\n${supported}\n-->`],
  ])('keeps the pair unmarked with declarations inside %s', (_, decoy) => {
    writeDefinitionPair(decoy, decoy);
    expectAdopted(runAdoptionCheck(dir), 'unmarked');
  });

  it.each([
    ['only the producer marked', supported, ''],
    ['only the linker marked', '', supported],
    ['different identifiers', supported, unknown],
    ['the same unknown identifier', unknown, unknown],
    ['a duplicate section', supported, `${supported}\n\n${supported}`],
    ['an empty section', heading, supported],
    ['an extra body line', supported, `${supported}\n\nExtra prose.`],
    ['a non-bare identifier', `${heading}\n\n\`${identifier}\``, supported],
  ])('refuses adoption with %s', (_, producer, linker) => {
    writeDefinitionPair(producer, linker);
    const run = runAdoptionCheck(dir);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('unsupported controller completion contract');
    expect(run.stderr).toContain('gears2fsm.md');
    expect(run.stderr).toContain('link.md');
  });
});
