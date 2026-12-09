<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-069: Schema-3 controller completion coverage

## Status

Accepted (2026-12-09).

## Context

The schema-3 controller port settles the selected action before the decision invocation completes [[1]].
The actor returns the selection under its GEARS guard together with the host's validated settlement, while a closing-reply invocation returns only its declared outcome [[1]].
The adapter validates the host's settlement status, string array of facts, and list of unresolved effects [[4]].
Playbook permits an omitted attachment selection on `start`, `switch`, and `deliver`, and requires a unique array of supplied asset identifiers when one is present [[2]].

SLC 0.24.0 reported twelve findings on the recorded reconciled Captain.
Supplying settlement in the scripted completions left four findings, all on `start` and `switch`.
Supplying a valid attachment list as well cleared those four.
The fresh FSM separately failed witness validation because it supplied the host's catalog and identity as startup options.

## Decision

- Model the completed decision invocation at the existing structural controller boundary ([DR-053](053-recovery-controller-discrimination.md)). The GEARS guard and selection payload choose the action. The checker supplies host evidence beside them, including cases that legitimately check its validity before returning to the hub or starting the closing reply.
- Use finite representatives of the host's settlement statuses and of omitted and declared attachment selections. Each required case must reach the same ordered arm for that result and complete its actual route. A string, a guessed JSON type, or an absent field cannot stand in for a declared list.
- Keep required-field extraction under [DR-051](051-output-field-guidance-boundary.md). A backticked field after the output marker still receives a declared-field probe. Attachment omission is a separate case authorized by the controller contract. Ordinary actor outputs gain no host fields or optional-field grammar.
- Use the same completion contract for arm checks and for every scripted decision on a replay path, within the existing limits of [[verification-62](../packages/verification.md#verification-62)]. An injected action comes from the reached public entry. Host-selected close uses the existing `runtime` guard.

## Consequences

SLC can verify the recorded GEARS and reconciled FSM without weakening settlement validation or granting artifact-authored startup authority.
For Playbook to link that FSM, its adapter must project the validated selection's `action` to `guard`, retain its permitted payload (including supplied attachment IDs), and append the validated settlement.
The reference adapter adds a second `action` key on six selections, including `runtime`, and drops supplied attachments from `start` and `switch` completions [[3]].
The reconciled FSM rejects that second key before it can request the closing reply for a host-selected close.
To express omission in the generic result grammar, Playbook must put optional attachment guidance before the required-field marker in the `start` and `switch` Source results and carry that wording into GEARS and the FSM result map.
With that wording SLC probes omission, leaving Playbook's linked regression to exercise supplied IDs and the injected `close-delivered` action through its actual adapter.
The fresh FSM's witness must omit `selfPlaybookId` and `enabledPlaybooks` under [[verification-74](../packages/verification.md#verification-74)].

## References

[1]: https://github.com/sublang-ai/playbook/blob/v19.0.0/slc/link.md#captain-adjudication "Playbook controller selection and settlement"
[2]: https://github.com/sublang-ai/playbook/blob/v19.0.0/reference/sdlc/captain.md#L67-L79 "Captain decision fields and optional attachment selection"
[3]: https://github.com/sublang-ai/playbook/blob/v19.0.0/reference/sdlc/captain.playbook/captain.playbook.ts#L545-L557 "Reference adapter's decision output"
[4]: https://github.com/sublang-ai/playbook/blob/v19.0.0/reference/sdlc/captain.playbook/captain.playbook.ts#L655-L692 "Validated controller settlement fields"
