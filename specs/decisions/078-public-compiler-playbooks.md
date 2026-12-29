<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-078: Public compiler playbooks

## Status

Accepted (2026-12-29).
Amends [DR-001](001-slc-pipeline-layout-naming-invocation.md), [DR-002](002-slc-link-phases.md), [DR-003](003-slc-phase-execution.md), [DR-004](004-slc-interpreted-phase-execution.md), [DR-005](005-slc-self-hosting-meta-pipeline.md), [DR-006](006-slc-configuration-sources.md), [DR-009](009-slc-playbook-pipeline-compilation.md), [DR-013](013-normalize-and-pass-phases.md), [DR-014](014-cwd-output-invocation-defaults-entry-emission.md), [DR-015](015-first-run-config-seeding.md), [DR-019](019-compile-progress-stall-watchdog.md), [DR-021](021-incremental-compilation.md), [DR-022](022-two-agent-reviewed-compilation.md), [DR-023](023-host-settled-link-object-imports.md), [DR-024](024-playbook-10-schema-3-adoption.md), [DR-031](031-measured-compilation-performance.md), [DR-032](032-noninteractive-source-clarification.md), [DR-033](033-early-conformance-and-mechanical-repair.md), [DR-044](044-artifact-owned-entry-options.md), [DR-054](054-deterministic-bundle-completion.md), [DR-059](059-compiler-calls-turn-native-skills-off.md), [DR-062](062-independent-ultracode-configuration.md), [DR-063](063-adapter-model-defaults-and-subagent-selection.md), [DR-064](064-runtime-owned-model-defaults.md), [DR-068](068-standalone-compilation-environment.md), [DR-071](071-fsm-coverage-scope.md), [DR-072](072-cligent-host-dependencies.md), [DR-074](074-subagent-models-only-by-choice.md), [DR-075](075-format-checks-follow-the-format.md), [DR-077](077-playbook-schema-4-adoption.md).

## Context

The owner wants other compilers to call SLC's compiler or individual phases with their own players.
For example, skillc needs to turn a skill into a raw Source, compile it and admit the resulting machine for packaging as an executable.
Its admission rules belong to skillc.

A directory of transformation definitions cannot serve that caller.
The directory runner infers the chain, schedules passes and checks the products.
Its pinned factories lack public entries and delegated roles, and their host refuses children.
Spex already publishes callable workflows as playbooks and carries their companion files [[1]].

## Decision

**Make the public workflow the only implementation of `slc playbook`.**
Publish `sublang/slc-compile` and one package per phase, with the same runnable entries in the npm distribution [[compiler-playbooks-1](../packages/compiler-playbooks.md#compiler-playbooks-1)].
Keep the Sources under `packages/<id>/playbooks/<id>/` and use the exact SLC version for every package, dependency and tool check.
After npm and GitHub publication the maintainer verifies the phases before publishing the pipeline, resuming partial publication only with identical releases [[release-36](../packages/release.md#release-36)].
The pipeline Source orders calls, chooses normalization and the prefix pass, and requires checked completion [[compiler-playbooks-2](../packages/compiler-playbooks.md#compiler-playbooks-2)].
Each phase owns its checks, work and repair loop even when called alone [[compiler-playbooks-3](../packages/compiler-playbooks.md#compiler-playbooks-3)].
An extension calls the pipeline or composes the phase entries by id.
The installing environment resolves dependencies, and the host selects enabled ids.
A call confers no guarantee about the package or version behind an id.

**Keep deterministic work in SLC.**
Registry hooks invoke `slc check env` to open each attempt and `slc check finish` to audit and close it [[cli-56](../packages/cli.md#cli-56)].
Playbook scripts run its agentless checks between calls.
The same tool locates the authoritative definitions and adjacent helpers, so scripts need no package-relative lookup or copy of the transformation rules.
Keep artifacts and full reports in files because a script can retain only one string of at most 16,384 bytes and branches on zero versus nonzero exit [[2]].
SLC serializes each child request as a whole, and a terminal result carries an outcome and the absolute path of its checked report [[compiler-playbooks-7](../packages/compiler-playbooks.md#compiler-playbooks-7)].
Only a demonstrated defect in the current output warrants repair.
The public link binds the checked TypeScript FSM even where a JavaScript sibling exists, so the entry runs the object that passed verification.
A caller accepts the declared result and checks any further condition on the product it needs.
For example, skillc runs its own playbook in its private workspace, calls `slc-compile` on its raw Source without an output override and feeds this run's checked report to its own final phase.
The wrapper consumes a typed child result through its host just as the compiler does.
Its own host owns root settlement, and its working directory selects the artifact location [[pipeline-7](../packages/pipeline.md#pipeline-7)].
npm embedders can supply the same registries by id or call `runSlc` for a compiler result [[compiler-playbooks-15](../packages/compiler-playbooks.md#compiler-playbooks-15)].

**Use Playbook's host and agent format.**
The session host supplies the child stack and player conversations.
Use its launch-time module locations and Playbook configuration [[3]], with the IDE's local role bindings [[compiler-playbooks-4](../packages/compiler-playbooks.md#compiler-playbooks-4)].
Each SLC launch uses a private session store so it neither adopts nor displaces a user session.
A fresh, noninteractive turn exposes the root result through the structured `boss.input.settled` event [[4]].
The CLI waits for settlement and cleanup before reporting it [[compiler-playbooks-5](../packages/compiler-playbooks.md#compiler-playbooks-5)].
The exit status and reply of `playbook run` alone cannot establish compilation success.
An authored failure terminal returns its record on the child error path [[5]], so a request for clarification can cross a call without declaring compilation successful.

**Require a Playbook change for noninteractive calls.**
A worker can ask Boss even if its Source never asks for that behavior [[8]].
A parked or aborted workflow cannot rely on reaching a final script.
Require an opt-in registry lifecycle for a single invocation, in the shared runtime for both roots and children [[compiler-playbooks-16](../packages/compiler-playbooks.md#compiler-playbooks-16)].
Playbook owns the registry declaration and hook signatures.
The host opens the attempt and awaits its finalizer on every exit before publishing the result.
These invocations cannot be saved, restored or adopted.
An interruption fails the call.
At this boundary a pending worker question ends the invocation with `clarification-required` instead of waiting for another turn.
The ordinary question contract and conformance checks still apply inside the machine.
SLC owns the finalizer, which audits the attempt, publishes only checked products and closes failures without requiring another worker call [[compiler-playbooks-11](../packages/compiler-playbooks.md#compiler-playbooks-11)].

**Reserve directory execution for directory pipelines.**
The generic compiler and `slc slc` still support authored phase directories, their pinned or interpreted execution and the roleless host of [DR-024](024-playbook-10-schema-3-adoption.md).
No directory implements or overrides the public commands.
This preserves other pipelines without maintaining a second scheduler for the public workflow.
Keep the vendored definitions, reviewed bundles and pins so the bootstrap still verifies and runs the directory compiler against its reviewed inputs.
A directory pipeline comes from one complete directory, with no overlay.
Use a pass for optional format-preserving changes, an owning phase or check for required work, named invocations to insert steps, or a complete alternative directory to replace a chain.
A directory can travel as companion files of a package entry [[1]] with its parent on the user's search path.
Build the first six workflows with SLC `0.26.0` and the first stable Playbook `23.x` release containing both compiler fixes [[6]] [[7]], locking that exact pair [[compiler-playbooks-1](../packages/compiler-playbooks.md#compiler-playbooks-1)].
Later builds use the preceding compatible SLC release.
The host release must also support the noninteractive lifecycle.

## Consequences

| Change for `slc playbook` users | Reason and migration |
| --- | --- |
| Every compile performs the selected phases anew. No Update, Reuse, `up to date` or `--rebuild`. | The workflow has no cross-run scheduler. A successful rerun can overwrite edited intermediates. |
| A refused pipeline preserves the previous bundle and prints no resume command. | Copy the verified files listed in the refusal report [[compiler-playbooks-7](../packages/compiler-playbooks.md#compiler-playbooks-7)] into a clean artifact directory, keeping their relative paths. Run remaining phases by name. For prefix, use `--upstream <entry-source> -o <art-dir>/<basename>.gears.md` so the next phase can read the result [[pipeline-45](../packages/pipeline.md#pipeline-45)] [[pipeline-33](../packages/pipeline.md#pipeline-33)]. Finish with `slc playbook <entry-source> --complete`, adding `--link <runtime-target>` for a nondefault runtime [[completion-1](../packages/completion.md#completion-1)]. A full rerun starts over. |
| An explicit `-o` or pipeline `target` also skips generated tests and checker support, even at the canonical link path. | The override requests a checked link without a runnable entry or test bundle [[verification-2](../packages/verification.md#verification-2)]. Omit it to generate the bundle, or use `--complete` once all canonical inputs are present. |
| No phase pins, interpretation, `pipelinePath` or `SLC_PIPELINE_PATH` override. | Reviewed public entries replace local strategy selection. Compose another playbook to change the chain. |
| No `slc.config.yaml` discovery or seeding, `--config` or `SLC_*` settings, including `modelDefaults`, Reviewer and legacy coverage settings. | Configure Captain, players and phase bindings in `playbook.config.yaml` or `--with` fragments. Enable review per phase. The CLI rejects obsolete flags and ignores old files and variables. |
| A first run without `playbook.config.yaml` fails with setup guidance. | Supply a working Captain as well as players. Captain control and adjudication can add model calls and cost. Playbook supplies model defaults. |
| Phase events remain on stderr, without the 30-second heartbeat guarantee. | SLC relays host progress and no longer times directory executors on this path. |
| Library configuration changes. | Pass the public invocation options directly to `runSlc`. Set `SPEX_HOME` to isolate Playbook configuration. Keep `buildSlcDeps` and injected phase executors for directory pipelines only. |
| Player continuity, native skill discovery and timeouts follow the host. | The directory transport's stall watchdog, fresh Reviewer conversation per call and working-agent skill suppression no longer apply. Bind distinct player ids for separate contexts. |
| Script execution needs a POSIX `sh`, including on native Windows. | Use a compatible shell such as Git's `sh`. Other hosts also need the matching SLC tool for the deterministic operations. |

Require a Playbook release providing the noninteractive lifecycle and both post-23.0.0 fixes before shipping the workflows.
An invoking step that repeats needs `reenter: true` [[6]], and a classified interrupt must accept `bossIntent` [[7]].
No new Spex package kind is required.
The IDE can stay on Playbook 21 and SLC 0.25 for now.
Hosting these schema-4 packages requires the adopted Playbook release.

## References

[1]: https://github.com/sublang-ai/spex/blob/9e049a2b08c3688323c0406b26c2f62a3b2f9a89/specs/decisions/274-package-kinds-belong-to-no-single-tool.md "Spex DR-274, package kinds and companions"
[2]: https://github.com/sublang-ai/playbook/blob/v23.0.0/slc/link.md#script-execution "Playbook script execution"
[3]: https://github.com/sublang-ai/playbook/blob/v23.0.0/docs/configuration.md "Players, roles, options and launch modules"
[4]: https://github.com/sublang-ai/playbook/blob/v23.0.0/slc/link.md#L855-L863 "Structured settlement and ordered trace delivery"
[5]: https://github.com/sublang-ai/playbook/blob/v23.0.0/slc/gears2fsm.md#nested-playbook-calls "Nested calls and terminal failure"
[6]: https://github.com/sublang-ai/playbook/commit/6d05d9f32096da47d5a19d9864d8bfc62ddfbf8d "Restart actors on same-step outcomes"
[7]: https://github.com/sublang-ai/playbook/commit/a24eb54e33b06fce241b5a6cdbb1d703fa6d42a1 "Accept text on classified interrupts"
[8]: https://github.com/sublang-ai/playbook/blob/v23.0.0/slc/gears2fsm.md#L875-L926 "Mandatory Boss-reply continuation"
