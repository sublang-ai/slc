<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-069: Schema-3 controller completion coverage

## Status

Accepted (2026-12-09).
Amends [DR-028](028-contract-based-adoption-without-recompilation.md), [DR-034](034-faithful-transition-coverage.md).

## Context

Playbook 20.0.0 requires GEARS to name the fields an accepting guard needs [[1]].
Its link definition says that the decision invocation returns host settlement alongside the selected guard, but leaves the member name and required shape unspecified [[2]].
The pinned definitions therefore give the generator and verifier no common declaration for the host fields used by the recorded Captain.

SLC 0.24.0 reported twelve findings on the recorded reconciled Captain.
Supplying settlement in the scripted completions left four findings, all on `start` and `switch`.
Supplying a valid attachment list as well cleared those four.
The fresh FSM separately failed witness validation because it supplied the host's catalog and identity as startup options.

## Decision

- Activate the controller probes together with adoption of Playbook's matching `gears2fsm.md` and `link.md` declarations [[self-hosting-21](../packages/self-hosting.md#self-hosting-21)]. The producer's declared-field rule must explicitly allow the host-owned `settlement` on a controller decision. This DR covers the initial adoption of that contract. A subsequent change to its compiler-visible semantics requires a decision even if the engine ABI and compiled-execution sections stay the same.
- For a structurally recognized controller ([DR-053](053-recovery-controller-discrimination.md)) checked against that contract, drive each required settlement status with the action's declared payload. For uninjected probes, supply a valid list whenever the [DR-051](051-output-field-guidance-boundary.md) output clause declares `attachmentIds`, and omit it otherwise.
- Use an events-only public witness to exercise an injected selection [[verification-74](../packages/verification.md#verification-74)]. Replay the supplied event from the real initial state and observe the selected decision at invocation, its ordered completion transition, and the resulting route. Each such witness adds a required case. Without one, coverage checks ordinary controller results and makes no claim about host injection.

## Consequences

Playbook must publish the matching producer and linker declarations before SLC adopts them and enables these probes.
Until that adoption the existing declared-field probes apply under the released definitions [[self-hosting-11](../packages/self-hosting.md#self-hosting-11)].
For Playbook to link the reconciled FSM, its adapter must project the validated selection's `action` to `guard`, retain its permitted payload (including supplied attachment IDs), and append the validated settlement.
The inspected reference adapter adds a second `action` key on six selections, including `runtime`, and drops supplied attachments from `start` and `switch` completions.
The reconciled FSM rejects that second key before it can request the closing reply for a host-selected close.
To express omission in the generic result grammar, Playbook must put optional attachment guidance before the required-field marker in the `start` and `switch` Source results and carry that wording into GEARS and the FSM result map.
With that wording SLC probes omission, leaving Playbook's linked regression to exercise supplied IDs and the injected `close-delivered` action through its actual adapter.
The fresh FSM's witness must omit `selfPlaybookId` and `enabledPlaybooks` under [[verification-74](../packages/verification.md#verification-74)].

## References

[1]: https://github.com/sublang-ai/playbook/blob/v20.0.0/slc/gears2fsm.md#L202-L211 "Pinned FSM result-field rule"
[2]: https://github.com/sublang-ai/playbook/blob/v20.0.0/slc/link.md#L1499-L1509 "Pinned controller selection and settlement boundary"
