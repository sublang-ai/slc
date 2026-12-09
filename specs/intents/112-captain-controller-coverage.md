<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-112: Captain controller completion coverage

## Status

Tasks 1 through 4 are complete and Task 5 is next.
Boss accepted [DR-069](../decisions/069-controller-completion-coverage.md) with finding 6 assigned to Task 1.
One independent review of the cumulative implementation follows the final Coder task.

## Intent

Make SLC accept the recorded reconciled Captain under the declared controller completion contract and continue to reject incorrect machines.
Use the approved contract and the recorded inputs to distinguish a verifier failure from a defect in the machine or its Playbook adapter.
Work locally on `fix/captain-coverage-probes` for Boss to publish by hand.

## Deliverables

- [x] An adoption test specification whose assertions have observable outcomes.
- [x] Controller contract selection shared by adoption checks, compiler gates, standalone and retained checks, independent artifact review and emitted suites.
- [x] Coverage of uninjected decision completions, with portable positive and negative regressions from the three recorded inputs.
- [ ] Coverage of witnessed host selections, including the injected close and its wrong-route controls.
- [ ] Final verification results and a handoff that a Playbook run can use to correct its definitions, Captain and linked adapter.

## Tasks

1. Correct finding 6 in [[self-hosting-22](../packages/self-hosting.md#self-hosting-22)]. Specify acceptance and refusal cases observable on definition pairs. Keep responsibility for a semantic change under an existing identifier in the adoption rules [[self-hosting-21](../packages/self-hosting.md#self-hosting-21)] [[self-hosting-11](../packages/self-hosting.md#self-hosting-11)].
2. Implement recognition of the two definition declarations and use it in the adoption check. Exercise supported, unmarked, one-sided, mismatched, unknown, malformed and quoted declarations through real definition fixtures. Preserve the locked unmarked Playbook 20.0.0 pair's existing behavior.
3. Carry the selection from the actual producer and linker definitions through the compiler and its standalone check, retained completion, independent review and portable emitted coverage [[verification-88](../packages/verification.md#verification-88)]. Test the selected peer and explicit checkout paths, the standalone default, relocation, and refusal of unavailable or conflicting evidence before controller replay.
4. Implement uninjected controller completions throughout ordered-arm checks, predecessor replay and the actual machine drive [[verification-86](../packages/verification.md#verification-86)]. Import the three byte-exact inputs identified in [[verification-87](../packages/verification.md#verification-87)] from the incident archive in `../.spex-rsi/slc-coverage-probes.md`. Test settlement statuses, attachment presence, payload-free reporting and distinct observed routes, including the broken-arm and fresh-witness controls.
5. Implement events-only injection replay from public entry through the matching decision, reporting and return [[verification-74](../packages/verification.md#verification-74)] [[verification-86](../packages/verification.md#verification-86)]. Complete the recorded-fixture integration matrix, run final verification, and report the Playbook changes and linked regression described in [DR-069](../decisions/069-controller-completion-coverage.md).

## Verification

- From an isolated checkout of the intended revision, run `npm ci`, global Spex 3.0.0 `spex lint`, and `npm run release:check`. Require all three to exit zero. The last command runs the local build, tests, definition, artifact, pin, demo and installed-package checks.
- In the integration suite run by `npm test`, check the three stored fixture SHA-256 values against [[verification-87](../packages/verification.md#verification-87)] before replay. Derive mutations separately so the suite can run from the checkout alone.
- Run every row of [[verification-87](../packages/verification.md#verification-87)] with the real producer gate and public check or emitter named in the row. The marked pair must pass the reconciled FSM with inferred and explicit schema 3. Two unmarked files must retain the legacy findings, and invalid pairs must fail as environment errors. Verify the same selection across retained completion, relocated suites and independent review.
- Replay the public `PARSED_ACTION` carrying `{ action: "runtime", actionId: "close-delivered" }` under `ok`, `rejected` and `failed`. Observe the decision input, selected arm, one reporting invocation and return to the hub. An ignored event, wrong target or parked injected close must fail its witnessed case even when ordinary `runtime` succeeds. Confirm the attachment and routing mutations, budget exhaustion and fresh FSM startup overrides give their specified findings.
- Check that the final handoff names Playbook’s `slc/gears2fsm.md` and `slc/link.md` declarations, the optional attachment wording in `reference/sdlc/captain.md` and its generated result maps, the fresh FSM’s two reserved startup overrides, and the `decisionOutputOf` projection that must preserve the permitted payload and append validated settlement. Give Playbook the linked close regression to run under all three statuses, with one submission, zero decision calls, one closing reply and a return to the hub.
