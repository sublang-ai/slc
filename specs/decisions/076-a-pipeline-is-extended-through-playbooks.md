<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-076: A Pipeline Is Extended Through Playbooks

## Status

Accepted (2026-12-24); revised (2026-12-24).

## Context

A pipeline is one directory of phase definitions [[pipeline-17](../packages/pipeline.md#pipeline-17)], chained by the formats each declares [[pipeline-4](../packages/pipeline.md#pipeline-4)].
The reserved `playbook` pipeline uses Playbook's own definitions ([DR-009](009-slc-playbook-pipeline-compilation.md)), taken from the installed package unless a pipeline search root holds a `playbook` directory [[self-hosting-9](../packages/self-hosting.md#self-hosting-9)].
An author who wants that pipeline with one more step has three ways today.
One is to change Playbook's definitions.
Another is to keep a changed copy of the directory on a pipeline search root, named `playbook` or under another name.
The third is to run the phases one at a time with steps of the author's own between them, then link and complete ([DR-054](054-deterministic-bundle-completion.md)).

Four designs were weighed for another way.

| Design | Finding |
| --- | --- |
| Publish the whole pipeline as a spec package | A spec package holds specs, skills, playbooks and applets, and a pipeline is none of them [[1]]. |
| Let a second directory add or replace phase files | The three format-changing definitions cite each other in cycles, so an added or replaced file can disagree with the ones it left alone. SLC checks their formats, chain and controller contract, and nothing checks their prose for agreement. |
| Publish each phase as a spec package of a new kind, chained by formats | The package manager would carry a kind only this compiler reads, and the same dependence between definitions holds. |
| Publish a phase others may call as a playbook | A playbook is already a kind of entry, hosts already run and call it, and this compiler already compiles it. |

A compiled phase artifact is already a playbook ([DR-005](005-slc-self-hosting-meta-pipeline.md)).
SLC runs it as a non-interactive root phase host with no nested calls, and a schema-3 phase has no roles ([DR-011](011-playbook-1-0-captain-contract-adoption.md), [DR-024](024-playbook-10-schema-3-adoption.md)).
That artifact has no registry entry, so no Playbook host runs it.
The pipeline as a whole is not a playbook: SLC orders the phases, schedules the passes and runs the checks between them.

On 2026-12-24 the owner decided that the package manager gets no kind for this compiler, and asked whether a phase can be a playbook instead.
The owner also asked whether a full run should start at a later phase where the file given is named as an intermediate artifact.
Such a name is a legal entry source today [[pipeline-6](../packages/pipeline.md#pipeline-6)], and a name alone settles neither the passes still to run nor the Source the checks and the entry module need.

## Decision

- SLC adds no way for one pipeline to extend another: no pipeline package, no overlay directory and no phase package.
- A pipeline stays one directory of definitions that are written, checked and versioned together.
- **An extension uses what exists, chosen by what the step is.**

  | The step | The way |
  | --- | --- |
  | An optional change of one intermediate format | A pass in the pipeline's directory [[pipeline-32](../packages/pipeline.md#pipeline-32)] |
  | A required change or check | The phase that owns it, a compiler check, or a revised chain in the pipeline's directory |
  | Work before or after a compile | A script, a continuous-integration step or a playbook that runs the compiler |
  | Work between two phases | The phases run by name, with the caller's own steps between them, then the link and, for the `playbook` pipeline, `--complete` ([DR-054](054-deterministic-bundle-completion.md)) |
  | A variant of the whole pipeline | A complete directory on a pipeline search root |

- A wrapping playbook is the way where the extension needs players, questions to Boss, recovery or calls to other playbooks.
  It is not required of a step that a script can do.
- **A script judges an extension by what it produced.**
  A successful `playbook run` establishes that its turn settled and its reply was presented [[4]].
  SLC asks Playbook for no exit status or structured output that says whether the work succeeded.
  The caller checks the product it requires.
  Where the extension must tell its caller more, its author defines how the caller receives it.
  A caller that needs a playbook's typed result or its handling of questions calls it from a wrapping playbook.
- **A phase other projects may call is a playbook.**
  Its author writes it as a playbook Source, compiles it with `slc playbook` and publishes it under `playbooks/<id>` in a spec package with a registry module a host can find [[1]].
  A phase only its own pipeline uses stays a definition in that pipeline's directory.
- **A pipeline directory may travel in a spec package.**
  It ships as companion files of one of the package's entries, and its user puts the installed folder that holds the pipeline's directory on the pipeline search path.
  SLC resolves no package and learns nothing of the package manager.
- A copy of the `playbook` pipeline keeps that name on a search root, which keeps its entry module, generated tests and default link target [[self-hosting-9](../packages/self-hosting.md#self-hosting-9)].
- SLC stays a root phase host for its own phases.
  It runs no nested playbook, and its runner, checks and build history are unchanged.
- **A full run starts at the entry phase.**
  `slc <pipeline> <file>` reads the file as the pipeline's entry source, whatever its name.
  It gains no rule that starts at a later phase and refuses no name it accepts today.
  A phase run by name is how a caller starts later.
- **A call names a playbook by its id.**
  SLC and Playbook add no check of a called playbook's package or version.
  Which package provides an enabled id is the host's to settle, and a host that promises a package its declared dependency checks that itself.

## Consequences

- No pipeline, format or host behavior changes in SLC.
- A playbook extension runs in a Playbook host, so each run pays that host's control calls beside the compiler's own.
- A step that calls `slc` by name runs whichever version the machine finds.
  The compiler is an npm tool, so no spec-package dependency fixes its version.
- A script step exists only where Playbook's optimize pass derives one from the source's wording [[2]].
  Its output reaches no later step of the run, and the playbook branches on its exit status alone [[3]].
- A phase published as a playbook runs without SLC's checks between phases, and its caller passes the file paths in the call's text.
- The entry module SLC writes is not the registry module a package needs: it points at a build record that folder capture leaves out [[1]].
  Today the IDE writes that module when it compiles a playbook, and an author at the command line writes it by hand.
- A lock does not bind a call.
  Two packages in one environment can each hold a playbook of one id where one is exported under another name, and a project's playbook takes the place of a global one of the same id.
- A pass keeps its format, runs in the order of pass names, is skipped by `--no-optimize` and may be reused without running.
  So it cannot carry a required check or a step with an effect outside its target.
- Named phase runs write no entry module or generated tests.
  `slc playbook <source> --complete` writes them for artifacts at their canonical names and leaves the build history as it was.
- An eligible incremental run reuses an edited intermediate without running its producer where an active build history matches that phase's inputs.
  Otherwise the producer may run again over the edit.
  An author who must keep an intermediate as edited runs the remaining phases by name.
  For the `playbook` pipeline, `--complete` then finishes a consistent bundle at the canonical names.
- A copy under another pipeline name gets no default link target, entry module, generated tests or completion.
- A copy named `playbook` also takes the place of the reserved definitions SLC compiles its own phases from, and two search roots that each hold one are refused.
- A copy of the installed definitions runs interpreted until its author adds pins: they ship without any.
- The author of a copy brings it in step with each release of the original.
- One use of the playbook route waits on Playbook and is decided there: a player of the extension that leaves changes Git sees uncommitted, or works where there is no Git, needs a playbook that makes no repository claims.
- A successful `playbook run` does not establish that the extension completed or that its product meets the caller's requirements.
  A caller checks that the product belongs to this run where a stale one could survive a failed attempt.
  Where the extension has effects outside its files, its author owns how they are identified and checked before work is repeated.
- An extension whose result is its run and not a file, such as a review or an inspection, is called from a wrapping playbook or reports through a channel its author defines.
  A general way to run a named playbook from a program and receive its typed result is not decided here.

## References

[1]: https://github.com/sublang-ai/spex/blob/ae07cf12a648638324ec6c952efcda355931e2b3/specs/packages/environments.md#environments-1 "Spex release layout and entry kinds"
[2]: https://github.com/sublang-ai/playbook/blob/196f5ffff10f8399777cf115128df8debf9dd4a0/specs/decisions/016-script-actors-and-optimize-pass.md "Playbook: script actors and the optimize pass"
[3]: https://github.com/sublang-ai/playbook/blob/196f5ffff10f8399777cf115128df8debf9dd4a0/specs/decisions/106-a-script-step-records-its-output.md "Playbook: a script step records its output"
[4]: https://github.com/sublang-ai/playbook/blob/196f5ffff10f8399777cf115128df8debf9dd4a0/specs/packages/playbook-cli.md#playbook-cli-18 "Playbook: the non-interactive run"
