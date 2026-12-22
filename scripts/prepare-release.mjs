// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// release-7: refuse a release that cannot be completed before the full
// checks run, and write its notes. Reads only.
//
//   VERSION=1.2.3 node scripts/prepare-release.mjs <notes file>

import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function releaseChannel(version) {
  if (
    !/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-rc\.(?:0|[1-9]\d*))?$/.test(
      version,
    )
  )
    throw new Error(
      `release version "${version}" must be MAJOR.MINOR.PATCH or MAJOR.MINOR.PATCH-rc.N`,
    );
  return version.includes('-rc.') ? 'rc-global-cli' : 'latest';
}

export function authorizedCandidatePull(pulls, repo, sha) {
  return pulls.find(
    (pr) =>
      pr.state === 'open' &&
      pr.base?.ref === 'main' &&
      pr.base?.repo?.full_name === repo &&
      pr.head?.repo?.full_name === repo &&
      pr.head?.sha === sha,
  );
}

export function releaseNotes(changelog, version) {
  const [, unreleased, release] = changelog.split(/^## \[/m);
  if (unreleased?.trim() !== 'Unreleased]')
    throw new Error('CHANGELOG.md must start with an empty [Unreleased]');
  const heading = `${version}] - `;
  const notes = release?.slice(release.indexOf('\n')).trim();
  if (!release?.startsWith(heading) || !notes)
    throw new Error(`CHANGELOG.md has no release notes for ${version}`);
  return `${notes}\n`;
}

/** `github` and `npm` read one path or version, giving undefined when absent. */
export async function prepareRelease({
  version,
  manifest,
  changelog,
  repo,
  ref,
  sha,
  github,
  npm,
}) {
  const channel = releaseChannel(version);
  if (version !== manifest.version)
    throw new Error(
      `release version ${version} does not match package.json ${manifest.version}`,
    );
  const notes = releaseNotes(changelog, version);

  if (channel === 'latest') {
    if (ref !== 'refs/heads/main')
      throw new Error(`a stable release starts from main, not ${ref}`);
  } else {
    const pulls = await github(`commits/${sha}/pulls?per_page=100`);
    if (!authorizedCandidatePull(pulls ?? [], repo, sha))
      throw new Error(
        'a candidate must be the current head of an open same-repository pull request into main',
      );
  }

  const tag = `v${version}`;
  if (await github(`releases/tags/${tag}`))
    throw new Error(`${tag} is already released`);
  if (await github(`git/ref/tags/${tag}`)) {
    // An unfinished release may resume, on the commit it tagged only.
    const tagged = await github(`commits/refs/tags/${tag}`);
    if (tagged?.sha !== sha)
      throw new Error(`${tag} already names ${tagged?.sha}, not ${sha}`);
  } else if (await npm(version)) {
    throw new Error(`${manifest.name}@${version} is on npm without its tag`);
  }
  return { tag, channel, notes };
}

async function readJson(url, headers = {}) {
  const response = await fetch(url, { headers });
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`${url} answered HTTP ${response.status}`);
  return response.json();
}

async function main() {
  const [notesFile] = process.argv.slice(2);
  const {
    VERSION: version,
    GH_TOKEN: token,
    GITHUB_API_URL: api = 'https://api.github.com',
    GITHUB_REPOSITORY: repo,
    GITHUB_REF: ref,
    GITHUB_SHA: sha,
    GITHUB_OUTPUT: output,
  } = process.env;
  if (!notesFile || !version || !token || !repo || !ref || !sha)
    throw new Error(
      'needs a notes file, VERSION, GH_TOKEN and the GitHub Actions environment',
    );
  const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
  const { tag, channel, notes } = await prepareRelease({
    version,
    manifest,
    changelog: readFileSync('CHANGELOG.md', 'utf8'),
    repo,
    ref,
    sha,
    github: (path) =>
      readJson(`${api}/repos/${repo}/${path}`, {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
      }),
    npm: (candidate) =>
      readJson(
        `https://registry.npmjs.org/${encodeURIComponent(manifest.name)}/${candidate}`,
      ),
  });
  writeFileSync(notesFile, notes);
  if (output) appendFileSync(output, `tag=${tag}\nchannel=${channel}\n`);
  console.log(`${tag} at ${sha} may be released to npm as ${channel}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  main().catch((error) => {
    console.error(`::error::${error.message}`);
    process.exitCode = 1;
  });
