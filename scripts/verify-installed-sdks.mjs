// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Resolve from the installed compiler even when Playbook uses another
// Cligent. A fresh process isolates each install from earlier SDK imports.
export function verifyInstalledSdks(slcRoot, modulesRoot) {
  const report = execFileSync(
    process.execPath,
    [
      '--experimental-import-meta-resolve',
      fileURLToPath(import.meta.url),
      slcRoot,
      modulesRoot,
    ],
    {
      cwd: slcRoot,
      env: { ...process.env, NODE_OPTIONS: '', NODE_PATH: '' },
      encoding: 'utf8',
      timeout: 60_000,
    },
  );
  return JSON.parse(report);
}

if (import.meta.main) {
  const [, , slcRoot, modulesRoot] = process.argv;
  assert.ok(isAbsolute(slcRoot) && isAbsolute(modulesRoot));
  const tree = realpathSync(modulesRoot);
  function acquired(path) {
    const physical = realpathSync(path);
    const child = relative(tree, physical);
    assert.ok(
      child !== '..' && !child.startsWith(`..${sep}`) && !isAbsolute(child),
      `dependency escaped the acquired production tree: ${physical}`,
    );
    return physical;
  }
  function owningPackage(entry, name) {
    for (let root = dirname(acquired(entry)); ; root = dirname(root)) {
      const path = join(root, 'package.json');
      if (existsSync(path)) {
        const manifest = JSON.parse(readFileSync(path, 'utf8'));
        if (manifest.name === name) {
          acquired(path);
          return { name, version: manifest.version, root };
        }
      }
      assert.notEqual(root, dirname(root), `no ${name} manifest owns ${entry}`);
    }
  }
  const compiler = JSON.parse(
    readFileSync(join(acquired(slcRoot), 'package.json'), 'utf8'),
  );
  assert.equal(compiler.name, '@sublang/slc');
  assert.ok(compiler.dependencies?.['@sublang/cligent']);
  const config = pathToFileURL(join(slcRoot, 'dist', 'config.js')).href;
  const cligentUrl = import.meta.resolve('@sublang/cligent', config);
  const cligent = owningPackage(fileURLToPath(cligentUrl), '@sublang/cligent');
  const {
    getAgentRuntimeReadiness,
    describeRuntimeReadiness,
    locateAgentExecutable,
  } = await import(cligentUrl);
  const sdks = [];
  for (const [agent, adapter, name, loader, surface] of [
    [
      'claude',
      'claude-code',
      '@anthropic-ai/claude-agent-sdk',
      'loadClaudeAgentSdk',
      'query',
    ],
    ['codex', 'codex', '@openai/codex-sdk', 'loadCodexSdk', 'Codex'],
  ]) {
    assert.equal(
      compiler.dependencies?.[name],
      '*',
      `${name} production range`,
    );
    assert.equal(compiler.optionalDependencies?.[name], undefined);
    const adapterUrl = import.meta.resolve(
      `@sublang/cligent/adapters/${adapter}`,
      config,
    );
    const adapterPackage = owningPackage(
      fileURLToPath(adapterUrl),
      cligent.name,
    );
    assert.equal(adapterPackage.root, cligent.root);
    const sdkUrl = import.meta.resolve(name, adapterUrl);
    const sdk = owningPackage(fileURLToPath(sdkUrl), name);
    const loaded = await (await import(adapterUrl))[loader]();
    assert.equal(typeof loaded[surface], 'function');
    assert.equal(loaded[surface], (await import(sdkUrl))[surface]);
    const readiness = await getAgentRuntimeReadiness(agent);
    assert.equal(readiness.length, 1);
    const [verdict] = readiness;
    assert.equal(verdict.target.package, name);
    assert.ok(
      ['satisfied', 'untested'].includes(verdict.state),
      describeRuntimeReadiness(verdict),
    );
    assert.equal(acquired(join(verdict.resolvedFrom, name)), sdk.root);
    const native = locateAgentExecutable(agent);
    assert.equal(native.state, 'present');
    const authority = verdict.target.bundles
      ? owningPackage(
          createRequire(sdkUrl).resolve(
            `${verdict.target.bundles}/package.json`,
          ),
          verdict.target.bundles,
        )
      : undefined;
    sdks.push({
      ...sdk,
      target: verdict.target,
      authority,
      state: verdict.state,
      runtimeVersion: verdict.installed,
      executable: acquired(native.path),
    });
  }
  process.stdout.write(JSON.stringify({ cligent, sdks }));
}
