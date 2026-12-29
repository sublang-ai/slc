<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-033: Early Conformance and Bounded Mechanical Repair

## Status

Accepted, revised (2026-12-29).
Amends [DR-004](004-slc-interpreted-phase-execution.md), [DR-029](029-source-fidelity-gate.md), [DR-030](030-link-fidelity-gate.md).
Amended by [DR-039](039-strict-fsm-boundary.md), [DR-040](040-early-continuation-input-contract.md), [DR-071](071-fsm-coverage-scope.md), [DR-075](075-format-checks-follow-the-format.md), [DR-078](078-public-compiler-playbooks.md).

## Context

A measured minimal compilation accepted an FSM that interpolated a runtime value into a prompt which the GEARS source required verbatim.
Linking spent 158 seconds before an existing fidelity check rejected it; the existing GEARS-to-FSM conformance checker identified the same defect in 46 milliseconds.
Deterministic findings currently reach the Coder only when an independent Reviewer is configured.

## Decision

- Apply GEARS-to-FSM conformance and artifact-schema resolution at that format boundary, before downstream work, including import failures as findings. The boundary also runs strict typing ([DR-039](039-strict-fsm-boundary.md)), continuation input checks ([DR-040](040-early-continuation-input-contract.md)), and local transition checks ([DR-071](071-fsm-coverage-scope.md)). Introspection snapshots belong to generated verification.
- Only established coverage findings enter the mechanical correction loop. Coverage gaps remain informational, including when the same check has findings ([DR-071](071-fsm-coverage-scope.md)).
- Use the actual full-link target's contract as schema evidence when available, otherwise the generated FSM's structural evidence; never substitute a compiler phase pin or a previous linked artifact.
- A missing continuation generation remains unclassified at pre-link conformance, which has no continuation composer to check; it still reports conflicting or invalid supplied schema evidence.
- Make mechanical correction available with the same Coder independently of optional semantic review: at most three checking rounds and two corrections, with numbered findings and, for directory pipelines, the existing private correction envelope.
- A clean mechanical result returns immediately unless independent review is enabled.
- Invoke review only after mechanical acceptance, within the same round bound, using a distinct bound Reviewer player in a compiler playbook and the lazily created Reviewer in a directory pipeline.
- Preserve control-call bypass, cancellation, source and definition immutability and generic checks. Handle questions at the host boundary [DR-032](032-noninteractive-source-clarification.md). Keep directory gate rechecks and check the public bundle at completion [DR-078](078-public-compiler-playbooks.md).
- Retain the repair default only after a live compile demonstrates useful recovery with artifact validation; report early rejection separately from successful compilation performance.

## Consequences

Invalid FSMs stop before expensive linking, and mechanically repairable mistakes can recover without an additional agent identity.
An already-valid unreviewed transformation needs one Coder call, and defects add at most two correction calls.
The compiler gains no new transformation semantics: phase definitions remain authoritative and boundary checks reuse existing artifact verification.
