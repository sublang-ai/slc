<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-071: Scope of FSM coverage

## Status

Accepted (2026-12-10).
Amends [DR-009](009-slc-playbook-pipeline-compilation.md), [DR-011](011-playbook-1-0-captain-contract-adoption.md), [DR-033](033-early-conformance-and-mechanical-repair.md), [DR-040](040-early-continuation-input-contract.md), [DR-041](041-composed-child-input-fidelity.md), [DR-047](047-child-call-quiescence.md), [DR-050](050-required-child-relay-substitution.md), [DR-053](053-recovery-controller-discrimination.md), [DR-054](054-deterministic-bundle-completion.md), [DR-058](058-topology-bound-boss-questions.md), [DR-066](066-string-list-child-input-relay.md), [DR-067](067-empty-labelled-relay-omission.md), [DR-068](068-standalone-compilation-environment.md), [DR-069](069-controller-completion-coverage.md).
Amended by [DR-077](077-playbook-schema-4-adoption.md), [DR-078](078-public-compiler-playbooks.md).

## Context

SLC makes its FSM acceptance decision before the producer hands the artifact to another phase.
One CODE compilation spent 176 seconds linking before three redundant child-success fallbacks were diagnosed and independently confirmed from the incoming transitions.
In another CODE artifact all ten arms reported unreachable executed once the coding predecessor had supplied their context.
The checker also refused a valid nonzero script fallback and initially passed DEV while skipping every child in its chain.

On the recorded seven- and eighteen-script PR workflows, invented opening values produced 70 and 68 findings.
Independent execution reached the seven-script workflow's terminal in 17 invocations and exposed a lost repair history on its second CODE call.
Three review rounds on the last search change found further regressions.
Revision `15866c9` verified the unchanged FSM previously refused on both Boolean local-update outcomes, and `4e123ed` corrected two artifact verdicts on runnable parallel joins.
At SLC revision `31b8b60` the coverage module alone occupied 8,534 lines.
The reported Playbook main checks exited 1 on REVIEW, CODE, DECIDE, DEV and PR, mostly for unproved obligations.
The owner gives priority to avoiding a false refusal over finding every dead transition.

| Option | What it can catch | What it removes |
| --- | --- | --- |
| Keep bounded search | Public replay can expose a wrong question at a reached wait or history erased only on a second call. The C7 fallbacks were genuine leads. A correct workflow can still require an input, predecessor or sibling order outside the search. | Nothing. The gate, the generated suite and their per-arm probe, replay, scheduling and budget requirements all survive. |
| Refuse demonstrated local defects | An ordered arm excluded for every event its actor boundary can deliver, an uncovered declared result, a disabled required join, or a raw REVIEW template forwarded with an unresolved required slot. The five verbatim-command defects on maintained PR still fail ordinary conformance. A C7-style fallback is actionable only if the local evidence also rules out defensive use. | Remove guard-value mining, actor and predecessor replay, per-arm search queues, search budgets and coverage-witness consumption from both compiler and emitted coverage. Replace the per-arm coverage [[verification-6](../packages/verification.md#verification-6)] and reached-relay [[verification-39](../packages/verification.md#verification-39)] requirements with local checks. Retire the search-specific integration cases. |
| Replace coverage with emitted linked tests | The prompt suite caught a synthesis prompt composed for the wrong role [DR-030](030-link-fidelity-gate.md). A scenario with an independent expected result can expose failure routed to success or history erased on a second call. Four emitted suites passed on a recorded PR bundle that accepted a fifth, undeclared CODE field and exposed only one public interrupt target. | Remove the coverage requirements from producer acceptance [[phase-execution-55](../packages/phase-execution.md#phase-execution-55)], consumer preflight [[phase-execution-66](../packages/phase-execution.md#phase-execution-66)] and retained completion [[completion-3](../packages/completion.md#completion-3)]. Delete the search engine and its coverage-test wrapper, which imports the FSM and runs the same search. Remove replay from emitted GEARS/FSM conformance. The suite can then find only defects covered by its assertions after linking. |

## Decision

Adopt the local check at the existing FSM boundaries [[verification-6](../packages/verification.md#verification-6)].
Use the artifact's declared actor results, ordered guards and required targets.
For example, the script contract pairs the first result with `exitStatus` zero and the second with any nonzero status.
A refusal identifies the declaration and the contradiction that makes it wrong.
Check that each required valid outcome has a continuation.
Proving an arm impossible requires excluding every event the runtime can deliver there.
Use the closed script completion, whose fields the step's own declaration fixes, for this proof and keep player, Captain, controller and child output open to malformed data.
An arm after an unconditional handler is shadowed even on an open boundary.
A fallback after all declared results may still handle malformed output.
The controller's specified invalid-output handler does not satisfy a required valid action [DR-053](053-recovery-controller-discrimination.md).
An opaque guard, a guessed value, or exhaustion of a local analysis limit supplies no such proof.
A constant-false required join is a defect.
A join whose result depends on unknown predecessor context remains unproved.

Apply the same evidence rule to literal relay text [[verification-39](../packages/verification.md#verification-39)].
An object's own text data establishes final bytes.
A closed literal expression at the actual child binding can establish the value at a unique slot and expose changed text.
A composer requiring runtime data leaves the relay unproved.
The checker does not invoke it on initial or invented context.
The comma-space rendering of string lists and the permitted treatment of empty labelled lines remain part of the text contract [DR-066](066-string-list-child-input-relay.md), [DR-067](067-empty-labelled-relay-omission.md).

Classify each obligation before deciding what to send to the producer [[verification-73](../packages/verification.md#verification-73)].
Report unresolved coverage as information, including alongside a demonstrated defect.
Only the demonstrated defects enter the existing bounded producer repair.
Use the same disposition at the post-acceptance recheck, supplied-FSM preflight, standalone check, retained completion, CI and in newly emitted tests.
The child-call quiescence gate still checks inherited busy tags independently [DR-047](047-child-call-quiescence.md).
Caller cancellation, checker or environment failure, and protected-input mutation retain their own dispositions and precedence.

## Consequences

Successful compilation establishes that the mandatory checks passed and that coverage found no local contradiction.
Some genuinely dead transitions will remain unproved.
Detecting a defect that depends on a later visit, an actual Boss question or sibling completion order requires a separately specified workflow assertion with a public entry and expected result.
The emitted coverage test keeps its filename and checks the new contract.
Directory pipelines still accept valid coverage limits without affecting the verdict.
Compiler playbooks, `slc check` and `--complete` ignore SLC coverage settings.
