<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-041: Composed Child-input Fidelity

## Status

Accepted.
Amended by [DR-050](050-required-child-relay-substitution.md), [DR-066](066-string-list-child-input-relay.md), [DR-067](067-empty-labelled-relay-omission.md), [DR-071](071-fsm-coverage-scope.md).

## Context

The Playbook FSM producer requires literal child calls to compose their GEARS text with runtime values before invoking the nested bridge.
The existing SLC gate instead compares text evaluated against initial context to the unsubstituted template, rejecting valid maintained and generated child-input composers.
A real CODE compilation reached this conflict after completing its FSM work.

## Decision

Compare the GEARS template to the literal child binding under [[verification-39](../packages/verification.md#verification-39)].
An object's own text data supplies the final bytes.
A closed literal expression at the binding can also supply the operand interpolated at an unambiguous position in the template.
Use the same rule for an inline function directly returning a closed literal expression.
Do not call a composer on initial, caller-supplied or perturbed context to infer the invocation's control path, slot value or type.
A function that depends on an argument, closure or helper leaves its text unproved.
A raw required token copied as a literal establishes a substitution defect under [DR-050](050-required-child-relay-substitution.md).
Where a value is bound at a slot, preserve single-pass raw text, original line endings and quoted continuations, including the permitted empty continuation.
Accept canonical compact JSON in complete quoted slots, comma-space string lists under [DR-066](066-string-list-child-input-relay.md), and consistent empty-labelled-line handling under [DR-067](067-empty-labelled-relay-omission.md).
An omitted line or a sample of final bytes alone supplies no mapping.
Report unresolved evidence as information under [DR-071](071-fsm-coverage-scope.md).
Dynamic child target/text metadata and player/Captain prompt contracts remain separate existing requirements.

## Consequences

The compiler can establish local rendering defects before linking.
Context-dependent dataflow, the domain meaning of a field, and the child's public result behavior remain matters for source-aware review and independent acceptance.
Inspection of artifact data must not invoke getters or user-defined conversion hooks.
