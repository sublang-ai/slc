// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

import { parse } from 'yaml';

import {
  authorizedCandidatePull,
  prepareRelease,
  releaseChannel,
  releaseNotes,
} from './prepare-release.mjs';

const repoRoot = new URL('../', import.meta.url);
const readProjectFile = (path) => readFile(new URL(path, repoRoot), 'utf8');
const [
  workflowSource,
  fullChecksSource,
  manifestSource,
  changelog,
  acceptanceSource,
] = await Promise.all([
  readProjectFile('.github/workflows/release.yml'),
  readProjectFile('.github/workflows/full-checks.yml'),
  readProjectFile('package.json'),
  readProjectFile('CHANGELOG.md'),
  readProjectFile('scripts/test-acceptance.mjs'),
]);
const workflow = parse(workflowSource);
const fullChecks = parse(fullChecksSource);
const manifest = JSON.parse(manifestSource);
const jobs = Object.values(workflow.jobs);
const allSteps = jobs.flatMap((job) => job.steps ?? []);
const registryCredential =
  /(?:NODE_AUTH_TOKEN|NPM_(?:BOOTSTRAP_)?TOKEN|_authToken|npm_config_.*auth)/i;
const coreSemver =
  /^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)(?:-rc\.(?:0|[1-9][0-9]*))?$/;

// Only a dispatch naming the version starts a release (release-6).
for (const file of await readdir(new URL('.github/workflows/', repoRoot))) {
  const { on } = parse(await readProjectFile(`.github/workflows/${file}`));
  const events =
    typeof on === 'string' || Array.isArray(on) ? [on].flat() : Object.keys(on);
  if (events.includes('push'))
    assert.deepEqual(on.push, { branches: ['main'] }, `${file} runs on a tag`);
  assert.ok(!events.includes('create'), `${file} runs on a tag`);
}
assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch']);
assert.deepEqual(Object.keys(workflow.on.workflow_dispatch.inputs), [
  'version',
]);
assert.equal(workflow.on.workflow_dispatch.inputs.version.required, true);
assert.deepEqual(workflow.concurrency, {
  group: 'release',
  'cancel-in-progress': false,
});

// Preparation, then the full checks, then publication (release-7). A needed
// job that fails, is cancelled or is skipped skips the jobs after it, as long
// as no condition or tolerated failure lets one through.
const { prepare, publish } = workflow.jobs;
assert.deepEqual(Object.keys(workflow.jobs), [
  'prepare',
  'full-checks',
  'publish',
]);
assert.equal(prepare.needs, undefined);
assert.deepEqual(workflow.jobs['full-checks'], {
  needs: 'prepare',
  uses: './.github/workflows/full-checks.yml',
});
assert.deepEqual(publish.needs, ['prepare', 'full-checks']);
const fullSteps = Object.values(fullChecks.jobs).flatMap((job) => job.steps);
for (const candidate of [
  ...jobs,
  ...Object.values(fullChecks.jobs),
  ...allSteps,
  ...fullSteps,
]) {
  assert.equal(candidate.if, undefined, 'a release condition skips a failure');
  assert.equal(
    candidate['continue-on-error'],
    undefined,
    'a release failure is tolerated',
  );
  // The dispatched commit is the only source; inputs reach shells as data.
  if (candidate.uses?.startsWith('actions/checkout@'))
    assert.deepEqual(
      Object.keys(candidate.with ?? {}).filter((key) => key !== 'fetch-depth'),
      [],
      'a release checkout must use the dispatched commit',
    );
  assert.doesNotMatch(
    candidate.run ?? '',
    /\$\{\{/,
    `${candidate.name} interpolates an expression into its shell`,
  );
}

// Only publication may write or request an identity token.
const readOnly = { contents: 'read' };
assert.deepEqual(workflow.permissions, readOnly);
assert.deepEqual(fullChecks.permissions, readOnly);
for (const job of Object.values(fullChecks.jobs))
  assert.equal(job.permissions, undefined);
assert.deepEqual(prepare.permissions, {
  contents: 'read',
  'pull-requests': 'read',
});
assert.deepEqual(publish.permissions, {
  contents: 'write',
  'id-token': 'write',
});

const stepNames = (job) => job.steps.map((candidate) => candidate.name);
assert.deepEqual(stepNames(prepare), [
  'Check out repository',
  'Set up Node.js',
  'Check that the version can be released',
  'Check release source and prepared notes',
  'Upload the checked notes',
]);
assert.deepEqual(stepNames(publish), [
  'Set up Node.js',
  'Upgrade npm for trusted publishing',
  'Download the checked package',
  'Download the checked notes',
  'Verify the checked package',
  'Create the release tag',
  'Publish to npm with trusted OIDC',
  'Create GitHub release',
]);
const step = (name, steps = allSteps) => {
  const match = steps.find((candidate) => candidate.name === name);
  assert.ok(match, `release workflow is missing the ${name} step`);
  return match;
};

// The repository version and changelog are one current SemVer release unit
// (release-1, release-3, release-4, release-5).
assert.match(manifest.version, coreSemver);
if (!manifest.version.includes('-rc.')) {
  const demo = JSON.parse(await readProjectFile('demo/package.json'));
  assert.equal(
    demo.dependencies['@sublang/playbook'],
    manifest.peerDependencies['@sublang/playbook'],
    'demo/package.json must match the required Playbook peer range',
  );
  assert.equal(
    demo.dependencies['@sublang/slc'],
    `^${manifest.version}`,
    'demo/package.json must require the current SLC release',
  );
}
assert.match(
  changelog,
  /\[Keep a Changelog\]\(https:\/\/keepachangelog\.com\/en\/1\.1\.0\/\)/,
);
assert.match(
  changelog,
  /\[Semantic Versioning\]\(https:\/\/semver\.org\/spec\/v2\.0\.0\.html\)/,
);

const changelogSections = [
  ...changelog.matchAll(
    /^## \[(Unreleased|(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)(?:-rc\.(?:0|[1-9][0-9]*))?)\](?: - (\d{4}-\d{2}-\d{2}))?$/gm,
  ),
];
assert.ok(changelogSections.length >= 2, 'changelog has no released version');
assert.equal(changelogSections[0][1], 'Unreleased');
assert.equal(changelogSections[0][2], undefined);
assert.equal(changelogSections[1][1], manifest.version);
assert.match(changelogSections[1][2] ?? '', /^\d{4}-\d{2}-\d{2}$/);

const sectionBody = (index) => {
  const section = changelogSections[index];
  const next = changelogSections[index + 1];
  return changelog.slice(
    section.index + section[0].length,
    next?.index ?? changelog.length,
  );
};
const changelogGroups = [
  'Added',
  'Changed',
  'Deprecated',
  'Removed',
  'Fixed',
  'Security',
];
for (let index = 0; index < changelogSections.length; index += 1) {
  const body = sectionBody(index);
  const groups = [...body.matchAll(/^### (.+)$/gm)].map((match) => match[1]);
  assert.ok(
    groups.length > 0 || (index === 0 && body.trim() === ''),
    `${changelogSections[index][1]} has no change groups`,
  );
  let priorGroup = -1;
  for (const group of groups) {
    const groupIndex = changelogGroups.indexOf(group);
    assert.notEqual(groupIndex, -1, `unsupported changelog group ${group}`);
    assert.ok(
      groupIndex > priorGroup,
      `${changelogSections[index][1]} changelog groups are out of order`,
    );
    priorGroup = groupIndex;
  }
}

const comparisonLinks = new Map(
  [...changelog.matchAll(/^\[([^\]]+)\]: (\S+)$/gm)].map((match) => [
    match[1],
    match[2],
  ]),
);
const repositoryUrl = 'https://github.com/sublang-ai/slc';
assert.equal(
  comparisonLinks.get('Unreleased'),
  `${repositoryUrl}/compare/v${manifest.version}...HEAD`,
);
for (let index = 1; index < changelogSections.length; index += 1) {
  const version = changelogSections[index][1];
  const priorVersion = changelogSections[index + 1]?.[1];
  assert.equal(
    comparisonLinks.get(version),
    priorVersion === undefined
      ? `${repositoryUrl}/releases/tag/v${version}`
      : `${repositoryUrl}/compare/v${priorVersion}...v${version}`,
  );
}

// Preparation refuses what cannot be released (release-7, release-30).
const preparation = step('Check that the version can be released');
assert.equal(
  preparation.run,
  'node scripts/prepare-release.mjs release-notes.md',
);
assert.deepEqual(preparation.env, {
  GH_TOKEN: '${{ github.token }}',
  VERSION: '${{ inputs.version }}',
});
assert.deepEqual(prepare.outputs, {
  tag: `\${{ steps.${preparation.id}.outputs.tag }}`,
  channel: `\${{ steps.${preparation.id}.outputs.channel }}`,
});
assert.deepEqual(publish.env, { TAG: '${{ needs.prepare.outputs.tag }}' });
assert.equal(releaseChannel('1.2.3'), 'latest');
assert.equal(releaseChannel('1.2.3-rc.1'), 'rc-global-cli');
for (const version of ['v1.2.3', '01.2.3', '1.2.3-beta.1', '1.2.3-rc.01'])
  assert.throws(() => releaseChannel(version));

const notesFor = (version, unreleased = '') =>
  `# Changelog\n\n## [Unreleased]\n${unreleased}\n## [${version}] - 2026-01-02\n\n### Fixed\n\n- One.\n\n## [1.0.0] - 2026-01-01\n\n### Added\n\n- Old.\n`;
assert.equal(releaseNotes(notesFor('1.2.3'), '1.2.3'), '### Fixed\n\n- One.\n');
for (const [source, version] of [
  [notesFor('1.2.3', '\n### Added\n\n- Later.\n'), '1.2.3'],
  [notesFor('1.2.3-rc.1'), '1.2.3'],
  [notesFor('1.2.3').replace(/### Fixed[\s\S]*?One\.\n/, ''), '1.2.3'],
])
  assert.throws(() => releaseNotes(source, version));

const repo = 'sublang-ai/slc';
const sha = 'release-head';
const pr = {
  state: 'open',
  base: { ref: 'main', repo: { full_name: repo } },
  head: { ref: 'candidate', sha, repo: { full_name: repo } },
};
assert.equal(authorizedCandidatePull([pr], repo, sha), pr);
for (const other of [
  { ...pr, state: 'closed' },
  { ...pr, base: { ...pr.base, ref: 'next' } },
  { ...pr, head: { ...pr.head, sha: 'moved' } },
  { ...pr, head: { ...pr.head, repo: { full_name: 'fork/slc' } } },
])
  assert.equal(authorizedCandidatePull([other], repo, sha), undefined);

const attempt = ({
  version = '1.2.3',
  ref = 'refs/heads/main',
  pulls = [],
  released,
  tagged,
  published,
  ...rest
} = {}) =>
  prepareRelease({
    version,
    manifest: { name: '@sublang/slc', version },
    changelog: notesFor(version),
    repo,
    ref,
    sha,
    github: async (path) =>
      ({
        [`commits/${sha}/pulls?per_page=100`]: pulls,
        [`releases/tags/v${version}`]: released,
        [`git/ref/tags/v${version}`]: tagged && {},
        [`commits/refs/tags/v${version}`]: tagged && { sha: tagged },
      })[path],
    npm: async () => published,
    ...rest,
  });
const candidate = { version: '1.2.3-rc.1', ref: 'refs/heads/candidate' };
assert.deepEqual(await attempt(), {
  tag: 'v1.2.3',
  channel: 'latest',
  notes: '### Fixed\n\n- One.\n',
});
await attempt({ tagged: sha });
await attempt({ tagged: sha, published: {} });
assert.equal(
  (await attempt({ ...candidate, pulls: [pr] })).channel,
  'rc-global-cli',
);
for (const [refused, reason] of [
  [{ manifest: { version: '1.2.4' } }, /does not match package\.json/],
  [{ ref: 'refs/heads/other' }, /starts from main/],
  [{ ref: 'refs/tags/v1.2.3' }, /starts from main/],
  [candidate, /current head of an open/],
  [{ tagged: 'another-commit' }, /already names another-commit/],
  [{ tagged: sha, published: {}, released: {} }, /already released/],
  [{ published: {} }, /on npm without its tag/],
])
  await assert.rejects(attempt(refused), reason);

const policy = step('Check release source and prepared notes');
assert.deepEqual(policy.env, { GH_TOKEN: '${{ github.token }}' });
assert.equal(
  policy.run,
  'node scripts/artifact-policy.mjs release-file "$GITHUB_SHA" release-notes.md',
);

// The published bytes are the package the full checks verified (release-7).
const checkedPackage = '${{ runner.temp }}/slc.tgz';
assert.deepEqual(step('Run the full checks', fullSteps).env, {
  CHECKED_PACKAGE: checkedPackage,
});
const digest = step('Record the checked package', fullSteps);
assert.equal(digest.env.CHECKED_PACKAGE, checkedPackage);
assert.match(digest.run, /sha256sum < "\$CHECKED_PACKAGE"/);
assert.deepEqual(step('Upload the checked package', fullSteps).with, {
  name: 'package',
  path: checkedPackage,
  'if-no-files-found': 'error',
});
assert.equal(
  fullChecks.on.workflow_call.outputs.sha256.value,
  '${{ jobs.full-checks.outputs.sha256 }}',
);
assert.equal(
  fullChecks.jobs['full-checks'].outputs.sha256,
  `\${{ steps.${digest.id}.outputs.sha256 }}`,
);
assert.equal(step('Download the checked package').with.name, 'package');
assert.equal(
  step('Upload the checked notes').with.name,
  step('Download the checked notes').with.name,
);
const verified = step('Verify the checked package');
assert.equal(verified.env.SHA256, '${{ needs.full-checks.outputs.sha256 }}');
assert.equal(
  verified.run,
  'echo "$SHA256  slc.tgz" | shasum -a 256 --check --strict',
);
for (const candidateStep of publish.steps)
  assert.doesNotMatch(
    candidateStep.run ?? '',
    /npm (?:ci|pack|run|test)\b|git |--force|PATCH|DELETE/,
    `${candidateStep.name} rebuilds the package or moves a tag`,
  );

// Manual and workflow publication share one complete credential-free gate, while
// a compiler-changing release can invoke the separate live acceptance entry
// (release-12, release-13, release-19).
assert.equal(manifest.scripts.prepublishOnly, 'npm run release:check');
const releaseChecks = manifest.scripts['release:check'].split(' && ');
const requiredReleaseChecks = [
  'npm run verify:ci',
  'npm run format:check',
  'npm run lint',
  'npm run build',
  'npm test',
  'npm run verify:definitions',
  'npm run verify:release',
  'npm run verify:artifacts',
  'npm run verify:compiler-playbooks',
  'npm run verify:pins',
  'npm run test:package',
];
let priorReleaseCheck = -1;
for (const required of requiredReleaseChecks) {
  const index = releaseChecks.indexOf(required, priorReleaseCheck + 1);
  assert.ok(
    index > priorReleaseCheck,
    `${required} is missing or out of order`,
  );
  priorReleaseCheck = index;
}
assert.equal(
  manifest.scripts['test:acceptance'],
  'node scripts/test-acceptance.mjs',
);
assert.doesNotMatch(manifest.scripts['release:check'], /test:acceptance/);
assert.match(acceptanceSource, /npm run test:acceptance/);

// release-17: the gate isolates every home the installed Playbook host
// resolves inside its own scratch tree — the shared configuration root, the
// session state home, and the superseded configuration path the host still
// relocates a configuration from — writes its configuration under that
// configuration root, and hands those homes to the host invocation. A gate
// that isolated only one of them relocated its scratch config into the
// maintainer's home.
for (const variable of ['SPEX_HOME', 'XDG_STATE_HOME', 'XDG_CONFIG_HOME']) {
  assert.match(
    acceptanceSource,
    new RegExp(`${variable}: join\\(scratch, '[^']+'\\)`),
    `the acceptance gate does not root ${variable} in its scratch tree`,
  );
}
assert.match(
  acceptanceSource,
  /join\(\s*hostHomes\.SPEX_HOME,\s*'config',\s*'playbook\.config\.yaml',?\s*\)/,
  'the acceptance gate does not write its config under the scratch Spex root',
);
assert.match(
  acceptanceSource,
  /env: \{ \.\.\.process\.env, \.\.\.hostHomes \}/,
  'the acceptance gate does not pass the isolated homes to the host',
);

assert.deepEqual(manifest.scripts.build.split(' && ').slice(0, 2), [
  'rm -rf dist',
  'node node_modules/@typescript/native/bin/tsc --project tsconfig.json',
]);

// Publication is trusted OIDC only (release-8), and no static registry
// credential exists anywhere in the workflow.
assert.doesNotMatch(JSON.stringify(workflow.env ?? {}), registryCredential);
const trusted = step('Publish to npm with trusted OIDC');
assert.match(
  trusted.run,
  /npm publish \.\/slc\.tgz --ignore-scripts --provenance --access public --tag "\$CHANNEL"/,
);
assert.deepEqual(trusted.env, {
  CHANNEL: '${{ needs.prepare.outputs.channel }}',
});

const githubRelease = step('Create GitHub release');
assert.match(
  githubRelease.run,
  /if gh release view[\s\S]+?then[\s\S]+?else\s+gh release create "\$TAG" --verify-tag/,
);
assert.match(githubRelease.run, /--notes-file release-notes\.md/);

const githubCreateSteps = allSteps.flatMap((candidate) =>
  [...(candidate.run ?? '').matchAll(/(?:^|\n)\s*gh release create\b/g)].map(
    () => candidate.name,
  ),
);
assert.deepEqual(
  githubCreateSteps,
  ['Create GitHub release'],
  'only the guarded GitHub release step may create a release',
);

const serialized = JSON.stringify([workflow, fullChecks]);
assert.equal(
  serialized.match(/\$\{\{\s*secrets\./g),
  null,
  'the release workflow must reference no Actions secrets',
);

const publishSteps = allSteps.flatMap((candidate) =>
  [...(candidate.run ?? '').matchAll(/(?:^|\n)\s*npm publish\b/g)].map(
    () => candidate.name,
  ),
);
assert.deepEqual(
  publishSteps,
  ['Publish to npm with trusted OIDC'],
  'only the trusted step may publish',
);

for (const job of jobs) {
  assert.doesNotMatch(JSON.stringify(job.env ?? {}), registryCredential);
}

for (const candidate of allSteps) {
  assert.doesNotMatch(
    JSON.stringify(candidate),
    registryCredential,
    `${candidate.name} must not receive static registry credentials`,
  );
}

console.log('release repository contract preserves trusted-only publication');
