<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-076: A Pipeline Is Extended Through Playbooks

## Status

Proposed (2026-12-24).

## Context

A pipeline is one directory of phase definitions [[pipeline-17](../packages/pipeline.md#pipeline-17)], chained by the formats each declares [[pipeline-4](../packages/pipeline.md#pipeline-4)].
The reserved `playbook` pipeline uses Playbook's own definitions ([DR-009](009-slc-playbook-pipeline-compilation.md)), taken from the installed package unless a pipeline search root holds a `playbook` directory [[self-hosting-9](../packages/self-hosting.md#self-hosting-9)].
An author who wants that pipeline with one more step has two ways today: change Playbook's definitions, or keep a changed copy of the directory on a pipeline search root, named `playbook` or under another name.

Four designs were weighed for another way.

| Design | Finding |
| --- | --- |
| Publish the whole pipeline as a spec package | A spec package holds specs, skills, playbooks and applets, and a pipeline is none of them [[1]]. |
| Let a second directory add or replace phase files | The three format-changing definitions cite each other in cycles, so an added or replaced file can disagree with the ones it left alone, and nothing checks them as one set. |
| Publish each phase as a spec package of a new kind, chained by formats | The package manager would carry a kind only this compiler reads, and the same dependence between definitions holds. |
| Publish a phase others may call as a playbook | A playbook is already a kind of entry, hosts already run and call it, and this compiler already compiles it. |

A compiled phase artifact is already a playbook ([DR-005](005-slc-self-hosting-meta-pipeline.md)).
SLC runs it as a non-interactive root phase host, with no roles and no nested calls ([DR-011](011-playbook-1-0-captain-contract-adoption.md), [DR-024](024-playbook-10-schema-3-adoption.md)).
That artifact has no registry entry, so no Playbook host runs it.
The pipeline as a whole is not a playbook: SLC orders the phases, schedules the passes and runs the checks between them.

On 2026-12-24 the owner decided that the package manager gets no kind for this compiler, and asked whether a phase can be a playbook instead.

## Decision

- SLC adds no way for one pipeline to extend another: no pipeline package, no overlay directory and no phase package.
- A pipeline stays one directory of definitions that are written, checked and versioned together.
- A step added before or after a pipeline is a playbook.
  Its source says to do the step and to run the compiler, in the order the step needs.
  It is published under `playbooks/<id>` in a spec package [[1]] and compiled by `slc playbook` as any playbook is.
- A phase other projects may call is written as a playbook source and published the same way.
  A phase only its own pipeline uses stays a definition in that pipeline's directory.
- A step between two phases of a pipeline belongs in that pipeline's directory, contributed to its owner or kept in a copy.
  A copy of the `playbook` pipeline keeps that name on a search root, which keeps its entry module, generated tests and default link target [[self-hosting-9](../packages/self-hosting.md#self-hosting-9)].
- SLC stays a root phase host for its own phases.
  It runs no nested playbook, and its runner, checks and build history are unchanged.

## Consequences

- No pipeline, format or host behavior changes in SLC.
- An extension runs in a Playbook host, so each run pays that host's control calls beside the compiler's own.
- A step that calls `slc` by name runs whichever version the machine finds.
  The compiler is an npm tool, so no spec-package dependency fixes its version.
- A script step exists only where Playbook's optimize pass derives one from the source's wording [[2]].
  Its output reaches no later step of the run, and the playbook branches on its exit status alone [[3]].
- A phase published as a playbook runs without SLC's checks between phases, and its caller passes the file paths in the call's text.
- A playbook that runs the phases one at a time gets no entry module or generated tests from those commands.
  It finishes with `slc playbook <source> --complete`, which writes them for artifacts at their canonical names ([DR-054](054-deterministic-bundle-completion.md)).
- A copy under another pipeline name gets no default link target, entry module, generated tests or completion.
- The author of a copy brings it in step with each release of the original.
- The route depends on three things outside SLC.
  The first two do not hold today, and each is the Playbook host's or the package manager's to decide:

  | Need | Why |
  | --- | --- |
  | A playbook may leave files uncommitted, and one that claims no repository effect runs without Git | A compiler playbook writes files and makes no commit. |
  | `playbook run` reports a run that failed in its exit status | The reply is prose and `--json` carries no outcome, so a script or a continuous-integration job has nothing else to branch on. |
  | A called playbook is the version the caller's package locked | A call names a playbook by its id alone. |

## References

[1]: https://github.com/sublang-ai/spex/blob/ae07cf12a648638324ec6c952efcda355931e2b3/specs/packages/environments.md#environments-1 "Spex release layout and entry kinds"
[2]: https://github.com/sublang-ai/playbook/blob/196f5ffff10f8399777cf115128df8debf9dd4a0/specs/decisions/016-script-actors-and-optimize-pass.md "Playbook: script actors and the optimize pass"
[3]: https://github.com/sublang-ai/playbook/blob/196f5ffff10f8399777cf115128df8debf9dd4a0/specs/decisions/106-a-script-step-records-its-output.md "Playbook: a script step records its output"
