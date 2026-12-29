<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-075: Format Checks Follow the Format

## Status

Accepted (2026-12-23); revised (2026-12-23).
Amends [DR-002](002-slc-link-phases.md), [DR-013](013-normalize-and-pass-phases.md), [DR-029](029-source-fidelity-gate.md), [DR-033](033-early-conformance-and-mechanical-repair.md).
Amended by [DR-077](077-playbook-schema-4-adoption.md), [DR-078](078-public-compiler-playbooks.md).

## Context

Three runs of the built compiler over scratch pipeline copies, with a stub executor and no model call, each ended without the finding a host check exists to report.

| Pipeline | What ran | What was missed |
| --- | --- | --- |
| A format-changing phase added after the chain's exit, beside a `link.md` declaring `fsm` as its object source | The full run with `--link` handed the new exit artifact to the link phase. | The host selected its link checks by the object's filename suffix. No object matched, so link fidelity, the strict FSM type check and the continuation preflight were all dropped and the run reported success. |
| A `gears` pass after `text2gears` | The pass rewrote a line the Source authored. | Source fidelity ran only where the step's source was `text`. The rewritten GEARS reached `gears2fsm` with no finding. |
| A format-preserving pass on `fsm` | The host stated the FSM check operation to the pass's agent. | The operation named the pass's own FSM source as its GEARS operand, and the pass's output had no conformance check against any GEARS. |

Only retained-bundle completion compared the link's declared source format and checked the canonical GEARS against the Source ([DR-054](054-deterministic-bundle-completion.md)), which a compile does not run.

Each check was bound to one phase shape: a `text` source, a `gears` source, or a filename suffix.
A format's contract holds for whichever step writes or hands over that format, so a step outside the expected shape left the format unchecked.

## Decision

- A full-pipeline link is refused before any phase runs unless the compile chain's exit phase declares as its target the format token and extension that `link.md` declares as its object source [[pipeline-43](../packages/pipeline.md#pipeline-43)].
  The diagnostic names both declarations.
  [DR-002](002-slc-link-phases.md) lets a link definition accept further object formats in prose, which the host cannot read, so the host hands over only the declared one.
  A direct `.link` invocation is unchanged: its objects remain the link phase's to validate.
- A pass produces its format.
  The host checks a pass's output as it checks the output of the phase producing that format, against the same reference input, and returns findings to the pass's own Coder under the bounded repair of [DR-033](033-early-conformance-and-mechanical-repair.md):

  | Pass format | Check | Reference input |
  | --- | --- | --- |
  | `gears`, after a text-to-GEARS phase gated by [DR-029](029-source-fidelity-gate.md) | Source fidelity, beside the GEARS contract checks [DR-035](035-gears-contract-at-producer.md) already runs on a pass [[phase-execution-73](../packages/phase-execution.md#phase-execution-73)] | The Source that text-to-GEARS phase read in the same invocation |
  | `fsm`, in a pipeline whose chain produces `fsm` from `gears` | The FSM producer checks [[phase-execution-74](../packages/phase-execution.md#phase-execution-74)] | The GEARS the producing step read in the same invocation, otherwise the compatible `<basename>.gears.<ext>` sibling |

- A pass run alone is handed its reference input, the file its format was produced from however many passes ran in between and never an earlier pass's output in the same format, with `--upstream <path>` [[pipeline-45](../packages/pipeline.md#pipeline-45)]: the Source for a `gears` pass, and for an `fsm` pass the GEARS, which then takes precedence over the sibling.
  The option is refused wherever the host checks the output against no other file.
  It is also refused where it names the pass's own source: checked against that file, a defect the source already carries passes, or the output fails on findings no agent can repair.
- Where the run of a pass checked against a reference input, or the recheck of its retained output, fails, the failure report names that input [[phase-execution-78](../packages/phase-execution.md#phase-execution-78)], so a wrong one is visible beside the findings it caused.
- The resume line of a run that stopped at a pass checked against a reference input names that input with `--upstream`, so the resumed pass is checked against the same file and the run publishes no recovery state ([DR-021](021-incremental-compilation.md)).
  A pass run alone has no link target, so a check that needs the target is not made on resume; a full-link run that executes the pass makes it.
- A `gears` pass run alone without the option carries no Source-fidelity check, since no Source can be found from a GEARS file.
- An `fsm` pass whose GEARS is not a file is refused before any agent runs, because its required check has no evidence.
  One whose GEARS fails the GEARS contract is refused as that GEARS's consumer is ([DR-035](035-gears-contract-at-producer.md)), because the pass cannot repair it.
- A pass on a format whose producing phase has no host check gains none.
- The reference input a pass is checked against stays protected through the pass's run and checks, like the pass's own source.
- The check operation stated to a performing agent names a GEARS operand only where the step has one: the GEARS its FSM is checked against, never the step's own source by position.
- Directory pipeline build-history identities are unchanged ([DR-021](021-incremental-compilation.md)).
  A pass's reference input is not part of the pass's identity, so a reused pass output is retained without a new check.

## Consequences

- An alteration is reported at the step that made it, while its artifact is still that step's writable target, and no later phase reads it.
- A pipeline whose link accepted the chain's exit format only through prose must declare that format as the link's object source before it can link in a full run.
  Direct linking of such objects still works.
- Each pass costs one more deterministic check: a pure text function for `gears`, the isolated producer check for `fsm`.
- A producing phase's reference input is its own source, so a changed reference always re-executes it.
  In a directory pipeline a pass is the first step whose reference lies outside its identity.
  A pass output reused from history is not rechecked against a changed Source or GEARS whose change left the pass's own input byte-identical.
  `--rebuild` rechecks it in a directory pipeline.
  Compiler playbooks execute passes afresh and retained-bundle completion checks the canonical artifacts.
- An authored fragment is the Source's to word ([DR-029](029-source-fidelity-gate.md)), so a `gears` pass that rewrites one now fails at the pass.
  Retained-bundle completion already rejected that canonical GEARS.
- Where a pipeline's entry format is `gears`, the GEARS of its FSM is the invocation Source, so an `fsm` pass run alone there needs `--upstream` unless that Source is the FSM's `<basename>.gears.<ext>` sibling.
- A `gears` pass run alone without `--upstream` remains unchecked against any Source.
- A wrong file named with `--upstream` that is not the pass's own source, such as a copy of it or an earlier pass's output, is not refused, and a `gears` pass can then succeed against it.
- The reserved `slc` meta-pipeline keeps its exemption from Source fidelity.
- Runs that previously succeeded can now be refused, which increments MINOR while SLC is at major version zero [[release-1](../packages/release.md#release-1)].
