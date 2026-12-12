// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// continuous-integration-12 and continuous-integration-14: the merge-gate audit (DR-060).

import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (path) => readFileSync(join(root, path), 'utf8');
const workflow = parse(read('.github/workflows/ci.yml'));

const prepush = JSON.parse(read('package.json')).scripts.prepush;
const fixtureDirs = [];
afterEach(() => {
  for (const dir of fixtureDirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

/** Keep Git and npm real; only the checks after commit messages are sentinels. */
const prepushRepo = () => {
  const dir = mkdtempSync(join(tmpdir(), 'slc-prepush-'));
  fixtureDirs.push(dir);
  const env = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')),
    ),
    npm_config_offline: 'true',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Prepush Test',
    GIT_AUTHOR_EMAIL: 'prepush@example.test',
    GIT_COMMITTER_NAME: 'Prepush Test',
    GIT_COMMITTER_EMAIL: 'prepush@example.test',
  };
  const git = (...args) =>
    execFileSync('git', args, { cwd: dir, env, encoding: 'utf8' }).trim();
  const commit = (message) => {
    git('commit', '--allow-empty', '-qm', message);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '--initial-branch=work');
  mkdirSync(join(dir, 'scripts'));
  for (const script of ['prepush.sh', 'check-commit-messages.sh']) {
    writeFileSync(join(dir, 'scripts', script), read(`scripts/${script}`));
  }
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({
      scripts: { prepush, typecheck: 'echo fixture: typecheck' },
    }),
  );
  writeFileSync(join(dir, '.gitignore'), 'node_modules/\n');
  mkdirSync(join(dir, 'node_modules/.bin'), { recursive: true });
  writeFileSync(
    join(dir, 'node_modules/.bin/npx'),
    `#!/bin/sh\nprintf 'fixture: npx %s\\n' "$*"\n`,
    { mode: 0o755 },
  );
  git('add', '-A');
  commit('chore: initialize fixture');
  return {
    dir,
    git,
    commit,
    run: (...args) =>
      spawnSync('npm', ['run', 'prepush', '--', ...args], {
        cwd: dir,
        env,
        encoding: 'utf8',
      }),
  };
};

describe('merge gate (continuous-integration-12)', () => {
  it('runs one run per pull-request head and never cancels a push (continuous-integration-9)', () => {
    expect(Object.keys(workflow.on).sort()).toEqual(['pull_request', 'push']);
    expect(workflow.on.push).toEqual({ branches: ['main'] });
    expect(workflow.on.pull_request).toBeNull();
    expect(workflow.concurrency).toEqual({
      group:
        'ci-${{ github.workflow }}-${{ github.event.pull_request.number || github.run_id }}',
      'cancel-in-progress': "${{ github.event_name == 'pull_request' }}",
    });
  });

  it('holds the one quality job the merge rule requires (continuous-integration-8)', () => {
    expect(Object.keys(workflow.jobs)).toEqual(['quality']);
    expect(workflow.jobs.quality.strategy).toBeUndefined();
  });

  it('refuses a tree holding a conflict marker before any other check (continuous-integration-10)', () => {
    expect(prepush).toBe('bash scripts/prepush.sh');

    const { dir, git, run } = prepushRepo();
    writeFileSync(
      join(dir, 'left.ts'),
      'const a = 1;\n<<<<<<< HEAD\nconst b = 2;\n=======\nconst b = 3;\n>>>>>>> origin/main\n',
    );
    git('add', '-A');

    const result = run();
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/conflict markers left in the tree/);
    expect(result.stderr).toMatch(/^left\.ts:2:<<<<<<< HEAD$/m);
    expect(result.stdout).not.toMatch(
      /checking commit messages|fixture:|prepush: clean/,
    );
  });

  it.each([
    ['existing branch', 'refs/remotes/origin/work', []],
    ['new branch', 'refs/remotes/origin/main', []],
    ['explicit base', 'refs/heads/destination', ['refs/heads/destination']],
  ])(
    'uses the %s and stops bad commits before lint (continuous-integration-14)',
    (_label, base, args) => {
      const { git, commit, run } = prepushRepo();
      const common = git('rev-parse', 'HEAD');
      const badLine = 'Co-authored-by: default (reviewer) <cligent@sublang.ai>';
      const badBase = commit(`chore: existing history\n\n${badLine}`);
      // Any wrong fallback/override includes the bad base commit and fails.
      git('update-ref', 'refs/remotes/origin/main', common);
      if (args.length > 0)
        git('update-ref', 'refs/remotes/origin/work', common);
      git('update-ref', base, badBase);
      commit('chore: clean outgoing message');

      const clean = run(...args);
      expect(clean.status, clean.stderr).toBe(0);
      expect(clean.stdout).toMatch(
        /fixture: npx @sublang\/spex lint[\s\S]*fixture: typecheck[\s\S]*prepush: clean/,
      );

      const badHead = commit(`chore: bad outgoing credit\n\n${badLine}`);
      const bad = run(...args);
      expect(bad.status).toBe(1);
      expect(bad.stderr.split('\n')).toContain(`${badHead}: ${badLine}`);
      expect(bad.stdout).not.toMatch(/fixture:|prepush: clean/);
    },
  );

  it.each([
    ['default base', 'refs/remotes/origin/main', []],
    ['explicit base', 'missing-destination', ['missing-destination']],
  ])(
    'refuses an unavailable %s before lint (continuous-integration-14)',
    (_label, base, args) => {
      const { git, run } = prepushRepo();
      if (args.length > 0)
        git('update-ref', 'refs/remotes/origin/main', 'HEAD');
      const result = run(...args);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain(base);
      expect(result.stdout).not.toMatch(/fixture:|prepush: clean/);
    },
  );

  it('checks the pull-request range immediately after checkout (continuous-integration-13)', () => {
    const job = workflow.jobs.quality;
    expect(job.if).toBeUndefined();
    expect(job['continue-on-error']).toBeUndefined();
    const [checkout, check] = job.steps;
    expect(checkout.uses).toBe('actions/checkout@v6');
    expect(checkout.with).toEqual({ 'fetch-depth': 0 });
    expect(check.if).toBe("github.event_name == 'pull_request'");
    expect(check['continue-on-error']).toBeUndefined();
    expect(check.env).toEqual({
      BASE_SHA: '${{ github.event.pull_request.base.sha }}',
      HEAD_SHA: '${{ github.event.pull_request.head.sha }}',
    });
    expect(check.run).toBe(
      'bash scripts/check-commit-messages.sh "$BASE_SHA" "$HEAD_SHA"',
    );
  });
});
