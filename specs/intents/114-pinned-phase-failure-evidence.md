<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-114: Pinned phase failure evidence

## Status

Planned in one implementation commit.
One independent review follows implementation and covers findings 15a, 15b and 17 from the review at `67ee5ca`.
Fix findings within that scope and list any unrelated findings as follow-up work in the final report.

## Intent

Preserve the original diagnostic from a failed pinned Playbook phase [[compiler-4](../packages/compiler.md#compiler-4)] and the public failure cause established by the host [[compiler-11](../packages/compiler.md#compiler-11)].
The locked Playbook runtime can include a plain-JSON `cause` on its normalized error, and a single failed adapter call can report a provider refusal before a generic error.

## Deliverables

- [ ] Fixes for 15a and 15b with regressions through the checked-in phase pin and the adapter event stream.
- [ ] A complete cause mapping and a distinct managed-attempt requirement, with corresponding verification assertions, for finding 17.

## Tasks

1. Accept the optional plain-JSON `cause` in SLC’s `NormalizedError` type and validator under the existing structured-result checks [[phase-execution-24](../packages/phase-execution.md#phase-execution-24)]. Retain the first matching refusal for each failed adapter call. Add the regressions below in the same commit. Widen [[compiler-11](../packages/compiler.md#compiler-11)] to cover a thrown `CompilerEnvironmentError`, including executor and managed TypeScript/Node preflight errors. Move restoration diagnostics and recording into a requirement that applies to every failed prepared attempt, and align [[compiler-10](../packages/compiler.md#compiler-10)] with both requirements.

## Verification

- Use an isolated checkout matching the implementation commit. Run `npm ci` and `npm run build` so the regression uses the locked Playbook 20.0.0 runtime.
- Run `VITEST_MAX_WORKERS=1 npm test -- test/selfhost.test.ts test/cligent-agent.test.ts test/compiled-executor.test.ts`. In the public pinned regression, run `playbook.text2gears` through `runSlc` and `createConfiguredCompiledFactory` with the checked-in pin. Have the available adapter refuse the call with a 401. Assert that the compiled phase ran, the diagnostic identifies the failed compiled runtime and preserves the original 401 message, no output is accepted, and the returned result and its `result.json` agree on `environment`. Retain the existing invalid-result controls.
- In the adapter regression, emit a recognized refusal, then a generic error, then `done` with error status on the same call. Require `environment` and the original refusal diagnostic, including when the terminal summary contains only the generic error. Keep success and caller cancellation controls passing.
- Check the `compiler-11` mapping against executor and dependency-preflight throws and the existing managed fallback. Check that restoration diagnostics and writable attempt records cover failures with an existing cause as well as those receiving the fallback, with verification assertions in `compiler-10`.
- Run global Spex 3.0.0 `spex lint`, `git diff --cached --check` and `VITEST_MAX_WORKERS=1 npm run release:check` on the final inputs.
