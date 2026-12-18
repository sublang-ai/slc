<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-120: Adopt Playbook 21 and prepare SLC 0.25.0

## Status

Playbook 21 adoption complete (2026-12-17).
SLC 0.25.0 preparation remains pending.
Independent review, owner acceptance and delivery follow implementation.

## Intent

Adopt the published `@sublang/playbook@21.0.0` under [DR-028](../decisions/028-contract-based-adoption-without-recompilation.md) and prepare SLC 0.25.0 on the same branch.
Deliver through one pull request to `sublang-ai/slc` targeting `main` and merge when checks pass.
After merge, verify successful `main` push CI and GitHub signature verification for the exact merge commit [[release-7](../packages/release.md#release-7)] [[release-32](../packages/release.md#release-32)].
Leave tag creation, tag push and publication outside this work.

## Deliverables

- [x] A registry-locked Playbook 21 adoption with matching definitions, verified bundles and demos, current pins and passing acceptance for both REVIEW contracts.
- [ ] A checked SLC 0.25.0 package and dated release notes covering the changes since `v0.24.0`.

## Tasks

1. [x] Reconcile the manifest wording in [[pinning-15](../packages/pinning.md#pinning-15)] with exact development provenance and the consumer peer. Set the development dependency to `21.0.0` and required peer to `^21.0.0` [[release-25](../packages/release.md#release-25)]. Run `npm install --package-lock-only` against npm, synchronize all five definitions and published local inputs byte-for-byte, preserve SLC's sidecar inputs and regenerate the pins [[self-hosting-11](../packages/self-hosting.md#self-hosting-11)]. Retain passing bundles and demo references, rebuilding only on failed verification. Limit further spec, code and test changes to what adoption requires.
2. [ ] Review `git log v0.24.0..HEAD`, set the manifest and lockfile versions to `0.25.0` and regenerate pins because the lockfile is a semantic input. Move notable changes into the dated changelog section, leave Unreleased empty and update comparison links [[release-4](../packages/release.md#release-4)]. Address any release check failures with corresponding specs and tests and complete verification on the final inputs.

## Verification

Use an isolated Git checkout of the intended files with Node 25.5.0 or newer, excluding the IDE's `.gitattributes` edit.
Use the intended `pipelines/playbook/slc.pins.json` as the index baseline for the regeneration diff.

### Adoption and final release

- Run `npm ci` and `npm ls --all @sublang/playbook @sublang/cligent xstate`. Check registry URLs and integrity, Playbook 21.0.0 and Cligent 0.41.0. Confirm ABI 1, schema 3, unchanged compiled-execution sections and unmarked producer and linker [[self-hosting-21](../packages/self-hosting.md#self-hosting-21)].
- Run `npm run build` and `node scripts/generate-pins.mjs` after each lock change. Run `node scripts/verify-ci-workflow.mjs` and `npm run release:check`. Require the full test suite including generated checks, identical definitions and inputs, three independent bundle reviews, reproducible pins and both demo checks [[self-hosting-12](../packages/self-hosting.md#self-hosting-12)]. Confirm the packed install exercises automatic and shared peer resolution, incompatible-peer rejection [[release-26](../packages/release.md#release-26)] and entry initialization and disposal.
- Run `PLAYBOOK_ACCEPTANCE_FIXTURE_ROOT="$root" node --test scripts/workflow-acceptance/probe.test.mjs` twice. Set `root` to the absolute installed `node_modules/@sublang/playbook` path from the locked install and then from a separate empty prefix populated by `npm install --prefix "$prefix" @sublang/playbook@20.0.0`. Require 18 CODE and 24 DEV cases on each, protected hashes and zero provider calls. Check verdicts, corrective exchanges and Git receipts on 21 and inapplicable assessments on 20 [[workflow-acceptance-6](../packages/workflow-acceptance.md#workflow-acceptance-6)].
- Run global Spex 3.0.0 `spex lint`, `git diff --cached --check` and `npm run prepush -- origin/main`.

### Stable release preparation

- Run `GITHUB_REF_TYPE=tag GITHUB_REF_NAME=v0.25.0 npm run verify:release`. Check the installed CLI reports `0.25.0`, the tarball contains only production files and the `release.yml` extraction step with `VERSION=0.25.0` yields nonempty notes free of attribution and session metadata [[release-32](../packages/release.md#release-32)].
- Run `SLC_AGENT=codex ACCEPTANCE_PLAYER=codex ACCEPTANCE_CAPTAIN=claude npm run test:acceptance` against published Playbook 21. Confirm cold compilation, unchanged reuse, manual GEARS update with reuse and successful installed host settlement with the committed median repair [[release-18](../packages/release.md#release-18)].
- Pack with `npm pack --ignore-scripts` in scratch and install the tarball alone using `npm install --global --prefix "$prefix" "$tarball"` in a fresh prefix. Verify both SDKs through the installed Cligent. Run the installed `slc playbook minimal.txt` on the acceptance fixture twice cold per `SLC_AGENT` (`codex` and `claude-code`) in fresh directories. Require at least one successful generation, entry initialization and disposal per backend, then check unchanged reuse separately. Record each outcome and runtime identity [[release-28](../packages/release.md#release-28)].
