// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import {
  createRequire,
  registerHooks,
  syncBuiltinESMExports,
} from 'node:module';
import { dirname, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { RuntimePaths } from './verify-typescript.js';
import type { EntryRequirements } from './entry-options.js';
import { CompilerEnvironmentError, messageOf } from './errors.js';
import { isBarePackageSpecifier } from './runtime-package.js';

let controllerEvidence: string | undefined;
const information: string[] = [];
// Each worker checks one job. Record operational failures where their cause
// is known. A conformance finding can start with any user-supplied state id.
const faults: string[] = [];
function fault(reason: string) {
  faults.push(reason);
  return reason;
}

function failure(context: string, error: unknown) {
  if (error instanceof CompilerEnvironmentError) return fault(messageOf(error));
  return `artifact: ${context}: ${messageOf(error)}`;
}

const onAdvisory = (finding: string) => information.push(finding);
const observations: Record<string, unknown>[] = [];
const observe = (operation: string, status: string, detail?: unknown) =>
  observations.push({
    operation,
    status,
    at: new Date().toISOString(),
    monotonicMs: performance.now(),
    detail,
  });

async function check(
  job: string,
  args: unknown[],
  selectedRuntime?: RuntimePaths,
): Promise<readonly string[]> {
  const runtime = selectedRuntime && {
    ...selectedRuntime,
    onEnvironment: fault,
  };
  const target =
    args[['fsm', 'linked', 'entry', 'lifecycle'].includes(job) ? 1 : 0];
  if (typeof target === 'string' && job !== 'types') {
    try {
      const selected = pathToFileURL(
        createRequire(target).resolve('xstate'),
      ).href;
      const coverage = new URL('./verify-coverage.js', import.meta.url).href;
      registerHooks({
        resolve(specifier, context, nextResolve) {
          // Bind SLC's own coverage probes to the machine's XState instance.
          if (
            specifier === 'xstate' &&
            (!runtime || context.parentURL === coverage)
          )
            return { url: selected, shortCircuit: true };
          try {
            // A dynamically loaded helper can lie outside the checked
            // TypeScript graph. Check the same pair at the actual importer.
            const resolved = nextResolve(specifier, context);
            const root = /^xstate(?:\/|$)/.test(specifier)
              ? runtime?.xstate
              : /^@sublang\/playbook(?:\/|$)/.test(specifier)
                ? runtime?.playbook
                : undefined;
            if (
              root &&
              !resolved.url.startsWith(pathToFileURL(root + sep).href)
            )
              throw new Error(
                `resolved to ${resolved.url}, expected the installed package at ${root}`,
              );
            return resolved;
          } catch (error) {
            if (!isBarePackageSpecifier(specifier)) throw error;
            throw new CompilerEnvironmentError(
              `environment: cannot resolve package ${specifier}: ${messageOf(error)}`,
              { cause: error },
            );
          }
        },
      });
    } catch (error) {
      return [
        fault(
          `environment: cannot bind the artifact's selected XState for checking: ${messageOf(error)}`,
        ),
      ];
    }
  }
  const { checkFsmTypeScript } = await import('./verify-typescript.js');
  const typesFor = (file: string, roots: string[] = []) =>
    checkFsmTypeScript(file, undefined, roots, runtime);
  const { checkLinkedModuleContract, loadFsmModule, findMachineConfig } =
    await import('./verify.js');
  const { checkEntryFactory, checkEntryOptions, validationIoFailed } =
    await import('./entry-options.js');
  const { fsmConformanceFindings, fsmContinuationFindings } =
    await import('./runner.js');

  // A public check already has a fresh process. Let Node strip types
  // before wrapping CommonJS, and share one module graph for this check.
  const load = runtime
    ? (path: string) => import(pathToFileURL(path).href)
    : undefined;

  if (job === 'fsm') {
    const [source, target, linkTarget, definitionsDir, fresh] = args as [
      string | undefined,
      string,
      string | undefined,
      string | undefined,
      boolean | undefined,
    ];
    const types = await typesFor(target);
    return types.length
      ? types
      : fsmConformanceFindings(
          source,
          target,
          typeof linkTarget === 'string' ? linkTarget : undefined,
          undefined,
          {
            definitionsDir,
            fresh,
            load,
            onAdvisory,
            describeFailure: runtime
              ? (error) =>
                  failure('FSM conformance could not be checked', error)
              : undefined,
            record(evidence) {
              controllerEvidence = evidence;
            },
          },
        );
  }
  if (job === 'continuation') {
    const [source, target, definitionsDir, gears, fresh] = args as [
      string,
      string | undefined,
      string | undefined,
      string | undefined,
      boolean | undefined,
    ];
    return fsmContinuationFindings(
      source,
      target ?? undefined,
      undefined,
      definitionsDir,
      gears,
      onAdvisory,
      fresh,
    );
  }
  const entryFindings = async (
    linkedPath: string,
    fsmPath: string,
    entry: EntryRequirements,
  ) => [
    ...(entry.currentFactory
      ? await checkEntryFactory({ linkedPath, fsmPath, load })
      : []),
    ...(await checkEntryOptions({ linkedPath, fsmPath, runtime, load })),
  ];
  if (job === 'entry')
    return entryFindings(...(args as [string, string, EntryRequirements]));
  if (job === 'linked') {
    const [linkedPath, fsmPath, entry] = args as [
      string,
      string,
      EntryRequirements | undefined,
    ];
    const { linkObjectEdges, unresolvableRelativeImports } =
      await import('./emitted-imports.js');
    const edges = await linkObjectEdges(linkedPath, fsmPath);
    const types = await typesFor(linkedPath, [fsmPath]);
    if (edges.javascript.length)
      return [
        ...types,
        `artifact: linked runtime imports an unchecked JavaScript FSM sibling (${edges.javascript.join(', ')}); import the actual checked TypeScript FSM ${fsmPath}`,
      ];
    if (load) {
      if (!edges.typescript.length)
        return [
          ...types,
          `artifact: linked module needs a value import of the checked TypeScript FSM ${fsmPath}`,
        ];
      const missing = await unresolvableRelativeImports(linkedPath);
      if (missing.length)
        return [
          ...types,
          `artifact: unresolved relative imports in ${linkedPath}: ${missing.join(', ')}`,
        ];
      if (types.length) return types;
      // The directory gate can defer an unavailable FSM to a later phase.
      // An explicit file check has no later opportunity to verify fidelity.
      try {
        findMachineConfig(await load(fsmPath));
      } catch (error) {
        return [failure(`cannot inspect the selected FSM ${fsmPath}`, error)];
      }
    }
    return [
      ...types,
      ...(await checkLinkedModuleContract({
        linkedPath,
        fsmPath,
        load,
        describeLoadFailure: runtime
          ? (error) => failure('linked module could not be imported', error)
          : undefined,
      })),
      ...(entry ? await entryFindings(linkedPath, fsmPath, entry) : []),
    ];
  }
  if (job === 'types') return typesFor(args[0] as string);
  if (job === 'lifecycle') {
    const [entryPath, fsmPath, supplied] = args as [string, string, unknown];
    const types = await typesFor(entryPath);
    if (types.length) return types;
    try {
      const denyNetwork = () => {
        throw Object.assign(
          new Error(
            'initialization attempted forbidden external-service mutation',
          ),
          {
            code: 'ERR_ACCESS_DENIED',
            permission: 'Network',
            resource: entryPath,
          },
        );
      };
      for (const [module, names] of [
        ['node:http', ['request', 'get']],
        ['node:https', ['request', 'get']],
        ['node:net', ['connect', 'createConnection']],
        ['node:tls', ['connect']],
        ['node:dgram', ['createSocket']],
      ] as const) {
        const builtin = (await import(module)).default as Record<
          string,
          unknown
        >;
        for (const name of names) builtin[name] = denyNetwork;
      }
      globalThis.fetch = denyNetwork;
      syncBuiltinESMExports();
      const entry = (await import(pathToFileURL(entryPath).href)).default;
      if (
        !entry ||
        typeof entry.createRuntime !== 'function' ||
        typeof entry.validateOptions !== 'function'
      )
        return ['artifact: entry lacks validateOptions/createRuntime'];
      let options: unknown;
      try {
        observe('validateOptions', 'started', {
          supplied:
            supplied === undefined
              ? 'absent empty-slice probe'
              : 'explicit fixture',
        });
        options = entry.validateOptions(supplied);
        observe('validateOptions', 'passed', options);
      } catch (error) {
        if (
          error instanceof CompilerEnvironmentError ||
          validationIoFailed(error)
        )
          throw error;
        return [
          fault(
            `unverified: safe initialization needs a source-permitted startup option fixture: ${messageOf(error)}`,
          ),
        ];
      }
      const effects: string[] = [];
      const forbid = (name: string) => () => {
        effects.push(name);
        throw new Error(
          `initialization attempted forbidden business effect: ${name}`,
        );
      };
      observe('construct', 'started');
      const runtime = entry.createRuntime(options);
      observe('construct', 'passed');
      if (
        typeof runtime?.init !== 'function' ||
        typeof runtime?.dispose !== 'function'
      )
        return ['artifact: entry factory lacks init/dispose'];
      const sessionId = 'slc-verification';
      try {
        observe('initialize', 'started', {
          sessionId,
          requiredRoleIds: entry.requiredRoleIds,
        });
        await runtime.init({
          sessionId,
          playbookId: entry.id,
          rootSessionId: sessionId,
          depth: 0,
          cwd: dirname(entryPath),
          roleBindings: Object.fromEntries(
            entry.requiredRoleIds.map((role: string) => [
              role,
              { playerId: `slc.${role}`, promptIdentity: `SLC ${role}` },
            ]),
          ),
          ports: {
            callPlayer: forbid('callPlayer'),
            callCaptain: forbid('callCaptain'),
            callJudge: forbid('callJudge'),
            callPlaybook: forbid('callPlaybook'),
            emitStatus: async () => {},
            emitTelemetry: async () => {},
          },
        });
        observe('initialize', 'passed');
      } finally {
        observe('dispose', 'started');
        await runtime.dispose();
        observe('dispose', 'passed');
      }
      if (effects.length)
        return [
          `artifact: initialization performed business work: ${effects.join(', ')}`,
        ];
      // Ensure native import of the actual FSM is possible, not a staged substitute.
      await (load ?? loadFsmModule)(fsmPath);
      return [];
    } catch (error) {
      observe('lifecycle', 'failed', messageOf(error));
      return [failure('entry lifecycle failed', error)];
    }
  }
  throw new Error(`unknown isolated check ${job}`);
}

// Capture the reporting capability before importing any candidate artifact.
const sendReport = process.send?.bind(process);
if (sendReport) {
  Object.defineProperty(process, 'send', {
    value: undefined,
    writable: false,
    configurable: false,
  });
  process.once(
    'message',
    (message: {
      job: string;
      args: unknown[];
      token: string;
      runtime?: RuntimePaths;
    }) => {
      const { job, args, token } = message;
      delete (message as Partial<typeof message>).token;
      const complete = (findings: readonly string[]) =>
        sendReport({
          schema: 'sublang.slc.check-report.v1',
          job,
          token,
          status: 'completed',
          findings,
          faults,
          information,
          observations,
          controllerEvidence,
        });
      void (async () => {
        try {
          if (!process.permission || process.permission.has('net')) {
            complete([
              fault(
                'environment: checker requires native denied-network permissions',
              ),
            ]);
            return;
          }
          if (message.runtime && job !== 'types') {
            // The parent keeps listening after a successful import. A fatal
            // error can still arrive from work that the file did not await.
            const fail = (error: unknown) =>
              complete([failure('checked file failed', error)]);
            process.on('uncaughtException', fail);
            process.on('unhandledRejection', fail);
            process.exit = (code = process.exitCode ?? 0): never => {
              const error = new Error(`called process.exit(${code})`);
              // Report before throwing so a validator cannot swallow the exit.
              fail(error);
              throw error;
            };
            syncBuiltinESMExports();
          }
          complete(await check(job, args, message.runtime));
        } catch (error) {
          const detail = messageOf(error);
          complete([
            fault(
              detail.startsWith('environment:')
                ? detail
                : `checker-failed: ${detail}`,
            ),
          ]);
        }
      })();
    },
  );
}
