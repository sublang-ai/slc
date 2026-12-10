<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-070: Reaching later steps on valid declared results

## Status

Accepted (2026-12-09).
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
- Give each predecessor result and arm a representative before exploring alternative script statuses for that pair. Retain later statuses that can establish different downstream context. After an unsuccessful arrival, favor shorter paths through an untried immediate predecessor over another direct arrival through a tried predecessor within the same root family. Graph distance orders work and supplies no reachability evidence [[verification-6](../packages/verification.md#verification-6)].
- Once a transition is proved, spend its remaining search allowance on paths through the child whose input still needs evidence. Preserve every pending case and the 64-case bound. Identical first-call text can conceal different values for a relay whose mapping becomes known later [[verification-39](../packages/verification.md#verification-39)].
- In literal child input, preserve each supplied LF or CRLF. An empty continuation may carry either `>` or `> `. A nonempty continuation carries `> ` before its exact content [[2]]. A reached case that contradicts the template is an artifact defect. A missing witness or an exhausted search remains unverified [[verification-73](../packages/verification.md#verification-73)].

## Consequences

An integer-only guard or a string format outside the admitted pool can still exhaust the search.
Field names, annotation prose and artifact-authored assertions of success give no authority to invent a domain value.
Coverage establishes the transitions a machine takes.
Fixture replays with independently expected outputs check number normalization, rejection and failure destinations.

Playbook's retained `1eeff49` artifacts also need corrections independent of the opening probe.

| Finding | Consequence for Playbook |
| --- | --- |
| `pr-2`, `pr-4`, `pr-5`, `pr-6`, `pr-7` | All five templates match. Fix the shared binder and its absent-pin test to keep the literal quoted placeholder when a pin is absent and bind present pins as shell data [[3]]. |
| `pr-3` | Initialize the existing array-valued history to `[]` and keep its reset at `START_PR` [[4]]. Serialize populated entries in canonical key order (`diagnosis`, `finalEvaluatedRevision`, `publishedHead`) [[verification-39](../packages/verification.md#verification-39)]. Keep the opening validator and the two-repair check. |
| `dev-6` | Store the composed `passed for <commit> at <revision>` text on accepted DECIDE success and relay that scalar unchanged. Clear it on a new run so the CODE-only path can omit the empty labelled line [[verification-39](../packages/verification.md#verification-39)]. |

## References

[1]: https://github.com/sublang-ai/playbook/blob/1eeff49620e74e89e1cb90185639bd883d25e7a5/src/xstate-playbook-runtime.ts#L2637-L2659 "Default delegated-player adjudication"
[2]: https://github.com/sublang-ai/playbook/blob/1eeff49620e74e89e1cb90185639bd883d25e7a5/slc/gears2fsm.md#L453-L457 "Quoted relays in literal child input"
[3]: https://github.com/sublang-ai/playbook/blob/1eeff49620e74e89e1cb90185639bd883d25e7a5/slc/gears2fsm.md#L355-L362 "Script placeholder binding"
[4]: https://github.com/sublang-ai/playbook/blob/1eeff49620e74e89e1cb90185639bd883d25e7a5/slc/gears2fsm.md#L618-L623 "Initialization of retained history"
