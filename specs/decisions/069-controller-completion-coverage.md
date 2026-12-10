<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-069: Schema-3 controller completion coverage

## Status

Accepted (2026-12-09); revised (2026-12-09).
Amends [DR-028](028-contract-based-adoption-without-recompilation.md), [DR-034](034-faithful-transition-coverage.md).

## Context

Playbook 20.0.0 requires GEARS to name the fields an accepting guard needs [[1]].
Its link definition says that the decision invocation returns host settlement alongside the selected guard, but leaves the member name and required shape unspecified [[2]].
The pinned definitions therefore give the generator and verifier no common declaration for the host fields used by the recorded Captain.
The installed Playbook peer and a development checkout can supply different revisions of those definitions under the same runtime ABI and artifact schema.

SLC 0.24.0 reported twelve findings on the recorded reconciled Captain.
Supplying settlement in the scripted completions left four findings, all on `start` and `switch`.
Supplying a valid attachment list as well cleared those four.
The fresh FSM separately failed witness validation because it supplied the host's catalog and identity as startup options.

## Decision

- Select the completion probes by the identifier in the chosen FSM producer and linker definitions [[verification-88](../packages/verification.md#verification-88)]. This decision recognizes `sublang.playbook.controller-completion.v1` in both files for the contract that admits host-owned `settlement` alongside the declared selection [[self-hosting-21](../packages/self-hosting.md#self-hosting-21)]. Two unmarked definitions select the existing probes. An unsupported or inconsistent declaration is an environment failure.
- This DR covers the first adoption of that identifier. Playbook must give changed compiler-visible semantics a new identifier, and SLC must review support for it in a DR even if the engine ABI and compiled-execution sections stay the same.
- For a structurally recognized controller ([DR-053](053-recovery-controller-discrimination.md)) checked against that contract, drive each required settlement status with the action's declared payload. For uninjected probes, supply a valid list whenever the [DR-051](051-output-field-guidance-boundary.md) output clause declares `attachmentIds`, and omit it otherwise.
- Use an events-only public witness to exercise an injected selection [[verification-74](../packages/verification.md#verification-74)]. Replay the supplied event from the real initial state and observe the selected decision at invocation, its ordered completion transition, and the resulting route. Each such witness adds a required case. Without one, coverage checks ordinary controller results and makes no claim about host injection.

## Consequences

Playbook must put the identifier and its matching declarations in both definitions for its development checkout to select the new probes.
SLC can verify the recorded Captain using a fixture definition pair declaring that identifier before Playbook publishes a release.
The unmarked Playbook 20.0.0 definitions keep the declared-field probes, and adoption of a later release still requires byte-identical vendoring and pin verification [[self-hosting-11](../packages/self-hosting.md#self-hosting-11)].
For Playbook to link the reconciled FSM, its adapter must project the validated selection's `action` to `guard`, retain its permitted payload (including supplied attachment IDs), and append the validated settlement.
The inspected reference adapter adds a second `action` key on six selections, including `runtime`, and drops supplied attachments from `start` and `switch` completions.
The reconciled FSM rejects that second key before it can request the closing reply for a host-selected close.
To express omission in the generic result grammar, Playbook must put optional attachment guidance before the required-field marker in the `start` and `switch` Source results and carry that wording into GEARS and the FSM result map.
With that wording SLC probes omission, leaving Playbook's linked regression to exercise supplied IDs and the injected `close-delivered` action through its actual adapter.
The fresh FSM's witness must omit `selfPlaybookId` and `enabledPlaybooks` under [[verification-74](../packages/verification.md#verification-74)].

## References

[1]: https://github.com/sublang-ai/playbook/blob/v20.0.0/slc/gears2fsm.md#L202-L211 "Pinned FSM result-field rule"
[2]: https://github.com/sublang-ai/playbook/blob/v20.0.0/slc/link.md#L1499-L1509 "Pinned controller selection and settlement boundary"
