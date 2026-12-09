<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-113: Public compiler failure causes

## Status

Planned in one implementation commit.
A single independent review follows that commit and covers finding 15 and the changes it requires.

## Intent

Fix finding 15 in the public `runSlc` result on the paths whose failure classification changed in `aea90de`.
An unresolved pipeline currently receives an artifact-defect cause before an executor runs.
On the conflicting-extensions fixture, `8ec09f1` returned the pipeline diagnostic alone and `aea90de` added the same spurious cause.
Preserve the original diagnostic and any established cause, including the post-Coder environment failure required by [[phase-execution-56](../packages/phase-execution.md#phase-execution-56)].

## Deliverables

- [ ] A fix and public API regression test in the same commit that distinguish an ordinary run failure from a compiler-owned check finding.
- [ ] Verification evidence for the recorded correct and incorrect Captain cases, and an actionable handoff for the Playbook run.

## Tasks

1. Correct cause propagation on the affected paths and exercise it through `runSlc`. Preserve ordinary failures with no established check cause, classified check results under [[verification-73](../packages/verification.md#verification-73)], and the original failure reason under [[compiler-4](../packages/compiler.md#compiler-4)]. Cover the distinction in the corresponding integration verification item and test as part of this commit.

## Verification

- Use the unresolved-reference and conflicting-extension fixtures in `test/integration.test.ts` through public `runSlc`. Require the specific pipeline diagnostic, empty outputs, zero executor calls and an absent check cause. Exercise an ordinary executor failure on a valid custom pipeline and require its original diagnostic without an invented artifact cause.
- Run the post-Coder one-sided definition-pair case in `test/controller-contract-producer.test.ts`. Require one Coder call, zero Reviewer calls, the structured environment cause, both definition paths and the remedy, and no receipt. Preserve the existing cancellation and protected-input precedence checks under [DR-049](../decisions/049-early-transition-coverage.md).
- From an isolated checkout of the implementation inputs, run `npm ci`, global Spex 3.0.0 `spex lint`, and `VITEST_MAX_WORKERS=1 npm run release:check`. Require each to exit zero.
- Use the recorded-fixture tests in that run to report the marked producer and standalone check accepting the reconciled FSM, the witnessed close returning through reporting under all three settlement statuses, and the mutant that ignores the witnessed event failing each status [[verification-87](../packages/verification.md#verification-87)]. Identify the fixture digests and the unmarked baseline.
- Check the final Playbook handoff against the recorded patch and fixture identities. Give the patch recovery and forward-port instructions, the paired definition markers, the optional attachment wording and generated maps, the replacement FSM and close witness, the adapter projection and settlement validation, and the linked assertions for one submission, zero decision calls, one closing reply and return to the hub.
