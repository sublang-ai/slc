// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import {
  createRequire,
  registerHooks,
  syncBuiltinESMExports,
} from 'node:module';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { RuntimePaths } from './verify-typescript.js';
import type { EntryRequirements } from './entry-options.js';
import { CompilerEnvironmentError, errorCode, messageOf } from './errors.js';

let controllerEvidence: string | undefined;
const information: string[] = [];
// Each worker checks one job. Record operational failures where their cause
// is known. A conformance finding can start with any user-supplied state id.
const faults: string[] = [];
function fault(reason: string) {
  faults.push(reason);
  return reason;
}

function failure(
  context: string,
  error: unknown,
  otherwise: 'artifact' | 'unverified' = 'artifact',
) {
  if (error instanceof CompilerEnvironmentError) return fault(messageOf(error));
  const detail = `${context}: ${messageOf(error)}`;
  const code = errorCode(error);
  if (code === 'ERR_ACCESS_DENIED' && otherwise === 'unverified')
    return messageOf(error);
  if (
    [
      'ERR_MODULE_NOT_FOUND',
      'MODULE_NOT_FOUND',
      'ERR_PACKAGE_IMPORT_NOT_DEFINED',
      'ERR_PACKAGE_PATH_NOT_EXPORTED',
      'ENOENT',
    ].includes(code)
  )
    return fault(`environment: ${detail}`);
  return otherwise === 'unverified'
    ? fault(`unverified: ${detail}`)
    : `artifact: ${detail}`;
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
      registerHooks({
        resolve(specifier, context, nextResolve) {
          return specifier === 'xstate'
            ? { url: selected, shortCircuit: true }
            : nextResolve(specifier, context);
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
  const { checkEntryFactory, checkEntryOptions } =
    await import('./entry-options.js');
  const { fsmConformanceFindings, fsmContinuationFindings } =
    await import('./runner.js');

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
      ? await checkEntryFactory({ linkedPath, fsmPath })
      : []),
    ...(await checkEntryOptions({ linkedPath, fsmPath, runtime })),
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
    if (runtime) {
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
        findMachineConfig(await loadFsmModule(fsmPath));
      } catch (error) {
        return [
          failure(
            `cannot inspect the selected FSM ${fsmPath}`,
            error,
            'unverified',
          ),
        ];
      }
    }
    return [
      ...types,
      ...(await checkLinkedModuleContract({
        linkedPath,
        fsmPath,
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
        return [
          failure(
            'safe initialization needs a source-permitted startup option fixture',
            error,
            'unverified',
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
      await loadFsmModule(fsmPath);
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
