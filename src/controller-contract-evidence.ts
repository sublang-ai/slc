// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import {
  lstat,
  mkdir,
  open,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

import { selectControllerCompletionContract } from './controller-completion-contract.js';
import {
  CONTROLLER_COMPLETION_V1,
  DEFAULT_CONTROLLER_COMPLETION_CONTRACT,
  resolveControllerCompletionContract,
  type ControllerCompletionContract,
} from './controller-contract-value.js';
import { errorCode, messageOf } from './errors.js';
import { hashBytes, isHash } from './hash.js';
import { VERIFIER_SUPPORT_DIR } from './verify-support.js';

const EVIDENCE_SCHEMA = 'sublang.slc.controller-contract.v1';

function hashFsmSource(source: string | Uint8Array) {
  return hashBytes(typeof source === 'string' ? Buffer.from(source) : source);
}

/** Compiler-owned evidence adjacent to the FSM it describes. */
export function controllerContractEvidencePath(fsmPath: string): string {
  return join(
    dirname(fsmPath),
    VERIFIER_SUPPORT_DIR,
    `${basename(fsmPath)}.controller-contract.json`,
  );
}

export function serializeControllerContractEvidence(
  fsmSource: string | Uint8Array,
  selected: ControllerCompletionContract,
): string {
  return (
    JSON.stringify(
      {
        schema: EVIDENCE_SCHEMA,
        fsmSha256: hashFsmSource(fsmSource),
        controllerCompletionContract: selected,
      },
      null,
      2,
    ) + '\n'
  );
}

function unsupported(detail: string): Error {
  return new Error(
    `environment: unsupported controller completion contract: ${detail}. ` +
      'Use a compatible gears2fsm.md and link.md definition pair and checker.',
  );
}

async function readDefinition(
  path: string,
): Promise<string | { problem: string }> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    return { problem: `unreadable (${messageOf(error)})` };
  }
}

/** Publish a complete receipt, including when a later build replaces it. */
export async function writeControllerContractReceipt(
  path: string,
  data: string | Uint8Array,
): Promise<void> {
  const dir = dirname(path);
  await mkdir(dir, { recursive: true });
  if (!(await lstat(dir)).isDirectory())
    throw unsupported(`${dir} is not a real evidence directory`);
  const temporary = join(dir, randomUUID() + '.tmp');
  try {
    await writeFile(temporary, data, { flag: 'wx', mode: 0o600 });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

/** Read exact receipt bytes from a regular compiler-owned file, if present. */
export async function readControllerContractReceipt(
  path: string,
): Promise<Buffer | undefined> {
  try {
    if (!(await lstat(dirname(path))).isDirectory()) {
      throw new Error('evidence directory must be a real directory');
    }
    // Some platforms do not supply O_NOFOLLOW. Check the directory entry as
    // well as the open descriptor before treating its bytes as provenance.
    const entry = await lstat(path);
    if (!entry.isFile() || entry.nlink !== 1)
      throw new Error('evidence must be a regular file with one link');
    const file = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const info = await file.stat();
      if (
        !info.isFile() ||
        info.nlink !== 1 ||
        info.ino !== entry.ino ||
        info.dev !== entry.dev
      ) {
        throw new Error('evidence must be a regular file with one link');
      }
      return await file.readFile();
    } finally {
      await file.close();
    }
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined;
    throw unsupported(
      `${path}: cannot read recorded evidence (${messageOf(error)})`,
    );
  }
}

async function resolveRecordedControllerContract(
  path: string,
  fsmSource: string | Uint8Array,
  freshProduction: boolean,
): Promise<ControllerCompletionContract | undefined> {
  const source = await readControllerContractReceipt(path);
  if (source === undefined) return undefined;

  let value: unknown;
  try {
    value = JSON.parse(source.toString('utf8'));
  } catch {
    throw unsupported(`${path}: recorded evidence contains invalid JSON`);
  }
  const record =
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  if (
    record === undefined ||
    !Object.hasOwn(record, 'schema') ||
    record.schema !== EVIDENCE_SCHEMA
  ) {
    throw unsupported(
      `${path}: recorded evidence has an unsupported or missing schema`,
    );
  }
  if (
    !Object.hasOwn(record, 'fsmSha256') ||
    typeof record.fsmSha256 !== 'string' ||
    !isHash(record.fsmSha256)
  ) {
    throw unsupported(
      `${path}: recorded evidence has an invalid or missing FSM SHA-256`,
    );
  }
  if (!Object.hasOwn(record, 'controllerCompletionContract')) {
    throw unsupported(
      `${path}: recorded evidence omits the contract identifier`,
    );
  }
  let selected: ControllerCompletionContract;
  try {
    selected = resolveControllerCompletionContract(
      record.controllerCompletionContract,
    );
  } catch {
    throw unsupported(
      `${path}: recorded evidence declares ${JSON.stringify(record.controllerCompletionContract)}`,
    );
  }
  if (record.fsmSha256 !== hashFsmSource(fsmSource)) {
    if (freshProduction) return undefined;
    throw unsupported(
      `${path}: recorded evidence has a mismatched FSM SHA-256`,
    );
  }
  return selected;
}

function describe(contract: ControllerCompletionContract): string {
  return contract === null ? 'unmarked' : JSON.stringify(contract);
}

async function selectTargetControllerContract(
  paths: readonly [string, string],
): Promise<ControllerCompletionContract> {
  const [producer, linker] = await Promise.all(paths.map(readDefinition));
  try {
    return selectControllerCompletionContract(
      producer,
      linker,
      CONTROLLER_COMPLETION_V1,
      paths,
    );
  } catch (error) {
    throw new Error(`environment: ${messageOf(error)}`, { cause: error });
  }
}

/** Resolve the target pair and any artifact-bound evidence before coverage replay.
 * A fresh production may supersede valid evidence for different FSM bytes.
 */
export async function resolveArtifactControllerContract(
  fsmPath: string,
  fsmSource: string | Uint8Array,
  definitionsDir?: string,
  freshProduction = false,
): Promise<ControllerCompletionContract> {
  const evidencePath = controllerContractEvidencePath(fsmPath);
  if (definitionsDir === undefined) {
    if (freshProduction)
      throw unsupported('target definitions are unavailable');
    const recorded = await resolveRecordedControllerContract(
      evidencePath,
      fsmSource,
      false,
    );
    return recorded === undefined
      ? DEFAULT_CONTROLLER_COMPLETION_CONTRACT
      : recorded;
  }

  const paths = [
    join(definitionsDir, 'gears2fsm.md'),
    join(definitionsDir, 'link.md'),
  ] as const;
  const selected = await selectTargetControllerContract(paths);
  const recorded = await resolveRecordedControllerContract(
    evidencePath,
    fsmSource,
    freshProduction,
  );
  if (recorded !== undefined && selected !== recorded) {
    throw unsupported(
      `${evidencePath} declares ${describe(recorded)}, conflicting with ` +
        `${paths[0]} and ${paths[1]} (both ${describe(selected)})`,
    );
  }
  return selected;
}
