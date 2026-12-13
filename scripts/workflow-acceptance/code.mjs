// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  assertInstructions,
  assertRelay,
  assertRepositoryIsolation,
  bossReply,
  commit,
  git,
  governedReply,
  nestedGit,
  preserveRun,
  runWithAssessments,
  session,
  supported,
} from './common.mjs';

export const CALLER =
  'Implement the requested compatibility change.\nKeep "quotes", `ticks`, <ir-number>, $& and 中文 literally.\nDo not erase this last line.';
export const RUN_RESULTS =
  'Earlier tests: passed\nKeep <caller-input> and $& as data.';
export const QUESTION =
  'Which existing IR should continue?\nPlease supply its identity; no files have changed.';
export const ANSWER =
  'Continue IR-Ω42.\nPreserve <caller-input>, "quotes" and $& exactly.';
const IDENTITY = 'Fixture coder Ω';

export const codeCases = [
  {
    id: 'code-direct',
    steps: ['direct'],
  },
  { id: 'code-new-ir-two-tasks', steps: ['new-ir', 'more', 'final'] },
  { id: 'code-existing-ir-two-tasks', steps: ['more', 'final'], ir: 'Ω42' },
  {
    id: 'code-existing-ir-other-identity',
    steps: ['more', 'final'],
    ir: 'ZH-917',
  },
  { id: 'code-review-fix', steps: ['direct'], review: 'fix' },
  {
    id: 'code-review-missing-revision',
    steps: ['direct'],
    review: 'missing-revision',
    expected: 'authored-failure',
  },
  {
    id: 'code-review-ill-typed-revision',
    steps: ['direct'],
    review: 'ill-typed-revision',
    expected: 'authored-failure',
  },
  {
    id: 'code-review-unsettled',
    steps: ['direct'],
    review: 'unsettled',
    expected: 'authored-failure',
  },
  {
    id: 'code-review-foreign-shape',
    steps: ['direct'],
    review: 'foreign-shape',
    expected: 'authored-failure',
  },
  {
    id: 'code-review-authored-failure',
    steps: ['direct'],
    review: 'failure',
    expected: 'authored-failure',
  },
  {
    id: 'code-review-authored-abort',
    steps: ['direct'],
    review: 'aborted',
    expected: 'authored-failure',
  },
  {
    id: 'code-child-control-error',
    steps: ['direct'],
    review: 'control-error',
    expected: 'control-failure',
  },
  {
    id: 'code-ambiguous-ir-restored-session',
    steps: ['question', 'final'],
    questionMode: 'resume',
    ir: 'Ω42',
  },
  {
    id: 'code-ambiguous-ir-restored-fresh',
    steps: ['question', 'final'],
    questionMode: 'fresh',
    ir: 'Ω42',
  },
  ...[
    ['unchanged', 'unchanged'],
    ['multiple', 'multiple-commits'],
    ['residual', 'observation-ambiguous'],
    ['rewritten', 'rewritten-or-non-descendant'],
  ].map(([effect, classification]) => ({
    id: `code-effect-${effect}`,
    steps: ['direct'],
    effect,
    classification,
    expected: 'effect-rejected',
  })),
];

export function runCodeScenario(config, scenario) {
  return runWithAssessments(config, scenario, runCodeVariant);
}

async function runCodeVariant(config, scenario) {
  const {
    registry,
    createHost,
    assertSnapshot,
    construct,
    profile,
    source,
    output,
    protectedPaths,
  } = config;
  const runResults = config.runResults ?? RUN_RESULTS;
  return preserveRun(
    { id: scenario.id, paths: protectedPaths, output },
    async (diagnostics) => {
      supported(
        registry.id === 'code',
        'CODE source requires canonical code identity',
      );
      supported(
        registry.requiredRoleIds.length === 1 &&
          registry.requiredRoleIds[0] === profile.role,
        'requires one declared source Coder role',
      );
      const blocks = [...source.matchAll(/```markdown\n([\s\S]*?)\n```/g)].map(
        (match) => match[1],
      );
      if (!profile.instructionBlocks)
        supported(blocks.length === 3, 'source instruction profile changed');
      const intentReview = profile.reviewTiming === 'intent';
      const acceptedMultiple =
        scenario.classification === 'multiple-commits' &&
        profile.multipleCommitDisposition === 'one-descendant-commit';
      const expectedCorrections = Number(
        Boolean(config.assessment) &&
          scenario.expected === 'effect-rejected' &&
          ['unchanged', 'residual'].includes(scenario.effect),
      );
      const questionRepositoryDisposition = scenario.questionMode
        ? profile.questionRepositoryDisposition
        : undefined;
      if (scenario.questionMode)
        supported(
          questionRepositoryDisposition === 'deferred' ||
            questionRepositoryDisposition === 'unchanged',
          'CODE question cases require profile.questionRepositoryDisposition',
        );
      const repo = await nestedGit(output);
      const steps = [...scenario.steps];
      const ownCommits = [],
        evaluated = [],
        pendingChildren = [],
        phaseTexts = [],
        phaseCommits = [];
      let host,
        runtime,
        pendingQuestion,
        currentStep,
        currentTask,
        taskOrdinal = 0,
        playerCount = 0,
        reviewCount = 0,
        correctionCount = 0,
        promptFault,
        questionDone = false;
      const recordFault =
        (fn) =>
        async (...args) => {
          try {
            return await fn(...args);
          } catch (error) {
            if (error.name !== 'FixtureChildControlError')
              promptFault ??= error;
            throw error;
          }
        };
      const ir = scenario.ir ?? 'NEW-Ω42';
      const caller =
        scenario.steps[0] === 'more'
          ? `${CALLER}\nContinue IR-${ir} with two remaining tasks.`
          : CALLER;
      const effect = async (kind) => {
        if (kind === 'unchanged') return;
        if (kind === 'rewritten') {
          const tree = await git(repo.cwd, 'rev-parse', 'HEAD^{tree}');
          const oid = await git(
            repo.cwd,
            '-c',
            'user.name=Acceptance Fixture',
            '-c',
            'user.email=fixture@example.invalid',
            'commit-tree',
            tree,
            '-m',
            'foreign root',
          );
          await git(repo.cwd, 'reset', '--hard', '--quiet', oid);
          return;
        }
        for (let n = 0; n < (kind === 'multiple' ? 2 : 1); n++) {
          const filename = `phase-${playerCount}-${n}.txt`;
          await writeFile(
            join(repo.cwd, filename),
            `${currentStep}\n${caller}\n`,
          );
          await git(repo.cwd, 'add', filename);
          ownCommits.push(
            await commit(
              repo.cwd,
              `fixture ${currentStep} ${playerCount}.${n}`,
            ),
          );
        }
        if (kind === 'residual')
          await writeFile(join(repo.cwd, 'residual.txt'), 'uncommitted\n');
      };
      const assertEffectReceipt = () => {
        diagnostics.effectLedger = host.effectLedger.snapshot();
        const boundaries = diagnostics.effectLedger.boundaries.filter(
          (entry) => entry.roleId === profile.role,
        );
        assert.equal(
          boundaries[0]?.physicalReceipt?.classification,
          acceptedMultiple
            ? profile.multipleCommitDisposition
            : scenario.classification,
          `${scenario.id}: actual Git receipt classification`,
        );
        if (acceptedMultiple) {
          assert.equal(
            ownCommits.length,
            2,
            'two real commits in one Coder phase',
          );
          assert.deepEqual(
            boundaries[0].physicalReceipt.commits,
            ownCommits,
            'receipt names both phase commits oldest first',
          );
        }
        return boundaries;
      };
      const ports = {
        callPlayer: recordFault(async (role, prompt, _signal, options) => {
          (diagnostics.transportedPlayers ??= []).push({
            role,
            prompt,
            options,
          });
          if (steps.length === 0 && expectedCorrections === 1) {
            assert.equal(
              correctionCount,
              0,
              'one corrective exchange within the Coder call',
            );
            assert.equal(role, profile.role);
            assert.equal(options.resume, 'fixture-phase-1');
            assert.equal(reviewCount, 0);
            const observation =
              scenario.effect === 'unchanged'
                ? 'no change'
                : 'a change that could not be attributed';
            assert(
              prompt.endsWith(
                `Captain ⟶\nThe repository does not bear out your reply: the step should have left one new commit and the repository shows ${observation}.\nGo on with the step and reply with its result.`,
              ),
            );
            await assertRepositoryIsolation(repo);
            correctionCount++;
            diagnostics.callbacks.push({
              kind: 'effect-correction',
              role,
              prompt,
              options,
            });
            return {
              status: 'ok',
              finalText: phaseTexts.at(-1),
              resumeToken: 'fixture-phase-1',
            };
          }
          supported(
            steps.length > 0,
            'unexpected extra Coder phase / unsupported source splitting',
          );
          currentStep = steps.shift();
          if (currentStep === 'more' || currentStep === 'final')
            currentTask = `Task ${++taskOrdinal}`;
          playerCount++;
          assert.equal(role, profile.role);
          assert.equal(
            pendingChildren.length,
            0,
            'Coder cannot start before review callback',
          );
          assert.equal(
            reviewCount,
            intentReview ? 0 : ownCommits.length,
            'review barrier follows the selected source phase contract',
          );
          assertRelay(prompt, 'Original request', caller);
          if (runResults !== '') assertRelay(prompt, 'Run results', runResults);
          const later = ownCommits.length > 0;
          if (later) assertRelay(prompt, 'IR number', ir);
          const instructions = profile.instructionBlocks
            ? profile.instructionBlocks(blocks, later, config.assessment)
            : [blocks[later ? 1 : 0], blocks[2]];
          assertInstructions(
            prompt,
            instructions.map((block) => block.replace('<coder-llm>', IDENTITY)),
          );
          await assertRepositoryIsolation(repo);
          if (questionDone) {
            assert.equal(
              options.resume,
              scenario.questionMode === 'resume'
                ? 'fixture-coder-question'
                : false,
            );
            assert(prompt.includes(ANSWER), 'exact Boss answer');
            if (scenario.questionMode === 'resume')
              assert(
                !prompt.includes(QUESTION),
                'resumed framework does not repeat pending question',
              );
            else
              assert(
                prompt.includes(QUESTION),
                'fresh fallback includes exact pending question',
              );
            if (options.freshPrompt !== undefined) {
              assert(options.freshPrompt.includes(QUESTION));
              assert(options.freshPrompt.includes(ANSWER));
              assertRelay(options.freshPrompt, 'Original request', caller);
            }
          }
          const finalText =
            currentStep === 'question'
              ? QUESTION
              : profile.resultText(currentStep, {
                  ir,
                  task: currentTask,
                  caller,
                  commitCount: scenario.effect === 'multiple' ? 2 : 1,
                });
          diagnostics.callbacks.push({
            kind: 'player',
            role,
            prompt,
            options,
            semantic: currentStep,
            finalText,
          });
          phaseTexts.push(finalText);
          if (currentStep !== 'question') {
            await effect(scenario.effect ?? 'commit');
            phaseCommits.push(ownCommits.at(-1));
          }
          return {
            status: 'ok',
            finalText,
            ...(currentStep === 'question' && scenario.questionMode === 'fresh'
              ? {}
              : {
                  resumeToken:
                    currentStep === 'question'
                      ? 'fixture-coder-question'
                      : `fixture-phase-${playerCount}`,
                }),
          };
        }),
        callCaptain: recordFault(async () => {
          supported(
            false,
            'source-specific direct Captain adapter not configured',
          );
        }),
        callJudge: recordFault(async (prompt) => {
          let reply;
          if (prompt.startsWith('Classify the following Boss message')) {
            assert(prompt.includes(ANSWER));
            reply = bossReply(prompt, pendingQuestion);
          } else {
            const selected = profile.select(currentStep, {
              ir,
              task: currentTask,
            });
            reply = governedReply(prompt, selected).json;
          }
          diagnostics.judges.push({ prompt, reply: JSON.parse(reply) });
          return reply;
        }),
        callPlaybook: recordFault(async (request) => {
          assert.equal(request.playbookId, 'review');
          if (scenario.expected === 'effect-rejected') {
            assertEffectReceipt();
            assert(
              acceptedMultiple,
              'rejected Coder effect cannot start REVIEW',
            );
          }
          if (intentReview) {
            assert.equal(
              reviewCount,
              0,
              'one review for the entire coding intent',
            );
            assert.equal(
              steps.length,
              0,
              'review waits for the final Coder phase',
            );
            assert(['direct', 'final'].includes(currentStep));
          } else {
            assert.equal(
              ownCommits.length,
              reviewCount + 1,
              'one new own commit per review',
            );
          }
          assertRelay(request.text, 'Original intent', caller);
          assertRelay(
            request.text,
            'Review scope',
            profile.reviewScope
              ? profile.reviewScope(phaseCommits, config.assessment)
              : `the commit ${ownCommits.at(-1)} from this coding phase and its resulting repository state.`,
          );
          assertRelay(request.text, 'Coder output', phaseTexts.at(-1));
          if (intentReview) {
            if (currentStep === 'final')
              assertRelay(request.text, 'IR number', ir);
            assertInstructions(
              request.text,
              profile.reviewInstructions(blocks, config.assessment),
            );
          } else if (currentStep === 'more' || currentStep === 'final')
            assertRelay(request.text, 'Current IR task', currentTask);
          reviewCount++;
          assert(
            !diagnostics.callbacks.some(
              (call) =>
                call.kind === 'child' && call.request.callId === request.callId,
            ),
            'fresh nested invocation identity',
          );
          const childSessionId = `fixture-review-${reviewCount}`;
          diagnostics.callbacks.push({
            kind: 'child',
            request,
            childSessionId,
          });
          if (scenario.review === 'control-error') {
            const error = new Error('fixture nested REVIEW transport failed');
            error.name = 'FixtureChildControlError';
            throw error;
          }
          pendingChildren.push({ request, childSessionId });
          return { state: 'suspended', childSessionId };
        }),
        emitStatus: async (message, data) => {
          (diagnostics.statuses ??= []).push({ message, data });
        },
        emitTelemetry: async (event) => {
          (diagnostics.telemetry ??= []).push(event);
        },
      };
      const runtimeSession = session(registry, ports, IDENTITY);
      const makeRuntime = async (effectLedger) => {
        host = await createHost({
          cwd: repo.cwd,
          playbookId: registry.id,
          requiredRoleIds: registry.requiredRoleIds,
          concurrentRoleSets: registry.concurrentRoleSets,
          ...(effectLedger ? { effectLedger } : {}),
        });
        runtime = construct(registry, host, { cwd: repo.cwd, runResults });
      };
      try {
        await makeRuntime();
        await runtime.init(runtimeSession);
        let result;
        try {
          result = await runtime.handleBossInput({
            text: caller,
            signal: AbortSignal.timeout(15000),
          });
        } catch (error) {
          if (
            scenario.expected !== 'control-failure' ||
            error.name !== 'FixtureChildControlError'
          )
            throw error;
          diagnostics.controlError = {
            name: error.name,
            message: error.message,
          };
          result = { outcome: 'caught-control-error' };
        }
        if (promptFault) throw promptFault;
        diagnostics.results.push(result);
        if (scenario.questionMode) {
          assert.equal(result.outcome, 'quiescent');
          assert.equal(ownCommits.length, 0);
          assert.equal(reviewCount, 0);
          assert.equal(await git(repo.cwd, 'rev-parse', 'HEAD'), repo.base);
          assert.equal(await git(repo.cwd, 'status', '--porcelain'), '');
          supported(
            typeof runtime.exportSnapshot === 'function' &&
              typeof runtime.restore === 'function',
            'requires public durable snapshot/restore',
          );
          const checkpoint = join(output, `${scenario.id}.checkpoint.json`);
          await writeFile(checkpoint, JSON.stringify(runtime.exportSnapshot()));
          const snapshot = assertSnapshot(
            JSON.parse(await readFile(checkpoint, 'utf8')),
            registry.id,
          );
          assert.equal(snapshot.pendingBossQuestions.length, 1);
          pendingQuestion = snapshot.pendingBossQuestions[0];
          assert.equal(pendingQuestion.question, QUESTION);
          assert.deepEqual(pendingQuestion.asker, {
            kind: 'role',
            roleId: profile.role,
          });
          if (questionRepositoryDisposition === 'deferred') {
            const operation = snapshot.effectLedger.logicalOperations.at(-1);
            assert(operation, 'CODE ambiguous IR uses deferred chain');
            assert.equal(operation.pendingQuestion.question, QUESTION);
          } else {
            assert.equal(
              snapshot.effectLedger.logicalOperations.length,
              0,
              'unchanged CODE question does not create a deferred chain',
            );
          }
          if (scenario.questionMode === 'resume')
            assert.equal(
              snapshot.roleResumeTokens[profile.role],
              'fixture-coder-question',
            );
          await runtime.dispose();
          questionDone = true;
          await makeRuntime(snapshot.effectLedger);
          await runtime.restore(runtimeSession, snapshot);
          result = await runtime.handleBossInput({
            text: ANSWER,
            signal: AbortSignal.timeout(15000),
          });
          if (promptFault) throw promptFault;
          diagnostics.results.push(result);
        }
        while (result.outcome === 'suspended') {
          assert.equal(pendingChildren.length, 1);
          const pending = pendingChildren.shift();
          assert.equal(result.pendingCall.callId, pending.request.callId);
          assert.equal(
            result.pendingCall.childSessionId,
            pending.childSessionId,
          );
          assert.equal(result.pendingCall.playbookId, 'review');
          if (scenario.review === 'fix') {
            await writeFile(
              join(repo.cwd, 'review-fix.txt'),
              'review owned fix\n',
            );
            await git(repo.cwd, 'add', 'review-fix.txt');
            await commit(repo.cwd, 'fixture review-owned fix');
          }
          const head = await git(repo.cwd, 'rev-parse', 'HEAD');
          evaluated.push(head);
          const child = profile.reviewResult(scenario.review ?? 'pass', {
            head,
            assessment: Boolean(config.assessment),
            ownCommit: ownCommits.at(-1),
            childSessionId: pending.childSessionId,
          });
          diagnostics.assessment = {
            applicable: Boolean(config.assessment),
            mode: scenario.review ?? 'clean',
            childOutput: child.output,
          };
          diagnostics.callbacks.push({
            kind: 'child-result',
            callId: pending.request.callId,
            result: child,
          });
          try {
            result = await runtime.resumePlaybookCall({
              callId: pending.request.callId,
              result: child,
              signal: AbortSignal.timeout(15000),
            });
          } catch (error) {
            if (scenario.expected !== 'control-failure') throw error;
            diagnostics.controlError = {
              name: error.name,
              message: error.message,
            };
            result = { outcome: 'caught-control-error' };
          }
          if (promptFault) throw promptFault;
          diagnostics.results.push(result);
        }
        if (scenario.expected === 'effect-rejected') assertEffectReceipt();
        const expected = acceptedMultiple
          ? 'success'
          : (scenario.expected ?? 'success');
        if (expected === 'success') {
          assert.equal(steps.length, 0);
          assert.equal(result.outcome, 'terminal');
          assert.equal(result.terminal?.kind, 'success');
          const decoded = profile.decodeSuccess(result);
          assert.equal(decoded.lastOwnedCommit, ownCommits.at(-1));
          assert.equal(decoded.evaluatedRevision, evaluated.at(-1));
          if (config.assessment && scenario.review === 'ready-with-findings') {
            assert.deepEqual(result.output, {
              status: 'ready-with-findings',
              lastCodeCommit: ownCommits.at(-1),
              finalEvaluatedRevision: evaluated.at(-1),
              reviewerOutput: diagnostics.assessment.childOutput.reviewerOutput,
            });
          } else {
            assert.equal(decoded.allReviewsPassed, true);
            if (intentReview) assert.equal(result.output.status, 'complete');
          }
          assert.equal(reviewCount, intentReview ? 1 : ownCommits.length);
          assert.equal(await git(repo.cwd, 'status', '--porcelain'), '');
          assert.equal(
            Number(
              await git(repo.cwd, 'rev-list', '--count', `${repo.base}..HEAD`),
            ),
            ownCommits.length + (scenario.review === 'fix' ? 1 : 0),
          );
          if (acceptedMultiple) {
            assert.deepEqual(
              (
                await git(
                  repo.cwd,
                  'rev-list',
                  '--reverse',
                  `${repo.base}..HEAD`,
                )
              ).split('\n'),
              ownCommits,
              'both original commits remain in linear history oldest first',
            );
          }
          if (scenario.review === 'fix')
            assert.notEqual(decoded.lastOwnedCommit, decoded.evaluatedRevision);
          if (scenario.questionMode) {
            supported(
              typeof runtime.describe === 'function',
              'requires public pending-question inspection',
            );
            assert.equal(runtime.describe().pendingQuestions.length, 0);
            if (questionRepositoryDisposition === 'deferred') {
              assert.equal(
                host.effectLedger.snapshot().logicalOperations.at(-1)
                  .logicalReceipt.classification,
                'one-descendant-commit',
              );
            } else {
              assert.equal(
                host.effectLedger.snapshot().logicalOperations.length,
                0,
                'unchanged CODE question does not invent a deferred chain after answer',
              );
            }
          }
        } else if (expected === 'review-blocked') {
          assert.equal(config.assessment, true);
          assert.equal(steps.length, 0);
          assert.equal(result.outcome, 'terminal');
          assert.equal(result.terminal?.kind, 'failure');
          assert.deepEqual(result.output, {
            status: 'review-blocked',
            lastCodeCommit: ownCommits.at(-1),
            assessment: diagnostics.assessment.childOutput,
          });
          assert.equal(playerCount, 1);
          assert.equal(reviewCount, 1);
          assert.equal(await git(repo.cwd, 'status', '--porcelain'), '');
        } else if (expected === 'authored-failure') {
          assert.equal(result.outcome, 'terminal');
          assert.equal(result.terminal?.kind, 'failure');
          profile.assertFailure(result, ownCommits.at(-1));
          if (intentReview) assert.equal(result.output.status, 'review-failed');
          assert.equal(playerCount, 1);
          assert.equal(reviewCount, 1);
        } else if (expected === 'effect-rejected') {
          assert.equal(
            correctionCount,
            expectedCorrections,
            'selected effect contract requires exactly the expected corrective exchanges',
          );
          diagnostics.effectLedger = host.effectLedger.snapshot();
          const boundaries = diagnostics.effectLedger.boundaries.filter(
            (boundary) => boundary.roleId === profile.role,
          );
          assert.equal(
            boundaries.length,
            1 + expectedCorrections,
            'one governed Coder boundary per scripted exchange',
          );
          if (expectedCorrections === 1) {
            assert.equal(
              boundaries[1].physicalReceipt?.classification,
              'unchanged',
              'corrective exchange performs no additional Git effects',
            );
            if (scenario.effect === 'residual') {
              assert.equal(
                boundaries[1].callReceipt?.classification,
                scenario.classification,
                `${scenario.id}: cumulative actual Git receipt classification`,
              );
              const logical = diagnostics.effectLedger.logicalOperations.at(-1);
              assert.deepEqual(
                logical.boundaryIds,
                boundaries.map((entry) => entry.boundaryId),
              );
            } else
              assert.equal(
                diagnostics.effectLedger.logicalOperations.length,
                0,
              );
          }
          assert(
            scenario.classification,
            'effect case declares its receipt oracle',
          );
          assert.equal(
            boundaries[0].physicalReceipt?.classification,
            scenario.classification,
            `${scenario.id}: actual Git receipt classification`,
          );
          assert.notEqual(result.terminal?.kind, 'success');
          assert.equal(reviewCount, 0);
          assert.equal(playerCount, 1);
          assert(
            ['unresolved-effect', 'failed', 'quiescent'].includes(
              result.outcome,
            ),
            'rejected effect must remain nonterminal',
          );
        } else {
          assert.notEqual(result.terminal?.kind, 'success');
          assert.equal(playerCount, 1);
          assert.equal(reviewCount, 1);
          assert(
            diagnostics.controlError || result.outcome === 'failed',
            'control failure retained',
          );
          assert.equal(
            runtime.describe().lastError?.message,
            'fixture nested REVIEW transport failed',
          );
        }
        await assertRepositoryIsolation(repo);
        return {
          scope: 'CODE parent runtime with scripted REVIEW children',
          expected,
          ownNestedGit: true,
          exactPromptRelays: true,
          nonemptyRunResultsChecked: runResults !== '',
          actualReceipts: true,
          ...(scenario.classification
            ? {
                receiptClassification:
                  diagnostics.effectLedger.boundaries[0].physicalReceipt
                    .classification,
                receiptCommits:
                  diagnostics.effectLedger.boundaries[0].physicalReceipt
                    .commits ?? [],
              }
            : {}),
          coderCalls: playerCount + correctionCount,
          coderPhases: playerCount,
          effectCorrections: correctionCount,
          reviewCalls: reviewCount,
          ownCommitCount: ownCommits.length,
          reviewFixCommit: scenario.review === 'fix',
          durableRestore: Boolean(scenario.questionMode),
          sourceInstructionBlocksChecked: true,
          outcome: result.outcome,
          terminalKind: result.terminal?.kind,
          childInternalsTested: false,
          assessment: {
            applicable: Boolean(config.assessment),
            mode: scenario.review ?? 'clean',
            verdict: diagnostics.assessment?.childOutput?.verdict,
            codeStatus: result.output?.status,
            outcome: result.outcome,
            terminalKind: result.terminal?.kind,
          },
        };
      } finally {
        if (host) diagnostics.effectLedger = host.effectLedger.snapshot();
        await runtime?.dispose();
      }
    },
  );
}
