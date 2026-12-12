// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';
import {
  access,
  mkdir,
  mkdtemp,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  controllerContractEvidencePath,
  serializeControllerContractEvidence,
} from '../src/controller-contract-evidence.js';
import {
  CONTROLLER_COMPLETION_V1,
  DEFAULT_CONTROLLER_COMPLETION_CONTRACT,
} from '../src/controller-contract-value.js';

const exec = promisify(execFile);
const repository = fileURLToPath(new URL('..', import.meta.url));
const script = join(repository, 'scripts', 'verify-artifacts.mjs');
const declaration = `## Controller completion contract\n\n${CONTROLLER_COMPLETION_V1}\n`;
const prompt = 'Choose the controller action.';
const result = {
  respond: 'Reply.',
  resume: 'Resume work.',
  start: 'Start work.',
  switch: 'Switch work.',
  dismiss: 'Dismiss work.',
  deliver: 'Deliver work.',
  runtime: 'Run a host action.',
};
const gears = [
  '### REVIEW-1',
  '',
  'Captain shall decide directly:',
  `> ${prompt}`,
  '',
  'Results:',
  ...Object.entries(result).map(
    ([key, description]) => `- \`${key}\`: ${description}`,
  ),
  '',
].join('\n');

describe('independent artifact review controller contract (verification-88)', () => {
  let root: string;
  let artifact: string;
  let definitions: string;
  let evidence: string;
  let invocation: string;
  let fsmSource: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'slc-controller-review-'));
    artifact = join(root, 'review.playbook');
    definitions = join(root, 'definitions');
    invocation = join(root, 'decision-entered');
    const fsmPath = join(artifact, 'review.fsm.ts');
    evidence = controllerContractEvidencePath(fsmPath);
    fsmSource = `import { writeFileSync } from 'node:fs';
import { fromPromise, setup } from 'xstate';

const result = ${JSON.stringify(result)};
export const concurrentRoleSets = [];
export const machine = setup({ actors: { captain: fromPromise(async () => ({})) } }).createMachine({
  id: 'controller',
  initial: 'hub',
  states: {
    hub: { tags: 'playbook.parked', on: { BOSS_TURN: 'deciding' } },
    deciding: {
      entry: () => writeFileSync(${JSON.stringify(invocation)}, 'deciding'),
      invoke: {
        src: 'captain',
        input: () => ({ stateId: 'deciding', sourceItem: 'REVIEW-1', prompt: ${JSON.stringify(prompt)}, result }),
        onDone: Object.keys(result).map((guard) => ({ target: 'finished', guard: ({ event }) => event.output.guard === guard })),
        onError: 'failed',
      },
    },
    failed: { tags: 'playbook.parked' },
    finished: { type: 'final' },
  },
});
`;
    await Promise.all([
      mkdir(dirname(evidence), { recursive: true }),
      mkdir(definitions),
      symlink(
        join(repository, 'node_modules'),
        join(root, 'node_modules'),
        'junction',
      ),
      writeFile(join(root, 'package.json'), '{"type":"module"}'),
    ]);
    const ambientDefinition =
      DEFAULT_CONTROLLER_COMPLETION_CONTRACT === null
        ? declaration
        : '# Unmarked ambient definition\n';
    await Promise.all([
      writeFile(fsmPath, fsmSource),
      writeFile(join(artifact, 'review.gears.md'), gears),
      writeFile(
        join(artifact, 'review.playbook.ts'),
        'export const _internal = { composeCaptainPrompt: ({ prompt }) => prompt };\n',
      ),
      writeFile(
        join(definitions, 'gears2fsm.md'),
        `# Producer\n\n${declaration}`,
      ),
      writeFile(join(definitions, 'link.md'), `# Linker\n\n${declaration}`),
      writeFile(join(root, 'gears2fsm.md'), ambientDefinition),
      writeFile(join(root, 'link.md'), ambientDefinition),
    ]);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  function review(...args: string[]) {
    return exec(process.execPath, [script, artifact, 'review', ...args], {
      cwd: root,
      env: { ...process.env, XDG_CONFIG_HOME: join(root, 'config') },
      timeout: 15_000,
    });
  }

  it('honors matching artifact provenance with or without an explicit target', async () => {
    await writeFile(
      evidence,
      serializeControllerContractEvidence(fsmSource, CONTROLLER_COMPLETION_V1),
    );
    for (const args of [[], ['--definitions', definitions]]) {
      const { stdout } = await review(...args);
      expect(stdout).toContain(
        `controller completion contract: ${CONTROLLER_COMPLETION_V1}`,
      );
      expect(stdout).toContain('PASS: no findings');
      expect(stdout).toMatch(/"information":\s*\[.*state deciding:.*unproved/i);
      await expect(access(invocation)).rejects.toMatchObject({
        code: 'ENOENT',
      });
    }
  });

  it('uses the reviewed default when neither a target nor recorded evidence is supplied', async () => {
    const { stdout } = await review();
    expect(stdout).toContain(
      `controller completion contract: ${DEFAULT_CONTROLLER_COMPLETION_CONTRACT ?? 'unmarked'}`,
    );
    expect(stdout).toContain('PASS: no findings');
    expect(stdout).toMatch(/"information":\s*\[.*state deciding:.*unproved/i);
    await expect(access(invocation)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it.each([
    ['unavailable target definition', /link\.md: unreadable/],
    ['unreadable evidence', /cannot read recorded evidence/],
    ['malformed evidence', /recorded evidence.*invalid JSON/],
    ['unbound evidence', /recorded evidence.*mismatched FSM SHA-256/],
    [
      'conflicting evidence',
      /conflicting with .+gears2fsm\.md and .+link\.md \(both unmarked\)/,
    ],
  ] as const)(
    'refuses %s as an environment failure before checking the machine',
    async (scenario, detail) => {
      const markedEvidence = serializeControllerContractEvidence(
        fsmSource,
        CONTROLLER_COMPLETION_V1,
      );
      switch (scenario) {
        case 'unavailable target definition':
          await writeFile(evidence, markedEvidence);
          await rm(join(definitions, 'link.md'));
          break;
        case 'unreadable evidence':
          await mkdir(evidence);
          break;
        case 'malformed evidence':
          await writeFile(evidence, '{ invalid json');
          break;
        case 'unbound evidence':
          await writeFile(
            evidence,
            serializeControllerContractEvidence(
              `${fsmSource}\n`,
              CONTROLLER_COMPLETION_V1,
            ),
          );
          break;
        case 'conflicting evidence':
          await Promise.all([
            writeFile(evidence, markedEvidence),
            writeFile(join(definitions, 'gears2fsm.md'), '# Unmarked producer'),
            writeFile(join(definitions, 'link.md'), '# Unmarked linker'),
          ]);
          break;
      }
      const reviewed = review('--definitions', definitions);
      await expect(reviewed).rejects.toMatchObject({
        code: 1,
        stdout: expect.stringMatching(
          /environment: unsupported controller completion contract/,
        ),
      });
      await expect(reviewed).rejects.toMatchObject({
        stdout: expect.stringMatching(detail),
      });
      await expect(access(invocation)).rejects.toMatchObject({
        code: 'ENOENT',
      });
    },
  );
});
