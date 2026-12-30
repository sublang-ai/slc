// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import {
  ArtifactEnvironmentError,
  inspectArtifactEnvironment,
  inspectArtifactFiles,
  prepareArtifactEnvironment,
  validateArtifactManifest,
  type WorkflowBuildManifest,
} from '@sublang/playbook/artifact-environment';
import { artifactDir, parseSource } from './artifacts.js';
import { parseInvocation } from './invocation.js';
import { loadPipeline, resolvePipeline } from './pipeline.js';
import { defaultPlaybookLinkTarget } from './resolver.js';
import { ARTIFACT_SCHEMA } from './verify.js';
import { isolatedCheck } from './isolated-check.js';
import { assertSafeTarget } from './execution.js';
import { verifyPhaseCheck } from './phase-check.js';
import { CompilerEnvironmentError, errorCode, messageOf } from './errors.js';
import { compilerIdentity } from './compiler-identity.js';
import type { SlcDeps, SlcResult } from './runner.js';

const sha = (s: Uint8Array | string): string =>
  createHash('sha256').update(s).digest('hex');
const slash = (s: string): string => s.split(sep).join('/');
const absent = (error: unknown) =>
  !!error &&
  typeof error === 'object' &&
  'code' in error &&
  error.code === 'ENOENT';
async function bytes(path: string): Promise<Buffer | undefined> {
  try {
    return await readFile(path);
  } catch (e) {
    if (absent(e)) return undefined;
    throw e;
  }
}

/** Resolve the installed runtime before provisioning a workflow, if requested. */
export async function prepareManagedEnvironment(
  dir: string | undefined,
  linkTarget?: string,
) {
  const installed = createRequire(import.meta.url);
  for (const dependency of ['typescript', '@types/node/package.json']) {
    try {
      installed.resolve(dependency);
    } catch {
      throw new CompilerEnvironmentError(
        `environment: missing compiler-owned ${dependency}; reinstall SLC with production dependencies`,
      );
    }
  }
  if (
    !(process.features as { typescript?: unknown }).typescript ||
    !process.allowedNodeEnvironmentFlags.has('--allow-net')
  )
    throw new CompilerEnvironmentError(
      'environment: SLC compilation requires native TypeScript and network-permission support; use Node >=25.5.0',
    );
  const environment = await inspectArtifactEnvironment();
  if (
    linkTarget &&
    sha(await readFile(linkTarget)) !==
      sha(await readFile(defaultPlaybookLinkTarget()))
  )
    throw new CompilerEnvironmentError(
      'environment: custom link target does not establish the selected runtime identity; use the installed Playbook runtime contract',
    );
  if (dir !== undefined)
    await prepareArtifactEnvironment({
      artifactDir: dir,
      environment,
      authority: 'compiler',
    });
  return environment;
}

export function completionWriteFailure(
  error: unknown,
  outputs: string[],
): SlcResult {
  return {
    ok: false,
    outputs,
    diagnostics: [
      `completion output write failed: ${messageOf(error)}`,
      ...outputs.map((path) => `completion already wrote ${path}`),
    ],
  };
}

/** Publish the accepted build manifest only after the managed entry passes its gates. */
export async function managedCompilation(
  argv: readonly string[],
  deps: SlcDeps,
  run: (argv: readonly string[], deps: SlcDeps) => Promise<SlcResult>,
): Promise<SlcResult> {
  let invocation;
  try {
    invocation = parseInvocation(argv);
  } catch {
    return run(argv, deps);
  }
  if (invocation.pipeline !== 'playbook') return run(argv, deps);
  const cwd = resolve(deps.cwd ?? process.cwd());
  let dir: string;
  let stem: string;
  const semanticInputs = new Set<string>();
  try {
    const pipeline = await loadPipeline(
      await resolvePipeline(invocation.pipeline, deps.resolver),
    );
    for (const phase of [...pipeline.phases, ...pipeline.passes])
      semanticInputs.add(join(pipeline.dir, phase.name + '.md'));
    if (pipeline.linkFile) semanticInputs.add(pipeline.linkFile);
    const installedGrammar = createRequire(import.meta.url);
    for (const grammar of [
      'scaffold/specs/meta.md',
      'scaffold/i18n/zh/specs/meta.md',
    ])
      semanticInputs.add(installedGrammar.resolve('@sublang/spex/' + grammar));
    const sidecar = join(pipeline.dir, 'slc.pin-inputs.json');
    const sidecarBytes = await bytes(sidecar);
    if (sidecarBytes) {
      semanticInputs.add(sidecar);
      const declared = JSON.parse(sidecarBytes.toString('utf8')) as {
        closures?: Record<string, string[]>;
      };
      for (const paths of Object.values(declared.closures ?? {}))
        for (const path of paths)
          semanticInputs.add(resolve(pipeline.dir, path));
    }
    const phase =
      invocation.kind === 'phase'
        ? [...pipeline.phases, ...pipeline.passes].find(
            (phase) => phase.name === invocation.phase,
          )
        : pipeline.phases[0];
    const source =
      invocation.kind === 'link' ? invocation.objects[0] : invocation.source;
    const sourcePhase = phase ?? pipeline.phases[0];
    const parsed = parseSource({
      path: resolve(cwd, source),
      sourceFormat:
        invocation.kind === 'link' ? 'fsm' : sourcePhase.source.format,
      ext: invocation.kind === 'link' ? '.ts' : sourcePhase.source.ext,
      entry:
        invocation.kind !== 'link' &&
        (invocation.kind !== 'phase' || sourcePhase === pipeline.phases[0]),
      staged: true,
    });
    stem = parsed.basename;
    if (parsed.raw || ('normalize' in invocation && invocation.normalize))
      semanticInputs.add(
        fileURLToPath(new URL('./normalize.md', import.meta.url)),
      );
    dir = artifactDir(cwd, stem, 'playbook');
  } catch (error) {
    if (invocation.kind !== 'complete') return run(argv, deps);
    return {
      ok: false,
      outputs: [],
      diagnostics: [
        `environment: cannot prepare completion: ${messageOf(error)}`,
      ],
      cause: { category: 'environment', source: 'compiler-diagnostic' },
    };
  }
  const entry = join(cwd, stem + '.mjs');
  const manifestPath = join(dir, 'build-manifest.json');
  let prepared = false;
  try {
    const target =
      'linkTarget' in invocation && invocation.linkTarget
        ? resolve(cwd, invocation.linkTarget)
        : undefined;
    if (invocation.kind === 'complete' && invocation.original) {
      const original = resolve(cwd, invocation.original);
      await assertSafeTarget(join(dir, 'package.json'), [original]);
      semanticInputs.add(original);
    }
    const environment = await prepareManagedEnvironment(dir, target);
    const compiler = await compilerIdentity();
    prepared = true;
    const sources =
      invocation.kind === 'link' ? invocation.objects : [invocation.source];
    for (const source of sources) semanticInputs.add(resolve(cwd, source));
    if (target) semanticInputs.add(target);
    const inputs: WorkflowBuildManifest['inputs'] = [];
    for (const path of semanticInputs) {
      const data = await bytes(path);
      if (data)
        inputs.push({
          path,
          sha256: sha(data),
          snapshot: slash(relative(dir, path)),
        });
    }
    let invalidReuse: boolean;
    if (invocation.kind !== 'complete' && (await bytes(manifestPath))) {
      try {
        const recorded = await validateArtifactManifest(entry);
        invalidReuse =
          !recorded ||
          recorded.compiler.version !== compiler.version ||
          recorded.compiler.buildIdentity !== compiler.buildIdentity;
      } catch {
        invalidReuse = true;
      }
    } else invalidReuse = true;
    const finalize = async (candidate: SlcResult): Promise<SlcResult> => {
      let checked = candidate;
      if (checked.ok && checked.outputs.includes(entry)) {
        const fsm = join(dir, stem + '.fsm.ts');
        const linked = join(dir, stem + '.playbook.ts');
        const refusal = await verifyPhaseCheck(
          () =>
            isolatedCheck('lifecycle', [entry, fsm, undefined], deps.signal),
          inputs.map((input) => input.path),
          'entry lifecycle check',
          deps.signal,
        );
        const findings = refusal?.reasons ?? [];
        if (refusal)
          checked = {
            ok: false,
            cause: {
              category: refusal.category,
              source: 'compiler-diagnostic',
            },
            outputs:
              refusal.category === 'checker-failed' ||
              refusal.category === 'canceled'
                ? []
                : checked.outputs,
            diagnostics: [...checked.diagnostics, ...findings],
          };
        else {
          const files = await inspectArtifactFiles({
            artifactDir: dir,
            entry,
            fsm,
            linked,
          });
          const build: WorkflowBuildManifest = {
            schema: 'sublang.slc.build.v1',
            entry: {
              path: slash(relative(dir, entry)),
              format: 'esm-javascript',
            },
            compiler,
            runtime: {
              playbook: environment.playbook,
              xstate: environment.xstate,
              runtimeAbi: environment.runtimeAbi,
              artifactSchema: ARTIFACT_SCHEMA,
            },
            inputs,
            files,
            verification: {
              checks: [
                'phase-contracts',
                'strict-typescript',
                'entry-initialize-dispose',
              ].map((name) => ({
                name,
                status: 'passed',
                evidence: 'build-manifest.json',
              })),
              attemptRecord: 'build-manifest.json',
            },
          };
          await assertSafeTarget(manifestPath, [
            ...semanticInputs,
            ...checked.outputs,
          ]);
          const pending = manifestPath + '.' + randomUUID() + '.tmp';
          try {
            await writeFile(pending, JSON.stringify(build, null, 2) + '\n', {
              flag: 'wx',
            });
            deps.signal?.throwIfAborted();
            await rename(pending, manifestPath);
          } catch (error) {
            if (errorCode(error) !== 'EEXIST')
              await rm(pending, { force: true }).catch(() => {});
            if (invocation.kind === 'complete')
              return completionWriteFailure(error, checked.outputs);
            throw error;
          }
          checked.outputs.push(manifestPath);
        }
      }
      return checked;
    };
    const result = await run(argv, {
      ...deps,
      finalize,
      revalidateReuse: invalidReuse,
    });
    if (!result.ok && !result.clarification && !result.cause) {
      result.cause = {
        category: deps.signal?.aborted ? 'canceled' : 'artifact',
        source: 'compiler-diagnostic',
      };
    }
    return result;
  } catch (error) {
    const diagnostic = messageOf(error);
    const filesystemEnvironment = [
      'EACCES',
      'EPERM',
      'EROFS',
      'ENOSPC',
      'EIO',
    ].includes(errorCode(error));
    const environmentFailure =
      !prepared ||
      error instanceof CompilerEnvironmentError ||
      error instanceof ArtifactEnvironmentError ||
      filesystemEnvironment;
    const category = deps.signal?.aborted
      ? 'canceled'
      : environmentFailure
        ? 'environment'
        : 'checker-failed';
    return {
      ok: false,
      outputs: [],
      diagnostics: [`${category}: ${diagnostic}`],
      cause: { category, source: 'compiler-diagnostic' },
    };
  }
}
