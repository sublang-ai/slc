// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { readFileSync, realpathSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import {
  createRequire,
  findPackageJSON,
  stripTypeScriptTypes,
} from 'node:module';
import { basename, dirname, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { compileFunction } from 'node:vm';
import {
  isBarePackageSpecifier,
  resolveRuntimePackage,
} from './runtime-package.js';
import { setTimeout as delay } from 'node:timers/promises';

export interface RuntimePaths {
  playbook: string;
  xstate: string;
}

export interface CheckRuntime extends RuntimePaths {
  onEnvironment?: (finding: string) => void;
}

function packageType(path: string): unknown {
  const manifest = findPackageJSON(pathToFileURL(path));
  // Node can return the source path itself when no package scope exists.
  if (manifest && basename(manifest) === 'package.json')
    return JSON.parse(readFileSync(manifest, 'utf8')).type;
}

/** Node detects ESM syntax in ambiguous standalone .ts and .js files. */
function standaloneEsm(
  ts: typeof import('typescript'),
  path: string,
  text: string,
): boolean {
  // The program forces module detection. Ask the parser about the original
  // syntax before Node erases type-only imports and exports.
  if (
    ts.isExternalModule(ts.createSourceFile(path, text, ts.ScriptTarget.Latest))
  )
    return true;
  // Other syntax such as top-level await also rules out a CommonJS wrapper.
  try {
    compileFunction(path.endsWith('.ts') ? stripTypeScriptTypes(text) : text, [
      'exports',
      'require',
      'module',
      '__filename',
      '__dirname',
    ]);
    return false;
  } catch (error) {
    if (error instanceof SyntaxError) return true;
    throw error;
  }
}

/** Strict standalone FSM check without changing source or dependency resolution. */
export async function checkFsmTypeScript(
  target: string,
  signal?: AbortSignal,
  additionalEsmRoots: readonly string[] = [],
  runtime?: CheckRuntime,
): Promise<readonly string[]> {
  signal?.throwIfAborted();
  try {
    await stat(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  return checkRoots(
    resolve(target),
    additionalEsmRoots,
    signal,
    undefined,
    runtime,
  );
}

/** The same check of content not yet written to `target`, whatever is there now. */
export async function checkPreparedTypeScript(
  target: string,
  content: string,
  signal?: AbortSignal,
  additionalEsmRoots: readonly string[] = [],
): Promise<readonly string[]> {
  return checkRoots(resolve(target), additionalEsmRoots, signal, content);
}

async function checkRoots(
  target: string,
  additionalEsmRoots: readonly string[],
  signal?: AbortSignal,
  prepared?: string,
  runtime?: CheckRuntime,
): Promise<readonly string[]> {
  signal?.throwIfAborted();
  const findings = check(target, additionalEsmRoots, prepared, runtime);
  // Deliver timers/signals that became ready during synchronous TypeScript work.
  await delay(0);
  signal?.throwIfAborted();
  return findings;
}

function check(
  target: string,
  additionalEsmRoots: readonly string[],
  prepared?: string,
  runtime?: CheckRuntime,
): string[] {
  const installed = createRequire(import.meta.url);
  const ts = installed('typescript') as typeof import('typescript');
  const parsed = ts.parseCommandLine([
    '--noEmit',
    '--allowJs',
    '--checkJs',
    '--strict',
    '--noUnusedLocals',
    '--noUnusedParameters',
    '--noImplicitOverride',
    '--verbatimModuleSyntax',
    '--esModuleInterop',
    '--forceConsistentCasingInFileNames',
    '--skipLibCheck',
    '--module',
    'NodeNext',
    '--moduleResolution',
    'NodeNext',
    '--target',
    'ES2022',
    '--lib',
    'ES2022',
    '--allowImportingTsExtensions',
    '--erasableSyntaxOnly',
    '--isolatedModules',
    '--moduleDetection',
    'force',
    '--noFallthroughCasesInSwitch',
    '--types',
    'node',
    '--typeRoots',
    dirname(dirname(installed.resolve('@types/node/package.json'))),
  ]);
  if (parsed.errors.length > 0) {
    throw new Error(
      ts.flattenDiagnosticMessageText(parsed.errors[0].messageText, '\n'),
    );
  }
  const roots = new Set([
    target,
    ...additionalEsmRoots.map((path) => resolve(path)),
  ]);
  const host = ts.createCompilerHost(parsed.options);
  const packageCommonJs = new Set<string>();
  // Match package imports and type references by location, not diagnostic text.
  const packageImports = new Set<string>();
  const getSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (name, languageVersion, ...rest) => {
    if (!runtime && roots.has(resolve(name)))
      return ts.createSourceFile(
        name,
        prepared !== undefined && resolve(name) === target
          ? prepared
          : readFileSync(name, 'utf8'),
        {
          ...(typeof languageVersion === 'object'
            ? languageVersion
            : { languageVersion }),
          impliedNodeFormat: ts.ModuleKind.ESNext,
        },
        true,
      );
    // A public check follows the entire import graph, even when the only
    // root is the entry. Leave explicit formats and declarations to NodeNext.
    const source = getSourceFile(name, languageVersion, ...rest);
    if (!runtime || !source) return source;
    for (const ref of source.typeReferenceDirectives)
      if (isBarePackageSpecifier(ref.fileName))
        packageImports.add(`${source.fileName}:${ref.pos}`);
    if (
      !source.isDeclarationFile &&
      source.impliedNodeFormat !== ts.ModuleKind.ESNext &&
      /\.[jt]s$/.test(name) &&
      !/[/\\]node_modules[/\\]/.test(name)
    ) {
      // Only a package-selected format can turn ESM syntax into an
      // environment conflict. A .cts or .cjs file selects CommonJS itself.
      const type = packageType(name);
      if (type === 'commonjs') packageCommonJs.add(source.fileName);
      else if (!type && standaloneEsm(ts, name, source.text))
        source.impliedNodeFormat = ts.ModuleKind.ESNext;
    }
    return source;
  };
  if (runtime) {
    // Follow NodeNext's import/require mode. Both the executable import and
    // its declarations must belong to the pair selected by this compiler.
    const cache = ts.createModuleResolutionCache(
      process.cwd(),
      host.getCanonicalFileName,
      parsed.options,
    );
    host.resolveModuleNameLiterals = (
      imports,
      from,
      redirect,
      options,
      source,
    ) =>
      imports.map((literal) => {
        const specifier = literal.text;
        if (!source.isDeclarationFile && isBarePackageSpecifier(specifier))
          packageImports.add(`${from}:${literal.getStart(source)}`);
        const mode = ts.getModeForUsageLocation(source, literal, options);
        const result = ts.resolveModuleName(
          specifier,
          from,
          options,
          host,
          cache,
          redirect,
          mode,
        );
        const root = /^xstate(?:\/|$)/.test(specifier)
          ? runtime.xstate
          : /^@sublang\/playbook(?:\/|$)/.test(specifier)
            ? runtime.playbook
            : undefined;
        if (root && !source.isDeclarationFile) {
          const declaration = result.resolvedModule?.resolvedFileName;
          const actual = realpathSync(
            resolveRuntimePackage(from, specifier).root,
          );
          if (
            actual !== root ||
            !declaration ||
            !realpathSync(declaration).startsWith(root + sep)
          )
            throw new Error(
              `environment: ${specifier} import from ${from} resolves to ${actual} with declarations at ${declaration ?? 'unknown path'}; require the installed package at ${root}`,
            );
        }
        return result;
      });
  }
  const program = ts.createProgram([target], parsed.options, host);
  return ts.getPreEmitDiagnostics(program).map((diagnostic) => {
    const location =
      diagnostic.file !== undefined && diagnostic.start !== undefined
        ? diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start)
        : undefined;
    const file = diagnostic.file?.fileName ?? target;
    const at =
      location === undefined
        ? file
        : `${file}:${location.line + 1}:${location.character + 1}`;
    const environment =
      runtime &&
      ((diagnostic.code === 2688 && !diagnostic.file) ||
        (packageCommonJs.has(file) &&
          [1287, 1295, 1309, 1470].includes(diagnostic.code)) ||
        ([2307, 2688, 2882, 7016].includes(diagnostic.code) &&
          packageImports.has(`${file}:${diagnostic.start}`)));
    const finding = `${environment ? 'environment: ' : ''}${at}: TS${diagnostic.code}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`;
    if (environment) runtime.onEnvironment?.(finding);
    return finding;
  });
}
