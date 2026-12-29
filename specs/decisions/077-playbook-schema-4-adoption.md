<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-077: Adopt Playbook Artifact Schema 4

## Status

Accepted (2026-12-25); revised (2026-12-26).
Amends [DR-005](005-slc-self-hosting-meta-pipeline.md), [DR-013](013-normalize-and-pass-phases.md), [DR-014](014-cwd-output-invocation-defaults-entry-emission.md), [DR-024](024-playbook-10-schema-3-adoption.md), [DR-027](027-complete-playbook-10-activation.md), [DR-028](028-contract-based-adoption-without-recompilation.md), [DR-029](029-source-fidelity-gate.md), [DR-044](044-artifact-owned-entry-options.md), [DR-052](052-prefixed-prompt-acceptance.md), [DR-056](056-source-role-names.md), [DR-071](071-fsm-coverage-scope.md), [DR-075](075-format-checks-follow-the-format.md).
Amended by [DR-078](078-public-compiler-playbooks.md).

## Context

Playbook 23.0.0 takes the repository out of its runtime [[1]].
A player's step declares no repository outcome, and a playbook that needs Git does that work in its own script steps.
Its definitions gain two forms a Source can state: a command to run, whose output the workflow may keep [[2]], and a delivery milestone [[3]].
They lose the optimize pass, which guessed commands from prose.
Artifacts carry schema 4, and its engine refuses schema 3.
Their factory takes the configured options alone, and their session names the working directory [[4]].

SLC checks what a compile produces, so it must read the new forms.
Three facts bear on how:

- SLC's peer is one Playbook major, and a machine's structure is the same in schemas 3 and 4.
- A fault in how a Source states a command cannot be repaired by the agent whose output is checked: that agent may not edit the Source.
- SLC keeps its own copy of Playbook's Source checker, and each change on one side must be repeated by hand on the other.

## Decision

### The artifact contract

- **Schema 4 replaces schema 3 in place.**
  No profile, flag or path for schema 3 remains, and one constant holds the number.
  The older profiles are not touched.
  [DR-010](010-playbook-runtime-contract-evolution.md), [DR-040](040-early-continuation-input-contract.md), [DR-058](058-topology-bound-boss-questions.md) and [DR-069](069-controller-completion-coverage.md) only change the name they give the profile or schema.
- **A script step comes only from a command the Source states.**
  Its state hands the runtime the command as written and the retained values its placeholders name, and says whether it keeps the command's output.
  SLC checks all three against the GEARS item [[verification-15](../packages/verification.md#verification-15)], and counts the kept output as part of the script's closed result [[verification-16](../packages/verification.md#verification-16)].
- **A milestone is the Source's from end to end.**
  The GEARS package declares exactly the milestones and relays the Source marks [[verification-25](../packages/verification.md#verification-25)], and the machine annotates exactly those the package declares [[verification-95](../packages/verification.md#verification-95)].
- **A terminal result may carry the terminal record its final state declares** [[phase-execution-24](../packages/phase-execution.md#phase-execution-24)].

### The Source checks

- **What the Source alone shows to be wrong is refused before any agent runs**, where role names are checked [[phase-execution-69](../packages/phase-execution.md#phase-execution-69)].
  The finding names the line.
- Input normalization carries blockquotes, fenced blocks and parenthesized code markers unchanged, and SLC refuses a normalized text whose stated commands differ from the raw Source's [[phase-execution-79](../packages/phase-execution.md#phase-execution-79)].
- SLC repeats the rules of a Source's form, which are Playbook's, in its own checker.

### The host side

- **The linked factory receives the configured options and nothing else** [[phase-execution-49](../packages/phase-execution.md#phase-execution-49)] [[self-hosting-15](../packages/self-hosting.md#self-hosting-15)].
- **The session carries the absolute working directory** every script step runs in [[phase-execution-23](../packages/phase-execution.md#phase-execution-23)].
  A current entry accepts no directory of its own and falls back to none of the process.
- The directory phase host offers nothing of a repository, and a result that says an effect is unresolved is no result [[phase-execution-24](../packages/phase-execution.md#phase-execution-24)].
- **Every current link exports its option validator, new or retained** [[self-hosting-17](../packages/self-hosting.md#self-hosting-17)].
  The allowlist an entry once carried in its place knew only the directory.
- SLC uses no export of Playbook that serves only a host bound to a repository.

## Consequences

- An artifact compiled by an earlier SLC is compiled again.
  Whoever needs schema 3 stays on SLC 0.25 with Playbook 21.
- SLC's phase bundles and demo references are compiled again to schema 4, and are released together with their pins and the vendored definitions.
- A malformed command or milestone costs no agent call.
- A script item an optimize pass derived is refused.
- Directory pipelines discover passes in their directories.
  The public compiler calls the prompt-prefix playbook as its only optimization pass ([DR-078](078-public-compiler-playbooks.md)).
- A milestone marker or a prompt an agent loses, adds or changes while normalizing a raw Source is not detected: from there on the normalized text is the Source the checks hold to.
- The machine's milestones are compared by what they declare.
  Only a run shows that a script's milestone stands on the arm of its zero exit.
- A marker is read wherever it stands in prose, so a Source that only writes about markers is refused unless it writes them in a fenced block.
- A script state's `values` are checked by name and type.
  That each value is the one its producer kept shows only in a run, where Playbook refuses a missing value.
- A GEARS file given to `gears2fsm` alone is not checked for where a command's placeholders stand: that rule is read from the Source.
- The command rules hold for every artifact SLC checks, a historical `Players:` one included.
  No Playbook this version supports runs such an artifact.
- A change of a Source's form is made twice, in Playbook's checker and in SLC's.

## References

[1]: https://github.com/sublang-ai/playbook/blob/v23.0.0/specs/decisions/128-git-belongs-to-the-playbooks-that-need-it.md "Playbook: Git belongs to the playbooks that need it"
[2]: https://github.com/sublang-ai/playbook/blob/v23.0.0/slc/text2gears.md#script-behaviors "Playbook: script behaviors"
[3]: https://github.com/sublang-ai/playbook/blob/v23.0.0/slc/text2gears.md#delivery-milestones "Playbook: delivery milestones"
[4]: https://github.com/sublang-ai/playbook/blob/v23.0.0/slc/link.md "Playbook: link definition"
