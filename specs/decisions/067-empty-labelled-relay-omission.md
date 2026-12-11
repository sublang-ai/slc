<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-067: Empty Labelled Relay Omission

## Status

Accepted.
Amends [DR-041](041-composed-child-input-fidelity.md), [DR-050](050-required-child-relay-substitution.md).
Amended by [DR-071](071-fsm-coverage-scope.md).

## Context

A child-input template can carry a relay its Source supplies only in some runs: Playbook's `code` Source inputs `> IR number: <ir-number>` "for an IR" and nothing for a direct intent.
Playbook's gears2fsm definition tells a composer that a relayed value that is empty contributes no line, and the maintained `code` machine composes that way, dropping the labelled line and the blank line before it.
A label with nothing after it tells the child nothing, and a reader takes it for a missing value.

Considered and declined:

- requiring the omission: machines that keep the label would be reported;
- a choice per token: one composer treats its lines alike, and a per-token choice multiplies the renderings the proof must try;
- omitting any quoted line that holds an empty inline token: a sentence with a hole is not a relay, and the template gives no rule for it.

## Decision

- An invocation renders every complete labelled relay line, `> Label: <token>`, whose mapped value is empty or absent with either its label and an empty value or with the line and its separator omitted.
- One invocation uses the same rendering for every such line in all cases. Where an omitted line follows the last line with content, the composed text ends at that content. Preserve all other text and its separators.
- A labelled line whose mapped value is nonempty must remain. An omitted line supplies no evidence of mapping.
- A closed interpolation of the same token elsewhere in the template can establish the value of an omitted line under [DR-041](041-composed-child-input-fidelity.md). A mixture of renderings for known empty values or omission of a known nonempty value is a finding. Unresolved mapping remains informational under [DR-071](071-fsm-coverage-scope.md).

## Consequences

The maintained `code` renderer may omit `IR number` for direct intents. Independent acceptance can verify its rendering for both direct and IR-based requests.
