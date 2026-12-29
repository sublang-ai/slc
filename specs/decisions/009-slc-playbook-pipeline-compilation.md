<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-009: SLC `playbook` Pipeline Compilation and Verification

## Status

Accepted; revised (2026-12-26).
Amended by [DR-011](011-playbook-1-0-captain-contract-adoption.md), [DR-012](012-playbook-routing-control-separation.md), [DR-014](014-cwd-output-invocation-defaults-entry-emission.md), [DR-065](065-compiled-gears-as-a-spec-package.md), [DR-068](068-standalone-compilation-environment.md), [DR-071](071-fsm-coverage-scope.md), [DR-078](078-public-compiler-playbooks.md).

## Context

`slc playbook <source>` should compile a domain workflow description through the `playbook` pipeline.
With `--link <target>`, it should produce a runnable Playbook runtime comparable to the manual reference [[3]] at `../playbook/reference/sdlc/code.playbook/`.
The reserved `slc` meta-pipeline ([DR-005](005-slc-self-hosting-meta-pipeline.md)) already compiles phase and link definitions into `playbook` artifacts using Playbook's authored `slc/` definitions (`text2gears`, `gears2fsm`, `link`), which describe a generic procedure-to-runtime compilation.
Playbook 0.9.0 [[1]] owns the `playbook` linked format and the `PlaybookRuntime` contract, and ships a generic playbook CLI and registry [[2]] that performs a compiled runtime against host-supplied agents.

## Decision

### Public invocation

The `playbook` command uses the artifact naming and invocation forms of [DR-001](001-slc-pipeline-layout-naming-invocation.md) and [DR-002](002-slc-link-phases.md).
The pipeline and its phases run as public playbooks under [DR-078](078-public-compiler-playbooks.md).

### Compile output versus host-performing infrastructure

`slc`'s compile output for the `playbook` pipeline is the compile-chain artifacts (the `gears` intermediate and the `fsm` object) and, with linking, the `playbook` linked module — a `createPlaybookRuntime` factory per [DR-005](005-slc-self-hosting-meta-pipeline.md).
The reference's captain shell, `bin/playbook.js` launcher, and config template are `@sublang/playbook` host-performing infrastructure [[2]]; `slc` does not emit them, and emits only the registry entry ([DR-014](014-cwd-output-invocation-defaults-entry-emission.md)).
For eligible invocations [[verification-2](../packages/verification.md#verification-2)] the compiler also emits a verification bundle beside the artifacts.

Performing the produced SDLC workflow itself — hosting the compiled runtime against live Boss and agents — is the Playbook host's role [[2]] and is out of `slc`'s scope.

### Reserved-link handling covers the `playbook` link

Playbook's authored `link.md` declares `## Formats` (`fsm` `.ts` → `playbook` `.ts`) but no `## Link Targets`, because target validation for the `playbook` format is Playbook-owned ([DR-002](002-slc-link-phases.md), [[self-hosting-2](../packages/self-hosting.md#self-hosting-2)]).
The `## Link Targets` exception applies to the Playbook-authored `playbook`-format link wherever it is used — both the reserved `slc` pipeline and the `playbook` pipeline — not narrowly to the name `slc`.
The rule that the linked format token differ from the object source token ([[pipeline-19](../packages/pipeline.md#pipeline-19)]) still holds.

### Verification is deterministic and artifact-derived

Every build checks artifact fidelity without an agent.
A full public build without a linked output override also generates tests deterministically from the GEARS, FSM and linked runtime [[verification-2](../packages/verification.md#verification-2)].
An explicit linked output skips test generation while retaining the build checks ([DR-014](014-cwd-output-invocation-defaults-entry-emission.md)).
The invariants, modeled on the reference, are:

- GEARS↔FSM conformance: each action item ([DR-065](065-compiled-gears-as-a-spec-package.md)) maps to one executable working leaf carrying the item's actor kind and verbatim prompt or child-input body; delegated player leaves also carry the player binding, while direct Captain leaves carry none ([DR-011](011-playbook-1-0-captain-contract-adoption.md)), and `needsBossReply` results are present where the definition requires them.
- FSM introspection: every action item maps to exactly one executable leaf; every node in a structured machine carries a non-empty explicit state id and matching `meta.playbook.stateId`; and the hierarchy, both config path and public id, state types, tags, parallel joins, actor kinds, and per-node transition surfaces are pinned so unintended topology or runtime-visible identity changes are caught.
- Prompt contract: each Captain state wires the declared context fields, substitutes the declared placeholders, and orders labelled blocks as the link definition requires.
- FSM coverage: check declared results and ordered transitions for conclusive local defects; report unresolved coverage as information under [DR-071](071-fsm-coverage-scope.md).

Verification shall traverse nested and parallel state nodes through their public stable metadata rather than assume every state is a root child or that every snapshot value is scalar.
Flat machines shall retain their existing deterministic verification representation so adding structured support does not churn reviewed artifacts that did not change.

The tests verify structural faithfulness of artifacts to source, not domain behavior, and live beside the artifacts under `<basename>.playbook/`.
A run that generates tests shall also emit the exact compiled SLC checker module closure under that artifact directory and make every generated test import it relatively, so the tests remain bound to the checker that produced them and run in a destination project without installing SLC.
The closure shall leave `xstate` external, resolved like the compiled FSM's own runtime from the artifact's managed environment ([DR-068](068-standalone-compilation-environment.md)).
The verification contract is the `verification` spec package.

## Consequences

- The compiler runs the compiler playbooks. The caller chooses where to run the resulting workflow.
- Deterministic, artifact-derived verification makes a judgment-produced artifact auditable on every build.
- Generalizing the reserved-link exception avoids a per-pipeline `## Link Targets` table for Playbook-owned links.

## References

[1]: https://github.com/sublang-ai/playbook/blob/v0.9.0/slc/link.md "Playbook slc/link.md: FSM-to-runtime contract (v0.9.0)"
[2]: https://github.com/sublang-ai/playbook/blob/v0.9.0/specs/decisions/009-generic-playbook-cli-and-registry.md "Playbook generic playbook CLI and registry (v0.9.0)"
[3]: https://github.com/sublang-ai/playbook/tree/v0.9.0/reference/sdlc/code.playbook "CODE manual Playbook reference (v0.9.0)"
