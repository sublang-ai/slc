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

Require exact whole-template matching for static child inputs and for any composition established locally, retaining literal target and one-to-one item binding.
Infer placeholder correspondence from observed substitution in the complete template; field names supply no evidence.
For locally established mappings, preserve known context shapes, use distinct literal values to verify stable single-pass substitution, and check that strings are inserted without JSON encoding.
Probe complete quoted relay slots with multiline prose and inline slots with distinct nonempty single-line values.
When an inline slot has an established empty value, require the surrounding authored text.
Preserve each supplied LF or CRLF in quoted relays; prefix continuations with `> `, allowing bare `>` on a content-empty line.
An explicit quoted relay requires runtime substitution ([DR-050](050-required-child-relay-substitution.md)).
A complete empty standalone relay may be omitted, and an invocation may omit empty labelled relays under [DR-067](067-empty-labelled-relay-omission.md).
An omitted line and a control-only read supply no evidence of substitution.
Canonical compact JSON remains valid on an explicit quoted relay for a dense array or plain record.
Inspect only data descriptors, preserve container types and use distinct type-preserving evidence for each existing string leaf when checking an established mapping.
A list of strings may also fill a slot in element order joined by `, ` ([DR-066](066-string-list-child-input-relay.md)).
Report a static contradiction or a function-valued mismatch established independently of unknown context values, types or control paths as a finding.
Report unresolved composition, including a mismatch dependent on an assumed control path or value type, as an informational gap ([DR-071](071-fsm-coverage-scope.md)).
Dynamic child target/text metadata and player/Captain prompt contracts remain separate existing requirements.
The behavior is specified in [[verification-39](../packages/verification.md#verification-39)].

## Consequences

The compiler can establish local rendering defects before linking.
Context-dependent dataflow, the domain meaning of a field, and the child's public result behavior remain matters for source-aware review and independent acceptance.
The structured inspector and encoder use data descriptors and ordinary JSON encoding of a detached copy, with no input getter or custom hook evaluation.
