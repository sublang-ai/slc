// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import english from '../demo/reference/workflow.mjs';
import chinese from '../demo/reference/workflow.zh.mjs';

// The results a scripted run answers with, by the names each committed demo
// gives them. A recompiled demo may name them differently.
const demos = [
  {
    lang: 'en',
    entry: english,
    found: 'withFindings',
    accepted: 'agreed',
  },
  {
    lang: 'zh',
    entry: chinese,
    found: 'hasIssues',
    accepted: 'accepted',
  },
];
const COMMITTED = 'done';
const CLEAN = 'clean';

let cwd;
const git = (...args) =>
  execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'slc-demo-run-'));
});
afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

/** Runs a demo on the installed engine, one scripted result per role's call. */
async function run(entry, results) {
  const remaining = [...results];
  const calls = [];
  const unexpected = (what) => async () => {
    throw new Error(`the demo unexpectedly called ${what}`);
  };
  const runtime = entry.createRuntime({});
  const sessionId = randomUUID();
  await runtime.init({
    sessionId,
    playbookId: entry.id,
    rootSessionId: sessionId,
    depth: 0,
    cwd,
    ports: {
      callPlayer: async (role, prompt) => {
        calls.push({ role, prompt });
        if (remaining[0] === COMMITTED) {
          await writeFile(join(cwd, 'change.txt'), `call ${calls.length}\n`);
          git('add', '--all');
          git(
            '-c',
            'user.name=Demo',
            '-c',
            'user.email=demo@example.invalid',
            '-c',
            'commit.gpgsign=false',
            'commit',
            '--quiet',
            '-m',
            `call ${calls.length}`,
          );
        }
        return { status: 'ok', finalText: `reply ${calls.length}` };
      },
      callJudge: async () => {
        if (remaining.length === 0) throw new Error('unexpected judge call');
        return JSON.stringify({ guard: remaining.shift() });
      },
      callCaptain: unexpected('Captain'),
      callPlaybook: unexpected('a playbook'),
      emitStatus: async () => {},
      emitTelemetry: async () => {},
    },
  });
  try {
    const result = await runtime.handleBossInput({
      text: 'fix the median',
      signal: new AbortController().signal,
    });
    expect(remaining).toEqual([]);
    return { result, calls };
  } finally {
    await runtime.dispose();
  }
}

describe.each(demos)(
  'the committed $lang demo on the installed engine (continuous-integration-7)',
  ({ entry, found, accepted }) => {
    const [coder, reviewer] = entry.requiredRoleIds;

    it('initializes the repository and succeeds on a clean review', async () => {
      const { result, calls } = await run(entry, [COMMITTED, CLEAN]);
      expect(result).toMatchObject({
        outcome: 'terminal',
        terminal: { kind: 'success' },
      });
      expect(calls.map(({ role }) => role)).toEqual([coder, reviewer]);
      expect(calls[0].prompt).toContain('fix the median');
      expect(git('rev-list', '--count', 'HEAD')).toBe('1');
    });

    it('fails after two reviews with findings and keeps every commit', async () => {
      const loop = [found, accepted, COMMITTED];
      const { result, calls } = await run(entry, [COMMITTED, ...loop, ...loop]);
      expect(result).toMatchObject({
        outcome: 'terminal',
        terminal: { kind: 'failure' },
      });
      expect(calls.filter(({ role }) => role === reviewer)).toHaveLength(2);
      expect(git('rev-list', '--count', 'HEAD')).toBe('3');
      expect(git('status', '--porcelain')).toBe('');
    });
  },
);
