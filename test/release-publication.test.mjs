// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// release-35: run the publishing job's own shell steps over a temporary
// repository, with substitute GitHub and npm commands.

import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const { publish } = parse(
  readFileSync(
    new URL('../.github/workflows/release.yml', import.meta.url),
    'utf8',
  ),
).jobs;
const first = publish.steps.findIndex(
  ({ name }) => name === 'Verify the checked package',
);
const steps = publish.steps.slice(first);

// Each command logs its effect. A ref is created only if absent, as GitHub does.
const gh = `#!/usr/bin/env bash
set -eu
args="$*"
case "$args" in
  "api --silent repos/$GITHUB_REPOSITORY/git/refs -f ref=refs/tags/$TAG -f sha=$GITHUB_SHA")
    git update-ref "refs/tags/$TAG" "$GITHUB_SHA" "" 2>/dev/null
    echo tag >> effects ;;
  "api repos/$GITHUB_REPOSITORY/commits/refs/tags/$TAG --jq .sha")
    git rev-parse --verify "refs/tags/$TAG^{commit}" ;;
  "release view $TAG") test -e github-release ;;
  "release create $TAG --verify-tag "*)
    git rev-parse --verify --quiet "refs/tags/$TAG" > /dev/null
    echo "$args" > github-release
    echo release >> effects ;;
  *) echo "unexpected gh $args" >&2; exit 9 ;;
esac
`;
const npm = `#!/usr/bin/env bash
set -eu
case "$*" in
  "view @sublang/slc@\${TAG#v} dist.integrity")
    if [ -e npm-down ]; then echo 'npm error code E503' >&2; exit 1; fi
    if [ ! -e registry ]; then echo 'npm error code E404' >&2; exit 1; fi
    cat registry ;;
  "publish ./slc.tgz --ignore-scripts --provenance --access public --tag $CHANNEL")
    if [ -e npm-refuses ]; then exit 1; fi
    echo "sha512-$(openssl dgst -sha512 -binary slc.tgz | openssl base64 -A)" > registry
    echo "publish $CHANNEL" >> effects ;;
  *) echo "unexpected npm $*" >&2; exit 9 ;;
esac
`;

const dirs = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true });
});

const release = ({ tag = 'v1.2.3', channel = 'latest' } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'slc-release-'));
  dirs.push(dir);
  const path = (name) => join(dir, name);
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Release Test',
        '-c',
        'user.email=release@example.test',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { cwd: dir, encoding: 'utf8' },
    ).trim();
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'chore: checked');
  const sha = git('rev-parse', 'HEAD');
  git('commit', '-q', '--allow-empty', '-m', 'chore: another');
  const another = git('rev-parse', 'HEAD');

  mkdirSync(path('bin'));
  writeFileSync(path('bin/gh'), gh, { mode: 0o755 });
  writeFileSync(path('bin/npm'), npm, { mode: 0o755 });
  writeFileSync(path('release-notes.md'), '- Notes.\n');
  writeFileSync(path('slc.tgz'), 'checked package');
  const sha256 = createHash('sha256').update('checked package').digest('hex');

  /** Run the steps in order, naming the one that failed. */
  const run = ({ digest = sha256 } = {}) => {
    const values = {
      '${{ github.token }}': 'token',
      '${{ github.repository }}': 'sublang-ai/slc',
      '${{ needs.prepare.outputs.channel }}': channel,
      '${{ needs.full-checks.outputs.sha256 }}': digest,
    };
    for (const step of steps) {
      const env = Object.fromEntries(
        Object.entries(step.env ?? {}).map(([name, value]) => {
          expect(values).toHaveProperty([value]);
          return [name, values[value]];
        }),
      );
      const result = spawnSync('bash', ['-e', '-c', step.run], {
        cwd: dir,
        encoding: 'utf8',
        env: {
          PATH: `${path('bin')}:${process.env.PATH}`,
          GITHUB_REPOSITORY: 'sublang-ai/slc',
          GITHUB_SHA: sha,
          TAG: tag,
          ...env,
        },
      });
      if (result.status !== 0) return step.name;
    }
    return undefined;
  };
  return {
    another,
    git,
    path,
    run,
    sha,
    effects: () =>
      existsSync(path('effects'))
        ? readFileSync(path('effects'), 'utf8').trim().split('\n')
        : [],
  };
};

describe('release publication (release-35)', () => {
  it.each([
    ['v1.2.3', 'latest', false],
    ['v1.2.3-rc.1', 'rc-global-cli', true],
  ])(
    'tags, publishes and releases %s once (release-7)',
    (tag, channel, prerelease) => {
      const { run, git, sha, path, effects } = release({ tag, channel });
      expect(run()).toBeUndefined();
      const once = ['tag', `publish ${channel}`, 'release'];
      expect(effects()).toEqual(once);
      expect(git('rev-parse', tag)).toBe(sha);
      expect(
        readFileSync(path('github-release'), 'utf8').includes('--prerelease'),
      ).toBe(prerelease);

      expect(run()).toBeUndefined();
      expect(effects()).toEqual(once);
    },
  );

  it.each([
    ['another package', (dir) => writeFileSync(dir('slc.tgz'), 'rebuilt')],
    ['no recorded digest', () => {}, { digest: '' }],
  ])('refuses %s before tagging (release-7)', (_label, change, options) => {
    const { run, path, effects } = release();
    change(path);
    expect(run(options)).toBe('Verify the checked package');
    expect(effects()).toEqual([]);
  });

  it('refuses a tag at another commit without moving it (release-7)', () => {
    const { run, git, another, effects } = release();
    git('tag', 'v1.2.3', another);
    expect(run()).toBe('Create the release tag');
    expect(git('rev-parse', 'v1.2.3')).toBe(another);
    expect(effects()).toEqual([]);
  });

  it('finishes a partial release when run again (release-7)', () => {
    const { run, path, effects } = release();
    writeFileSync(path('npm-refuses'), '');
    expect(run()).toBe('Publish to npm with trusted OIDC');
    expect(effects()).toEqual(['tag']);
    rmSync(path('npm-refuses'));
    expect(run()).toBeUndefined();
    expect(effects()).toEqual(['tag', 'publish latest', 'release']);
  });

  it.each([
    ['other bytes', 'registry', 'sha512-other\n'],
    ['an unreadable registry', 'npm-down', ''],
  ])('stops on %s at npm (release-7)', (_label, file, content) => {
    const { run, path, effects } = release();
    appendFileSync(path(file), content);
    expect(run()).toBe('Publish to npm with trusted OIDC');
    expect(effects()).toEqual(['tag']);
  });
});
