<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-069: Schema-3 controller completion contract

## Status

Accepted (2026-12-09); revised (2026-12-09).
Amends [DR-028](028-contract-based-adoption-without-recompilation.md).
Amended by [DR-071](071-fsm-coverage-scope.md).

## Context

Playbook 20.0.0 requires GEARS to name the fields an accepting guard needs [[1]].
Its link definition says that the decision invocation returns host settlement alongside the selected guard, but leaves the member name and required shape unspecified [[2]].
The pinned definitions therefore give the generator and verifier no common declaration for the host fields used by the recorded Captain.
The installed Playbook peer and a development checkout can supply different revisions of those definitions under the same runtime ABI and artifact schema.

## Decision

- Select the completion contract by the identifier in the chosen FSM producer and linker definitions [[verification-88](../packages/verification.md#verification-88)]. This decision recognizes `sublang.playbook.controller-completion.v1` in both files for the contract that admits host-owned `settlement` alongside the declared selection [[self-hosting-21](../packages/self-hosting.md#self-hosting-21)]. Two unmarked definitions supply only declared-result facts. An unsupported or inconsistent declaration is an environment failure.
- This DR covers the first adoption of that identifier. Playbook must give changed compiler-visible semantics a new identifier, and SLC must review support for it in a DR even if the engine ABI and compiled-execution sections stay the same.
- For a structurally recognized controller ([DR-053](053-recovery-controller-discrimination.md)), the selected contract supplies these local facts [[verification-86](../packages/verification.md#verification-86)]. Completion carries the selected `guard`, its declared payload, and host-owned `settlement` containing `status`, `facts` and `unresolvedEffects`. `respond` uses `ok`. The acting selections use `ok`, `rejected` and `failed`.
- A [DR-051](051-output-field-guidance-boundary.md) output clause declaring `attachmentIds` for `start`, `switch` or `deliver` requires a list of attachment identifiers. Optional guidance outside the output clause permits omission.
- Independent runtime acceptance may exercise host-selected decisions with Playbook's actual adapter, including supplied attachment IDs or the injected `close-delivered` action. Coverage does not execute those cases or make them compile-time obligations ([DR-071](071-fsm-coverage-scope.md)).

## Consequences

Playbook must put the identifier and matching declarations in both definitions to select the adopted contract.
The unmarked Playbook 20.0.0 definitions use declared-result facts.
Adoption of a later release requires byte-identical vendoring and pin verification [[self-hosting-11](../packages/self-hosting.md#self-hosting-11)].
The actual adapter must project the validated selection's `action` to the sole discriminator `guard`, retain its permitted payload including supplied attachment IDs, and append the validated settlement.
To express omission, Playbook carries optional attachment guidance before the required-field marker from Source into GEARS and the FSM result map.

## References

[1]: https://github.com/sublang-ai/playbook/blob/v20.0.0/slc/gears2fsm.md#L202-L211 "Pinned FSM result-field rule"
[2]: https://github.com/sublang-ai/playbook/blob/v20.0.0/slc/link.md#L1499-L1509 "Pinned controller selection and settlement boundary"
