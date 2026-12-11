<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-066: String-list Child-input Relay

## Status

Accepted.
Amends [DR-041](041-composed-child-input-fidelity.md).
Amended by [DR-071](071-fsm-coverage-scope.md).

## Context

A literal child call can compose its GEARS text with a list of strings.
Playbook's maintained `code` machine joins the commit identities of a run with `, ` inside the sentence `namely <code-commits>, and its resulting repository state`.
The same template needs a consistent prose rendering across machines.

## Decision

- A dense array of strings may fill a child-input token in an inline or explicit quoted slot with its elements joined in order by `, `.
- Canonical compact JSON remains an alternative on an explicit quoted relay under [DR-041](041-composed-child-input-fidelity.md).
- An empty list renders as the empty string under that slot's empty-value rules and supplies no mapping evidence.
- A single element supplies no evidence of the separator or ordering. Apply the descriptor and literal-substitution rules of [DR-041](041-composed-child-input-fidelity.md) to any locally established list mapping.
- Report a different separator as a defect only when local evidence establishes the mapping and contradiction. Report unresolved mappings as informational gaps ([DR-071](071-fsm-coverage-scope.md)).

## Consequences

Independent runtime acceptance can check the composed commit list against the actual template and commit data.
A list element containing `, ` keeps its literal content.
