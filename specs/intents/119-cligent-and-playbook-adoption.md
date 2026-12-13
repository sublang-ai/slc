<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-119: Adopt Cligent 0.41 and verify Playbook 21

## Status

Tasks 1 and 2 implemented on `adopt-cligent-playbook` (2026-12-13).
Task 3 remains open, including the maintained workflow probes.
On Playbook 20, the same four opt-in controls failed with Cligent 0.40.0 and 0.41.0.
Both runs found stale fixture hashes and CODE assumptions about review scope and commit order.
Decision `56ff94e` and review fix `a6c3e55` precede implementation.
The approved SLC release follows Playbook publication.

## Intent

Implement [DR-072](../decisions/072-cligent-host-dependencies.md) on the published Playbook 20.0.0 set and independently establish what works with the exact packed Playbook 21.0.0 candidate.
Keep the candidate experiment out of the delivery branch and prepare SLC 0.25.0 under [[release-1](../packages/release.md#release-1)].

## Deliverables

- [x] Adapter, SDK, readiness and production-installation changes on Playbook 20, with the Cligent upgrade gated by the suites on that set.
- [ ] Maintained CODE and DEV acceptance on both Playbook versions and the live gate's emitted entry update.
- [ ] Separate downstream results for the packed candidate, including failures, missing prerequisites and the actual installed package identities.
- [ ] Exact post-publication steps for the reviewed Playbook adoption and SLC release, with no tag or publication in this work.

## Tasks

1. [x] Remove retired adapter imports, selections, tool and skill exceptions, and obsolete adapter uses in scripts, fixtures, help and documentation. Cover Coder and Reviewer refusal and the three supported adapters [[cli-7](../packages/cli.md#cli-7)] [[phase-execution-31](../packages/phase-execution.md#phase-execution-31)] [[phase-execution-71](../packages/phase-execution.md#phase-execution-71)].
2. [x] Install both default SDKs directly at `*`, use Cligent's structured readiness and repair guidance, and test production installation without manual SDK additions [[release-27](../packages/release.md#release-27)] [[verification-83](../packages/verification.md#verification-83)]. Trial `^0.41.0` with the matching adoption guard, registry lock and refreshed Playbook 20 pins. Run the locked checks below before retaining the bump. If a genuine incompatibility remains, report the exact blocker, keep the working published dependency set and reconcile the affected specs and checks in this commit.
3. [ ] Update the maintained CODE and DEV fixtures and probes for both workflow contracts [[workflow-acceptance-6](../packages/workflow-acceptance.md#workflow-acceptance-6)]. Correct the live gate to follow the emitted `.mjs` entry while retaining historical `.ts` references [[standalone-compilation-4](../packages/standalone-compilation.md#standalone-compilation-4)]. Complete verification on the final inputs, prepare the release changes in scratch and report both results and the handoff outside the repository.

Each task includes its regression tests, any needed spec corrections before the corresponding behavior change, and IR progress.
Independent review and one auto-merge PR to `sublang-ai/slc` main follow implementation.

## Verification

Use isolated copies of the intended changes with Node 25.5.0 or newer, excluding the unrelated `.gitattributes` edit.
Keep `spex.yaml`, `spex.lock`, `spex-packages/`, ignored files and scratch outputs out of commits.

### Locked checks and candidate comparison

1. On Playbook 20.0.0 keep the exact development dependency and `^20.0.0` peer. Run `npm ci` and inspect `npm ls --all @sublang/playbook @sublang/cligent @anthropic-ai/claude-agent-sdk @openai/codex-sdk`. Check SLC's own resolved Cligent independently of Playbook's transitive copy. Reject any unpublished or local dependency in the delivery manifest or lock.
2. Repeat in a disposable copy with Cligent 0.41.0 and `../.spex-rsi/candidates/sublang-playbook-21.0.0.tgz` relative to the original checkout. Check `shasum -a 256` against `6e1a63e4e5a6ab21a488c4a84fd3b1658b714704240fc24de7128f1690884450`. Supply those bytes as 21.0.0 to the isolated install and its consumers, with exact development version, matching lock and `^21.0.0` peer. Verify resolution and disclose the local supply method. Synchronize all five definitions and published local inputs from the installed package, preserving SLC's sidecar [[self-hosting-11](../packages/self-hosting.md#self-hosting-11)].
3. For each set run `npm run build` and `node scripts/generate-pins.mjs`. Compare a second generation byte-for-byte against the refreshed index, using that index as the Git diff baseline for `npm run verify:pins`. Run `node scripts/verify-ci-workflow.mjs`, `npm run typecheck` and `npm run release:check`. Confirm the full suite runs all twelve generated checks, all three bundles pass independent review, pins are current, both demo checkers pass and installed consumers exercise peer resolution [[continuous-integration-4](../packages/continuous-integration.md#continuous-integration-4)] [[release-26](../packages/release.md#release-26)]. Run remaining independent checks individually after any early exit. Apply [DR-028](../decisions/028-contract-based-adoption-without-recompilation.md) to retention and rebuild decisions.
4. In each copy run `PLAYBOOK_ACCEPTANCE_FIXTURE_ROOT="$PWD/node_modules/@sublang/playbook" node --test scripts/workflow-acceptance/probe.test.mjs`. Verify 18 CODE and 24 DEV cases, protected hashes and zero provider calls. Count assessment coverage only where the selected contract declares `verdict`.

### Installed and live checks

- On the packed candidate set, run `SLC_AGENT=codex ACCEPTANCE_PLAYER=codex ACCEPTANCE_CAPTAIN=claude npm run test:acceptance` through cold compile, unchanged reuse, update and the real installed host run [[release-17](../packages/release.md#release-17)]. Verify the candidate actually served each stage.
- Build and pack SLC with `npm run build` and `npm pack --ignore-scripts` in scratch. Run `npm install --global --prefix "$prefix" "$slc_tgz"` in a fresh prefix with the candidate supplied for peer resolution. Verify both SDKs load through the installed compiler's Cligent. Freeze the live gate's minimal workflow as `minimal.txt` and run the installed `slc playbook minimal.txt` in fresh children [[release-28](../packages/release.md#release-28)]. Predeclare the cold sample counts, exercise signed-in `SLC_AGENT=codex` and `SLC_AGENT=claude-code` separately, check entry initialization and disposal, then verify unchanged reuse after success.
- Exercise the available native parent-directory matrix [[delivery-acceptance-3](../packages/delivery-acceptance.md#delivery-acceptance-3)]. Distinguish cold runs from retained-input checks. Identify the actual provider and report unavailable GLM, key-only or other native-platform checks as not run [[delivery-acceptance-4](../packages/delivery-acceptance.md#delivery-acceptance-4)]. Local installation cannot establish registry acceptance [[delivery-acceptance-6](../packages/delivery-acceptance.md#delivery-acceptance-6)].
- Report commands, versions, timings, exit statuses and redacted outcomes as passed, failed or not run with reasons. Remove scratch directories after collecting results.

### Delivery and handoff

- Run global Spex 3.0.0 `spex lint`, `git diff --cached --check`, `npm run prepush -- origin/main` and `node scripts/artifact-policy.mjs commit-range origin/main HEAD` on the delivery branch. Check the PR title and body with the policy's `pr-text` mode at delivery. Keep PR text limited to the change, without credits, footers or links.
- In the handoff, list the steps after publication to compare the registry package with the tested candidate, set the exact development release and required peer [[release-25](../packages/release.md#release-25)], refresh the registry lock, definitions, pins and verified references, and prepare version 0.25.0 and its changelog from `v0.24.0` [[release-4](../packages/release.md#release-4)]. Include clean-install verification, affected live checks and remaining release gates [[release-13](../packages/release.md#release-13)]. Leave these publication-dependent steps pending.
