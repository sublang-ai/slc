<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-070: Reaching later steps on valid declared results

## Status

Accepted (2026-12-09); revised (2026-12-10).
Amends [DR-041](041-composed-child-input-fidelity.md), [DR-046](046-bounded-child-chain-coverage.md).

## Context

SLC 0.24.0 reported 70 and 68 findings on two generated pull-request workflows at 24 invocations and 512 attempts per search.
Both reject the opening probe's invented PR number and merge policy before the first script.
The seven-script runtime replay reaches CODE twice and updates the local default branch after 17 invocations.
Its first CODE call receives an empty repair history, so that call alone cannot distinguish correct retention from a composer that always emits `[]`.
Even after a valid opening, repeated script statuses and question loops can consume the attempt budget before another predecessor or the populated history is reached.

## Decision

- For ordinary Captain and player results, keep the complete seed first. Vary only generic string placeholders in declared fields the guard reads, using eligible reached strings, bounded string literals and decimal spellings of bounded integers. Both recorded validators admit decimal strings. This preserves the value type even for a player adjudicator that requires strings [[1]].
- Use one candidate rule for declared-result acceptance, ordered-arm auditing and predecessor replay. Keep the four-field limit and the existing probe and path budgets. Only a concrete completion from real entry that selects the original ordered arm and reaches its target counts [[verification-6](../packages/verification.md#verification-6)].
- Spend the guard-probe allowance at most once per check on a completed unsuccessful declared-field search with equivalent inputs. Equivalence covers the ordered guards, fixed event and seed, observable reached data, candidate order and allowance. A changed dependency or an interrupted search stays eligible. Reusing a miss leaves the arm unproved and each actual replay charged [[verification-6](../packages/verification.md#verification-6)].
- Give each predecessor result and arm a representative before exploring alternative script statuses for that pair. Retain later statuses that can establish different downstream context. Keep ordinary prefixes in FIFO order until an arrival stalls. Within that root family, favor prefixes that shorten the remaining route. After a failed target check, measure the route through an untried immediate predecessor and prefer it to another direct arrival through a tried predecessor. Graph distance orders work and supplies no reachability evidence [[verification-6](../packages/verification.md#verification-6)].
- Once a transition is proved, spend its remaining search allowance on paths through the child whose input still needs evidence. Preserve every pending case and the 64-case bound. Identical first-call text can conceal different values for a relay whose mapping becomes known later [[verification-39](../packages/verification.md#verification-39)].
- In literal child input, preserve each supplied LF or CRLF. An empty continuation may carry either `>` or `> `. A nonempty continuation carries `> ` before its exact content [[2]]. A reached case that contradicts the template is an artifact defect. A missing witness or an exhausted search remains unverified [[verification-73](../packages/verification.md#verification-73)].
- For a function-valued child input, defer a whole-template mismatch to bounded replay. A known control type cannot establish which branch the real entry selects, and a probe string cannot establish an absent field's type. Report a slot defect immediately only when the substitution evidence is independent of both assumptions. If another established defect stops conformance before replay, report that defect and identify the outstanding relay as unverified [[verification-39](../packages/verification.md#verification-39)].

## Consequences

An integer-only guard or a string format outside the admitted pool can still exhaust the search.
Even when a valid pair is in the pool, reading several already-valid fields before the deciding fields can exhaust the finite probe allowance before the pair is tried.
Field names, annotation prose and artifact-authored assertions of success give no authority to invent a domain value.
An overly permissive validator or a failure routed to a reachable success state can pass transition coverage.
Detecting either requires an independent expectation for the input and its destination, such as Playbook's public-entry replay assertions.

## References

[1]: https://github.com/sublang-ai/playbook/blob/1eeff49620e74e89e1cb90185639bd883d25e7a5/src/xstate-playbook-runtime.ts#L2637-L2659 "Default delegated-player adjudication"
[2]: https://github.com/sublang-ai/playbook/blob/1eeff49620e74e89e1cb90185639bd883d25e7a5/slc/gears2fsm.md#L453-L457 "Quoted relays in literal child input"
