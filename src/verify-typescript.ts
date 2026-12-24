// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { readFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

/** Strict standalone FSM check without changing source or dependency resolution. */
export async function checkFsmTypeScript(
  target: string,
  signal?: AbortSignal,
  additionalEsmRoots: readonly string[] = [],
): Promise<readonly string[]> {
  signal?.throwIfAborted();
  try {
    await stat(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  return checkRoots(resolve(target), additionalEsmRoots, signal);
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
): Promise<readonly string[]> {
  signal?.throwIfAborted();
  const findings = check(target, additionalEsmRoots, prepared);
  // Deliver timers/signals that became ready during synchronous TypeScript work.
  await delay(0);
  signal?.throwIfAborted();
  return findings;
}

function check(
  target: string,
  additionalEsmRoots: readonly string[],
  prepared?: string,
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
  const getSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (name, languageVersion, ...rest) =>
    roots.has(resolve(name))
      ? ts.createSourceFile(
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
        )
      : getSourceFile(name, languageVersion, ...rest);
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
    return `${at}: TS${diagnostic.code}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`;
  });
}
