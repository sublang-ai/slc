<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-112: Captain controller completion coverage

## Status

Coder work on all five tasks is complete. Independent implementation review and Boss acceptance are pending.
Boss accepted [DR-069](../decisions/069-controller-completion-coverage.md) with finding 6 assigned to Task 1.
Boss handles publication of the local branch after review.

## Intent

Make SLC accept the recorded reconciled Captain under the declared controller completion contract and continue to reject incorrect machines.
Use the approved contract and the recorded inputs to distinguish a verifier failure from a defect in the machine or its Playbook adapter.
Work locally on `fix/captain-coverage-probes` for Boss to publish by hand.

## Deliverables

- [x] An adoption test specification whose assertions have observable outcomes.
- [x] Controller contract selection shared by adoption checks, compiler gates, standalone and retained checks, independent artifact review and emitted suites.
- [x] Coverage of uninjected decision completions, with portable positive and negative regressions from the three recorded inputs.
- [x] Coverage of witnessed host selections, including the injected close and its wrong-route controls.
- [x] Final verification results and a handoff that a Playbook run can use to correct its definitions, Captain and linked adapter.

### Handoff to Playbook

Apply these changes to the Captain work on `close-run-as-delivered`. The locked Playbook 20.0.0 definitions are unmarked and reproduce the twelve findings on the reconciled FSM. The marked fixture pair accepts that same FSM. The fresh FSM has a separate startup-witness defect.

1. In both `slc/gears2fsm.md` and `slc/link.md`, add a top-level `## Controller completion contract` section with the single nonblank line `sublang.playbook.controller-completion.v1`. Document the matching producer and linker semantics in [[self-hosting-21](../packages/self-hosting.md#self-hosting-21)]. In particular, guards may validate host-owned `settlement` alongside `guard` and the declared selection payload. Its required fields are `status` (`ok`, `rejected` or `failed`), a string array `facts`, and an array of validated effect records `unresolvedEffects`. Both arrays may be empty. Prose invocations return their own declared output. Carry the supplied `PARSED_ACTION.decision` into the decision invocation as `parsedDecision`.
2. In the `start` and `switch` results in `reference/sdlc/captain.md`, put optional `attachmentIds` guidance before `Output shall include`. Keep `playbookId` and `input` in the required clause. Regenerate the matching results in `reference/sdlc/captain.playbook/captain.gears.md` and the invoke result map in `captain.fsm.ts`. Where supplied on `start`, `switch` or `deliver`, attachment IDs must be unique supplied `sha256:` identifiers with 64 lowercase hex digits.
3. Remove `selfPlaybookId` and `enabledPlaybooks` from the fresh FSM's `coverageWitnesses` startup input. Use an events-only witness to exercise the host-selected close. The host supplies the catalog and identity.
4. In the linked Captain's `decisionOutputOf` (`reference/sdlc/captain.playbook/captain.playbook.ts`), project the validated selection's `action` once to `guard`, preserve exactly its permitted fields including supplied `attachmentIds`, and append the validated host settlement. The current projection retains a second `action` key on six selections and drops attachments on `start` and `switch`. Keep malformed settlements on the invocation's error path.
5. In the linked Captain integration test, send `{ type: "PARSED_ACTION", bossText: "Close delivered", decision: { action: "runtime", actionId: "close-delivered" } }` through the real adapter. Run separately with valid `ok`, `rejected` and `failed` settlements. For each, assert one controller submission of that exact selection, zero decision calls, one closing reply from the reporting invocation, and return to the session hub. Also exercise a supplied attachment list through the linked projection.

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
