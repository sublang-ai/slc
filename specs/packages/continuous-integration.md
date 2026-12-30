<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# continuous-integration: Continuous Integration

## Intent

This package specifies the repository checks that protect source quality, reviewed public compiler workflows, compiled directory meta-phase artifacts, reproducible pins, demos, and the publishable package.
It covers the minimal clean-checkout GitHub Actions `quality` job for pushes to `main` and pull requests and the full checks a release runs ([DR-073](../decisions/073-release-what-was-checked.md)), including the exact multi-profile runtime boundary and the locked Playbook adoption whose current contract the installed engine declares ([DR-028](../decisions/028-contract-based-adoption-without-recompilation.md)).
It also covers merging into `main` on green, the pre-push check, commit-message enforcement before pushes and on pull requests, and the determinism every suite keeps ([DR-060](../decisions/060-merge-on-green.md)).
Essential project-specific references are `slc`, this project's compiler; the reserved `slc` pipeline's committed Playbook meta-phase artifacts under `pipelines/playbook/`; and their pin index, `pipelines/playbook/slc.pins.json`.

## External Behavior

### Source quality

#### continuous-integration-1

Where a commit is pushed to `main` or proposed by pull request ([DR-060](../decisions/060-merge-on-green.md)), when repository continuous integration runs, the workflow shall install the package-lock dependency graph under a Node.js version satisfying the package engine and shall fail unless the CI-workflow and release-workflow audits, formatting, lint, the TypeScript build, and the fast tests pass ([DR-073](../decisions/073-release-what-was-checked.md)):

- The fast tests are the whole automated suite except the slow test files that `test:fast` names.
- It runs no other check, leaving the rest to the full checks [[continuous-integration-15](#continuous-integration-15)].

#### continuous-integration-15

When a release calls the full-check workflow or a maintainer dispatches it, the workflow shall run `release:check` [[release-12](release.md#release-12)] on that commit after a locked install and fail unless every check passes, covering every check the `quality` job runs [[continuous-integration-1](#continuous-integration-1)] and every check it leaves out ([DR-073](../decisions/073-release-what-was-checked.md)).

### Reviewed artifacts

#### continuous-integration-2

When the full checks run [[continuous-integration-15](#continuous-integration-15)], the workflow shall independently review each committed Playbook meta-phase artifact by applying the artifact-schema decision [[verification-21](verification.md#verification-21)] to that artifact and its own matching current pin [[pinning-2](pinning.md#pinning-2)], then running deterministic GEARS↔FSM conformance [[verification-1](verification.md#verification-1)] over its FSM module, compiled-execution fidelity [[verification-23](verification.md#verification-23)] between the pin's recorded definition — else the pipeline's sibling `<basename>.md` — and its GEARS, introspection [[verification-4](verification.md#verification-4)], prompt-contract [[verification-5](verification.md#verification-5)] with the canonical linked module and each matching composer required for the actor kinds present in that FSM, and transition coverage within its local scope [[verification-6](verification.md#verification-6)] and declared child relay fidelity [[verification-39](verification.md#verification-39)], reporting informational obligations while requiring the checks to accept [[verification-73](verification.md#verification-73)]; regenerate the pin index through the explicit build-and-review generator [[pinning-15](pinning.md#pinning-15)], which refuses a bundle drifting from its definition's compiled-execution section [[pinning-23](pinning.md#pinning-23)]; and fail unless every generated pin is current [[pinning-2](pinning.md#pinning-2)] and the regenerated index is byte-identical to the committed index.

#### continuous-integration-16

When the full checks run [[continuous-integration-15](#continuous-integration-15)], the workflow shall require independent verification of all six public compiler packages [[compiler-playbooks-1](compiler-playbooks.md#compiler-playbooks-1)] without using directory pins as evidence ([DR-078](../decisions/078-public-compiler-playbooks.md)):

- Validate the six Spex release trees, manifests, exact versions and dependency graph against the npm candidate. Require identical paths, bytes and executable bits for every Source, runnable module and companion in the captured playbooks and the installed tarball [[release-10](release.md#release-10)].
- In scratch copies run agentless completion [[completion-2](completion.md#completion-2)] on each canonical Source and its retained GEARS, FSM and link [[completion-3](completion.md#completion-3)]. Require passing generated tests and the generated workflow entry reproduced byte for byte apart from the local build-record line [[completion-5](completion.md#completion-5)]. Check the staged registry import and JavaScript companions against a fresh build from those reviewed inputs [[compiler-playbooks-1](compiler-playbooks.md#compiler-playbooks-1)].
- Exercise both distributions on the locked Playbook host with scripted players. Require standalone phase calls [[compiler-playbooks-3](compiler-playbooks.md#compiler-playbooks-3)], nested pipeline execution [[compiler-playbooks-2](compiler-playbooks.md#compiler-playbooks-2)], correction and refusal fixtures [[compiler-playbooks-10](compiler-playbooks.md#compiler-playbooks-10)] and correct root settlement [[compiler-playbooks-7](compiler-playbooks.md#compiler-playbooks-7)].

### Runtime-contract boundary

#### continuous-integration-3

Where the repository supports the mapped historical Playbook runtime contracts and the declared `current` contract, when the full checks run [[continuous-integration-15](#continuous-integration-15)], the workflow shall preserve their fail-closed boundary ([DR-010](../decisions/010-playbook-runtime-contract-evolution.md), [DR-024](../decisions/024-playbook-10-schema-3-adoption.md), [DR-027](../decisions/027-complete-playbook-10-activation.md), [DR-028](../decisions/028-contract-based-adoption-without-recompilation.md), [DR-077](../decisions/077-playbook-schema-4-adoption.md)):

| Boundary area | Required outcome |
| --- | --- |
| Dependency isolation | Use the locked dependency graph with no mutable sibling checkout or unaudited artifact-refresh step [[continuous-integration-15](#continuous-integration-15)]. |
| Runtime fixtures | Exercise the exact `legacy`, `session-v1`, and `composed-v2` boundaries [[phase-execution-23](phase-execution.md#phase-execution-23)] and the roleless `current` phase-host boundary [[phase-execution-49](phase-execution.md#phase-execution-49)]. |
| Contract selection | Exercise absent-provenance `legacy` selection, exact historical `composed-v2` selection, declaration-based `current` selection whatever the release, and fail-closed selection naming the declaration for a link target outside an installed engine or an engine declaring another ABI or no schema `4`, without profile inference or initialization retry [[phase-execution-30](phase-execution.md#phase-execution-30)]. |
| Delegated structured semantics | Retain the structured conformance [[verification-1](verification.md#verification-1)], introspection [[verification-4](verification.md#verification-4)], prompt-contract [[verification-5](verification.md#verification-5)], and transition-coverage [[verification-6](verification.md#verification-6)] fixtures through which role-bearing `current` behavior is checked. |

#### continuous-integration-4

Where the development dependency manifest declares `@sublang/playbook` as the exact release the lock resolves [[self-hosting-11](self-hosting.md#self-hosting-11)] and the published package requires its compatible peer [[release-25](release.md#release-25)], when the full checks run [[continuous-integration-15](#continuous-integration-15)], the workflow shall install the registry lock without a sibling checkout, fail unless the vendored `text2gears`, `gears2fsm`, `link`, and `prefix` definitions and their published sidecar-declared local inputs are byte-identical to that immutable release with every such input in the corresponding semantic closure and pin-input declarations carried by the SLC-owned sidecar, independently run every generated conformance [[verification-2](verification.md#verification-2)], introspection [[verification-4](verification.md#verification-4)], prompt-contract [[verification-5](verification.md#verification-5)], and transition-coverage [[verification-90](verification.md#verification-90)] file in all three reviewed meta-phase artifact bundles with the same informational coverage and refusal outcomes as independent review [[continuous-integration-2](#continuous-integration-2)], regenerate every corresponding pin through the build-and-review flow [[pinning-15](pinning.md#pinning-15)] with that release's exact link-target provenance, fail unless every pin is current [[pinning-2](pinning.md#pinning-2)] and the regenerated index is byte-identical to the committed index, and reject every mixed Playbook dependency, definition, artifact, or pin set, so a routine adoption changes the manifest, lock, definitions, retained or rebuilt bundles, and pins but no gate ([DR-011](../decisions/011-playbook-1-0-captain-contract-adoption.md), [DR-024](../decisions/024-playbook-10-schema-3-adoption.md), [DR-026](../decisions/026-slc-owned-pin-input-declarations.md), [DR-027](../decisions/027-complete-playbook-10-activation.md), [DR-028](../decisions/028-contract-based-adoption-without-recompilation.md)).

### Release surfaces

#### continuous-integration-5

When the full checks run [[continuous-integration-15](#continuous-integration-15)], the workflow shall complete both demo references into their committed registry entries, which omit only the line naming the machine-local build record [[completion-5](completion.md#completion-5)], validate the publishable tarball in an empty consumer project [[release-10](release.md#release-10)] under the documented artifact-local dependency resolution contract [[release-11](release.md#release-11)], and verify that the release workflow publishes through trusted OIDC alone with no static registry credential [[release-8](release.md#release-8)].

#### continuous-integration-7

When the whole test suite runs, the suite shall run each committed demo reference, English and Chinese, on the installed engine through its public runtime with scripted role replies, in a scratch folder that is no Git repository ([DR-077](../decisions/077-playbook-schema-4-adoption.md)):

| Driven case | Required assertion |
| --- | --- |
| The first review reports no findings | The reference's own command initializes the repository, each declared role is called once, the first prompt carries the Boss task, and the terminal record's kind is `success`. |
| Both allowed reviews report findings and the Coder commits each agreed revision | The terminal record's kind is `failure` after exactly two reviews, with all three commits kept in a clean worktree. |

### Merging into main

#### continuous-integration-8

When a pull request into `main` is ready, the maintainer shall ask GitHub to merge it on green, which merges it with a merge commit once its `quality` check and artifact policy status [[continuous-integration-13](#continuous-integration-13)] have passed on the pull request's head, requiring no job to be re-run for a later move of `main` ([DR-060](../decisions/060-merge-on-green.md)):

- `main` is a protected branch whose required status checks are `quality` and `artifact-policy`, with the branch not required to be up to date;
- a conflicting pull request merges only once the branch merges `main` and its checks pass again on that head;
- a base branch is never deleted while a pull request still targets it.

#### continuous-integration-9

When a push reaches a pull request's branch, the CI workflow shall cancel the run of the head that push supersedes and run the new head once, cancelling no run of a push to `main` ([DR-060](../decisions/060-merge-on-green.md)).

#### continuous-integration-10

When a contributor or maintainer is about to push a branch, they shall push only after `npm run prepush` passes these steps in order, stopping at the first failure ([DR-060](../decisions/060-merge-on-green.md)):

1. Refuse a tree holding conflict markers, naming each affected file.
2. Check outgoing commit messages [[git-9](git.md#git-9)] from the selected base to `HEAD`, failing if that base is unavailable:
   - Use the explicit base from `npm run prepush -- <base>` if supplied.
   - Otherwise use the remote-tracking branch `origin/<current-branch>` if it exists, falling back to `origin/main` for a new branch.
3. Run the spec lint.
4. Run the TypeScript type check.

#### continuous-integration-13

When a pull request opens, reopens, changes head, is edited or closes, the artifact policy shall inspect the current title, description and introduced commit messages using the shared attribution rules [[git-4](git.md#git-4)] [[git-7](git.md#git-7)] [[git-8](git.md#git-8)]:

- Run trusted code from the default branch without executing pull-request code or repeating package CI.
- Reject AI credits in pull-request text as well as prohibited session metadata, links and footers, except that a description may carry AI attribution footers ([DR-060](../decisions/060-merge-on-green.md)).
- For `main`, report `artifact-policy` on the checked head after checking every open pull request into `main` sharing that head.
- Recheck the old head after a synchronization or removal from the default-branch group.
- For an open pull request into another base, use a pull-request-specific status.

#### continuous-integration-11

Every test suite of the repository shall be deterministic by construction ([DR-060](../decisions/060-merge-on-green.md)):

- an order it reads from Git's listings or from a directory listing is sorted on both sides of the comparison, or read from the source whose order its subject promises;
- a step is bounded by the event the behavior names, never by wall-clock time;
- a tool's calls are asserted by where they went, never by their exact count;
- a scripted fault outlasts every call that may consume it before the call under test.

## Verification

### Repository workflow acceptance

#### continuous-integration-6

Where the repository workflows, dependency lock, reviewed Playbook assets, and pin index are committed, when the deterministic repository continuous-integration audit runs, the audit shall verify the `quality` job, the full checks and their inputs against every gate group:

| Gate group | Required outcome |
| --- | --- |
| Source quality | Require a push trigger filtered to `main` and an unfiltered pull-request trigger, a clean repository checkout, a Node.js version satisfying the package engine, locked installation, and unconditional fail-closed audit, formatting, lint, build, and fast-test gates [[continuous-integration-1](#continuous-integration-1)]. |
| Full checks | Expand the commands of both workflows through the package scripts, and fail unless the full checks run every command of the `quality` job, a test run that only leaves out named files counting as part of the whole suite [[continuous-integration-15](#continuous-integration-15)]. Require locked installation with no sibling checkout or unaudited artifact-refresh step, and a whole suite that leaves out no test file of `test/`, which holds the runtime-contract fixtures [[continuous-integration-3](#continuous-integration-3)]. Require a call and a dispatch as the only triggers of the full checks, no concurrency group that a calling release could share [[continuous-integration-15](#continuous-integration-15)], and the same runner, checkout, Node.js version and locked installation as the `quality` job, with every gate unconditional and fail-closed [[continuous-integration-15](#continuous-integration-15)]. |
| Reviewed artifacts | Require all twelve generated bundle tests in the full suite, the three independent artifact reviews with each artifact's own schema evidence — its current pin's provenance and the link target's engine declaration —, canonical linked module, actor-applicable composers, and compiled-execution fidelity against the recorded definition with a not-applicable report for a sectionless definition. Require refusal on schema, conformance, fidelity, composition, and demonstrated transition or relay defects, informational coverage reporting without failure in both independent review and generated verification, pin regeneration, and a byte-identical pin-index diff [[continuous-integration-2](#continuous-integration-2)] [[continuous-integration-4](#continuous-integration-4)]. |
| Public compiler workflows | Require the full checks to enforce independent completion, generated tests, scripted calls and distribution parity for all six packages [[continuous-integration-16](#continuous-integration-16)]. |
| Locked Playbook set | Require the manifest, registry lock, definitions gate, generated tests, independent reviews, and every recorded Playbook provenance to form one set for the exact release the lock resolves [[continuous-integration-4](#continuous-integration-4)]. |
| Release surfaces | Require the completion suite of both demo references and their scripted runs [[continuous-integration-7](#continuous-integration-7)] in the whole suite, the installed-package smoke, and the trusted-publication workflow audit [[continuous-integration-5](#continuous-integration-5)]. |

#### continuous-integration-17

While the directory pins remain current, when the integration suite runs the public workflow gate, it shall verify acceptance of the reviewed set and refusal for a missing phase, incorrect dependency, Source fidelity violation, stale entry, failed fixture or differing packed companion [[continuous-integration-16](#continuous-integration-16)].

### Merge gate

#### continuous-integration-12

When the merge-gate audit reads the committed CI workflow and runs the pre-push check over a scratch repository holding a conflict marker, the audit shall assert:

- only a push to `main` and a pull request start a run, and the workflow's concurrency groups a pull request's runs by its number and cancels the run in progress for a pull request and never for a push [[continuous-integration-9](#continuous-integration-9)];
- the workflow holds exactly one job, `quality`, with no matrix, so the merge rule requires that job alongside `artifact-policy` [[continuous-integration-8](#continuous-integration-8)];
- `npm run prepush` runs the pre-push script, which exits non-zero naming the file holding the marker before checking commit messages [[continuous-integration-10](#continuous-integration-10)].

#### continuous-integration-14

When the merge-gate audit checks commit-message enforcement in a temporary Git repository and the committed CI workflow, it shall assert both paths:

- For an existing remote-tracking branch, a new branch and an explicit base, `npm run prepush` reaches spec lint with violations confined to the base history and refuses a bad outgoing commit before lint, naming the commit and offending line [[continuous-integration-10](#continuous-integration-10)].
- An unavailable default or explicit base stops `npm run prepush` before lint [[continuous-integration-10](#continuous-integration-10)].
- The PR policy checks out the trusted default branch, runs on PR edits and reports status independently of the package CI job, and accepts an AI attribution footer in a description but not in a title [[continuous-integration-13](#continuous-integration-13)].
