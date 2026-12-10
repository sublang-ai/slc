<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-041: Composed Child-input Fidelity

## Status

Accepted.
Amended by [DR-050](050-required-child-relay-substitution.md), [DR-066](066-string-list-child-input-relay.md), [DR-067](067-empty-labelled-relay-omission.md), [DR-070](070-valid-declared-result-replay.md).

## Context

The Playbook FSM producer requires literal child calls to compose their GEARS text with runtime values before invoking the nested bridge.
The existing SLC gate instead compares text evaluated against initial context to the unsubstituted template, rejecting valid maintained and generated child-input composers.
A real CODE compilation reached this conflict after completing its FSM work.

## Decision

Require exact equality for static object-valued child inputs.
Verify literal child-input composition through exact whole-template matching and observable context probes, retaining literal target and one-to-one item binding.
Infer placeholder correspondence from probe positions rather than context-field naming conventions.
Preserve non-string context shapes and use a second set of literal values to verify stable substitution and absence of recursive replacement or JSON encoding of string relays.
Probe complete quoted relay slots with multiline prose under [DR-070](070-valid-declared-result-replay.md) and inline slots with single-line values.
Keep source-defined empty standalone relay omission distinct from required startup configuration.
An explicit quoted relay position requires observable runtime substitution ([DR-050](050-required-child-relay-substitution.md)), while a labelled relay line whose value is empty or absent may instead be omitted, one way throughout an invocation ([DR-067](067-empty-labelled-relay-omission.md)).
Fail closed when this bounded surface cannot establish composition; do not waive source fidelity or infer a child output ABI from this check.
Dynamic child target/text metadata and player/Captain prompt contracts remain separate existing requirements.
Context-dependent proof may use the same bounded public-entry and predecessor replay as coverage, preserving reached controls while varying one observed payload. Every explicit relay must acquire a nonempty mapping in a reached case of the same invocation; an omitted standalone line additionally requires its mapped payload to be empty or absent in that particular context. No mapping or omission is inferred from a control-only read or a disappeared line.
Reached structured payloads may establish the same quoted-relay correspondence through descriptor-only canonical JSON evidence, preserving container types and requiring distinct type-preserving evidence for every existing string leaf.
A reached list of strings may also fill a child-input token as its elements joined in order by `, ` ([DR-066](066-string-list-child-input-relay.md)).
Complete canonical rendering and immutable descriptor facts remain required for every reached case; empty or numeric-only containers cannot invent correspondence.
The behavior is specified in [[verification-39](../packages/verification.md#verification-39)].

## Consequences

Valid composed child text no longer fails merely because initial context lacks values produced before that child runs.
The check proves template and observed dataflow fidelity, while source-aware review still determines whether a field represents the correct domain value and whether caller predicates match the child's public result contract.
The structured inspector and encoder do not invoke input accessors or JSON hooks; the proof does not sandbox authored machine execution or establish purity before a reached observation.
No runtime, workflow artifact, or provider invocation is changed by this correction.
