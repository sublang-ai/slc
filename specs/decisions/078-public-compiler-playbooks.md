<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-078: Public compiler playbooks

## Status

Accepted (2026-12-29); revised (2026-12-29).
Amends [DR-001](001-slc-pipeline-layout-naming-invocation.md), [DR-002](002-slc-link-phases.md), [DR-003](003-slc-phase-execution.md), [DR-004](004-slc-interpreted-phase-execution.md), [DR-005](005-slc-self-hosting-meta-pipeline.md), [DR-006](006-slc-configuration-sources.md), [DR-009](009-slc-playbook-pipeline-compilation.md), [DR-013](013-normalize-and-pass-phases.md), [DR-014](014-cwd-output-invocation-defaults-entry-emission.md), [DR-015](015-first-run-config-seeding.md), [DR-019](019-compile-progress-stall-watchdog.md), [DR-021](021-incremental-compilation.md), [DR-022](022-two-agent-reviewed-compilation.md), [DR-023](023-host-settled-link-object-imports.md), [DR-024](024-playbook-10-schema-3-adoption.md), [DR-031](031-measured-compilation-performance.md), [DR-032](032-noninteractive-source-clarification.md), [DR-033](033-early-conformance-and-mechanical-repair.md), [DR-044](044-artifact-owned-entry-options.md), [DR-054](054-deterministic-bundle-completion.md), [DR-059](059-compiler-calls-turn-native-skills-off.md), [DR-062](062-independent-ultracode-configuration.md), [DR-063](063-adapter-model-defaults-and-subagent-selection.md), [DR-064](064-runtime-owned-model-defaults.md), [DR-068](068-standalone-compilation-environment.md), [DR-071](071-fsm-coverage-scope.md), [DR-072](072-cligent-host-dependencies.md), [DR-074](074-subagent-models-only-by-choice.md), [DR-075](075-format-checks-follow-the-format.md), [DR-077](077-playbook-schema-4-adoption.md).

## Context

A compiler such as skillc needs to add a step before or after SLC, or call just one phase with its own players.
A phase author should need only the file names, the transformation definition and the checks for that product.

## Decision

Publish `sublang/slc-compile` and its five phases as ordinary Playbook 23 workflows [[compiler-playbooks-1](../packages/compiler-playbooks.md#compiler-playbooks-1)].
Build the workflows with the two compiler fixes for invoking-step reentry and classified-interrupt text.
No engine change or registry hooks are needed.
The pipeline owns ordering, normalization and optional prefixing [[compiler-playbooks-2](../packages/compiler-playbooks.md#compiler-playbooks-2)].
Like any other caller, it sends short labelled text and consumes a typed result naming the produced files or the failed phase and reason [[compiler-playbooks-7](../packages/compiler-playbooks.md#compiler-playbooks-7)].
A wrapper can pass the returned files straight to its own next step.

Each phase writes its named target directly.
Its script steps run SLC’s deterministic checks and compare the inputs before and after work [[compiler-playbooks-9](../packages/compiler-playbooks.md#compiler-playbooks-9)].
Mechanical findings and optional review share two corrections by the same Coder [[compiler-playbooks-10](../packages/compiler-playbooks.md#compiler-playbooks-10)].
Finish a canonical bundle with the existing agentless `--complete` operation [[completion-3](../packages/completion.md#completion-3)].
Pass the original filename to the canonical link check and completion so both apply the same entry omission rule [[self-hosting-15](../packages/self-hosting.md#self-hosting-15)] even after normalization.
An explicit linked target requests just the link and intermediates.

Workers ask Boss in the ordinary course of work and continue with the answer [DR-032](032-noninteractive-source-clarification.md).
Only the noninteractive SLC launcher stops at a pending question, reports it and discards its private session [[compiler-playbooks-5](../packages/compiler-playbooks.md#compiler-playbooks-5)].
Use Playbook’s Captain, players, per-phase role bindings and review settings [[compiler-playbooks-4](../packages/compiler-playbooks.md#compiler-playbooks-4)].
Keep directory execution and its pins, configuration and incremental scheduling for directory pipelines, including `slc slc`.

## Consequences

| Protection or convenience forgone | Why |
| --- | --- |
| Preservation of the previous bundle and recovery copies | A refusal or abort can leave a mixture of old and new files. They stay available for inspection and named reruns. Restoring a whole bundle would require staging and cleanup on paths where no further step runs. Only successful completion publishes a new managed manifest [DR-068](068-standalone-compilation-environment.md). That manifest is the entire build record for the loader. |
| Proof of each product’s origin, freshness or continued identity after return | The phase checks the live file. This catches invalid content, but cannot prove a valid file was freshly written or prevent later edits. Per-call archives, receipts and caller digest checks would burden every composition. Completion checks the selected files and controller definitions again [DR-054](054-deterministic-bundle-completion.md). It cannot detect that identical FSM bytes were previously checked under another contract. |
| Support for embedded line breaks in file arguments | One line per value keeps calls readable and unambiguous. Spaces, quotes and shell characters pass literally. |
| Detection of arbitrary writes and changes during an interrupted run | Destination checks and local input comparisons catch accidental overwrites. Derived paths are checked before emission, so a collision can cost phase work. A complete audit would need control over worker and host exits and still would not sandbox the worker. |
| Exact tool and child identity checks at every call | Packages pin their dependencies and the launcher supplies its own executable. Other hosts choose their modules and provide the matching `slc` on `PATH`. These are installation responsibilities. |
| Automatic public link import rewriting | A wrong object edge is a concrete finding. The ordinary correction loop can fix it and the checker can remain read-only. |

Public runs start fresh.
Replace `--rebuild`, pipeline overrides and SLC agent settings with ordinary composition and Playbook configuration.
Use `--with` for configuration fragments and distinct player ids for independent conversations.
Progress, timeouts and worker context follow the host.
Scripts need a POSIX `sh`, including on Windows.
