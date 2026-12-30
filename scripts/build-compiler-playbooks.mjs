// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// Node cannot strip TypeScript under node_modules. Stage the reviewed packages
// with ordinary JavaScript imports so the same tree works in either host.
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { compilerModules } from '../dist/compiler-playbooks.js';

for (const id of Object.keys(compilerModules)) {
  const root = join('dist', 'packages', id);
  cpSync(join('packages', id), root, { recursive: true });
  const dir = join(root, 'playbooks', id);
  const base = join(dir, id + '.playbook', id);
  const entry = join(dir, id + '.registry.mjs');
  for (const suffix of ['.fsm', '.playbook']) {
    const file = base + suffix;
    const js = ts.transpileModule(readFileSync(file + '.ts', 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ESNext,
        verbatimModuleSyntax: true,
        rewriteRelativeImportExtensions: true,
      },
    });
    writeFileSync(file + '.js', js.outputText);
  }
  writeFileSync(
    entry,
    readFileSync(entry, 'utf8').replace(
      id + '.playbook.ts',
      id + '.playbook.js',
    ),
  );
}
