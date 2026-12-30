<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-122: Run the compiler as public playbooks

## Status

The design revision is recorded in `cb172dc` with review corrections in `d222aef` and `d0abd5e`.
All four implementation tasks are complete.
The CLI and library launch the six public workflows.
The packed npm and temporary Spex installations passed the same host checks.
Review corrections await independent verification and full CI checks.
Public release is a separate maintainer step.

## Intent

Make the public compiler and each phase callable from an ordinary Playbook host under [DR-078](../decisions/078-public-compiler-playbooks.md).
A caller can add its own step using the returned paths.

## Deliverables

- [x] Decision, public contracts and implementation plan.
- [x] Agentless checks usable from scripts.
- [x] Six runnable workflows and their package manifests.
- [x] CLI and library launcher, installed tests and migration guidance.
- [x] Matching npm and Spex distributions.

## Tasks

Each task is one commit including its integration or system tests.

1. [x] Expose the file checks, input comparison and definition lookup [[cli-56](../packages/cli.md#cli-56)]. Use the selected controller definitions for live checks [[verification-88](../packages/verification.md#verification-88)]. Remove the `.slc/attempts` archive code and support `--original` in the link check [[cli-54](../packages/cli.md#cli-54)] and agentless completion [[completion-1](../packages/completion.md#completion-1)].
2. [x] Pin Playbook 23.0.1 and require its fixes on hosts. Author, build and review the six Sources, entries and package manifests with the locked tools [[compiler-playbooks-1](../packages/compiler-playbooks.md#compiler-playbooks-1)]. Exercise standalone calls, the pipeline inside a wrapper, Boss replies, bounded repair, optional review and failures [[compiler-playbooks-12](../packages/compiler-playbooks.md#compiler-playbooks-12)] [[compiler-playbooks-14](../packages/compiler-playbooks.md#compiler-playbooks-14)]. Cover dynamic XState resolution and import examples in comments in the script checks [[cli-58](../packages/cli.md#cli-58)].
3. [x] Route full and named invocations through the public entries [[compiler-playbooks-5](../packages/compiler-playbooks.md#compiler-playbooks-5)] [[compiler-playbooks-15](../packages/compiler-playbooks.md#compiler-playbooks-15)]. Cover player configuration, private sessions, clarification, resumed completion and migration in installed tests and user guidance [[compiler-playbooks-13](../packages/compiler-playbooks.md#compiler-playbooks-13)]. Compile one small Source with Codex and again with Claude Code by changing only Playbook configuration and record the runs. Use public phase timing for benchmarks and retain directory call measurements [[compilation-measurement-2](../packages/compilation-measurement.md#compilation-measurement-2)]. Preserve directory pipelines and `slc slc`.
4. [x] Ship the reviewed entries in npm and prepare the matching six public packages. Verify parity [[continuous-integration-16](../packages/continuous-integration.md#continuous-integration-16)] and ordered publication and retry against a temporary registry [[release-37](../packages/release.md#release-37)]. Actual publication follows the release process.

## Verification

### Design revision

- Run `spex lint` with global Spex 3.0.0.
- For the design alone, run `git diff --check cb172dc^ e4400c0` and confirm `git diff --name-only cb172dc^ e4400c0` lists only files under `specs/`.
- For the current change, set `base=$(git merge-base origin/main HEAD)` and run `git diff --check "$base" HEAD` and `git diff --name-only "$base" HEAD`.
- In a clean checkout of the same revision, run `npm ci` and `npm run prepush -- "$base"` to check the outgoing commits, specs and types.
- Require a clean independent review of `git diff "$base" HEAD`, including the decision and its corrections. Check that a phase author can use the file arguments, results and ordinary script steps without a second execution lifecycle.

### Implementation

For task 2, build each Source in its own directory with the installed definitions from `@sublang/playbook@23.0.1` and `@sublang/slc@0.26.0`.
Run `slc playbook <id>.md --no-optimize --config <path>` with Codex, `gpt-6.3-astra` and medium effort using the stored sign-in.
After review, run `slc playbook <id>.md --complete` in scratch copies and compare each entry with `<id>.registry.mjs` after removing the local build-manifest line.
Run `npm run build` and `npx vitest run test/public-playbooks.test.ts` for the host checks.

For task 3, run `npm run build` and `npm run test:package` to check the installed CLI and library.
Use `test/public-launcher.test.ts` for player settings, private storage, pending questions, resumed success and refusal, progress and cancellation.
Run `npx vitest run test/benchmark-public.test.mjs test/benchmark-compile.test.mjs test/phase-probe.test.ts` to compare public phase timing and directory call accounting.

For task 4, start from a clean `npm ci` and `npm run build`.
Run `npm run verify:pins` and `npm run verify:artifacts` after changing the dependency lock.
Run `npm run verify:compiler-playbooks` to repeat completion with both the locked compiler and the candidate, run the generated tests and compare the staged files with a fresh build.
Run `npx vitest run test/compiler-packages.test.mjs` for refusal cases and stable and candidate publication against a temporary Spex registry.
Run `npm run test:package` to compare the packed installation with all six anonymous downloads and run the same scripted host tests on both installations.

Run `npm run release:check` in CI from a clean locked install.
Confirm that a wrapper runs its extra step only on success, a host can answer a nested question, and the CLI reports that question with exit 2 without disturbing another session.

### Task 3 live checks

On 2026-12-29, two fresh directories received identical copies of `rolelessSource('')` from [the probe fixture](../../test/fixtures/roleless-script-artifact.ts) as `probe.md`.
With Playbook 23.0.1, each ran `node <checkout>/dist/cli.js playbook probe.md --no-optimize` using stored sign-ins with API keys unset.
Only the Playbook settings changed.
In each private `SPEX_HOME/config/playbook.config.yaml`, Captain, `dev.coder` and `dev.reviewer` used the same settings, with automatic permissions and review off.

| Adapter | Model | Effort | Subagent model | Subagent effort |
| --- | --- | --- | --- | --- |
| Codex (`codex`) | `gpt-6.3-astra` | medium | `gpt-6.3-astra` | medium |
| Claude Code (`claude`) | `claude-opus-5-5` | medium | inherit | medium |

Both runs exited 0 through text2gears, gears2fsm, link and completion.
Both returned GEARS, FSM, linked module, entry and manifest paths.
Both `probe.mjs` entries imported with id `probe`.
Both manifests recorded passing phase contracts, strict TypeScript and entry initialization and disposal.
The same two live checks passed again with the task 4 dependencies on 2026-12-29.
Both passed after the review corrections on 2026-12-29, with identical input bytes, the same compiler build and the settings above.
