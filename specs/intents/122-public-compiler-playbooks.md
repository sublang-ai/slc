<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-122: Run the compiler as public playbooks

## Status

Design recorded in `27aaf9a` and reviewed through `20ee4b2`.
The four review corrections below are incorporated in the design.
Owner acceptance is pending.
This pull request contains the decision, revised specs and implementation plan only.
The numbered tasks await separate requests after merge.

## Intent

Implement [DR-078](../decisions/078-public-compiler-playbooks.md) so a Playbook host can run each compiler phase, the public pipeline can call those phases and another workflow can call the pipeline.
Let users select different players per phase through the Spex IDE's Playbook configuration.
Keep verification independent of the chosen agents.

## Deliverables

- [x] Decision and spec contracts for composition, configuration, verification, publication and migration, with a plan for the follow-up work.
- [ ] Agentless checks, reports and recoverable attempts, with verification of the four review corrections (tasks 1–2).
- [ ] Five callable phases and the `slc-compile` pipeline, with a host test of the extra packaging step used by skillc (tasks 3–4).
- [ ] Thin CLI and library invocation, player configuration and migration guidance (task 5).
- [ ] Matching npm and public Spex packages with release checks (task 6).

## Tasks

Each task is one commit with its integration or system tests, any corresponding spec and map corrections, and progress here.

1. [ ] Expose the standalone Source, normalization and GEARS checks and separate findings from operational failures [[cli-56](../packages/cli.md#cli-56)] [[cli-57](../packages/cli.md#cli-57)]. Verify the four design corrections below against this commit and repoint the obsolete decision comment in `scripts/test-acceptance.mjs` at [DR-078](../decisions/078-public-compiler-playbooks.md).
2. [ ] Implement `env`, `request`, attempt-bound checks and `finish` [[cli-56](../packages/cli.md#cli-56)]. Cover staging, protected inputs, controller receipts, file-backed reports, recovery and rollback [[compiler-playbooks-11](../packages/compiler-playbooks.md#compiler-playbooks-11)].
3. [ ] Author the five phase Sources and the pipeline Source with their package manifests, roles and dependencies [[compiler-playbooks-1](../packages/compiler-playbooks.md#compiler-playbooks-1)]. Put ordering and optional passes in the pipeline [[compiler-playbooks-2](../packages/compiler-playbooks.md#compiler-playbooks-2)] and bounded checks, review and correction in the phases [[compiler-playbooks-10](../packages/compiler-playbooks.md#compiler-playbooks-10)]. Check Source form and the declared dependency graph.
4. [ ] Build and review the six workflows with the locked bootstrap pair [[compiler-playbooks-1](../packages/compiler-playbooks.md#compiler-playbooks-1)]. Adopt the released Playbook lifecycle, supply registry companions and exercise direct, nested and interrupted calls [[compiler-playbooks-16](../packages/compiler-playbooks.md#compiler-playbooks-16)]. Use a wrapper fixture that packages only a verified result [[compiler-playbooks-12](../packages/compiler-playbooks.md#compiler-playbooks-12)].
5. [ ] Route full and named commands and the npm API through the public entries [[compiler-playbooks-5](../packages/compiler-playbooks.md#compiler-playbooks-5)] [[compiler-playbooks-15](../packages/compiler-playbooks.md#compiler-playbooks-15)]. Use Playbook's adapter, model, effort and subagent settings with per-phase role bindings [[compiler-playbooks-4](../packages/compiler-playbooks.md#compiler-playbooks-4)]. Isolate sessions and check root settlement. Update help, examples and acceptance for migration from incremental reuse, pins, directory overrides and SLC agent settings. Preserve agentless completion, directory pipelines and the `slc slc` bootstrap.
6. [ ] Package the reviewed entries in npm and prepare the six public `sublang` packages for https://spex.sublang.ai. Gate both distributions [[continuous-integration-16](../packages/continuous-integration.md#continuous-integration-16)] and test the maintainer's ordered publication and retry procedure [[release-36](../packages/release.md#release-36)].

Task 4 needs SLC 0.26.0 and the first stable Playbook 23.x containing both compiler fixes for the initial build.
Hosting also needs Playbook's noninteractive lifecycle.
Tasks 1–3 can start before those releases.
Actual publication follows the release process.
The IDE upgrade and changes in private skillc are outside this plan.

## Verification

### Design delivery

- Run global Spex 3.0.0 `spex lint`, `git diff --check 3261e01 HEAD` and `node scripts/artifact-policy.mjs commit-range 3261e01 HEAD`. Require clean results.
- Inspect `git diff --name-status 3261e01 HEAD` and `git log 3261e01..HEAD`. Include the decision and both review fixes, restrict the change to `specs/` and exclude the existing `.gitattributes` edit.
- Require clean independent review of the entire merge-base diff through the final candidate and passing PR checks on that revision before merge.

### Task 1 review corrections

Check each correction separately in the task 1 commit and again at the final implementation revision, recording the revision and result for each.

| Correction | Inspection and acceptance |
| --- | --- |
| Prefix recovery | Check the migration advice in [DR-078](../decisions/078-public-compiler-playbooks.md) and the recovery case in [[compiler-playbooks-14](../packages/compiler-playbooks.md#compiler-playbooks-14)]. Require both `--upstream <entry-source>` and `-o <art-dir>/<basename>.gears.md` so the next phase can consume the result instead of the standalone pass default [[pipeline-33](../packages/pipeline.md#pipeline-33)]. |
| Retained layout | Check step 2 of [[compiler-playbooks-11](../packages/compiler-playbooks.md#compiler-playbooks-11)] for artifact-relative names, including the FSM's companion receipt [[verification-88](../packages/verification.md#verification-88)]. Verify the pair can be copied back together. |
| Cancellation | Check that the recovery advice covers refusals only. Compare the migration row with [[compiler-playbooks-7](../packages/compiler-playbooks.md#compiler-playbooks-7)] and the finalizer. Cancellation retains copies without promising a refusal report. |
| Launcher arguments | Compare [[compiler-playbooks-5](../packages/compiler-playbooks.md#compiler-playbooks-5)] with the open step in [[compiler-playbooks-16](../packages/compiler-playbooks.md#compiler-playbooks-16)]. Both should call the original argument vector “launcher arguments” and keep it outside the public request. |

### Implementation acceptance after merge

- Run `spex lint` for each changed spec set. From a clean locked install with `npm ci`, run `npm run release:check` on the final implementation revision.
- Exercise the built checks [[cli-58](../packages/cli.md#cli-58)] and failure matrix [[compiler-playbooks-14](../packages/compiler-playbooks.md#compiler-playbooks-14)]. Recover from prefix and link refusals in a clean workspace, finish the named phases and run `slc playbook <entry-source> --complete`. Verify cancellation preserves the previous bundle and the accepted copies.
- Run the host and CLI matrices [[compiler-playbooks-12](../packages/compiler-playbooks.md#compiler-playbooks-12)] [[compiler-playbooks-13](../packages/compiler-playbooks.md#compiler-playbooks-13)] with distinct adapters and phase bindings. Verify the wrapper's packaging step runs only on checked success and compiled entries agree across both distributions.
- Exercise stable and candidate release retries against a temporary Spex registry [[release-37](../packages/release.md#release-37)] and require the clean install to resolve the five phase versions pinned by the pipeline.
