<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-121: Release SLC for Playbook Schema 4

## Status

Open (2026-12-25).
The compiler produces and checks schema 4 against an unpublished Playbook laid over the installed one.

## Intent

Release the adoption of [DR-077](../decisions/077-playbook-schema-4-adoption.md) with the Playbook release that carries schema 4.
Until then the repository's own schema-3 artifacts cannot run on that engine, and the full checks fail on them.

## Deliverables

- [ ] The published Playbook as development dependency and peer, with its definitions, no optimize definition among them.
- [ ] Bundled phase artifacts, pins and demo references of schema 4.
- [ ] Tests, scripts and spec items that model Playbook's whole host, moved to schema 4.
- [ ] A checked SLC package and its release notes.

## Tasks

1. [ ] Decide in a record of its own whether SLC runs the Source checker a pipeline supplies, and how the reading of [DR-055](../decisions/055-mixed-source-prompt-fidelity.md) and the standalone checks carry over.
2. [ ] Raise the dependency and the peer, copy the definitions and their published inputs byte for byte, and remove what that release no longer carries: `pipelines/playbook/optimize.md`, and `pipelines/playbook/workflow-contracts.json`, which also leaves every closure in `slc.pin-inputs.json` and `slc.pins.json` [[self-hosting-11](../packages/self-hosting.md#self-hosting-11)].
3. [ ] Compile the three phase bundles from those definitions through agents, since each links against the former factory, and regenerate the pins.
4. [ ] Recompile both demo references and bring `demo/` to the configured options alone.
5. [ ] Move what models the whole host: `test/equivalence.ts` with its acceptance test, `test/schema-3-consumer.test.ts` with its fixtures, `test/controller-contract-producer.test.ts`, `test/controller-contract-emission.test.ts`, `test/demo-onboarding.test.mjs`, `scripts/workflow-acceptance/`, `scripts/verify-ci-workflow.mjs` and `scripts/test-package.mjs`.
6. [ ] Rewrite the items those bind: [[verification-9](../packages/verification.md#verification-9)], [[verification-10](../packages/verification.md#verification-10)], [[verification-11](../packages/verification.md#verification-11)], [[continuous-integration-3](../packages/continuous-integration.md#continuous-integration-3)], [[continuous-integration-4](../packages/continuous-integration.md#continuous-integration-4)], [[continuous-integration-6](../packages/continuous-integration.md#continuous-integration-6)], [[continuous-integration-7](../packages/continuous-integration.md#continuous-integration-7)], [[release-17](../packages/release.md#release-17)], [[release-18](../packages/release.md#release-18)], [[release-21](../packages/release.md#release-21)], [[release-22](../packages/release.md#release-22)], [[release-23](../packages/release.md#release-23)] and the host's part of the `workflow-acceptance` package.
7. [ ] Merge what then remains of [DR-024](../decisions/024-playbook-10-schema-3-adoption.md) into [DR-077](../decisions/077-playbook-schema-4-adoption.md) and repoint its citations.
8. [ ] Point the adoption's references to Playbook's `main` at the release's tag: those of [DR-013](../decisions/013-normalize-and-pass-phases.md), [DR-076](../decisions/076-a-pipeline-is-extended-through-playbooks.md), [DR-077](../decisions/077-playbook-schema-4-adoption.md) and the `verification` package.
9. [ ] Prepare the version and the dated release notes.

## Verification

- `npm ci`, then `npm run release:check` with every test passing.
- The definitions identical to the installed release's, and the pins reproducible.
- Both demo reference checkers, and the opt-in acceptance with a real agent through the published Playbook's host.
- Global Spex 3.0.0 `spex lint`.
