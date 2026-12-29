// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

/** File-only script interface for public compiler phases (cli-54, cli-56, cli-57). */
import { lstat, readFile, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { parseSource } from './artifacts.js';
import { resolveDefinitionControllerContract } from './controller-contract-evidence.js';
import { errorCode, messageOf } from './errors.js';
import { assertSafeTarget, pathsAlias } from './execution.js';
import { hashBytes, hashFile } from './hash.js';
import { isolatedCheck } from './isolated-check.js';
import { prepareManagedEnvironment } from './managed-compilation.js';
import {
  defaultPlaybookLinkTarget,
  reservedSlcPipelineDir,
} from './resolver.js';
import { entryRequirements, normalizeDefinitionPath } from './runner.js';
import {
  checkGearsActorContract,
  checkGearsPackageContract,
  checkGearsResultContract,
} from './verify.js';
import {
  checkNormalizedCommands,
  checkSourceForm,
  checkSourceGearsContract,
  checkSourceRoles,
} from './verify-source.js';

export const checkUsage = [
  'definition <normalize|text2gears|prefix|gears2fsm|link|runtime>',
  'input [--target <path>]... <file>...',
  'input --same <fingerprint> <file>...',
  'source <source>',
  'normalized <raw> <source>',
  'gears <gears> [source]',
  'types <target>',
  'fsm <gears> <fsm> [runtime-contract]',
  'fsm <fsm> [--runtime <path>]',
  'link <linked> <fsm> [--original <path>]',
  'entry <entry> <fsm>',
];
const definitionsUsage =
  'slc check fsm accepts either --definitions <directory> or --producer-definitions <directory> after its paths';

function usage(): never {
  throw new Error(
    'usage: slc check ' + checkUsage.join(' | ') + '. ' + definitionsUsage,
  );
}

async function requireFile(path: string, product = false) {
  const info = await (product ? lstat(path) : stat(path));
  if (!info.isFile() || (product && info.nlink !== 1))
    throw new Error(
      `expected a ${product ? 'single-link ' : ''}regular file: ${path}`,
    );
}

async function definition(phase: string) {
  const dir = reservedSlcPipelineDir();
  let path: string;
  switch (phase) {
    case 'normalize':
      path = normalizeDefinitionPath();
      break;
    case 'runtime':
      path = defaultPlaybookLinkTarget();
      break;
    case 'gears2fsm':
      await resolveDefinitionControllerContract(dir);
      path = join(dir, 'gears2fsm.md');
      break;
    case 'text2gears':
    case 'prefix':
    case 'link':
      path = join(dir, phase + '.md');
      break;
    default:
      return usage();
  }
  await requireFile(path);
  await readFile(path);
  return path;
}

async function input(args: string[]) {
  const targets: string[] = [];
  let expected: string | undefined;
  if (args[0] === '--same') {
    if (!args[1] || args[1].startsWith('--')) usage();
    expected = args[1];
    args.splice(0, 2);
  } else {
    while (args[0] === '--target') {
      if (!args[1] || args[1].startsWith('--')) usage();
      targets.push(resolve(args[1]));
      args.splice(0, 2);
    }
  }
  if (!args.length || args.some((arg) => arg.startsWith('--'))) usage();
  const files = args.map((arg) => resolve(arg));
  const hashes = [];
  for (const file of files) {
    await requireFile(file);
    hashes.push(await hashFile(file));
  }
  for (const target of targets) {
    await assertSafeTarget(target, files);
    files.push(target);
  }
  // Fixed-width digests preserve order and file boundaries, independent of names.
  const fingerprint = hashBytes(Buffer.from(hashes.join('')));
  if (expected === undefined) return fingerprint;
  if (expected !== fingerprint)
    throw new Error('input changed: ' + args.join(', '));
  return '';
}

function sourceFindings(text: string) {
  return [...checkSourceRoles(text), ...checkSourceForm(text)];
}

function fsmPaths(fsm: string) {
  const { basename: stem } = parseSource({
    path: fsm,
    sourceFormat: 'fsm',
    ext: '.ts',
    entry: true,
    staged: true,
  });
  return {
    gears: join(dirname(fsm), stem + '.gears.md'),
    entry: resolve(stem + '.mjs'),
  };
}

/** Only canonical products own their directory. Never provision an external project. */
function workflowDirectory(path: string) {
  const dir = dirname(path);
  const stem = basename(dir, '.playbook');
  if (
    basename(dir) === stem + '.playbook' &&
    [stem + '.fsm.ts', stem + '.playbook.ts'].includes(basename(path))
  )
    return dir;
}

async function checkFiles(
  [kind, ...args]: string[],
  signal: AbortSignal,
  information: string[],
): Promise<string | readonly string[]> {
  if (args.some((arg) => !arg)) usage();
  let definitions: string | undefined;
  const flag = args.findIndex(
    (arg) => arg === '--definitions' || arg === '--producer-definitions',
  );
  if (flag !== -1) {
    if (
      kind !== 'fsm' ||
      flag < 1 ||
      flag !== args.length - 2 ||
      args[flag + 1].startsWith('--')
    )
      throw new Error('usage: ' + definitionsUsage);
    definitions = resolve(args[flag + 1]);
    args.splice(flag);
  }
  if (kind === 'input') return input(args);
  if (kind === 'definition' && args.length === 1) return definition(args[0]);
  let runtime: string | undefined;
  let original: string | undefined;
  if (kind === 'fsm' && args.length === 3 && args[1] === '--runtime') {
    if (args[2].startsWith('--')) usage();
    runtime = resolve(args[2]);
    args.splice(1);
  }
  if (kind === 'link' && args.length === 4 && args[2] === '--original') {
    if (args[3].startsWith('--')) usage();
    original = resolve(args[3]);
    args.splice(2);
  }
  if (args.some((arg) => arg.startsWith('--'))) usage();
  const paths = args.map((arg) => resolve(arg));
  const [first, second, third] = paths;
  if (kind === 'source' && paths.length === 1) {
    await requireFile(first);
    return sourceFindings(await readFile(first, 'utf8'));
  }
  if (kind === 'normalized' && paths.length === 2) {
    await requireFile(first);
    await requireFile(second, true);
    const raw = await readFile(first, 'utf8');
    const text = await readFile(second, 'utf8');
    return [...sourceFindings(text), ...checkNormalizedCommands(raw, text)];
  }
  if (kind === 'gears' && (paths.length === 1 || paths.length === 2)) {
    await requireFile(first, true);
    const gears = await readFile(first, 'utf8');
    if (second) await requireFile(second);
    return [
      ...checkGearsResultContract(gears),
      ...checkGearsActorContract(gears),
      ...checkGearsPackageContract(gears),
      ...(second
        ? checkSourceGearsContract(await readFile(second, 'utf8'), gears)
        : []),
    ];
  }

  let job: string;
  let values: unknown[];
  let artifact: string;
  if (kind === 'fsm' && paths.length >= 1 && paths.length <= 3) {
    artifact = second ?? first;
    await requireFile(artifact, true);
    let gears: string | undefined = second ? first : fsmPaths(artifact).gears;
    try {
      await requireFile(gears);
    } catch (error) {
      if (second || errorCode(error) !== 'ENOENT') throw error;
      gears = undefined;
    }
    runtime ??= third ?? defaultPlaybookLinkTarget();
    await requireFile(runtime);
    definitions ??= reservedSlcPipelineDir();
    job = 'fsm';
    values = [gears, artifact, runtime, definitions, true];
  } else if (kind === 'types' && paths.length === 1) {
    artifact = first;
    await requireFile(artifact, true);
    job = 'types';
    values = [first];
  } else if ((kind === 'link' || kind === 'entry') && paths.length === 2) {
    artifact = second;
    await requireFile(first, true);
    await requireFile(second);
    job = kind === 'link' ? 'linked' : 'lifecycle';
    let requirements;
    if (original) {
      await requireFile(original);
      const { gears, entry } = fsmPaths(artifact);
      if (!(await pathsAlias(original, entry))) {
        await requireFile(gears);
        requirements = await entryRequirements(gears);
      }
    }
    values = [first, second, requirements];
  } else return usage();

  const dir = workflowDirectory(artifact);
  if (dir) {
    const inputs = [...paths];
    if (original) inputs.push(original);
    if (runtime) inputs.push(runtime);
    await assertSafeTarget(join(dir, 'package.json'), inputs);
  }
  const environment = await prepareManagedEnvironment(dir, runtime);
  const findings = await isolatedCheck(
    job,
    values,
    signal,
    undefined,
    (detail) => information.push(detail),
    {
      playbook: environment.playbook.root,
      xstate: environment.xstate.root,
    },
  );
  // Only the worker's leading categories report faults. Artifact text can
  // quote adapter diagnostics, and these checks never call an agent.
  const faults = findings.filter((finding) =>
    /^(?:environment|unverified|checker-failed|cancell?ed):/i.test(finding),
  );
  if (faults.length) {
    if (faults.length !== findings.length || information.length)
      process.stderr.write([...findings, ...information].join('\n') + '\n');
    throw new Error(faults.join(' '));
  }
  return findings;
}

const limit = 16_384;

function clipped(text: string, bytes: number) {
  if (Buffer.byteLength(text) <= bytes) return text;
  return (
    Buffer.from(text)
      .subarray(0, bytes - 3)
      .toString('utf8')
      .replace(/\ufffd$/, '') + '…'
  );
}

function report(findings: readonly string[], information: string[]) {
  const header = {
    schema: 'sublang.slc.check.v1',
    status: findings.length ? 'failed' : 'verified',
    ...(findings.length ? { category: 'artifact' } : {}),
  };
  const full = JSON.stringify({ ...header, findings, information }) + '\n';
  if (Buffer.byteLength(full) <= limit) return full;
  process.stderr.write(full);
  const summary = {
    ...header,
    findings: [] as string[],
    information: [] as string[],
    omitted: findings.length + information.length,
  };
  for (const group of ['findings', 'information'] as const) {
    for (const message of group === 'findings' ? findings : information) {
      summary[group].push(message);
      summary.omitted--;
      if (Buffer.byteLength(JSON.stringify(summary)) >= limit) {
        summary[group].pop();
        summary.omitted++;
        if (!summary.findings.length && !summary.information.length)
          summary[group].push(clipped(message, 2000));
        return JSON.stringify(summary) + '\n';
      }
    }
  }
  return JSON.stringify(summary) + '\n';
}

export async function runCheck(
  args: string[],
  signal: AbortSignal,
): Promise<number> {
  const information: string[] = [];
  try {
    const result = await checkFiles(args, signal, information);
    signal.throwIfAborted();
    if (typeof result === 'string') {
      process.stdout.write(result);
      return 0;
    }
    process.stdout.write(report(result, information));
    return result.length ? 1 : 0;
  } catch (error) {
    const message = messageOf(error);
    const line =
      message.replace(/[\r\n]+/g, ' ').trim() || 'check could not finish';
    if (line !== message || Buffer.byteLength(line) >= limit)
      process.stderr.write(message + '\n');
    process.stdout.write(clipped(line, limit - 1) + '\n');
    return 2;
  }
}
