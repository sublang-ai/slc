// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  controllerContractEvidencePath,
  resolveArtifactControllerContract,
  serializeControllerContractEvidence,
} from '../src/controller-contract-evidence.js';
import {
  CONTROLLER_COMPLETION_V1,
  DEFAULT_CONTROLLER_COMPLETION_CONTRACT,
  type ControllerCompletionContract,
} from '../src/controller-contract-value.js';

const section = '## Controller completion contract';
const marked = `${section}\n\n${CONTROLLER_COMPLETION_V1}\n`;
const unmarked = '# Definition\n';
const fsmSource = '\uFEFFexport const fsm = {};\r\n';

describe('controller contract evidence (verification-88)', () => {
  let dir: string;
  let fsm: string;
  let evidence: string;
  let definitions: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'slc-controller-contract-'));
    fsm = join(dir, 'artifact.fsm.ts');
    evidence = controllerContractEvidencePath(fsm);
    definitions = join(dir, 'selected definitions');
    await mkdir(definitions);
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function writePair(producer: string, linker: string): Promise<void> {
    await Promise.all([
      writeFile(join(definitions, 'gears2fsm.md'), producer),
      writeFile(join(definitions, 'link.md'), linker),
    ]);
  }

  async function writeEvidence(content: string): Promise<void> {
    await mkdir(dirname(evidence), { recursive: true });
    await writeFile(evidence, content);
  }

  it('selects the target pair independently of unrelated prose and quoted examples', async () => {
    await writePair(`# Producer\n\n${marked}`, `# Linker\n\n${marked}`);
    await expect(
      resolveArtifactControllerContract(fsm, fsmSource, definitions),
    ).resolves.toBe(CONTROLLER_COMPLETION_V1);

    await writePair(`\`\`\`md\n${marked}\`\`\`\n`, unmarked);
    await expect(
      resolveArtifactControllerContract(fsm, fsmSource, definitions),
    ).resolves.toBeNull();
  });

  it('resolves standalone checks with neither target nor evidence from the locked default', async () => {
    const lockedDefinitions = fileURLToPath(
      new URL('../pipelines/playbook/', import.meta.url),
    );
    const lockedSelection = await resolveArtifactControllerContract(
      fsm,
      fsmSource,
      lockedDefinitions,
    );
    expect(lockedSelection).toBe(DEFAULT_CONTROLLER_COMPLETION_CONTRACT);
    await expect(
      resolveArtifactControllerContract(fsm, fsmSource),
    ).resolves.toBe(lockedSelection);
  });

  it.each<ControllerCompletionContract>([CONTROLLER_COMPLETION_V1, null])(
    'preserves a recorded %s selection without the target installation',
    async (value) => {
      await writeEvidence(
        serializeControllerContractEvidence(fsmSource, value),
      );
      await expect(
        resolveArtifactControllerContract(fsm, fsmSource),
      ).resolves.toBe(value);
      const definition = value === null ? unmarked : marked;
      await writePair(definition, definition);
      await expect(
        resolveArtifactControllerContract(fsm, fsmSource, definitions),
      ).resolves.toBe(value);
    },
  );

  it('identifies both selected paths when a definition is unavailable', async () => {
    await writeFile(join(definitions, 'link.md'), marked);
    await expect(
      resolveArtifactControllerContract(fsm, fsmSource, definitions),
    ).rejects.toThrow(
      /^environment: unsupported controller completion contract: .*selected definitions[/\\]gears2fsm\.md: unreadable.*selected definitions[/\\]link\.md: "sublang\.playbook\.controller-completion\.v1".*compatible definition pair and checker\./,
    );
  });

  it('reports the declaration problem of the readable file alongside the unreadable file', async () => {
    await writeFile(join(definitions, 'gears2fsm.md'), section);
    await expect(
      resolveArtifactControllerContract(fsm, fsmSource, definitions),
    ).rejects.toThrow(
      /^environment: .*gears2fsm\.md: contract section must contain one bare identifier; .*link\.md: unreadable/,
    );
  });

  it('binds evidence to the FSM bytes including line endings', async () => {
    await writeEvidence(
      serializeControllerContractEvidence(fsmSource, CONTROLLER_COMPLETION_V1),
    );
    await expect(
      resolveArtifactControllerContract(fsm, fsmSource.replace('\r\n', '\n')),
    ).rejects.toThrow(
      /^environment: .*artifact\.fsm\.ts\.controller-contract\.json: recorded evidence has a mismatched FSM SHA-256/,
    );
  });

  it('distinguishes invalid UTF-8 bytes that decode to the same FSM text', async () => {
    const source = Buffer.concat([Buffer.from('// '), Buffer.from([0x80])]);
    const changed = Buffer.concat([Buffer.from('// '), Buffer.from([0x81])]);
    expect(changed.toString('utf8')).toBe(source.toString('utf8'));

    await writeEvidence(
      serializeControllerContractEvidence(source, CONTROLLER_COMPLETION_V1),
    );
    await expect(
      resolveArtifactControllerContract(fsm, Uint8Array.from(source)),
    ).resolves.toBe(CONTROLLER_COMPLETION_V1);
    await expect(
      resolveArtifactControllerContract(fsm, changed),
    ).rejects.toThrow('recorded evidence has a mismatched FSM SHA-256');
  });

  it.each([
    ['schema', 'unknown', 'unsupported or missing schema'],
    ['fsmSha256', 'invalid', 'invalid or missing FSM SHA-256'],
    [
      'controllerCompletionContract',
      undefined,
      'omits the contract identifier',
    ],
    [
      'controllerCompletionContract',
      'unknown-contract',
      'declares "unknown-contract"',
    ],
  ])(
    'rejects invalid recorded %s even when a fresh build supersedes the FSM',
    async (key, value, diagnostic) => {
      const record = JSON.parse(
        serializeControllerContractEvidence(
          'export const priorFsm = {};\n',
          CONTROLLER_COMPLETION_V1,
        ),
      );
      await writeEvidence(JSON.stringify({ ...record, [key]: value }));
      await writePair(marked, marked);
      await expect(
        resolveArtifactControllerContract(fsm, fsmSource, definitions, true),
      ).rejects.toThrow(
        new RegExp(
          `^environment: unsupported controller completion contract: .*${diagnostic}`,
        ),
      );
    },
  );

  it('rejects a sidecar path that points to unowned evidence', async () => {
    const external = join(dir, 'external.json');
    await writeFile(
      external,
      serializeControllerContractEvidence(fsmSource, null),
    );
    await mkdir(dirname(evidence));
    await symlink(external, evidence, 'file');
    await expect(
      resolveArtifactControllerContract(fsm, fsmSource),
    ).rejects.toThrow(
      /^environment: .*artifact\.fsm\.ts\.controller-contract\.json: cannot read recorded evidence/,
    );
  });

  it.each([false, true])(
    'rejects conflicting evidence for the same FSM when fresh production is %s',
    async (freshProduction) => {
      await writeEvidence(serializeControllerContractEvidence(fsmSource, null));
      await writePair(marked, marked);
      await expect(
        resolveArtifactControllerContract(
          fsm,
          fsmSource,
          definitions,
          freshProduction,
        ),
      ).rejects.toThrow(
        /^environment: .*artifact\.fsm\.ts\.controller-contract\.json declares unmarked, conflicting with .*gears2fsm\.md and .*link\.md \(both "sublang\.playbook\.controller-completion\.v1"\)/,
      );
    },
  );

  it('allows a fresh producer to supersede valid evidence for another FSM', async () => {
    await writeEvidence(serializeControllerContractEvidence(fsmSource, null));
    await writePair(marked, marked);
    await expect(
      resolveArtifactControllerContract(
        fsm,
        'export const replacementFsm = {};\n',
        definitions,
        true,
      ),
    ).resolves.toBe(CONTROLLER_COMPLETION_V1);
  });
});
