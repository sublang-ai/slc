<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-116: Report runtime dependency refusals at the FSM producer

## Status

Proposed follow-up requiring a decision record before implementation.

## Intent

An FSM that loads a shipped helper through `createRequire(import.meta.url)(path)` can pass the FSM and link gates before the selected Playbook runtime refuses to build its file manifest.
Give the producing Coder a chance to correct a dependency the runtime cannot identify.

## Deliverables

- [ ] A decision on which dependency checks can run on the FSM alone and how their findings enter bounded correction.
- [ ] Producer and final-bundle evidence for the agreed checks.

## Tasks

1. Decide the producer boundary, shared dependency authority and cause classification for an unsupported load, a missing helper and an incompatible environment.
2. Implement the accepted decision with end-to-end correction and refusal controls.

## Verification

Use the seven-script PR's computed helper load and the literal import of `./pr-requests.cjs` with its typed declaration and transitive CommonJS helper.
Check that a repairable refusal reaches the FSM Coder before linking and that the final manifest still verifies the exact runtime files.
