// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

/**
 * Execution boundary orchestrator and generic checks (DR-003).
 *
 * `runPhase` performs only generic mechanics (phase-execution-1): it snapshots the
 * protected inputs, runs an injected {@link PhaseExecutor} (interpreted or
 * compiled), then applies the generic checks — the target
 * exists and its extension matches the declared one (phase-execution-4); the source,
 * objects, link target, and the chain's definition files are unchanged; and an
 * optional `revalidate` hook confirms the pipeline chain still infers, catching
 * added/removed phase files (phase-execution-5). Input-mutating write-scope violations
 * are caught after any executor outcome (phase-execution-3, phase-execution-6). A `blocked` or
 * `error` result, a thrown executor, or any failed check becomes a failure
 * report naming the phase, target, and reasons (phase-execution-7, phase-execution-9).
 *
 * The executor honors phase-execution-2 by treating the passed definition as the
 * semantic source of truth. The host refuses target/input aliases and verifies
 * protected inputs afterward; sandboxing arbitrary unrelated writes remains a
 * host capability outside this boundary.
 * See specs/packages/phase-execution.md.
 */

import { createHash } from 'node:crypto';
import type { Stats } from 'node:fs';
import {
  lstat,
  readFile,
  readdir,
  readlink,
  realpath,
  stat,
} from 'node:fs/promises';
import {
  basename,
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from 'node:path';

import {
  CompilerEnvironmentError,
  isAbsentPathError,
  messageOf,
} from './errors.js';
import type { ClarificationQuestion } from './clarification.js';
import {
  isTransportRefusal,
  type CheckFailureCategory,
} from './check-report.js';
import { PhaseError } from './phase.js';
import { PipelineError } from './pipeline.js';

/** An opaque link option pair (pipeline-14), structurally compatible with the CLI's LinkOption. */
export interface LinkOptionPair {
  name: string;
  value: string;
}

/** Host-owned origin for relative inputs cited by a phase definition (DR-037). */
export function definitionReferenceContext(definitionPath: string): string {
  const file = resolve(definitionPath);
  return [
    'Definition reference context (read-only):',
    `- definition file: ${JSON.stringify(file)}`,
    `- definition directory: ${JSON.stringify(dirname(file))}`,
    '- resolve relative references in the definition from its directory unless the definition explicitly specifies another base.',
  ].join('\n');
}

/**
 * Host-supplied update-mode context for a compile step (DR-021, incremental-compilation-15).
 *
 * The existing target file is the previously accepted output; the executor is
 * asked to update it rather than regenerate from scratch. Purely an
 * optimization hint: acceptance authority is identical to a fresh compile.
 */
export interface UpdateContext {
  /** Absolute path of the prior accepted input, a read-only history copy. */
  priorInput: string;
  /**
   * Unified line diff of prior to current input; the empty string when the
   * chained input is byte-identical (another input changed), and `null` when a
   * useful line diff is unavailable.
   */
  diff: string | null;
}

/**
 * Renders the host-owned update instruction shared by interpreted prompts and
 * compiled performing prompts (incremental-compilation-16).
 */
export function updateContextLines(
  update: UpdateContext,
  target: string,
): string[] {
  const diff =
    update.diff === null
      ? [
          '- a useful line diff is unavailable; compare the prior and current inputs directly;',
        ]
      : update.diff === ''
        ? [
            '- the input file is byte-identical to the prior input; the definition or another declared input changed instead;',
          ]
        : [
            '- the input changes, as a unified diff of prior to current input:',
            '--- BEGIN INPUT DIFF ---',
            update.diff,
            '--- END INPUT DIFF ---',
          ];
  return [
    'Incremental update — the artifact to write already holds the accepted output of a previous run (possibly with deliberate manual refinements):',
    `- the prior input is available read-only at: ${update.priorInput};`,
    `- the existing output to update is: ${target};`,
    ...diff,
    '- update the existing artifact under the definition: apply what the input changes imply, preserve everything unaffected including refinements, and keep the artifact complete and consistent;',
    '- if the existing artifact is missing or unusable under the definition, produce a fresh complete artifact instead.',
  ];
}

/**
 * A host-owned deterministic review of the work a performing agent just did,
 * returning one finding per violation and the empty array when it conserves its
 * input (phase-execution-51). The host reads the live artifact itself, so the
 * hook is re-run before each Reviewer call rather than snapshotted.
 */
export interface MechanicalReview {
  (): Promise<readonly string[]>;
  /** Records a terminal check refusal across the performing transport. */
  onRefusal?: (category: CheckFailureCategory) => void;
}

/** What a phase execution is asked to produce: a compile target or a linked artifact. */
export type ExecuteRequest =
  | {
      kind: 'compile';
      /** Path to the phase definition, the semantic source of truth (phase-execution-2). */
      definitionPath: string;
      source: string;
      target: string;
      /**
       * Deterministic gate on the produced target, supplied by the host for the
       * compile phases that have one — currently text-to-GEARS (DR-029,
       * phase-execution-51). Absent for every other compile phase.
       */
      mechanicalReview?: MechanicalReview;
      /**
       * Read-only reference documents the definition tells the executor to
       * consult — e.g. the entry-phase definition a generic normalize step
       * rewrites the source toward (DR-013). Protected like definitions.
       */
      references?: readonly string[];
      /** Compiler-supplied operation, independent of project tooling. */
      outputContract?: string;
      /** Update-mode context; absent for a fresh compile (DR-021, incremental-compilation-15). */
      update?: UpdateContext;
    }
  | {
      kind: 'link';
      /** Path to the `link.md` definition, the semantic source of truth (phase-execution-2). */
      definitionPath: string;
      objects: string[];
      linkTarget: string;
      options: LinkOptionPair[];
      linked: string;
      /** Explicit host-owned contract required by a planned deterministic output. */
      outputContract?: string;
      /**
       * Deterministic gate on the produced linked module, supplied by the host
       * for a `playbook` link over an FSM object (DR-030,
       * phase-execution-53). Absent for every other link.
       */
      mechanicalReview?: MechanicalReview;
    };

/** Terminal status an executor reports for a phase run. */
export type ExecutorStatus = 'ok' | 'blocked' | 'error' | 'clarification';

/** The outcome an executor returns, with diagnostics drained for every status. */
export type ExecutorResult =
  | { status: 'ok' | 'blocked' | 'error'; diagnostics: string[] }
  | {
      status: 'clarification';
      diagnostics: string[];
      questions: ClarificationQuestion[];
    };

/** Runs one phase or link execution; implemented by the interpreted/compiled executors. */
export interface PhaseExecutor {
  run(request: ExecuteRequest, signal: AbortSignal): Promise<ExecutorResult>;
}

/** A failure naming the phase, target path, and reasons (phase-execution-9). */
export interface FailureReport {
  phase: string;
  target: string;
  reasons: string[];
}

/** The result of a generic-checked phase run. */
export type PhaseResult =
  | { ok: true; target: string; diagnostics: string[] }
  | {
      ok: false;
      report: FailureReport;
      category?: CheckFailureCategory;
      clarification?: ClarificationQuestion[];
    };

/** Options for validating one planned host or executor write target. */
export interface SafeTargetOptions {
  /** Permit SLC's own deterministic files inside `.slc-verify`. */
  allowVerifierOutput?: boolean;
}

/**
 * Refuses an unsafe planned write without running an executor. This is shared
 * by phase targets and the runner's deterministic completion outputs.
 */
export async function assertSafeTarget(
  target: string,
  protectedPaths: readonly string[],
  opts: SafeTargetOptions = {},
): Promise<void> {
  await inspectTarget(target, protectedPaths, opts);
}

/** Whether two writable/readable path spellings currently name one file. */
export async function pathsAlias(
  left: string,
  right: string,
): Promise<boolean> {
  const leftPath = await prospectiveRealPath(resolve(left));
  const rightPath = await prospectiveRealPath(resolve(right));
  if (leftPath === rightPath) return true;
  try {
    const [leftInfo, rightInfo] = await Promise.all([stat(left), stat(right)]);
    return leftInfo.dev === rightInfo.dev && leftInfo.ino === rightInfo.ino;
  } catch (error) {
    if (isAbsentPathError(error)) return false;
    throw error;
  }
}

/**
 * Runs a single phase through the execution boundary: generic mechanics only,
 * plus the DR-003 generic checks and blocked protocol (phase-execution-1, phase-execution-4..9).
 */
export async function runPhase(opts: {
  request: ExecuteRequest;
  phase: string;
  targetExt: string;
  executor: PhaseExecutor;
  /** Other chain definition files to protect; the executing phase's is always protected. */
  definitions?: readonly string[];
  /** Other semantic inputs read under the definition, protected but not transported. */
  protectedInputs?: readonly string[];
  /** Other planned paths that the target must not alias, but this phase does not read. */
  aliasInputs?: readonly string[];
  /** Host state transition that must succeed immediately before executor work. */
  beforeExecute?: () => void | Promise<void>;
  /** Re-checks that the pipeline chain still infers; throws when it no longer does (phase-execution-5). */
  revalidate?: () => void | Promise<void>;
  signal?: AbortSignal;
}): Promise<PhaseResult> {
  const { request, phase, targetExt, executor } = opts;
  const signal = opts.signal ?? new AbortController().signal;
  const target = request.kind === 'compile' ? request.target : request.linked;
  const protectedPaths = phaseProtectedPaths(request, opts);
  const targetProtectedPaths = [
    ...new Set([...protectedPaths, ...(opts.aliasInputs ?? [])]),
  ];

  let targetBefore: TargetObservation;
  let checkProtectedPaths: () => Promise<string[]>;
  try {
    targetBefore = await inspectTarget(target, targetProtectedPaths);
    checkProtectedPaths = await watchProtectedPaths(protectedPaths);
  } catch (error) {
    return failure(phase, target, [messageOf(error)]);
  }

  if (opts.beforeExecute) {
    try {
      await opts.beforeExecute();
    } catch (error) {
      return failure(phase, target, [messageOf(error)]);
    }
  }

  const reasons: string[] = [];
  let result: ExecutorResult | null = null;
  let checkCategory: CheckFailureCategory | undefined;
  let executionRequest = request;
  const review = request.mechanicalReview;
  if (review) {
    const mechanicalReview: MechanicalReview = () => review();
    mechanicalReview.onRefusal = (category) => {
      checkCategory = category;
      review.onRefusal?.(category);
    };
    executionRequest = { ...request, mechanicalReview };
  }
  try {
    result = await executor.run(executionRequest, signal);
  } catch (error) {
    reasons.push(`executor threw: ${messageOf(error)}`);
    if (error instanceof CompilerEnvironmentError)
      checkCategory ??= 'environment';
  }

  if (
    result !== null &&
    result.status !== 'ok' &&
    result.status !== 'clarification'
  ) {
    reasons.push(...reasonsFor(result));
    if (
      result.status === 'error' &&
      result.diagnostics.some((diagnostic) =>
        diagnostic.split('\n').some(isTransportRefusal),
      )
    )
      checkCategory ??= 'environment';
  }

  const checkReasons: string[] = [];
  if (result?.status === 'ok') {
    if (extname(target) !== targetExt) {
      checkReasons.push(
        `target "${target}" extension does not match the declared "${targetExt}"`,
      );
    } else {
      try {
        const targetAfter = await inspectTarget(target, targetProtectedPaths);
        if (!targetAfter.exists) {
          checkReasons.push(`expected target "${target}" was not written`);
        } else if (targetBefore.path !== targetAfter.path) {
          checkReasons.push(
            `target "${target}" changed physical location during the run`,
          );
        }
      } catch (error) {
        (error instanceof TargetContractError ? checkReasons : reasons).push(
          messageOf(error),
        );
      }
    }
  }

  // Protected inputs and chain definitions are re-checked after any outcome, so
  // a mutation is caught even when the executor blocks, errors, or throws
  // (phase-execution-5, phase-execution-6).
  try {
    checkReasons.push(...(await checkProtectedPaths()));
  } catch (error) {
    reasons.push(messageOf(error));
  }

  if (opts.revalidate) {
    try {
      await opts.revalidate();
    } catch (error) {
      const diagnostics =
        error instanceof PhaseError || error instanceof PipelineError
          ? checkReasons
          : reasons;
      diagnostics.push(
        `pipeline chain is no longer valid: ${messageOf(error)}`,
      );
    }
  }

  if (result?.status === 'clarification') {
    try {
      const targetAfter = await inspectTarget(target, targetProtectedPaths);
      if (targetBefore.path !== targetAfter.path) {
        checkReasons.push(
          `target "${target}" changed physical location during the run`,
        );
      }
    } catch (error) {
      (error instanceof TargetContractError ? checkReasons : reasons).push(
        messageOf(error),
      );
    }
  }

  if (checkReasons.length > 0)
    return failure(phase, target, [...reasons, ...checkReasons], 'artifact');
  if (reasons.length > 0)
    return failure(
      phase,
      target,
      reasons,
      signal.aborted ? 'canceled' : checkCategory,
    );
  if (result?.status === 'clarification') {
    return {
      ok: false,
      report: { phase, target, reasons: result.diagnostics },
      clarification: result.questions,
    };
  }
  return { ok: true, target, diagnostics: result?.diagnostics ?? [] };
}

/** The same protected inputs surround phase execution and importing preflight. */
export function phaseProtectedPaths(
  request: ExecuteRequest,
  opts: {
    definitions?: readonly string[];
    protectedInputs?: readonly string[];
  } = {},
): string[] {
  const inputs =
    request.kind === 'compile'
      ? [
          request.source,
          ...(request.references ?? []),
          ...(request.update === undefined ? [] : [request.update.priorInput]),
        ]
      : [...request.objects, request.linkTarget];
  const definitions = [request.definitionPath, ...(opts.definitions ?? [])];
  return [
    ...new Set([...inputs, ...definitions, ...(opts.protectedInputs ?? [])]),
  ];
}

/** Capture existing path identities and return their unchanged-input check. */
export async function watchProtectedPaths(
  paths: readonly string[],
): Promise<() => Promise<string[]>> {
  const before = await Promise.all(paths.map(pathIdentity));
  return async () => {
    const after = await Promise.allSettled(paths.map(pathIdentity));
    const changes = paths.flatMap((path, index) => {
      const result = after[index];
      return result.status === 'fulfilled' && before[index] !== result.value
        ? [`protected path "${path}" changed during the run`]
        : [];
    });
    // Insufficient filesystem access cannot establish a write-scope violation.
    // Preserve any mutation independently observed on another protected path.
    const unreadable = after.find((result) => result.status === 'rejected');
    if (!changes.length && unreadable) throw unreadable.reason;
    return changes;
  };
}

/** Renders a failure report as a multi-line diagnostic string (phase-execution-9). */
export function formatFailureReport(report: FailureReport): string {
  const lines = [`slc: phase "${report.phase}" failed at "${report.target}"`];
  for (const reason of report.reasons) {
    lines.push(`  - ${reason}`);
  }
  return lines.join('\n');
}

function reasonsFor(result: ExecutorResult): string[] {
  if (result.diagnostics.length > 0) {
    return result.diagnostics;
  }
  return [`phase reported ${result.status} without diagnostics`];
}

function failure(
  phase: string,
  target: string,
  reasons: string[],
  category?: CheckFailureCategory,
): PhaseResult {
  return {
    ok: false,
    report: { phase, target, reasons },
    ...(category && { category }),
  };
}

/**
 * Returns a deterministic identity for one protected path. The kind prefix
 * keeps a missing path, a file, and a directory distinct; directory identities
 * cover every nested entry so modifying a directory link target cannot pass the
 * DR-003 before/after check merely because `readFile(directory)` fails.
 */
async function pathIdentity(path: string): Promise<string> {
  try {
    const rootInfo = await lstat(path);
    if (rootInfo.isSymbolicLink()) {
      const target = await readlink(path);
      return `symlink:${JSON.stringify(target)}:${await followedPathIdentity(path)}`;
    }
    return identityForInfo(path, rootInfo);
  } catch (error) {
    if (isAbsentPathError(error)) return 'missing';
    throw error;
  }
}

async function followedPathIdentity(path: string): Promise<string> {
  try {
    return await identityForInfo(path, await stat(path));
  } catch (error) {
    if (isAbsentPathError(error)) return 'missing';
    throw error;
  }
}

async function identityForInfo(path: string, info: Stats): Promise<string> {
  if (info.isFile()) return `file:${await fileDigest(path)}`;
  if (info.isDirectory()) return `directory:${await treeDigest(path)}`;
  return `other:${info.mode}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
}

async function fileDigest(path: string): Promise<string> {
  return createHash('sha256')
    .update(await readFile(path))
    .digest('hex');
}

/** Exact-content identity for a directory, including empty directories and links. */
async function treeDigest(root: string): Promise<string> {
  const records: string[][] = [];
  await collectTreeRecords(root, '', records);
  return createHash('sha256').update(JSON.stringify(records)).digest('hex');
}

async function collectTreeRecords(
  root: string,
  prefix: string,
  records: string[][],
): Promise<void> {
  const entries = await readdir(root, { withFileTypes: true });
  entries.sort((left, right) => compareNames(left.name, right.name));

  for (const entry of entries) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    const path = join(root, entry.name);
    if (entry.isDirectory()) {
      records.push(['directory', relative]);
      await collectTreeRecords(path, relative, records);
    } else if (entry.isFile()) {
      records.push(['file', relative, await fileDigest(path)]);
    } else if (entry.isSymbolicLink()) {
      records.push(['symlink', relative, await readlink(path)]);
    } else {
      const info = await lstat(path);
      records.push([
        'other',
        relative,
        String(info.mode),
        String(info.size),
        String(info.mtimeMs),
        String(info.ctimeMs),
      ]);
    }
  }
}

function compareNames(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

interface TargetObservation {
  /** Canonical existing path, or canonical prospective path for an absent leaf. */
  path: string;
  /** Whether the target is a single-link regular file rather than absent. */
  exists: boolean;
}

/**
 * Establishes the one pre/post target rule used by every executor: the target
 * is outside host-owned namespaces, does not alias a read input, and is absent
 * or a single-link regular file. An existing target may remain byte-identical when
 * the executor accepts that no semantic output change is needed.
 */
async function inspectTarget(
  target: string,
  protectedPaths: readonly string[],
  opts: SafeTargetOptions = {},
): Promise<TargetObservation> {
  const lexical = resolve(target);
  rejectReservedTarget(lexical, target, opts);

  let exists = false;
  let targetInfo: Stats | null = null;
  try {
    targetInfo = await lstat(lexical);
    if (targetInfo.isSymbolicLink()) {
      throw new TargetContractError(`target "${target}" is a symbolic link`);
    }
    if (!targetInfo.isFile()) {
      throw new TargetContractError(`target "${target}" is not a regular file`);
    }
    if (targetInfo.nlink !== 1) {
      throw new TargetContractError(
        `target "${target}" has multiple hard links`,
      );
    }
    exists = true;
  } catch (error) {
    if (!isAbsentPathError(error)) throw error;
  }

  const physical = await prospectiveRealPath(lexical);
  rejectReservedTarget(physical, target, opts);
  for (const input of protectedPaths) {
    const conflict = await aliasesProtectedPath(
      physical,
      targetInfo,
      resolve(input),
    );
    if (conflict) {
      throw new TargetContractError(
        `target "${target}" aliases protected input "${input}"`,
      );
    }
  }
  return { path: physical, exists };
}

async function aliasesProtectedPath(
  targetPath: string,
  targetInfo: Stats | null,
  input: string,
): Promise<boolean> {
  let inputInfo: Stats | null = null;
  try {
    inputInfo = await stat(input);
  } catch (error) {
    if (!isAbsentPathError(error)) throw error;
  }
  let inputPath: string;
  try {
    inputPath = await prospectiveRealPath(input);
  } catch (error) {
    // An impossible protected path cannot itself alias this target, but its
    // existing blocking ancestor remains protected. Permission and I/O errors
    // are indeterminate and continue to fail closed.
    if (error instanceof ImpossiblePathError) {
      const blocker = error.blocker;
      return (
        blocker !== undefined &&
        (targetPath === blocker.path ||
          (targetInfo !== null &&
            targetInfo.dev === blocker.info.dev &&
            targetInfo.ino === blocker.info.ino))
      );
    }
    throw error;
  }
  if (targetPath === inputPath) return true;
  if (inputInfo?.isDirectory() && isWithin(inputPath, targetPath)) return true;
  return (
    targetInfo !== null &&
    inputInfo !== null &&
    targetInfo.dev === inputInfo.dev &&
    targetInfo.ino === inputInfo.ino
  );
}

class TargetContractError extends Error {}

class ImpossiblePathError extends TargetContractError {
  constructor(
    message: string,
    readonly blocker?: { path: string; info: Stats },
  ) {
    super(message);
  }
}

/** Resolves a missing leaf through its nearest real directory ancestor. */
async function prospectiveRealPath(path: string): Promise<string> {
  const suffix: string[] = [];
  let cursor = path;
  while (true) {
    try {
      const resolved = await realpath(cursor);
      if (suffix.length > 0) {
        const info = await stat(resolved);
        if (!info.isDirectory()) {
          throw new ImpossiblePathError(
            `target parent "${cursor}" is not a directory`,
            { path: resolved, info },
          );
        }
      }
      return resolve(resolved, ...suffix.reverse());
    } catch (error) {
      if (!isAbsentPathError(error)) throw error;
    }

    // `realpath` reports ENOENT for both an absent path and a dangling link.
    // An existing unresolved link is not a safe ancestor to write through.
    try {
      const info = await lstat(cursor);
      throw new ImpossiblePathError(
        `target path "${cursor}" cannot be resolved safely`,
        { path: resolve(cursor), info },
      );
    } catch (error) {
      if (!isAbsentPathError(error)) throw error;
    }

    const parent = dirname(cursor);
    if (parent === cursor) {
      throw new ImpossiblePathError(
        `target path "${path}" has no existing directory ancestor`,
      );
    }
    suffix.push(basename(cursor));
    cursor = parent;
  }
}

function rejectReservedTarget(
  path: string,
  display: string,
  opts: SafeTargetOptions,
): void {
  const parts = resolve(path).split(sep);
  if (
    parts.includes('.slc') ||
    (!opts.allowVerifierOutput && parts.includes('.slc-verify'))
  ) {
    throw new TargetContractError(
      `target "${display}" enters a host-owned slc directory`,
    );
  }
}

function isWithin(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return (
    rel !== '' &&
    rel !== '..' &&
    !rel.startsWith(`..${sep}`) &&
    !isAbsolute(rel)
  );
}
