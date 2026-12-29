<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-122: Run the compiler as public playbooks

## Status

The design revision is recorded in `cb172dc` with review corrections in `d222aef` and `d0abd5e`.
Task 1 implements the agentless script operations.
Tasks 2–4 await Playbook 23.0.1 and separate requests.

## Intent

Make the public compiler and each phase callable from an ordinary Playbook host under [DR-078](../decisions/078-public-compiler-playbooks.md).
A caller can add its own step using the returned paths.

## Deliverables

- [x] Decision, public contracts and implementation plan.
- [x] Agentless checks usable from scripts.
- [ ] Six runnable workflows, the CLI and library launcher, and matching npm and Spex distributions.

## Tasks

Each task is one commit including its integration or system tests.

1. [x] Expose the file checks, input comparison and definition lookup [[cli-56](../packages/cli.md#cli-56)]. Use the selected controller definitions for live checks [[verification-88](../packages/verification.md#verification-88)]. Remove the `.slc/attempts` archive code and support `--original` in the link check [[cli-54](../packages/cli.md#cli-54)] and agentless completion [[completion-1](../packages/completion.md#completion-1)].
2. [ ] Author, build and review the six Sources, entries and package manifests with the locked tools [[compiler-playbooks-1](../packages/compiler-playbooks.md#compiler-playbooks-1)]. Exercise standalone calls, the pipeline inside a wrapper, Boss replies, bounded repair, optional review and failures [[compiler-playbooks-12](../packages/compiler-playbooks.md#compiler-playbooks-12)] [[compiler-playbooks-14](../packages/compiler-playbooks.md#compiler-playbooks-14)].
3. [ ] Route full and named invocations through the public entries [[compiler-playbooks-5](../packages/compiler-playbooks.md#compiler-playbooks-5)] [[compiler-playbooks-15](../packages/compiler-playbooks.md#compiler-playbooks-15)]. Cover player configuration, private sessions, clarification, resumed completion and migration in installed tests and user guidance [[compiler-playbooks-13](../packages/compiler-playbooks.md#compiler-playbooks-13)]. Use public phase timing for benchmarks and retain directory call measurements [[compilation-measurement-2](../packages/compilation-measurement.md#compilation-measurement-2)]. Preserve directory pipelines and `slc slc`.
4. [ ] Ship the reviewed entries in npm and prepare the matching six public packages. Verify parity [[continuous-integration-16](../packages/continuous-integration.md#continuous-integration-16)] and ordered publication and retry against a temporary registry [[release-37](../packages/release.md#release-37)]. Actual publication follows the release process.

## Verification

### Design revision

- Run `spex lint` with global Spex 3.0.0.
- Set `base=$(git merge-base origin/main HEAD)`. Run `git diff --check "$base" HEAD` and confirm `git diff --name-only "$base" HEAD` lists only files under `specs/`.
- In a clean checkout of the same revision, run `npm ci` and `npm run prepush -- "$base"` to check the outgoing commits, specs and types.
- Require a clean independent review of `git diff "$base" HEAD`, including the decision and its corrections. Check that a phase author can use the file arguments, results and ordinary script steps without a second execution lifecycle.

### Implementation

Run `npm run release:check` from a clean locked install.
Confirm that a wrapper runs its extra step only on success, a host can answer a nested question, and the CLI reports that question with exit 2 without disturbing another session.
