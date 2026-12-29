<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-121: Release SLC for Playbook Schema 4

## Status

Implemented (2026-12-26).

## Intent

Release the adoption of [DR-077](../decisions/077-playbook-schema-4-adoption.md) on Playbook 23.0.0.
Until then the repository's own schema-3 artifacts cannot run on that engine, and the full checks fail on them.

## Deliverables

- [x] Playbook 23.0.0 as development dependency and peer, with its definitions, no optimize definition among them.
- [x] Bundled phase artifacts, pins and demo references of schema 4.
- [x] No test, script or spec item that models Playbook's host, and the remaining ones reduced to what SLC owes its users.
- [x] A checked SLC package and its release notes.

## Tasks

1. [x] Raise the dependency and the peer, copy the definitions and their published inputs byte for byte, remove what that release no longer carries: `pipelines/playbook/optimize.md`, and `pipelines/playbook/workflow-contracts.json`, which also leaves every closure in `slc.pin-inputs.json` and `slc.pins.json` [[self-hosting-11](../packages/self-hosting.md#self-hosting-11)], and correct every spec that still gives the shipped pipeline an optimize pass.
2. [x] Compile the three phase bundles from those definitions through agents, since each links against the former factory, and regenerate the pins.
3. [x] Recompile both demo references and bring `demo/` to the configured options alone.
4. [x] Remove what models the host, and reduce what remains:
   - remove `test/equivalence.ts` with its acceptance test, `test/schema-3-consumer.test.ts` with its fixtures, `scripts/workflow-acceptance/`, `scripts/acceptance-result.mjs` with its test, and `demo/reference/check.mjs` with `verify:demo`;
   - reduce `test/demo-onboarding.test.mjs`, `scripts/verify-ci-workflow.mjs`, `scripts/test-package.mjs` and `scripts/test-acceptance.mjs`;
   - take the marked case of `test/controller-contract-emission.test.ts` from the recorded Captain pair;
   - have `test/completion.test.ts` require each freshly emitted demo entry to equal the committed one, apart from the line that names its machine-local build manifest.
5. [x] Bring the spec items in line:
   - remove `verification-9`, `verification-10`, `release-21`, `release-22` and the `workflow-acceptance` package;
   - rewrite [[verification-11](../packages/verification.md#verification-11)], [[continuous-integration-3](../packages/continuous-integration.md#continuous-integration-3)], [[continuous-integration-4](../packages/continuous-integration.md#continuous-integration-4)], [[continuous-integration-5](../packages/continuous-integration.md#continuous-integration-5)], [[continuous-integration-6](../packages/continuous-integration.md#continuous-integration-6)], [[continuous-integration-7](../packages/continuous-integration.md#continuous-integration-7)], [[release-12](../packages/release.md#release-12)], [[release-17](../packages/release.md#release-17)], [[release-18](../packages/release.md#release-18)], [[release-23](../packages/release.md#release-23)] and [[release-24](../packages/release.md#release-24)].
6. [x] Rewrite [DR-024](../decisions/024-playbook-10-schema-3-adoption.md) in place without what [DR-077](../decisions/077-playbook-schema-4-adoption.md) and Playbook 23 replaced, and take the removed checks out of the other decisions.
7. [x] Point the adoption's references to Playbook's `main` at the release's tag: those of [DR-013](../decisions/013-normalize-and-pass-phases.md), [DR-052](../decisions/052-prefixed-prompt-acceptance.md), the extension decision since replaced by [DR-078](../decisions/078-public-compiler-playbooks.md), [DR-077](../decisions/077-playbook-schema-4-adoption.md) and the `verification` package.
8. [x] Refuse a normalized text whose stated commands differ from the raw Source's [[phase-execution-79](../packages/phase-execution.md#phase-execution-79)].
9. [x] Prepare the version and the dated release notes.

## Verification

- `npm ci`, then `npm run release:check` with every test passing.
- The definitions identical to the installed release's, and the pins reproducible.
- Both demo references complete and are listed by the installed Playbook host.
- The opt-in acceptance with a real agent through the published Playbook's host.
- Global Spex 3.0.0 `spex lint`.
