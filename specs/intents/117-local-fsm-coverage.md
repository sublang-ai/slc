<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-117: Replace bounded FSM coverage with local checks

## Status

Task 1 implemented on `refactor/local-coverage-check`.
Task 2 remains open for transition coverage and final verification.

## Intent

Implement [DR-071](../decisions/071-fsm-coverage-scope.md) at the existing FSM boundaries so that a correct workflow can compile when its behavior depends on prior execution.
The unassisted compilation of `pr.md` is outside this change.

## Deliverables

- [x] Local child-relay checks and separate reporting of demonstrated defects and unproved obligations.
- [ ] Local transition checks in place of bounded search, with integration evidence for each changed verification item, the six Playbook verdict pairs and the lines removed.

## Tasks

1. Implement local child-relay checks [[verification-39](../packages/verification.md#verification-39)] and remove relay replay from conformance. Carry defects and information separately through producer repair, post-acceptance recheck, supplied-FSM preflight, standalone check, retained completion, CI and emitted tests [[verification-73](../packages/verification.md#verification-73)]. Preserve cancellation, environment failure and protected-input precedence. Update the affected tests and checked-in verifier support together.
2. Replace the remaining search in `src/verify-coverage.ts` with the local declaration checks [[verification-6](../packages/verification.md#verification-6)] using the same reporting path. Remove search-only callers, witness consumption, scheduling, budget machinery and tests. Preserve valid legacy settings and their validation [[verification-62](../packages/verification.md#verification-62)], update user and producer guidance, and refresh the emitted coverage suites under their existing filenames. Complete the integration cases and final verification below.

Reconcile any spec or map corrections with the implementation task they describe.

## Verification

- For task 1, run `npm run build` and `npm test -- test/verify-relay test/verify-string-list-child test/verify-empty-labelled-child test/fsm-conformance-gate test/completion` plus directly affected suites. Test a closed wrong value and a dynamic composer that must never be called, alone and together. Only the named defect reaches Coder repair.
- Use `git diff ca7bad8^1 ca7bad8 -- specs/packages` to pair each changed verification item with its integration test for REVIEW. Include open actor fallbacks and shadowed arms, closed script outcomes, required joins, mixed findings across boundaries and legacy-limit equivalence. Keep the five genuine command defects on the `1eeff49` PR fixture [[verification-89](../packages/verification.md#verification-89)]. Run global Spex 3.0.0 `spex lint` after spec edits, `git diff --cached --check` before committing and `npm run release:check` once on final inputs.
- Compare SLC `ca7bad8` to the final release-check build. Build the baseline with `npm ci` and `npm run build`. Use the same Node version and pin Playbook at `13a4c708aff833c18a3b0f9b1aaa9a2c8cbcfd25`, main when DR-071 was accepted. Run `pnpm install --frozen-lockfile` in a disposable copy. From its `reference/sdlc`, run both CLIs on `review`, `code`, `decide`, `dev`, `pr` and `branch`. Set `CLI` to each absolute `dist/cli.js` path, `PLAYBOOK` to the absolute Playbook root and `name` to each workflow in turn.

  ```sh
  node "$CLI" check fsm "$name.playbook/$name.gears.md" "$name.playbook/$name.fsm.ts" \
    "$PLAYBOOK/src/runtime.ts" --definitions "$PLAYBOOK/slc"
  ```

  Use identical defaults and clean config/state directories. Record both exit statuses and the reason for each verdict. Verify that coverage accepts correct workflows, identify the declaration behind each coverage refusal and report independent gate failures under their own checks.
- Report gross lines removed overall and from `src/verify-coverage.ts`, plus the net change, using `git diff --cached --numstat ca7bad8` on the staged final candidate.
