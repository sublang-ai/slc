// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import assert from 'node:assert/strict';
import { existsSync, realpathSync } from 'node:fs';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { codeCases, runCodeScenario } from './code.mjs';
import { identities } from './common.mjs';

const REVIEW_REPORT =
  'Complete review report.\nKeep "quotes", <evaluated-revision>, $& and 中文 literally.';
const CODE_SOURCE_HASHES = {
  legacy: '5ca9941b175aeded93a67c4d3e31fecc4e0730d0d78980ca65c31a5bf7124520',
  assessment:
    '9fc0c5ec6f80827235e1be7cd4bce18a553cdd951a0ca904c45207ffa8cb9f8a',
};

// Review fixture only. These names are read from the maintained artifact;
// they are deliberately not defaults for a freshly generated artifact.
export const maintainedCodeProfile = {
  role: 'coder',
  reviewTiming: 'intent',
  multipleCommitDisposition: 'one-descendant-commit',
  assessmentVariants(scenario) {
    const modes =
      {
        'code-direct': ['ready-with-findings', 'blocked'],
        'code-review-unsettled': [
          'missing-report',
          'blank-report',
          'invalid-oid',
          'extra-field',
        ],
      }[scenario.id] ?? [];
    return modes.map((review) => ({
      ...scenario,
      id: `${scenario.id}--${review}`,
      review,
      expected: review === 'blocked' ? 'review-blocked' : scenario.expected,
    }));
  },
  instructionBlocks(blocks, later, assessment) {
    assert.equal(blocks.length, assessment ? 5 : 3);
    return assessment
      ? [
          ...(later ? [] : [blocks[0]]),
          blocks[1],
          ...(later ? [blocks[2]] : []),
          blocks[3],
        ]
      : [blocks[later ? 1 : 0], blocks[2]];
  },
  reviewInstructions(blocks, assessment) {
    return assessment ? [blocks[4]] : [];
  },
  reviewScope(commits, assessment) {
    return assessment
      ? `all requested work, including ${commits.join(', ')} and the resulting repository state.`
      : `every commit of this coding intent, namely ${commits.join(', ')}, and its resulting repository state.`;
  },
  questionRepositoryDisposition: 'deferred',
  select(semantic, { ir, task }) {
    if (semantic === 'question') return { guard: 'needsBossReply' };
    if (semantic === 'direct') return { guard: 'directCommit' };
    if (semantic === 'new-ir') return { guard: 'irCommit', irNumber: ir };
    return {
      guard: semantic === 'more' ? 'moreTasks' : 'finalTask',
      irNumber: ir,
      irTask: task,
    };
  },
  resultText(semantic, { ir, task, commitCount = 1 }) {
    const meaning = {
      direct: `Implemented and tested the complete direct request, updated its specs, and made ${commitCount === 1 ? 'one new commit' : 'two new commits'}.`,
      'new-ir': `Created IR-${ir}, split it into two one-commit tasks, and committed only the IR. No implementation task was performed.`,
      more: `Implemented exactly ${task} of IR-${ir}, tested it, updated progress, and committed it. One task remains.`,
      final: `Implemented exactly ${task}, the final unfinished task of IR-${ir}; checked all acceptance criteria, updated progress, tested and committed it.`,
    };
    return `${meaning[semantic]}\nLiteral report: "quoted" <latest-commit> $& 中文.\nAll existing commits were preserved.`;
  },
  reviewResult(mode, { head, ownCommit, childSessionId, assessment = false }) {
    const result = {
      status: 'ok',
      playbookId: 'review',
      childSessionId,
      terminal: { stateId: 'fixture-review-terminal', kind: 'success' },
      output: assessment
        ? {
            verdict: ['ready-with-findings', 'blocked'].includes(mode)
              ? mode
              : 'clean',
            evaluatedRevision: head,
            reviewerOutput: REVIEW_REPORT,
          }
        : { evaluatedRevision: head, noUnsettledFindings: true },
    };
    if (mode === 'missing-revision') delete result.output.evaluatedRevision;
    if (mode === 'ill-typed-revision') result.output.evaluatedRevision = 7;
    if (mode === 'unsettled') {
      if (assessment) result.output.verdict = 'unknown';
      else result.output.noUnsettledFindings = false;
    }
    if (mode === 'missing-report') delete result.output.reviewerOutput;
    if (mode === 'blank-report') result.output.reviewerOutput = '  \n';
    if (mode === 'invalid-oid')
      result.output.evaluatedRevision = 'not-a-git-oid';
    if (mode === 'extra-field') result.output.invented = true;
    if (mode === 'foreign-shape')
      result.output = { approvedCommit: ownCommit, noUnsettledFindings: true };
    if (mode === 'failure') {
      result.terminal.kind = 'failure';
      if (!assessment)
        result.output = {
          noUnsettledFindings: false,
          reviewerOutput: REVIEW_REPORT,
        };
    }
    if (mode === 'aborted')
      return {
        status: 'aborted',
        playbookId: 'review',
        childSessionId,
        error: { name: 'FixtureAbort', message: 'Review authored abort.' },
      };
    return result;
  },
  decodeSuccess(result) {
    return {
      lastOwnedCommit: result.output.lastCodeCommit,
      evaluatedRevision: result.output.finalEvaluatedRevision,
      allReviewsPassed: result.output.allReviewsPassed,
    };
  },
  assertFailure(result, ownCommit) {
    assert.equal(result.output.lastCodeCommit, ownCommit);
  },
};

export async function maintainedConfig(root, workflow, output) {
  const contractPath = join(root, 'slc/workflow-contracts.json');
  const contract = JSON.parse(await readFile(contractPath, 'utf8'));
  const assessment = Object.hasOwn(
    contract.workflows.review.output.properties ?? {},
    'verdict',
  );
  const registryPath = join(
    root,
    'reference/sdlc',
    `${workflow}.playbook`,
    `${workflow}.registry.js`,
  );
  const sourcePath = join(root, 'reference/sdlc', `${workflow}.md`);
  const hostPath = join(
    root,
    'reference/sdlc/code.playbook/host-capabilities.js',
  );
  const enginePath = join(root, 'src/xstate-runtime.js');
  const registry = (await import(pathToFileURL(registryPath))).default;
  const { createWorktreeHostCapabilities: createHost } = await import(
    pathToFileURL(hostPath)
  );
  const { assertPlaybookRuntimeSnapshot: assertSnapshot } = await import(
    pathToFileURL(enginePath)
  );
  return {
    registry,
    assessment,
    expectedCodeSourceHash:
      CODE_SOURCE_HASHES[assessment ? 'assessment' : 'legacy'],
    createHost,
    assertSnapshot,
    profile: maintainedCodeProfile,
    construct: (entry, host, { runResults }) =>
      entry.createRuntime({ runResults }, host),
    source: await readFile(sourcePath, 'utf8'),
    output,
    protectedPaths: [
      sourcePath,
      registryPath,
      contractPath,
      ...['fsm', 'playbook'].flatMap((name) =>
        ['js', 'ts'].map((ext) =>
          join(
            root,
            'reference/sdlc',
            `${workflow}.playbook`,
            `${workflow}.${name}.${ext}`,
          ),
        ),
      ),
      hostPath,
      enginePath,
      join(root, 'src/xstate-playbook-runtime.js'),
      join(root, 'reference/sdlc/code.playbook/bin/repository-effects.js'),
      join(root, 'package.json'),
    ],
  };
}

if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const root = resolve(process.argv[2]);
  const output = resolve(process.argv[3]);
  const only = process.argv[4];
  const cases = codeCases.filter(
    (row) => only === undefined || row.id.includes(only),
  );
  assert(cases.length > 0, 'case filter matched no CODE cases');
  await mkdir(output, { recursive: true });
  const config = await maintainedConfig(root, 'code', output);
  const expectedSource = config.expectedCodeSourceHash;
  assert.equal(
    (await identities([config.protectedPaths[0]]))[0].sha256,
    expectedSource,
    'fixture source stays exact for the selected CODE contract',
  );
  const results = [];
  for (const scenario of cases) {
    const result = await runCodeScenario(config, scenario);
    results.push(result);
    console.log(
      JSON.stringify({
        id: result.id,
        status: result.status,
        error: result.error,
        elapsedMs: result.elapsedMs,
      }),
    );
  }
  await writeFile(
    join(output, 'summary.json'),
    JSON.stringify(
      {
        scope:
          'Maintained integration fixtures only; no future generated-artifact acceptance',
        completeCompilationAcceptance: false,
        providerCalls: 0,
        results,
      },
      null,
      2,
    ) + '\n',
  );
  if (results.some((result) => result.status !== 'passed'))
    process.exitCode = 1;
}
