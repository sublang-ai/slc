<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-115: Verify workflows with validating opening results

## Status

Tasks 1–4 and the portable regressions and handoff in task 5 are implemented on `fix/coverage-valid-opening-results`.
The seven-script bundle at `7210122` passed after the operator resumed named phases, supplied a helper declaration and relayed the manifest diagnostic to the FSM Coder.
Task 5’s unassisted full compilation of the unchanged recorded workflow still fails at `gears2fsm`. Its live acceptance gate remains open.
Boss handles publication of the local branch.

## Intent

Implement [DR-070](../decisions/070-valid-declared-result-replay.md) so SLC reaches later steps through a valid declared actor result and checks the child input those steps actually receive.
The recorded seven- and eighteen-script PR workflows give a baseline of 70 and 68 findings respectively under SLC 0.24.0.
Keep the original guards, real public entry, ordered transitions and finite search limits as the basis for coverage.

## Deliverables

- [x] Bounded string candidates shared by declared-result checks, ordered-arm checks and predecessor replay.
- [x] Reuse of completed unsuccessful searches with equivalent inputs and actionable findings on exhaustion.
- [x] Predecessor and script replay that reaches later transitions and obtains evidence from repeated child calls.
- [x] Literal child-input checks that distinguish a demonstrated substitution defect from a pending proof.
- [x] Portable incident regressions and a verified Playbook handoff.
- [ ] A fresh seven-script full compilation that accepts the FSM and linked output without manual phase or artifact repair.

## Tasks

1. Share bounded string candidates across declared-result checks, ordered-arm checks and predecessor replay [[verification-6](../packages/verification.md#verification-6)]. Add a focused real-entry test from the recorded opening that reaches the request script with a decimal string and an allowed policy. Exercise rejection, shadowing and preservation of the discriminator, untouched fields and reached context.
2. Bound repeated unsuccessful declared-field searches within one check [[verification-6](../packages/verification.md#verification-6)]. Add the equivalent-miss, reordered-read and changed-dependency cases [[verification-89](../packages/verification.md#verification-89)]. Keep cancellation, actual replay charges and the opening-specific diagnostic observable.
3. Implement bounded predecessor ordering, including script entry behind an interrupt-capable opening and lazy alternate statuses for the same arm [[verification-16](../packages/verification.md#verification-16)]. Use a proved transition's remaining search allowance for a pending child composition [[verification-39](../packages/verification.md#verification-39)]. Test the alternate-status route, untried predecessor, second child visit, and independent transition obligations under the same budgets and derived timeout [[verification-17](../packages/verification.md#verification-17)] [[verification-44](../packages/verification.md#verification-44)].
4. Implement static deferral and reached relay proof in the combined and emitted conformance gates [[verification-39](../packages/verification.md#verification-39)]. Cover control-dependent templates, absent fields that become strings or structured values, exact LF/CRLF and blank continuations, and a static artifact refusal that leaves another relay pending [[verification-40](../packages/verification.md#verification-40)] [[verification-73](../packages/verification.md#verification-73)].
5. Complete the portable regression matrix from the pinned originals and single-defect derivatives [[verification-89](../packages/verification.md#verification-89)]. Keep the exact test inputs and required helpers available to the repository suite. Run the final checks below and update the existing Playbook handoff with the candidate revision, commands, outcomes, and remaining artifact corrections.

Each task includes its regressions and any necessary correction to the cited verification items or their decision record.

## Verification

- **Repository gates.** Use an isolated Git checkout matching the candidate and the incident's Node 25.8.0. Run `npm ci` before testing and confirm `npm ls @sublang/playbook --depth=0` resolves 20.0.0. Run `npm run build` before invoking the candidate CLI or emitting verifier support. On final inputs run global Spex 3.0.0 `spex lint` and `VITEST_MAX_WORKERS=1 npm run release:check`. Run `git diff --cached --check` on each staged task before committing.
- **Frozen checks.** Follow the extraction, manifest and Toolchain steps in `/Users/basicthinker/Projects/SubLang/.spex-rsi/slc-pr-reachability.md` using an empty directory. Link the recorded dependency directory into the fixture root and any standalone copy so its FSM and helpers resolve the pinned runtime. Match the fixture hashes to [[verification-89](../packages/verification.md#verification-89)] and apply each derivative to a separate copy. Set `CANDIDATE_CLI` to the absolute built `dist/cli.js` and `RUNTIME` to the incident's Playbook 20.0.0 runtime. Export `SLC_COVERAGE_MAX_INVOCATIONS=24`, `SLC_COVERAGE_MAX_ATTEMPTS=512` and `SLC_COVERAGE_MAX_DURATION_MS=600000`. From each extracted feature root run `node "$CANDIDATE_CLI" check fsm pr.playbook/pr.gears.md pr.playbook/pr.fsm.ts "$RUNTIME"`. Require public-entry coverage of the downstream arms, including all four policy routes in the eighteen-script form. The originals must fail on reached repair-history composition at `pr-3` and `pr-27`, respectively. On renderer-only corrected copies, require the combined check to pass.
- **Emitted checks.** Follow the portable-suite procedure in `test/coverage-budget.test.ts` for each corrected FSM. Emit artifact-local verifier support and both suites with `coverage: { maxInvocations: 24, maxAttempts: 512, maxDurationMs: 600000 }`, supplying the adjacent machine source and GEARS. Run the generated `*.gears-fsm.test.ts` and `*.fsm.coverage.test.ts` with the candidate's Vitest and the destination's root and configuration. Both must pass.
- **Controls.** Execute every case in [[verification-89](../packages/verification.md#verification-89)] through the repository integration suite. Run the incident's `opening-control.mjs` and both positive public-entry replay scripts with fresh `XDG_STATE_HOME` directories. Extend the independent replay controls to check that `108`, `"108"` and `"00108"` each store `"108"`. Test `"#108"` and an unknown policy separately for failure before any script, and redirect failure to success to exercise the independent destination assertion. Require the seven-script replay to reach `merged` after 17 invocations. From `seven/pr.playbook`, run `node replay-generated.mjs ./mutant.fsm.ts` and check the second CODE call fails its history assertion. Install the mutant as `pr.fsm.ts` on a fixture copy and require the candidate to refuse its child composition. Verify the wrong-command control and the corrected fixture at the default 8/64 limits, overriding the archived config. Apply the 300,000 ms caller deadline to the repeated-miss and late-read cases.
- **Maintained artifacts.** In a disposable Playbook checkout at `1eeff49620e74e89e1cb90185639bd883d25e7a5`, install with `pnpm install --frozen-lockfile`. From `reference/sdlc`, run `node "$CANDIDATE_CLI" check fsm "$name.playbook/$name.gears.md" "$name.playbook/$name.fsm.ts" "$PLAYBOOK/src/runtime.ts" --definitions "$PLAYBOOK/slc"` with `PLAYBOOK` set to that checkout and `name` set in turn to `pr`, `dev`, `review`, `code`, `branch` and `inspect`. Require five script-command defects and an unverified `pr-3` relay on the maintained PR, the `dev-6` composition finding on DEV, and acceptance for the four passing controls. Check the correction for each reported artifact defect against its pinned GEARS and FSM.
- **Live acceptance and handoff.** Use the incident's full-compile recipe to prepare a fresh seven-script directory with the archived Source, configuration, pipeline definitions and script helpers. Run `(cd "$build_dir" && node "$CANDIDATE_CLI" playbook pr.md)` with the configured Claude and Codex services and the recorded limits. Require an accepted FSM and linked output faithful to the Source. In `/Users/basicthinker/Projects/SubLang/.spex-rsi/playbook-pr-dev-artifacts-handoff.md`, record the tested build and gate results alongside the exact Playbook changes for absent script pins, repair-history initialization and canonical serialization, and the DEV review-text relay. Keep the separate maintained-main `text2gears` findings attributed to SLC.

**Live verification result.** The unassisted compile of the unchanged recorded workflow exited 1 at `gears2fsm`, before linking. In the third and final checking round, `diagnoseChecks` arm 2 and `updateLocalDefault` arms 0 and 1 remained unproved at 24 invocations and 512 attempts. This required gate remains open.

The unassisted full compile passed only in a separate run with Playbook’s proposed producer guidance and the shipped helper type declaration `pr-requests.d.cts`. All five phases passed. Independent replay confirmed seven native commands and two repairs in 17 calls. Active diagnosis and failure reporting still accepted only `publish` as an interrupt target.
