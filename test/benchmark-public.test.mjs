// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import {
  rolelessSource,
  rolelessGears,
  rolelessFsm,
  rolelessLinked,
} from './fixtures/roleless-script-artifact.js';

const root = fileURLToPath(new URL('..', import.meta.url));
let home;
afterEach(() => rmSync(home, { recursive: true, force: true }));

function measure(scope, mode = '') {
  home = mkdtempSync(join(tmpdir(), 'slc-public-measure-'));
  const output = join(home, 'runs');
  mkdirSync(join(home, 'config'));
  writeFileSync(
    join(home, 'config/playbook.config.yaml'),
    `
captain: { adapter: claude, model: test-captain }
players:
  dev.coder: { adapter: codex, model: test-coder }
  dev.reviewer: { adapter: claude, model: test-reviewer }
  specialist: { adapter: codex, model: test-specialist }
`,
  );
  const config = join(home, 'roles.yaml');
  const phase = scope === 'phase' ? 'text2gears' : 'link';
  writeFileSync(
    config,
    `playbooks:
  slc-${phase}:
    review: true
    roles:
      coder: specialist
`,
  );
  const products = join(home, 'products.json');
  const source = join(home, scope === 'link' ? 'flow.fsm.ts' : 'flow.md');
  writeFileSync(source, scope === 'link' ? rolelessFsm : rolelessSource(''));
  writeFileSync(
    products,
    JSON.stringify({
      text2gears: rolelessGears(''),
      gears2fsm: rolelessFsm,
      link:
        scope === 'link'
          ? rolelessLinked.replace('./flow.fsm.ts', '../flow.fsm.ts')
          : rolelessLinked,
    }),
  );
  const args =
    scope === 'phase'
      ? ['--phase', 'playbook.text2gears']
      : scope === 'link'
        ? [
            '--link-target',
            join(root, 'node_modules/@sublang/playbook/src/runtime.ts'),
          ]
        : ['--no-optimize'];
  const proc = spawnSync(
    process.execPath,
    [
      '--experimental-import-meta-resolve',
      '--import',
      new URL('./fixtures/public-agents.mjs', import.meta.url).href,
      join(
        root,
        'scripts',
        scope === 'phase' ? 'phase-probe.mjs' : 'benchmark-compile.mjs',
      ),
      '--config',
      config,
      '--source',
      source,
      '--output',
      output,
      '--model',
      'fixture-model',
      '--effort',
      'low',
      ...args,
    ],
    {
      encoding: 'utf8',
      timeout: 90_000,
      env: {
        HOME: home,
        PATH: process.env.PATH,
        SPEX_HOME: home,
        TEST_SLC_MODE: mode,
        TEST_SLC_CLI: join(root, 'dist/cli.js'),
        TEST_SLC_CALLS: join(home, 'calls.jsonl'),
        TEST_SLC_PRODUCTS: products,
      },
    },
  );
  expect(proc.error).toBeUndefined();
  expect(proc.status, proc.stderr).toBe(mode === 'pending' ? 1 : 0);
  const summary = JSON.parse(
    readFileSync(join(output, readdirSync(output)[0], 'summary.json'), 'utf8'),
  );
  const calls = readFileSync(join(home, 'calls.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  for (const call of calls)
    expect(call).toMatchObject({
      role: 'coder',
      model: 'fixture-model',
      effort: 'low',
    });
  return summary;
}

it.each(['phase', 'link', 'full'])(
  'measures public %s with the launcher and no adapter metrics',
  (scope) => {
    const summary = measure(scope);
    expect(summary.status).toBe('success');
    expect(summary.scope).toBe(scope);
    expect(summary).not.toHaveProperty('calls');
    const phase = scope === 'phase' ? 'text2gears' : 'link';
    const entry = summary.playbooks['slc-' + phase];
    expect(entry.roles.coder).toMatchObject({
      adapter: 'codex',
      playerId: 'specialist',
      model: { value: 'fixture-model' },
      effort: { value: 'low' },
    });
    expect(entry.review).toBe(false);
    expect(summary.captain.adapter).toBe('claude');
    expect(entry.files.some((f) => f.path.endsWith('.registry.mjs'))).toBe(
      true,
    );
    expect(
      entry.files.some(
        (f) => f.path.includes('.playbook/') && f.sha256.length === 64,
      ),
    ).toBe(true);
    expect(summary.phases.map((p) => p.name)).toEqual(
      scope === 'full' ? ['text2gears', 'gears2fsm', 'link'] : [phase],
    );
    for (const p of summary.phases)
      expect(p).toMatchObject({
        status: 'success',
        elapsedMs: expect.any(Number),
      });
    expect(readFileSync(summary.logs.metrics, 'utf8')).not.toMatch(
      /promptBytes|agent-call|promptSha256/,
    );
    if (scope === 'phase') {
      expect(summary.phaseAcceptance.ok).toBe(true);
      expect(summary.executions[0]).toMatchObject({
        kind: 'playbook',
        id: 'slc-text2gears',
      });
    } else expect(summary.validation.ok).toBe(true);
  },
);

it('keeps pending Boss questions out of public phase metrics', () => {
  const summary = measure('phase', 'pending');
  expect(summary).toMatchObject({
    status: 'clarification-required',
    actualCliExit: null,
    phaseAcceptance: { ok: false },
    api: { clarification: { questionCount: 1 } },
    history: { published: false },
    preservation: { sourceUnchanged: true, cohortUnchanged: true },
  });
  const question = 'Which Source should I use?';
  expect(readFileSync(summary.logs.clarification, 'utf8')).toContain(question);
  expect(
    JSON.stringify(summary) + readFileSync(summary.logs.metrics, 'utf8'),
  ).not.toContain(question);
});
