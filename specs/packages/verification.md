<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# verification: Compilation-Correctness Verification

## Intent

This package specifies how `slc` verifies that a compiled `playbook` artifact faithfully represents its source, per [DR-009](../decisions/009-slc-playbook-pipeline-compilation.md) and the Playbook 1.0 actor and dynamic-call adoption of [DR-011](../decisions/011-playbook-1-0-captain-contract-adoption.md).
A compiled routing workflow also separates source-owned result metadata from acting prose per [DR-012](../decisions/012-playbook-routing-control-separation.md).
Schema-3 checks use the Roles and runtime contracts of [DR-024](../decisions/024-playbook-10-schema-3-adoption.md), current since the activation completed under [DR-027](../decisions/027-complete-playbook-10-activation.md); under [DR-028](../decisions/028-contract-based-adoption-without-recompilation.md), a later release is schema-3 evidence through its installed engine's declaration, and a bundle is retained across adoptions by the compiled-execution fidelity check.
A compiled artifact is judgment-produced, so `slc` re-checks it deterministically against the `gears` and `fsm` it was built from and emits that check as a test beside the artifacts under `<basename>.playbook/`, so each build re-verifies faithfulness.
The package covers GEARS↔FSM conformance, FSM introspection, prompt contracts, transition coverage, runtime equivalence, Source fidelity under [DR-029](../decisions/029-source-fidelity-gate.md) with the relay marker of [DR-057](../decisions/057-language-neutral-relay-marker.md), Source role names under [DR-056](../decisions/056-source-role-names.md), link fidelity under [DR-030](../decisions/030-link-fidelity-gate.md), script actors, and emitted-module load integrity.
Verification exercises those deterministic checks against the manual reference artifacts `@sublang/playbook` ships, detects injected drift, and runs generated tests beside reserved-pipeline artifacts.
Essential project-specific references: `slc`, this project's compiler CLI; and `@sublang/playbook`, whose installed package provides the manual reference artifacts, compiler definitions, and linked runtime contract.

## External Behavior

### GEARS↔FSM conformance

#### verification-1

When checking a compiled `playbook` artifact's GEARS↔FSM conformance, the slc command shall recursively traverse nested and parallel state nodes, recover each leaf's binding by evaluating its `invoke.input` under the machine's resolved initial context, require every `gears` action item [[verification-71](#verification-71)] to map to exactly one executable working leaf of its declared actor kind and every such leaf to bind an existing action item — by its `sourceItem` [[verification-66](#verification-66)], or, for a nested-call leaf that carries none, by the call it makes: its literal target and input text [[verification-39](#verification-39)], or the context fields a dynamic call names — and apply all applicable conformance requirements ([DR-009](../decisions/009-slc-playbook-pipeline-compilation.md), [DR-011](../decisions/011-playbook-1-0-captain-contract-adoption.md), [DR-024](../decisions/024-playbook-10-schema-3-adoption.md), [DR-028](../decisions/028-contract-based-adoption-without-recompilation.md), [DR-065](../decisions/065-compiled-gears-as-a-spec-package.md)):

| Case | Required conformance |
| --- | --- |
| The machine root | Omit an own `meta.playbook` namespace, regardless of its value: public playbook metadata belongs only to state nodes declared under `states`; the root's XState `id`, description, and other metadata namespaces remain outside this restriction ([DR-036](../decisions/036-machine-root-public-identity.md)). |
| Declarative item [[verification-71](#verification-71)] | Map to no leaf and report no finding for its text, except one finding for a prompt blockquote it carries and one for a `Results:` label it carries unless a result-contract finding [[verification-13](#verification-13)] already reports that label. |
| Leaf whose `sourceItem` cites a declarative item [[verification-66](#verification-66)] | Report a finding naming the leaf and the item. |
| Two item IDs of one `gears` artifact equal ignoring ASCII letter case | Report a finding naming both IDs as written. |
| Every state node declared under `states` in a structured machine | Carry a non-empty explicit state id and matching `meta.playbook.stateId`. |
| Direct-Captain leaf | Invoke `captain` and carry that same id plus the item's prompt body verbatim without `player` or `role` binding. |
| Schema-3 delegated-role leaf | Invoke `player`, carry `meta.playbook.role` and `invoke.input.role` equal to the source role's canonical lowercase local id, omit `invoke.input.player`, and preserve the role locally without encoding a concrete player or alias. |
| Schema-3 `Roles` declaration | Derive each local role id by lowercasing its source name, require it to match `[a-z][a-z0-9_-]*`, reject the reserved id `captain`, and reject removed aliases, repeated declarations, or distinct names that collide after derivation. |
| Immutable schema-1 delegated-player leaf | Invoke `player` and carry its source-declared player through the historical `invoke.input.player` contract without being relabelled as schema 3. |
| Literal nested-playbook leaf | Invoke `playbook`, carry the same id and literal target, and preserve the child-input template through the composed-text check [[verification-39](#verification-39)]. |
| Dynamic nested-playbook leaf | Invoke `playbook`, carry the same id, preserve the GEARS target-field name and sole child-text placeholder as literal `playbookIdContext` and `textContext` metadata, and evaluate `playbookId` and `text` to independent sentinel values supplied through those exact named context fields without source-text inspection. |
| Nested-playbook invocation | Pass the child-call busy-tag check [[verification-45](#verification-45)]. |
| GEARS actor clause | Pass the canonical actor-clause check [[verification-47](#verification-47)]. |
| Schema-3 parallel group | Represent each simultaneously active region by its canonical role id, require those region ids to be pairwise distinct, and appear exactly once in the FSM's `concurrentRoleSets` export in source group and region order. |
| Schema-3 artifact with no parallel group | Export `concurrentRoleSets` as the exact empty array. |
| Schema-3 root final state, once any root final state of the artifact declares a terminal kind | Carry `meta.playbook.terminal` equal to exactly `success` or `failure`, so a caller reads the reached outcome's published meaning from the machine; a final inside a parallel region stages the join and declares no kind, and an artifact retained from before the kind was compiled declares none at all and is exempt. |
| Schema-1 artifact whose FSM module independently exports `concurrentRoleSets` | Preserve schema-1 classification because the export is not artifact-schema evidence [[verification-21](#verification-21)]. |

#### verification-71

When a compilation-correctness check classifies a `gears` item, the check shall read only fixed machine syntax, never condition or requirement prose ([DR-016](../decisions/016-gears-grammar-provenance.md), [DR-065](../decisions/065-compiled-gears-as-a-spec-package.md)):

| Item | Kind |
| --- | --- |
| A line outside its blockquotes and its `Results:` block contains `Captain shall` | Action item |
| Any other item, a requirement or a test | Declarative item |

#### verification-66

When a GEARS↔FSM conformance check [[verification-1](#verification-1)] resolves a leaf's `sourceItem`, the check shall cite the `gears` item whose ID equals it ignoring ASCII letter case and name that item by its ID as written in every finding ([DR-065](../decisions/065-compiled-gears-as-a-spec-package.md)).

#### verification-68

When checking a GEARS package contract independently of an FSM, the slc command shall return exactly the conformance findings [[verification-1](#verification-1)] that need no machine — a declarative item [[verification-71](#verification-71)] carrying a prompt blockquote or a `Results:` label, and two item IDs equal ignoring ASCII letter case — as a pure function of that GEARS text, so the phase that produces or consumes the artifact reports them ([DR-065](../decisions/065-compiled-gears-as-a-spec-package.md)).

#### verification-39

When checking a literal nested-playbook input [[verification-1](#verification-1)], the conformance check shall verify the complete GEARS child-text template through the invocation's observable composition under this case matrix, without assuming that a placeholder's spelling names a context field or inspecting function source ([DR-041](../decisions/041-composed-child-input-fidelity.md)):

| Case | Required outcome |
| --- | --- |
| Explicit quoted relay | Require an observed runtime substitution for each token occupying a complete unescaped `> <token>` or `> Label: <token>` child-template line, with a nonempty label ending in a colon and the existing angle-bracket token grammar; strip only the line separator when recognizing the form, exclude inline-code and escaped tokens, and apply the same mapping to every occurrence of a required token ([DR-050](../decisions/050-required-child-relay-substitution.md)). |
| Static text | Require exact whole-text equality, including order, whitespace and absence of added prefix or suffix. Reject an unresolved explicit quoted relay and retain other domain metavariables and angle-bracket text as literals. An object-valued input supplies its final text directly. A function-valued input follows the probe and replay rules below. |
| Runtime substitution | Preserve resolved non-string context shapes and probe observed string or absent scalar reads, including properties reached through initialized plain records, with distinct values. A successful scalar proof requires complete literal template segments separated by unchanged non-required tokens or exact unencoded probe values, with every repeated token using the same observed substitution. |
| Observed mapping | Infer correspondence only from the complete template match, then require the same correspondence with distinct literal values containing placeholder-looking text and replacement metacharacters, using multiline values for complete standalone or labelled quoted relay slots and nonempty single-line probe values for inline slots. If a real entry supplies an empty inline value, require the surrounding authored text in that reached case. Preserve each original LF or CRLF in a quoted slot and prefix each continuation with `> `, also accepting a bare `>` on a content-empty continuation. Preserve whitespace-only payload lines as nonempty content ([DR-070](../decisions/070-valid-declared-result-replay.md)). |
| Empty standalone quoted relay | Omit exactly a complete `> <placeholder>` line and its separator when its observed value is empty, preserving the rest of the template. |
| Static probe of a function-valued input misses the complete template | Keep the binding pending for bounded reached-case proof in the combined gate and emitted conformance test whenever its whole text fails to match the template's literal segments around the slots. An initialized boolean or string can select different text at real entry. Apply the same deferral when a later substitution probe selects a different control branch. |
| Static probe matches the literal segments but a substitution fails | Report an independently established slot defect immediately, such as JSON encoding of an established string payload or inconsistent substitutions for a repeated token. Keep the relay pending for reached evidence if the probe cannot isolate the substitution from an initialized or probe-supplied control value, or if it depends on assuming a type for an absent or undefined field. A quoted test string or empty-container fallback for such a field cannot establish its type. Report independent defects even when another relay is pending. |
| A static conformance defect stops the gate before reached replay | Report the established defects as the artifact refusal. Identify each pending child item and its relay when known as unverified because conformance stopped before replay. Attribute no search exhaustion to work the gate skipped [[verification-73](#verification-73)]. |
| Reached context-dependent relay | Observe the child during ordinary transition searches. Once the transition under audit at that child is proved, use that search's remaining frontier and allowance to prefer paths that can re-enter the child within each public root family's turn while its composition is pending. In emitted conformance alone this preference starts upon reaching the pending child. A pending relay cannot reorder another transition search, consume its attempts or overturn an observed transition. The shared deadline still applies. It shall perturb one observed scalar payload at a time while preserving other reached values, including control values. Across reached cases of that same invocation and template, each explicit relay must have a consistent observable nonempty field mapping; omission of a complete standalone relay in a particular case is permitted only when that mapped field is empty or absent in that reached context. Printing the required token itself at a real child call refutes substitution unless an observed field maps to that exact text and passes the same perturbation checks. Missing evidence for a relay leaves composition unverified. Discarding a nonempty value whose mapping is established refutes the composition. This mechanical template/dataflow proof does not determine domain truth or optional-field policy, which remains Source-aware review's responsibility. The synchronous conformance API shall remain conservative when reached-case proof is unavailable. The emitted conformance test shall replay only pending literal bindings, at most one bounded search per binding, while its separate transition-coverage test remains required; no full coverage replay is added to conformance when no literal proof is pending. Stored proof cases shall retain immutable primitive/absence facts from observed plain-record descriptors and reject subsequent drift or uncaptured parent shapes instead of trusting mutable context references. |
| Reached structured JSON relay | An observed own array or plain-record payload may map an explicit quoted relay through exact compact JSON, equal to ordinary `JSON.stringify` of recursively key-sorted data records (including ordinary numeric-index key ordering), preserving array order and JSON string escaping, and encode only finite JSON primitives and dense arrays/plain records with enumerable own data properties. Inspect descriptors and encode a detached copy without invoking getters, `toJSON` or custom hooks; reject Proxies before their reflective traps, custom prototypes, accessors, symbol/extra array keys, cycles, more than 32 levels or 128 visits including repeated aliases, or more than 65,536 UTF-8 encoded bytes, checking encoded size before serialization. Establish mapping only through a type-preserving perturbation of an existing string leaf, then verify two distinct literal values for every string leaf of the mapped container with all other reached values unchanged. Preserve aliases across observed structured roots, container prototypes and data descriptors; capture descendant facts on the first observed read before evaluation continues and refuse later descriptor, prototype or extensibility drift. Validate the full canonical encoding in every reached case; an empty or numeric-only container cannot establish mapping alone, and encoded `[]` or `{}` is not an empty relay. Preserve the existing scalar, inline and absence rules. |
| Reached empty labelled relay | An invocation may render every complete `> Label: <token>` line whose mapped value is empty or absent either with its label and an empty value or omitted with its separator, using the same one of the two for every such line in every reached case the proof observes and under every probe, and ending the composed text at the last line with content where an omitted line follows it ([DR-067](../decisions/067-empty-labelled-relay-omission.md)). A labelled line whose mapped value is not empty is never omitted, an omitted line is no mapping evidence, a relay that no reached case and no probe of an observed read shows stays unproved, and the static proof is unchanged. |
| Reached string-list relay | An observed own dense array whose every element is a string may map a token, in an inline slot or an explicit quoted relay, through its elements joined in order by `, ` and no other separator, where the composed text does not carry its canonical compact JSON ([DR-066](../decisions/066-string-list-child-input-relay.md)). Establish mapping only through perturbation of an existing element, then verify two distinct single-line literal values for every element and for one further element appended after the last, with all other reached values unchanged; validate the full joined rendering in every reached case. An empty list cannot establish mapping alone and renders as the empty string under the rules an empty string has in that slot; a case reached before the mapping is proved under it only where every token that case leaves empty maps to its empty list. Apply the descriptor, Proxy, alias, drift, traversal and size refusals of structured JSON relays unchanged. |
| Unprovable composition | Report a composition finding for missing or inconsistent correspondence, unsupported value shapes, input evaluation failure, cyclic record reads or reads beyond 32 record levels, more than 128 observed scalar reads, reads not stabilizing within four passes, more than 4,096 reached-template matching steps per scalar probe, or more than 64 pending reached cases per invocation. Count each pending observation, including repeated text and read paths. A concrete template or substitution mismatch established on a reached input or its prescribed perturbation is an artifact finding naming the item and the offending relay when identifiable. A concrete failure evaluating invocation input at real entry, or observed drift that violates the relay contract, is also an artifact finding. Insufficient mapping evidence, an unsupported probe or exhaustion of a bound is unverified, naming the outstanding obligation and applicable limit [[verification-73](#verification-73)]. |
| Dynamic composition diagnostic | Identify any established violation of literal text, relay substitution, quoting, omission, canonical compact JSON or comma-joined string lists. For insufficient evidence, identify the unproved expanded child-input composition without asserting that authored text is missing. Keep reached payloads out of baseline diagnostics. |
| Matching without `sourceItem` | Retain one-to-one literal-target/template matching in declaration order after explicit source-item [[verification-66](#verification-66)] and exact-signature matches. |

#### verification-3

When checking a compiled `playbook` artifact's GEARS↔FSM conformance [[verification-1](#verification-1)], the slc command shall report a finding unless every direct-Captain or delegated-player FSM state outside a schema-3 controller machine [[verification-20](#verification-20)] declares the Boss-reply suspension key `needsBossReply` with a description containing the adjudicator contract substring ``Output shall include `question:``, with only the precisely diagnosed near-miss state exempt from that ordinary state requirement [[verification-22](#verification-22)], and every Captain- or player-invoking state inside a controller machine omits that compiler-owned key ([DR-009](../decisions/009-slc-playbook-pipeline-compilation.md), [DR-011](../decisions/011-playbook-1-0-captain-contract-adoption.md), [DR-024](../decisions/024-playbook-10-schema-3-adoption.md)).

#### verification-20

When a compilation-correctness check determines whether a machine uses the schema-3 controller contract, the check shall use one shared structural discriminator: after excluding compiler-owned `needsBossReply`, a Captain decision state's domain result keys are exactly `respond`, `resume`, `start`, `switch`, `dismiss`, `deliver`, and `runtime`, optionally extended by the single payload-free `recover` guard for host-owned recovery preparation ([DR-053](../decisions/053-recovery-controller-discrimination.md)), and a machine is a controller exactly when it contains such a state; GEARS prose, prompt blockquotes, and any other proper subset or superset of those domains shall not independently select the controller contract ([DR-024](../decisions/024-playbook-10-schema-3-adoption.md)).

#### verification-21

When a compilation-correctness check selects the artifact schema used by generation-specific conformance, continuation, or runtime-profile probes, the check shall apply one fail-closed decision ([DR-024](../decisions/024-playbook-10-schema-3-adoption.md), [DR-028](../decisions/028-contract-based-adoption-without-recompilation.md)):

| Evidence case | Required schema decision |
| --- | --- |
| A running full-link compile knows the concrete link target's owning package, or standalone review has the artifact's own matching pin whose currency validator reports current [[pinning-2](pinning.md#pinning-2)]. | In this verification-only schema decision, map exact `@sublang/playbook@0.10.0`, `@sublang/playbook@1.0.0`, `@sublang/playbook@2.0.0`, `@sublang/playbook@3.1.0`, and `@sublang/playbook@4.0.0` provenance to schema 1 and exact `@sublang/playbook@10.0.0` provenance to schema 3 as recorded; map any other provenance to schema 3 only through the declaration of the installed `@sublang/playbook` engine owning the full-link target or the current pin's recorded link-target locator — `RUNTIME_ABI` `1` with `SUPPORTED_ARTIFACT_SCHEMAS` containing `3`, whatever the release —, reporting an unsupported provenance when no declaration could be read and an unsupported contract naming the declaration otherwise; and never substitute the pin of a compiler phase that produced an intermediate artifact. |
| Standalone review finds an artifact pin record whose currency verdict is stale or malformed [[pinning-3](pinning.md#pinning-3)], [[pinning-5](pinning.md#pinning-5)]. | Exclude that record's provenance from the schema decision and decide from the artifact's other valid signals without replacing the pin validator's verdict. |
| The FSM contains historical `invoke.input.player` bindings and no schema-3 role binding or controller. | Supply a schema-1 actor-generation signal. |
| The FSM contains a schema-3 `invoke.input.role` binding or controller [[verification-20](#verification-20)] and no historical player binding. | Supply a schema-3 actor-generation signal. |
| The FSM contains both historical player and schema-3 role or controller structure. | Report conflicting actor-generation signals. |
| A linked callable factory has an own `compat` property. | Supply a schema-3 signal only for an enumerable, non-writable, non-configurable data property whose value is a frozen exact own-data `{ artifactSchema: 3, runtimeAbi: 1 }` record; otherwise report malformed compatibility. |
| One or more provenance, actor-generation, or exact factory-compatibility signals exist and every present signal is valid. | Select a schema only when all supplied signals agree, and report disagreement otherwise. |
| No provenance, actor-generation, or compatibility signal exists and the linked callable factory has no own `compat`. | Select the immutable historical schema-1 continuation shape. |
| A direct-Captain continuation has neither reviewed provenance, a generation-specific actor binding or controller, nor a linked callable factory. | Leave it unclassified; report the missing schema when checking continuation composition, while pre-link conformance requires no continuation-generation decision and retains all other schema findings. |
| No schema signal exists and no direct-Captain continuation requires a generation-specific probe. | Leave the artifact unclassified without reporting a schema finding. |

#### verification-22

Where a Captain result is not one of the valid controller domains, when it omits the ordinary Boss-reply key and differs by exactly one missing or extra domain key from the legacy controller set, or from that set plus `recover` when `recover` is present [[verification-20](#verification-20)], compilation-correctness checks shall apply the precise controller-contract near-miss outcome ([DR-024](../decisions/024-playbook-10-schema-3-adoption.md)):

| Scope | Required outcome |
| --- | --- |
| Near-miss state | Report the missing or extra domain key and the matching complete expected domain without selecting the valid controller contract or reporting that state's ordinary Boss-reply requirement [[verification-3](#verification-3)]. |
| Every other acting state in the machine | Apply its ordinary or valid-controller Boss-reply requirement independently [[verification-3](#verification-3)]. |
| Candidate machine surfaces | Do not report missing ordinary Boss-reply-wait or root `BOSS_INTERRUPT` surfaces solely because the near-miss result omits them [[verification-6](#verification-6)]. |

#### verification-13

Where a direct-Captain or delegated-player GEARS item declares a canonical `Results:` block, when checking a compiled `playbook` artifact's GEARS↔FSM conformance, the slc command shall parse its ordered single-line ``- `<guardName>`: <nonblank description>`` entries separately from the blockquoted acting prompt and report a finding unless the FSM state's ordered `result` entries equal them exactly after removing only compiler-owned `needsBossReply`; it shall also report a misplaced or malformed label — `Results` without its colon or with a full-width one among them — malformed or duplicate entries, an empty declared block, source-owned `needsBossReply`, or result metadata on a nested-playbook call item, each malformed-label or malformed-entry finding naming the canonical `Results:` label or ``- `<guardName>`: <description>`` entry form to write ([DR-057](../decisions/057-language-neutral-relay-marker.md)), while allowing immutable pre-decision GEARS artifacts to omit the block, and `<guardName>` shall match `[A-Za-z_$][A-Za-z0-9_$]*` ([DR-012](../decisions/012-playbook-routing-control-separation.md)).

#### verification-29

When checking GEARS result syntax independently of an FSM, the slc command shall return exactly its parser's item-prefixed result-contract findings for ordinary and nested-call metadata [[verification-13](#verification-13)], output-field guidance [[verification-51](#verification-51)], and script metadata [[verification-15](#verification-15)], as a pure function of that GEARS text without adding role, schema, item-presence, or natural-language checks; a result block extends to the next item or section heading, so nonblank non-entry text inside it remains malformed while prose outside it and an ordinary item without a Results label remain accepted ([DR-035](../decisions/035-gears-contract-at-producer.md)).

#### verification-51

When parsing a GEARS result description, the result-contract parser shall report each complete backticked span encountered at positive ASCII-parenthesis depth after the first literal `Output shall include`, counting parentheses only outside complete backticked spans and never below zero, with an item- and guard-specific diagnostic explaining that output-clause backticks declare fields and that guidance belongs in plain text or inside a field annotation, while preserving the description and field extraction unchanged ([DR-051](../decisions/051-output-field-guidance-boundary.md)).

### FSM boundary checks

#### verification-35

Where an FSM has a resolved artifact schema [[verification-21](#verification-21)], when checking its continuation inputs, the slc command shall reuse the prompt-contract probe's generation-specific question and reply sentinels [[verification-5](#verification-5)] to require every non-controller acting state with a callable `invoke.input` mapper and a declared `needsBossReply` result to carry both through that mapper, preserving resolved initial context shapes, omitting composer checks, and exempting controller machines [[verification-20](#verification-20)] ([DR-040](../decisions/040-early-continuation-input-contract.md)).

#### verification-33

When checking a TypeScript FSM, linked module, or emitted entry, SLC shall apply one compiler-owned strict-check policy to unchanged artifact roots:

- SLC's installed TypeScript and Node ambient types, ES2022 NodeNext strict checking, unused-local, unused-parameter, implicit-override, switch-fallthrough, isolated-module, case-consistency, verbatim-module and erasable-syntax checks;
- native `.ts` imports under `noEmit`, installed declaration checking skipped, original filenames and relative imports preserved, and runtime declarations resolved from the selected target environment [[standalone-compilation-3](standalone-compilation.md#standalone-compilation-3)];
- actual standalone ESM scope or project module formats, including `allowJs` and `checkJs` for emitted JavaScript-entry import and export checking, without reading project tsconfig, using a project/global compiler, checking unrelated tests, modifying sources or dependencies, or emitting files;
- deterministic file/line/code diagnostics, separate checker-environment failure, and cancellation checked before local work and after yielding pending cancellation events ([DR-039](../decisions/039-strict-fsm-boundary.md), [DR-068](../decisions/068-standalone-compilation-environment.md)).

### Test generation

#### verification-2

When the slc command handles a compiled `playbook` artifact relative to the canonical artifact placement [[pipeline-7](pipeline.md#pipeline-7)] and output override [[pipeline-8](pipeline.md#pipeline-8)], it shall apply the corresponding verification-test outcome ([DR-009](../decisions/009-slc-playbook-pipeline-compilation.md)):

| Case | Verification-test outcome |
| --- | --- |
| The artifact's `gears` and `fsm` are produced at their canonical `<basename>.playbook/` locations. | Emit a test beside them, in `<basename>.playbook/`, that runs the GEARS↔FSM conformance check [[verification-1](#verification-1)] over the artifact's `gears` file and the machine its `fsm` module exports, so each build re-checks faithfulness. Every emitted TypeScript verification test passes strict NodeNext type checking with unused-local and unused-parameter checks, including empty or populated pinned data and schema findings, and imports sibling TypeScript FSM and linked-runtime artifacts through NodeNext `.js` module specifiers; where a generated test also reads an artifact as source text, it keeps a separate physical `.ts` filename for that file operation rather than reading the `.js` specifier. |
| `-o` relocates the `fsm` out of the canonical directory. | Emit no verification test. |

#### verification-4

When a compiled `playbook` artifact's `gears` and `fsm` are produced at their canonical `<basename>.playbook/` locations [[pipeline-7](pipeline.md#pipeline-7)], [[pipeline-8](pipeline.md#pipeline-8)], the slc command shall apply the applicable introspection-test outcome ([DR-009](../decisions/009-slc-playbook-pipeline-compilation.md)):

| FSM module | Introspection-test outcome |
| --- | --- |
| The produced `fsm` can be imported for derivation. | Derive the machine's structural topology from the produced `fsm` — recursively including executable actor bindings and result keys, config paths, explicit and public metadata ids, compound or parallel type, root and nested initial child targets normalized from string or object form, tags, parent joins, every `onDone`/`onError`/local-event transition arm, quiescent and root event surfaces, and the `BOSS_INTERRUPT` jumpable set — and emit a test beside the artifacts that fails when the machine no longer matches that pinned topology while omitting the structured extension for an unchanged flat machine. |
| The produced `fsm` cannot be imported for derivation. | Report a diagnostic and emit no introspection test while leaving the run outcome unchanged. |

#### verification-5

When a compiled `playbook` artifact's `gears` and `fsm` are produced at their canonical `<basename>.playbook/` locations [[pipeline-7](pipeline.md#pipeline-7)], [[pipeline-8](pipeline.md#pipeline-8)], the slc command shall apply every applicable prompt-contract verification outcome ([DR-009](../decisions/009-slc-playbook-pipeline-compilation.md), [DR-011](../decisions/011-playbook-1-0-captain-contract-adoption.md), [DR-024](../decisions/024-playbook-10-schema-3-adoption.md)):

| Case | Prompt-contract verification outcome |
| --- | --- |
| The canonical `gears` and `fsm` artifacts are available. | Derive each direct-Captain and delegated-player state's prompt contract from the artifacts — its traced context reads, its sentinel-traced input wiring, and its prompt's placeholder tokens — driving every `invoke.input` from the machine's resolved initial context so a typed context field keeps its initial shape, with an ordinary turn leaving the scalar Boss-reply fields absent and the keyed `pendingBossQuestions` and `bossReplies` records empty and a continuation turn filling the probed state's own entry, and emit a test beside the artifacts that fails when the contract no longer matches, preserving empty and populated contract rows and schema findings in readonly constants that pass strict type checking [[verification-2](#verification-2)]. |
| A linked `<basename>.playbook.ts` beside the artifacts exposes its Captain and player prompt composers. | Additionally fail the emitted test when the matching composer stops substituting a placeholder it substituted at build time, stops preserving the complete prompt body — including authored quoted-context lines — verbatim as one contiguous ordered block, leaks the Boss-reply adjudicator contract into an acting-agent prompt, introduces a player or role binding or resume instruction into a direct-Captain prompt, resolves a schema-3 player-facing identity from a concrete player or alias, or from a role no state of the artifact declares, instead of the invocation-scoped prompt-identity lookup of a declared canonical local role — one role's prompt may name any other declared role's identity, so only an undeclared role is drift —, exposes such a concrete binding in composed text, composes continuation blocks on an ordinary turn, or composes a continuation turn outside the exact continuation profiles below, while recognizing raw string sentinels, their deterministic JSON string forms, and finite exact canonical JSON encodings captured from actual own non-contract input values without changing their types. Select the continuation generation through [[verification-21](#verification-21)]; synthesize each probed turn's input from the machine's resolved initial context, overlaying one string sentinel per traced context read whose initial value is absent or itself a string and per placeholder-derived input field the prompt relays, so a typed context field keeps its initial shape and every relayed placeholder still evidences substitution, and where no initial context resolves degrade to the context sentinels alone, reported as a diagnostic and not a finding; probe schema-1 composers without occupying their historical placeholder-fields argument and carry the historical continuation `player`; probe schema-3 role identity with a callable lookup that exposes no placeholder-field properties and carry the schema-3 continuation `asker`; probe schema-3 players with the third `resuming` argument absent, false, and true, allowing the compact profile only for true while retaining full-profile compatibility for composers that ignore it; call direct-Captain composers with input alone and require a full profile; and for selected schema 3 seed the question and reply only in scalar `pendingBossQuestion` / `bossReply` context when no direct root child declares `type: 'parallel'`, or only in keyed `pendingBossQuestions[stateId]` / `bossReplies[stateId]` context otherwise, including sequential working leaves of that machine, without populating the other representation, preserving both-form historical schema-1 probes ([DR-058](../decisions/058-topology-bound-boss-questions.md)). |
| Observed typed JSON placeholder data | Capture supported own non-contract input data before invoking the composer; admit only exact compact JSON of finite primitives, dense arrays and plain records with enumerable own data properties, recursively sorted record keys with ordinary numeric-index ordering, preserved array order and JSON string escaping, within 32 levels, 128 visits and 65,536 UTF-8 bytes, considering at most 128 actual non-contract input fields. Inspect descriptors and encode detached copies without getters, `toJSON` or arbitrary hooks; Proxies, accessors, custom prototypes, symbols, cycles and non-JSON data provide no rendering evidence, but unsupported unused fields alone add no unrelated finding. Observe initial context, invocation input and sentinel wiring through own data descriptors before composing, without executing accessors or JSON hooks. Carry each turn’s finite forms through derivation, ordinary and continuation whole-template matching and literal probes; repeated occurrences of one token shall select the same exact value, with static segments, order, quote syntax, absence rules and role identity unchanged. Search finite exact candidate assignments across adjacent slots with at most 30,000 visits shared by all line starts of one body match; exhausting that bound is unproved rather than accepted. Captured data shall remain unchanged after composition and probes; encoded `[]` and `{}` remain data, not empty relays. |
| A linked module exposes no matching composer. | Degrade to the artifact-only test with a diagnostic. |
| The composed prompt contains the complete ordered body, with some placeholder values absent. | Derive substitutions from each token's position in that complete body; a sentinel on another line does not prove substitution of an unchanged token, even when the lines share the same literal prefix and suffix. |
| Emission-time derivation imports a NodeNext TypeScript linked module before its sibling FSM has been built. | Resolve the linked module's required runtime-safe `./<basename>.fsm.js` edge against the sibling `<basename>.fsm.ts` only in an ephemeral verification copy, preserve the linked source and its `.js` specifier unchanged, and still emit the matching composition checks. |

Continuation profiles use exactly two line feeds between the preamble, each labelled block, and the unchanged body, with one line feed between a label and its verbatim value:

| Profile | Exact preamble | Ordered blocks before the body | Admitted use |
| --- | --- | --- | --- |
| Historical full | `You previously paused this task to ask Boss a question; Boss has now replied. Continue the same task using the reply below.` | `Boss question:` and question, then `Boss reply:` and reply | Schema-1; schema-3 full-profile compatibility |
| Current full | `Continue the same task using Boss’s reply below.` | `Your previous question:` and question, then `Boss reply:` and reply | Schema-3 Captain and fresh or resumed player |
| Current compact | `Continue the same task using Boss’s reply below.` | `Boss reply:` and reply | Schema-3 player with explicit `resuming: true` only |

An ordinary turn admits none of these framework blocks outside its authored body.


#### verification-41

When checking player or Captain prompt composition, the verifier shall extend each established ordinary and continuation body match with bounded literal-string probes through the same composer and turn mode, applying this matrix without changing captured contract rows or inferring new input fields ([DR-042](../decisions/042-literal-prompt-relay-fidelity.md)):

| Case | Required outcome |
| --- | --- |
| Observed raw-string substitution | Group equal non-contract input string values evidenced uniformly as raw substitutions by the whole-template match, excluding unchanged literal tokens, identity-lookup sentinel values, and an entire group if any occurrence uses JSON encoding, change aliases together, and require exact single-pass substitution of distinct values containing replacement metacharacters and original placeholder-looking text. |
| Complete standalone or labelled quoted relay | Additionally probe LF/CRLF multiline values when every occurrence of the observed value occupies a complete quoted relay slot, preserving the original text, separators, and continuation quote markers. |
| Inline identifier, deterministic JSON slot, or typed value | Keep inline substitutions single-line and retain existing JSON and non-string checks without inventing multiline domain values or changing structured input shapes [[verification-5](#verification-5)]. |
| Runtime identity, contract metadata, and surrounding framework | Preserve the original identity lookup and metadata, existing continuation profile, and body prefix/suffix while reconstructing expected replacements once from the original template. |
| Rendering drift or probe failure | Emit one finding per state and literal or quoted-relay violation across turn modes, through both the ordinary link gate and emitted prompt suite, and for rendered mismatches include the zero-based first differing UTF-16 code-unit offset plus JSON-escaped expected and actual excerpts capped at 24 UTF-16 code units each, using `<end>` when a side has no character at that offset, so LF/CRLF separator and quote-marker drift is auditable without logging the full prompt [[verification-27](#verification-27)]. |

#### verification-6

When a compiled `playbook` artifact's `gears` and `fsm` are produced at their canonical `<basename>.playbook/` locations [[pipeline-7](pipeline.md#pipeline-7)], [[pipeline-8](pipeline.md#pipeline-8)], the slc command shall emit a transition-coverage test beside the artifacts that drives the machine with distinct scripted Captain, player, and playbook actors and applies the complete coverage contract ([DR-009](../decisions/009-slc-playbook-pipeline-compilation.md), [DR-011](../decisions/011-playbook-1-0-captain-contract-adoption.md), [DR-024](../decisions/024-playbook-10-schema-3-adoption.md)):

| Coverage case | Required outcome |
| --- | --- |
| Declared transition reachability | Fail when a declared transition is unreachable: every non-controller direct-Captain or delegated-player result key fires an observed transition out of its nested working leaf or an explicit reentering transition back to that same leaf — `needsBossReply` suspending in the correct scalar or `playbook.parked` branch-local wait, an unknown branch question id leaving that wait unchanged, a nonblank reply resuming only the addressed question when multiple parallel questions are pending, and a blank reply not resuming the acting agent — every schema-3 controller decision result [[verification-20](#verification-20)] selects exactly one evaluated action arm distinct from every other controller result, enters that arm's declared target, and returns to the session hub or reaches its declared shutdown final without inventing a Boss-reply wait, every nested-playbook invocation drives successful scripted child output — the output a completed child resolves with when it declares no terminal kind or a `success` one — through each satisfiable declared `onDone` arm and scripted child rejection through its `onError` target, rejection covering both an aborted or errored child result and a completed child whose `ok` result carries a `failure` terminal record, including a dynamic call after its target and text context have been populated, every parallel-parent `onDone` arm is exercised through bounded branch-result combinations or reported explicitly as unsupported, every other `onError` arm reaches its target, every nested `BOSS_INTERRUPT` target is enterable through public `meta.playbook.stateId` or actor input state id rather than a private config path, guard-free root entry events transition, and every guarded `onDone` arm is satisfiable under bounded probing seeded from public metadata ids, actor input ids, config ids, and artifact identifier literals. Also fail when the machine declares no final state, no `BOSS_INTERRUPT` root event, a non-controller machine declares no scalar or branch-local Boss-reply wait, a controller machine declares such a wait or contains a delegated-player, nested-playbook, or parallel working surface, a parallel group repeats one canonical role id across simultaneously active regions, or a recoverable `failed` state lacks tag `playbook.parked`, except that a one-key controller near-miss suppresses only its specified ordinary machine-surface findings [[verification-22](#verification-22)]. |
| Schema-3 acting leaf reaches its declared `needsBossReply` wait | Resolve its declared wait from the invocation's actual ordered completion microstep after entry actions, matching its source, completion event and declared target rather than an arm selected under initialized context; before sending a reply, require its actual canonical context question in the topology-selected scalar or leaf-keyed representation to equal the reached invocation's `stateId` as `questionId` and `resumeStateId`, its `sourceItem`, its exact Captain or canonical-role asker, and the scripted result's verbatim `question`; report a finding rather than accepting a private wrapper, a wrong representation, or mismatched metadata, using the existing authoritative schema decision [[verification-21](#verification-21)] forwarded into producer, protected-consumer, standalone, and emitted checks, while preserving historical schema-1 player behavior and controller exemption; admit a question/reply prefix only for a scripted `needsBossReply` result with a string `question` under the existing untrimmed string semantics, preserving malformed candidates in ordinary defensive-arm coverage without treating their rejection to a parked failure as a question wait, and validating actual string questions even at failed-looking parked targets ([DR-058](../decisions/058-topology-bound-boss-questions.md)). |
| Immutable artifact predating the atomic Playbook 1.0 reference refresh | Exempt a legacy flat `failed` state that carries no `meta.playbook` identity from the parked-tag check; require any metadata-bearing recoverable failure to use the current tagged contract. |
| An invocation input or transition-scoped actor start throws synchronously during bounded driving. | Return a state-specific coverage finding and attach an error observer to every settle probe so XState does not report the same failure outside the checker boundary. |
| Nested invocation, ordinary acting state requiring reached-context replay, or intentionally non-root-jumpable parallel branch leaves | Select literal and dynamic child checks, ordinary acting results and script states independently of root preemption, enter through actual initial/public routes and replay finite predecessor actor or child outcomes, preserving distinct reached contexts while probing each ordered arm with context assignment disabled; cap each target-arm or declared-result search at the finite selected limits, defaulting to 64 replay attempts and eight invocation steps [[verification-62](#verification-62)] including repeated invocations only through actual ordered transitions and a newly observed pending invocation, with every ordinary or canonical question/wait/addressed-nonblank-reply revisit charged to the same depth and replay limits, report exhausted or unsupported paths explicitly, and require actual completion to reach the target; verify blank-reply rejection for the ordinary question result; for parallel leaves, retain public-parent entry and distinct delegated actors ([DR-045](../decisions/045-static-child-coverage-entry.md), [DR-046](../decisions/046-bounded-child-chain-coverage.md)). |
| An ordered result in one parallel region depends on a sibling finishing first | Complete the pending sibling through a real ordered transition in the same reached parallel parent, preserving its actions and charging the same limits. Observe child input with the context in which the running invocation evaluated it. Observe the audited transition even when the parent immediately joins. Follow a join to the next invocation only when the actual parent completion takes that edge. If replay cannot model an accepted action-only sibling completion, name the unsupported ordering on the outstanding obligation. |
| Public interrupt requires predecessor-produced context unavailable to initialized-context probing | Keep the actual initialized context fixed while solving direct public event payloads, without a synthetic guard context or replacement of initialized fields; replay bounded actual predecessor outcomes into the target acting state, preserve its reached context and the exact interrupt event and public target id, require the ordered interrupt arm to accept that event and observe that authored root arm's actual microstep to its declared target, rejecting an already active destination when a leaf shadows the event; report unsupported or exhausted replay explicitly rather than calling it unsatisfiable. |
| Initial configuration or an entry/predecessor arm targets a compound or parallel state | Follow the child selected by either string or object-form `initial` at the root and every compound level, and every parallel region, when selecting invocation paths and accounting for entry-event timeouts; preserve actual initial-transition actions and reached context during replay, recognize active ancestors when observing the declared target, and do not substitute an inactive invocation for an initially active parallel-branch leaf. |
| One public entry arm admits different values that establish different reached contexts | Retain its first satisfying drive, then lazily vary one of that assignment's existing variable event fields at a time over the existing mined and generic candidate values in field round-robin order, preserving event type, all other event fields and the chosen context and requiring the original ordered entry guard; schedule only one next accepted variant after each root replay's ordinary successors, charge its guard checks to the first assignment's shared probe budget and every actual replay to the existing path limits, without synthesizing additional fields or private context, except for at most four absent top-level payload fields actually read by an unguarded public entry action, discovered through a stopped real actor with a read-observing event and varied under the same finite probe budget; proof still uses concrete ordinary events and the original actions. |
| A satisfying interrupt drive does not reach an audited target but a public entry can | Preserve that interrupt as the first drive while retaining the existing lazy public-entry iterator as its alternatives, without duplicating the first public seed or changing ordered admission, reached context, actual target replay or shared search limits. |
| A guard reads an assignable payload field through an own-property descriptor | Keep missing-property reads as ordinary bounded hints; for eligible present own data properties only, use the latest concrete descriptor-value hint for a field not yet assigned when no assignable ordinary read remains, retain that unresolved hint across later reads of already assigned descriptors, clear it on a later ordinary payload value read and exclude shape-padding traces; return the actual descriptor, including `undefined` for an absent own property, preserve inherited-only, accessor, attribute and fixed-context restrictions, and accept only concrete original ordered predicates and actual target replay under the unchanged field, value, probe and replay limits. |
| Repeated candidate evaluation within a guard probe | Snapshot fixed seed-object descriptors within that probe only and create fresh candidates retaining prototypes, accessors, symbol keys and property attributes. |
| Bounded selection of replay paths | Rotate fairly among declared root invocations, retaining distinct paths, contexts and lazy public-entry alternatives in their family. Check an entered target first and settle its transition obligation at the first observed success. After an unsuccessful target check, charge the replay of the same prefix before expansion to the existing attempt limit. Within a family, prioritize direct target successors. If a prefix fails to enter its invocation or yields no admissible continuation toward the target, prefer prefixes that shorten the remaining distance, nearest first by number of declared invocation-to-invocation `onDone` or `onError` edges. After an unsuccessful target check, measure that distance through untried immediate predecessors and prefer those prefixes to direct arrivals through a tried predecessor. A canonical question/reply return keeps direct-target priority on its first visit, on a changed bounded ordinary-data context snapshot relative to the preceding visit to that invocation within the same replay, or on an unsupported snapshot. Equal-snapshot repeats and public interrupts retain FIFO order. Preserve candidate order within each priority and FIFO for other prefixes. Distance and snapshot comparisons only order work. Count each actual revisit or interrupt against the same limits and require the observed root microstep for interrupt evidence [[verification-62](#verification-62)] ([DR-070](../decisions/070-valid-declared-result-replay.md)). |
| A child-output guard checks exact enumerable key count or own-field presence before reading values | Test the unmodified seed before shape discovery; when enumeration or presence otherwise prevents value guidance, discover up to four named top-level fields through bounded payload-shape probes of the selected guarded child arm alone, including later padding during value guidance without letting nonassignable fixed-context reads suppress that padding, retaining ordered discovery for an unguarded fallback; within one read pass, coalesce identical padding shapes only for ordinary-data payload overlays whose assignments override existing own keys while retaining every logical width trial's probe charge and cancellation checkpoint, all distinct shapes and the separate ordered/selected traces; while the selected guard rejects a concrete candidate, guide values through that guard, then restore full ordered-predicate guidance when it accepts so earlier-arm exclusion fields remain discoverable, charging its concrete checks to the existing probe budget; try bounded absence/presence alternatives for those observed missing names with neutral JSON values only when present, guide their values by ordinary reads using both boolean values independently of helper visibility while preserving original seed descriptors and fixed context; only for fields absent from the original seed and introduced by discovery, interleave resumable depth-first traversals with synthetic null first or deferred after other candidates, alternating after each recursive node without restarting either traversal, retaining both orders until success or shared exhaustion and keeping each presence mask fixed until both continuations close; preserve genuine baseline order and later reached-value guidance within the same field/depth bound, one shared unchanged probe and reached-context-value allowance, and the caller lifetime without an exhaustive-reachability guarantee; keep their union with further variable fields within the existing four-field search and probe budget; admit a candidate only after the original ordered guard accepts its concrete output and actual replay reaches the declared target, without passing unnamed discovery placeholders to the runtime. |
| A successful child declares no output | Offer one explicit `undefined` child `onDone` candidate under fixed reached context, preserving its distinction from a null pending-script sentinel, resolved objects and rejected errors; accept only the original ordered predicate and actual declared-target replay under the existing probe and path limits. |
| A caller distinguishes an aborted child from an error or failure terminal | Include one `Error` carrying the bare validated public shape `{ status: 'aborted', playbookId }` for the invoked child among child `onError` seeds, without inventing optional session identity or error data, retaining the existing ordered predicate, actual target replay and shared bounds. |
| A raw-child completion guard requires compact normalized error data | Offer exactly `{ name: 'Error', message: 'coverage: child failure' }`, the compact normalized-error contract shape, as an output-field value candidate only for raw-child `onDone` probing, without adding a runtime dependency to emitted checkers; preserve fixed context, existing field, probe and replay bounds, original ordered-guard acceptance and actual declared-target replay, without enumerating arbitrary nested objects. |
| A reached raw-child guard compares output with fixed context data | Reuse at most four distinct new values of type null, string, boolean or finite number actually observed through reads of own reached-context data properties in that probe's output-value candidates; whenever a candidate iterator resumes, try its untried newly observed values before the remaining static candidates without reordering that pool or repeating a value, preserving genuine baseline order, synthetic-null deferral and declared-result guidance; keep context unchanged, do not traverse nested values or invoke accessors to discover candidates, and retain the existing assignment, probe and replay bounds and concrete ordered-guard acceptance. |
| An ordinary Captain or player result validates declared field values | Try its complete seed first. Vary only existing generic string placeholders of the declared result that the original guards read as ordinary properties or own data descriptors. Preserve the discriminator, all other fields and reached context. Prefer the existing guidance from own nonempty reached-context strings read after an eligible output read, keeping at most four distinct observed values. An eligible unassigned ordinary read takes precedence. A read of the discriminator or an assigned field preserves the last unresolved descriptor hint. For remaining candidates, prefer fewer overridden fields, trying the arm's own string constants before other existing artifact and generic string candidates. Include the base-ten spelling of each finite safe integer in the existing candidate pools. For an ordinary direct Captain, also admit existing boolean and finite-number candidates for generic declared fields. Preserve the runtime-owned presentation text and keep delegated player fields string-valued. Combine changes in at most four fields under one existing guard-probe allowance, without nested reads, accessor discovery, extra fields or type inference from names or prose. Apply the same candidates to result acceptance, ordered-arm auditing, predecessor replay and parallel join auditing. Credit only the concrete output selected by the original ordered guards and driven to the declared target from real entry ([DR-034](../decisions/034-faithful-transition-coverage.md), [DR-070](../decisions/070-valid-declared-result-replay.md)). |
| A replay encounters a previously unsuccessful declared-field search | Within one check, perform a completed candidate search at most once for equivalent inputs, including a search that exhausted its guard-probe allowance. Assume pure, synchronous predicates of their supplied arguments and stable configuration. Require the same ordered arm predicates (including earlier arms), fixed event, complete seed, observable reached-context dependencies of guard evaluation and candidate guidance, eligible fields, ordered values and effective allowance. Compare fresh evidence including observed presence, values and descriptors. Search again when bounded data cannot establish equivalence, including when an observable dependency is mutable and untracked. A partial or interrupted search yields no reusable result. Reusing a miss supplies no coverage evidence, preserves per-arm diagnostics and charges every actual replay to the same path limits [[verification-62](#verification-62)] ([DR-070](../decisions/070-valid-declared-result-replay.md)). |
| An ordinary preemptive actor has an unproved success arm after its canonical question/reply path was validated | Use the bounded reached-context path search before refusing the arm, including successive actual canonical question waits and addressed nonblank Boss replies; keep reached context fixed and require the same acting state's original ordered arm and actual declared target, without fabricating question records or sharing them across acting states, retaining the existing replay bounds and accounting for the bounded search in the derived timeout. |
| An ordinary actor's selected legacy child predecessor lacks its required interrupt drive | Use the existing bounded actual-prefix search instead of treating the unavailable legacy drive as proof of unreachable entry, preserving valid legacy drives, original public entry actions, fixed reached context, canonical question/reply validation, ordered target acceptance and the existing probe, replay and timeout limits. |
| A typed `BOSS_INTERRUPT` arm requires additional Boss-supplied payload fields. | Synthesize only missing top-level fields under bounded guard probing while preserving the real event type and public target id, with each supplied top-level payload's values and own-property descriptors present in both candidate evaluation and read tracing ([DR-034](../decisions/034-faithful-transition-coverage.md)). |
| Bounded generated-test execution | Set a timeout derived from the checker's bounded settle, parallel-combination, and guard-probe budgets rather than relying on the test runner's default timeout, capped at the selected duration limit, defaulting to 300,000 milliseconds, with any smaller derived bound retained [[verification-62](#verification-62)]; include every child-arm, script and selected ordinary acting-result search, bounded declared-field combination, public-entry candidate, replay, question/reply wait and target-arm candidate in the conservative scheduling allowance; treat deadline exhaustion as failed or unverified coverage, not an unsatisfiable-arm or Source-clarification finding; derive declared Captain and player payload fields exclusively from every plain or annotated backticked identifier named after an explicit `Output shall include` or `输出应包含` clause, retaining generic Captain field-name synthesis from prose only when no such clause exists; match dynamic call ids to a seeded enabled-playbook catalog exactly; and enter a dynamic call through the Captain transition that populates its context before driving child success or failure. |
| Schema-3 controller completion contract | Use the same definition-pair selection in the compiler gate and the emitted coverage suite [[verification-88](#verification-88)]. |
| Initialized host catalog | Seed the machine input and initialized guard context with the generic dynamic-child entry plus each distinct literal target recovered from a valid declared child binding; preserve initialized catalog-dependent fields through actual initialization, exclude dynamic bindings and arbitrary guard or source literals from these extra entries, keep the host catalog fixed while ordinary arm-satisfiability diagnostics vary other initialized context fields within their probe budget, and retain findings for a target absent from that catalog. |
| Ordered result acceptance | Count an unguarded fallback for a declared result only when every preceding guard rejects that valid output under bounded probing; exclude only a controller decision’s last guard-free fallback to a parked leaf with no invocation, child states, `always` or `after` transition, or entry or exit action that raises, sends, or enqueues an event, targeted by the last guard-free error arm and by no earlier result arm ([DR-053](../decisions/053-recovery-controller-discrimination.md)); preserve controller action-arm distinctness and report missing, shadowed, unresolved, or unsatisfiable transitions rather than inferring intended routing from result names or prose ([DR-034](../decisions/034-faithful-transition-coverage.md)). |
| A `BOSS_INTERRUPT` arm has context preconditions unavailable in the initial state. | Establish them by actual predecessor/public-event replay, including a valid recorded public-entry witness [[verification-74](#verification-74)], before sending the interrupt; private snapshot context substitution alone proves no reachable entry, and exhausted or unsupported exploration remains unverified rather than unsatisfiable [[verification-73](#verification-73)]. |

#### verification-88

When selecting transition probes for a schema-3 controller [[verification-20](#verification-20)], SLC shall resolve the controller completion contract by the declarations in the selected FSM producer and linker definitions [[self-hosting-21](self-hosting.md#self-hosting-21)]:

| Evidence | Required outcome |
| --- | --- |
| Build or retained completion | Read both definitions selected for the target environment [[standalone-compilation-3](standalone-compilation.md#standalone-compilation-3)], including explicit pipeline definitions, even for an FSM-only gate. Verify the producer pair before calling the FSM Coder. A fresh production and its standalone producer check select from these definitions alone, even when a previous receipt binds identical FSM bytes. Replace the receipt only after successful production. Retained completion checks existing evidence against the target pair. |
| Both definitions declare `sublang.playbook.controller-completion.v1` | Apply the host completion cases [[verification-86](#verification-86)] regardless of the package version or unrelated definition bytes. |
| Both definitions are readable and neither declares a section | Apply the existing declared-field probes [[verification-6](#verification-6)]. |
| Either definition is unavailable, exactly one declares a section, a section is duplicate or malformed, or the identifiers differ or are unsupported | Fail before controller replay with an unsupported controller contract environment finding under [[verification-73](#verification-73)]. Identify both definitions, their identifiers or declaration problems, and the need for a compatible pair and checker. |
| Later checks of the artifact | Record the resolved identifier or explicit unmarked result in `.slc-verify/<FSM filename>.controller-contract.json` with the SHA-256 of the exact FSM bytes, and capture that selection in newly emitted suites. A relocated suite uses its captured selection without reading the originating installation. Independent checks use evidence binding the selection to the artifact, rejecting incomplete, unsupported or conflicting contract evidence as an environment failure [[verification-73](#verification-73)]. Only a standalone check with neither a target nor contract-specific provenance uses the selection captured from the checker’s own locked definition pair [[self-hosting-11](self-hosting.md#self-hosting-11)]. |

#### verification-86

Where the selected definitions declare `sublang.playbook.controller-completion.v1` [[verification-88](#verification-88)], when transition coverage scripts a decision invocation recognized by the schema-3 controller discriminator [[verification-20](#verification-20)], SLC shall use these completed actor outputs for ordered result selection, arm auditing, and replay into and out of subsequent invocations ([DR-069](../decisions/069-controller-completion-coverage.md)):

| Case | Completion and required observation |
| --- | --- |
| Uninjected decision | Use its exact `guard` and all selection fields declared under the output-clause rule [[verification-6](#verification-6)]. Add a fresh `settlement` with exactly `status`, `facts: []`, and `unresolvedEffects: []`. Exercise `respond` with status `ok`. Exercise each of `resume`, `start`, `switch`, `dismiss`, `deliver`, `runtime`, and declared `recover` once per status `ok`, `rejected`, and `failed`. |
| Attachment selection on an uninjected `start`, `switch`, or `deliver` | For every required status, supply a singleton `attachmentIds` array containing a fixture identifier of the form `sha256:` followed by 64 lowercase hexadecimal digits if the explicit output clause declares that field. Otherwise omit it, including when optional guidance names it before the clause. |
| Witnessed host injection | For each public `PARSED_ACTION` carrying an acting `decision` in an events-only witness [[verification-74](#verification-74)], replay the exact public event prefix through that event from the real initial state for each acting settlement status. Observe the witnessed entry transition into the decision invocation and require its `parsedDecision` to equal the supplied selection. A witness that omits a clause-required field or supplies an invalid selection cannot establish this case. Preserve valid supplied optional fields and never repair the witness payload. Complete that invocation with `action` mapped once to `guard`, its exact permitted payload, and the case’s settlement. If the selected arm’s declared target enters a Captain invocation declaring payload-free `done`, observe exactly one completed such invocation before the return. An ignored event, a wrong destination, a changed selection, or a failed return leaves this witness obligation unsatisfied even if an ordinary decision reaches the same arm or the machine is already at the hub. Without such a witness, including on controllers without an injected entry, this additional obligation does not apply. |
| Other invocations on the replay path | Use their own declared outputs. A prose invocation declaring payload-free `done` completes with exactly `{ guard: "done" }`. |
| Proof for each required case | Keep the selected guard, host evidence, and attachment case fixed. Require the same single ordered action arm for that result across its cases, distinct from the arms for all other results, and observe its declared target and actual return to the session hub or shutdown final within that turn [[verification-6](#verification-6)]. Use only contract-valid completions for this proof, with no extra keys supplied to satisfy a guard. Charge the cases to the selected coverage limits [[verification-62](#verification-62)] and identify the result and incomplete case on bounded exhaustion [[verification-73](#verification-73)]. |

#### verification-12

When a full reserved-pipeline run for the reserved `slc` or `playbook` identities [[self-hosting-2](self-hosting.md#self-hosting-2)], [[self-hosting-6](self-hosting.md#self-hosting-6)] emits compilation-correctness tests at canonical artifact locations [[pipeline-7](pipeline.md#pipeline-7)], [[pipeline-8](pipeline.md#pipeline-8)], the slc command shall apply the applicable support outcome ([DR-009](../decisions/009-slc-playbook-pipeline-compilation.md), [DR-011](../decisions/011-playbook-1-0-captain-contract-adoption.md)):

| Artifact generation | Support outcome |
| --- | --- |
| Current emitted bundle | First copy its built `verify`, `verify-coverage`, `controller-contract-value`, and `hash` JavaScript modules plus matching declarations into the artifact-local `.slc-verify/` directory, list every support file among the outputs, and make all four generated tests import `./.slc-verify/verify.js`; retain `xstate` as the copied checker's destination-resolved bare dependency already required by the FSM, and require no `@sublang/slc` installation in the destination project. |
| Immutable Playbook 0.9 bundle predating the atomic Playbook 1.0 reviewed-asset refresh | Continue accepting the layout without the new support directory during pin validation [[pinning-2](pinning.md#pinning-2)]. |

### Runtime equivalence

#### verification-10

When comparing produced and reference compiled outputs, the slc equivalence harness shall derive and compare each exact runtime contract profile through all applicable cases ([DR-009](../decisions/009-slc-playbook-pipeline-compilation.md), [DR-010](../decisions/010-playbook-runtime-contract-evolution.md), [DR-011](../decisions/011-playbook-1-0-captain-contract-adoption.md), [DR-024](../decisions/024-playbook-10-schema-3-adoption.md), [DR-028](../decisions/028-contract-based-adoption-without-recompilation.md)):

| Profile case | Required derivation and comparison |
| --- | --- |
| `legacy`, `session-v1`, and `composed-v2` | Construct fresh runtimes, require the exact callable surface, initialize and drive one inert non-empty turn with exactly four ports for the first two profiles or exactly six ports including `callCaptain` and `callPlaybook` for `composed-v2`, require a void result from the first two and a profile-exact structured result plus callable `resumePlaybookCall` from `composed-v2`, and dispose every initialized probe. |
| `composed-v3` declaration | Require schema-3 selection to fail closed rather than fall through to a `composed-v2` probe under [[verification-21](#verification-21)]; require schema-3 link-target evidence under that verification-only decision — exact recorded schema-3 provenance or an installed engine declaring `RUNTIME_ABI` `1` with artifact schema `3`, whatever its release — and an own-data schema-3 registry carrying exactly `id`, `command`, `intent`, `artifactSchema`, `runtimeProfile`, `requiredRoleIds`, `concurrentRoleSets`, `validateOptions`, and `createRuntime`, plus only the host-supported optional `summaryPolicy`, with the same non-empty `id` and `command`; when present, require `summaryPolicy` to have exact own-data members `stateCountLabels`, `copyPasteGuardNames`, and `savedCountsLine`, with a plain string-valued label map, an exact string array, and a callable formatter without comparing formatter prose; for `{ kind: 'shared-factory', compat }`, require `compat` to be the same frozen object held by the factory's enumerable, non-writable, non-configurable own `compat` data property and to contain exactly `{ artifactSchema: 3, runtimeAbi: 1 }`; for `{ kind: 'bespoke', artifactSchema: 3 }`, require exactly those fields and no runtime-ABI or factory-compatibility claim; and reject an absent, extra, accessor-backed, mutable, mismatched, or cross-kind declaration without using either declaration to map another provenance. |
| `composed-v3` Captain-hosted registry construction | Before loading a shared registry, interpose a comparison-owned recording factory at its linked-module import so the candidate receives no writable observation channel; pass one comparison-supplied deterministic option slice through each registry's `validateOptions`, require both validators to accept it and return deeply equal plain JSON, and pass each exact validated value with a live `hostCapabilities` object as separate `createRuntime` arguments — using an absent slice and exact empty result only for entries whose configured-option schema is empty — while requiring the private observations to show that the entry calls its linked factory exactly once with the plain own-data `{ configuredOptions, hostCapabilities }` argument carrying those same two identities and directly returns that call's runtime; make the capability and each nested record plain and accessor-free with exactly enumerable own data; give authority exactly `playbookId`, `artifactSchema`, `cwd`, `sessionId`, `leaseOwnerToken`, `canonicalWorktree`, `requiredRoleIds`, and `concurrentRoleSets` matching the registry and an isolated temporary Git worktree; give repository exactly matching `identity` plus callable recording `observe`, `acquire`, `runExclusive`, `runCohort`, and `runDeferred`; and give the effect ledger exactly a synchronous `snapshot` returning detached `{ schemaVersion: 1, revision: 0, boundaries: [], logicalOperations: [] }` plus recording `writeAhead`. |
| `composed-v3` runtime probe | Initialize a fresh runtime with one causal-root session and exactly six ports, require callable `handleBossInput`, `resumePlaybookCall`, and `dispose`, and dispose it; for a roleless fixture, additionally drive one inert non-empty turn and fail if it invokes a player, repository operation, or ledger write; for a role-bearing fixture, perform no Boss turn in this profile probe and instead verify canonical local-role behavior through conformance, prompt-contract, and transition coverage [[verification-1](#verification-1)], [[verification-5](#verification-5)], [[verification-6](#verification-6)], so the profile probe neither simulates nor rejects a real schema-3 host's governed effects. |
| `composed-v3` result and optional surface | Require every driven result to be plain accessor-free data and exactly one of `{ outcome: 'quiescent' | 'no-action', state }`, `{ outcome: 'unresolved-effect', state }`, `{ outcome: 'failed' | 'aborted', state, error? }`, `{ outcome: 'terminal', state, stateDescription?, output? }` with string `stateDescription` only there, or `{ outcome: 'suspended', state, pendingCall }`; require `exportSnapshot` and `restore` to be callable together or absent together, callable `adopt` when present, a plain exact retained-generation record with string-array `unfinishedFinalStateIds` when present, callable `describe` and `apply` together or neither, and `unresolvedEffectEnvelopes()` when present to return only exact `{ kind: 'boundary', boundaryId }` or `{ kind: 'logical-operation', operationId }` string records; and use none of those optional members to select a profile. |
| Profile mismatch or semantic drift | Reject no match, multiple matches, a missing or non-callable required member, unsupported marker, marker/boundary conflict, or unequal produced and reference profiles, while allowing an immutable `runtimeContractProfile` export to resolve a deliberately multi-shape older runtime whose declared boundary passes; recursively recognize scalar or `playbook.parked` Boss-reply surfaces; key literal nested-call content by target playbook id and dynamic nested-call content by its context metadata; distinguish direct-Captain, delegated-role, historical delegated-player, and playbook actor bindings; and compare verbatim prompt or child-input lines, structured-machine conformance, and reachable transitions without requiring byte, item-partition, or state-name identity. |

### Compiled-execution fidelity

#### verification-23

When reviewing a compiled `playbook` artifact whose definition declares a closing `## Compiled execution` section, the slc command shall check compiled-execution fidelity deterministically and report a finding unless one direct-Captain GEARS item preserves the section verbatim ([DR-028](../decisions/028-contract-based-adoption-without-recompilation.md)):

| Section content | Preserved form in the bundle's GEARS |
| --- | --- |
| The acting prompt: the section's first blockquote, with the blockquote marker removed and each line's Markdown backslash escapes resolved [[1]] — a backslash before an ASCII punctuation character stands for that character, so a Source-escaped `\<definition\>` is the plain `<definition>` a compiled artifact carries. | The item's acting prompt lines, equal line for line. |
| The result contract: the ``- `<guardName>`: <description>`` bullets following the section's `Results:` label. | The item's ordered `Results:` entries, equal in guard, description, and order, without a compiler-owned `needsBossReply`. |

- A definition without the section makes the check not applicable, reported as such without a finding.
- A section with no blockquote, no `Results:` label, no valid entry, a repeated guard, or a second such section is itself a finding.
- A finding names the drift: the nearest direct-Captain item's first differing prompt line, or the preserving item's differing results.

### Source fidelity

#### verification-25

When the slc command checks a GEARS package's fidelity to the Source it was compiled from, the slc command shall decide the findings as a pure function of the Source text and the GEARS text — reading no file and consulting no definition, installed engine, or prior artifact — over these terms and rules, reporting one finding per violation ([DR-029](../decisions/029-source-fidelity-gate.md)):

| Term | Meaning in the Source or the GEARS |
| --- | --- |
| Authored fragment | A Source fenced `markdown` block's lines, or a Source blockquote's lines, each with a Markdown backslash escape of `<` or `>` resolved to that character [[1]]. |
| Quoted relay fragment | An authored blockquote fragment whose introducing prose — the nearest preceding non-blank lines before any heading or fence — carries the relay marker, a backticked `>` in ASCII or full-width parentheses (`` (`>`) `` or `` （`>`） ``), whatever words and language surround it ([DR-057](../decisions/057-language-neutral-relay-marker.md)); its lines keep their literal `>` markers, and each `<token>` in them names a relayed field. |
| Relayed field name | A relay placeholder's canonical name: its kebab segments joined camel-case, with the lone `#` token naming the IR number. |
| Item prompt | A GEARS item's contiguous blockquote lines, escapes resolved, beginning at its first blockquote. |
| Result field | A backticked whitespace-free `` `<name>` `` or `` `<name>: <ownership>` `` entry listed after `Output shall include` in one of the item's ``- `<guardName>`: <description>`` result bullets, its name read as authored, and owned verbatim exactly when its ownership reads `verbatim final text`. |
| Relay block | A blank-bounded run of `>`-leading lines in an item prompt; the prompt's trailing relay blocks are those after its last non-blank line outside every relay block. |
| Prompt unit | A quoted relay fragment as one relay unit; in an instruction or plain-blockquote fragment, each blank-separated paragraph of only `>`-leading lines a relay unit, and the lines between relay units, without their bounding blank lines, one instruction unit keeping its interior blank lines — each keeping its Source position. |

| Rule | Reported violation |
| --- | --- |
| Every authored fragment text is carried as many times as the Source authors it, each item carrying the texts of one layout the next rule accepts it in — its nonoverlapping occurrences when in Source order, or the fragments of one of its prefix-first tilings — and an item accepted in neither its nonoverlapping occurrences, the choices together covering every text, so one occurrence never stands for two authored fragments. | That fragment — the last authored occurrences of a text short of its count — named by its Source line, was dropped or changed; a plain-blockquote fragment some item carries with each line behind a literal `>` marker — blank lines as a lone `>` — is instead named as a relay whose introducing prose lacks the relay marker, with `` (`>`) `` as the marker to write ([DR-057](../decisions/057-language-neutral-relay-marker.md)). |
| Every item's prompt is in Source order — its complete nonoverlapping authored fragment occurrences have an order-preserving Source attribution, an occurrence contained in a larger fully matched fragment belonging to that larger fragment and identical source fragments being alternative attributions of one occurrence — or, for an item other than a script item, prefix-first: no relay block precedes a non-blank line outside every relay block, and whole fragments in Source order tile the prompt, their instruction units in the region before the trailing relay blocks and their relay units among the trailing blocks or, where the raw layout kept a relay beside instruction text, in place; each unit occurrence used once; blank lines and bare quoted placeholder lines free among the trailing blocks; before each unit exactly the one blank line the pass leaves where a moved relay unit stood, exactly the authored blank lines after a unit of the same fragment that kept its place, or the boundary the Source composed before a fragment; and every alternative tiling kept as the fragment texts it carries ([DR-052](../decisions/052-prefixed-prompt-acceptance.md)). | That item's authored prompt fragments are out of Source order; or, for an item not in Source order, that item's prompt admits more tilings than the checker verifies. |
| Where an item carries at least one complete authored fragment contiguously or through an accepted prefix-first tiling, every non-empty prompt line of that item is an authored fragment line, a bare quoted relay placeholder `> <token>`, or a marked line of a fragment named as lacking its relay marker ([DR-055](../decisions/055-mixed-source-prompt-fidelity.md), [DR-057](../decisions/057-language-neutral-relay-marker.md)). | That item's prompt line is not an authored fragment. |
| Where the Source authors at least one fragment, every exact standalone `<token>` prompt line not authored by the Source carries a literal `>` quote marker, including in an item carrying no complete authored fragment. | The finding explains that GEARS needs `> > <token>` to retain `> <token>` as prompt content. |
| Every result field's name matches the ASCII identifier pattern `[A-Za-z_$][A-Za-z0-9_$]*` a guard name matches [[verification-13](#verification-13)]. | That item's named result declares that non-identifier output property. |
| No result field is owned verbatim in one item and left judge-authored in another. | That field mixes verbatim and judge-authored ownership. |
| Wherever a prompt line the Source did not author reads a relayed field's placeholder in an item other than a script item, that line carries a literal `>` quote marker; a Source-authored line keeps the Source's own form, and a script's shell text is read by no agent. | That item's relayed field lacks a literal quote marker. |

- A Source that authors no fragment leaves the foreign-line and additional standalone-token rules inapplicable.
- A fragment-free item's prompt wording remains the compiler's and semantic review's responsibility, including a wholly invented item in an otherwise literal Source; the gate does not mechanically distinguish it from narrative-derived instructions.

### Source role names

#### verification-54

When the slc command checks a `text` Source's role names, it shall read the bullet entries under each `Roles:` label line of the Source, its colon ASCII or full-width, up to the first nonblank non-bullet line, reading nothing inside a code fence — opened by a run of three or more backticks or tildes and closed only by a run of the same character at least as long on a line of its own — and report the outcome for each entry as a pure function of the Source text ([DR-056](../decisions/056-source-role-names.md)):

| Case | Required outcome |
| --- | --- |
| After removing one enclosing pair of backticks, straight quotes, or curly quotes, the entry is an uppercase or titlecase letter or a letter of a script without case, followed only by letters, combining marks, and decimal digits. | Accept it. |
| Any other entry — a lowercase initial, a space, a hyphen, an underscore, or other punctuation among them. | Report the entry as written and its Source line, state that roles are single capitalized words of letters and digits, and, where the entry's words separated by spaces, hyphens, or underscores are each letters, marks, and digits, propose them joined into one word with each cased initial capitalized, e.g. write `RiskOfficer` for "Risk Officer". |
| A Source without a `Roles:` label line. | Report nothing. |

### Link fidelity

#### verification-27

When the slc command checks a linked `playbook` module's fidelity to the FSM beside it, the slc command shall decide the findings from that module and that FSM alone — consulting no Source, definition, pin, or prior artifact — as exactly the checks the emitted prompt-contract suite [[verification-5](#verification-5)] asserts and no further check, reporting one finding per violation ([DR-030](../decisions/030-link-fidelity-gate.md)):

| Check | Reported violation |
| --- | --- |
| The linked module imports, through the same ephemeral TypeScript FSM edge emission resolves [[verification-5](#verification-5)]. | The import diagnostic. |
| The artifact schema the FSM's structure and the linked factory's compatibility witness reconciles [[verification-21](#verification-21)]. | That schema decision's finding. |
| Every `_internal` composer the module exposes for an actor the machine invokes honors the link contract on an ordinary turn and on a Boss-reply continuation turn [[verification-5](#verification-5)]. | Each composition finding, unchanged. |

- The check degrades to no finding wherever emission degrades [[verification-5](#verification-5)]: an absent linked module, an absent or unimportable FSM the checks derive from, and an actor whose matching composer the module does not expose.

### Script actors

#### verification-15

When checking GEARS↔FSM conformance, the slc command shall recognize as the optimizer-introduced script kind every GEARS item with the literal `Captain shall run:` clause, a blockquoted static script, and exactly two exit-status `Results:` guards, and pair each script item with exactly one `script` actor state citing it [[verification-66](#verification-66)] whose `command` carries the blockquote verbatim and whose result map preserves the item's two guards in declared order with no `needsBossReply`, reporting drift, an agent-actor realization of a script item, and a script state realizing a non-script item as findings ([DR-013](../decisions/013-normalize-and-pass-phases.md)).

#### verification-16

When checking FSM transition coverage, the slc command shall drive each `script` state under the same real-entry rules as other work states [[verification-6](#verification-6)], including scripts reached only through predecessors in interrupt-capable machines, using the following exit-status contract ([DR-013](../decisions/013-normalize-and-pass-phases.md), [DR-034](../decisions/034-faithful-transition-coverage.md), [DR-070](../decisions/070-valid-declared-result-replay.md)):

- Form outputs with exactly `guard` and `exitStatus`, pairing the first declared result with zero and the second with representative nonzero integers.
- Share one bounded candidate set between result acceptance and ordered-arm auditing, capped at eight nonzero statuses per arm. Start with one and the selected arm’s constants, then try earlier ordered guards’ constants before shared mined values. When earlier guards would fill the remaining slots and a distinct mined value exists, reserve one slot for it. Require a satisfying representative for each result and drive a directly accepting candidate.
- When expanding predecessors, schedule the first accepted status for each result and ordered arm before additional statuses for the same pair. Keep additional admitted statuses eligible as lazy, separately charged alternatives in their root family so a different stored status can reach a later target.

### Emitted-module load integrity

#### verification-18

When the slc command emits a `.ts`, `.js`, or `.mjs` module as a linked target after full or direct linking [[pipeline-15](pipeline.md#pipeline-15)], [[pipeline-18](pipeline.md#pipeline-18)] and generic post-link settlement [[pipeline-40](pipeline.md#pipeline-40)], or as a `playbook` entry module [[self-hosting-15](self-hosting.md#self-hosting-15)], it shall verify that every relative import specifier in the emitted module resolves exactly from the module's own location and shall fail the run with a diagnostic naming the module and each unresolvable specifier ([DR-023](../decisions/023-host-settled-link-object-imports.md)); a compile whose output cannot load is a failed compile, not a success with a latent runtime error, as exposed by the [[release-17](release.md#release-17)] acceptance gate when an interpreted link emitted `./<basename>.fsm.js` beside a `.ts`-only bundle.

### Child-call tags

#### verification-45

When checking an FSM's child-call suspension contract, the verifier shall report each nested-playbook invocation whose state, an ancestor state, or the machine root carries `playbook.busy`, identifying the invocation and the offending tag locations while excluding sibling states from inheritance and accepting either string or array tag declarations ([DR-047](../decisions/047-child-call-quiescence.md)).

### GEARS actor clauses

#### verification-47

When checking a GEARS actor contract, the verifier shall scan item-scoped unquoted clause lines for the exact near-miss family `Captain shall (first|then|next|finally) call playbook` with word boundaries, report each finding with the item id and canonical `Captain shall call playbook ...:` repair, and ignore blockquotes, `Results:` descriptions, canonical nested-playbook clauses, and other Captain actor clauses ([DR-048](../decisions/048-canonical-actor-diagnostic.md)).

### Cooperative coverage lifetime

#### verification-49

When transition coverage executes [[verification-6](#verification-6)], the checker shall own an isolated per-call cooperative lifetime that observes an optional cancellation signal and a monotonic deadline no longer than its derived timeout or a caller's smaller positive finite bound, yields pending cancellation between bounded work blocks, interrupts settle waits, checks between guard candidates without swallowing interruption as a predicate failure, releases its actors, timers and subscriptions on every exit, and reports deadline exhaustion as incomplete coverage rather than an unsatisfiable transition or Source clarification, without claiming preemption of synchronous artifact code ([DR-049](../decisions/049-early-transition-coverage.md)).

### Explicit coverage budgets

#### verification-62

When a public asynchronous coverage or GEARS/FSM checker, timeout estimator, test emitter, or compiler verification boundary receives a coverage budget, it shall resolve and use one isolated per-call policy before inspecting artifacts or starting actors, retaining actual replay and all refusal checks [[verification-6](#verification-6)] and the cooperative deadline [[verification-49](#verification-49)]:

| Input or boundary | Required behavior |
| --- | --- |
| API `coverage` object | Accept optional `maxInvocations`, `maxAttempts` and `maxDurationMs` positive safe integers only; default omitted values to 8, 64 and 300,000 respectively, cap them at 64, 1024 and 1,800,000 respectively, reject unknown keys and invalid values without coercion, clamping or an unlimited sentinel. |
| Producer, supplied-FSM consumer, LINK, retained completion, combined check and reached-only conformance | Use the same resolved limits for each target search, preserving public entry, actual ordered replay, guard limits and failures; concurrent calls retain independent policies. The `slc check fsm` command and standalone artifact-review command resolve the same file/environment policy without constructing an Agent or seeding configuration. |
| Generated coverage and conformance suites | Serialize the resolved policy into both the check and its timeout calculation; older suites that omit it retain the defaults. |
| Timeout and incomplete coverage | Derive work allowance from the selected invocation and attempt limits, retain any smaller derived bound under the selected `maxDurationMs` ceiling and a caller's shorter positive deadline, and report exhausted limits as incomplete finite exploration rather than proving unreachability. |
| Incremental reuse | Keep existing content-based reuse [[incremental-compilation-2](incremental-compilation.md#incremental-compilation-2)]; changing only the budget does not execute model phases or rewrite transformation history. The current policy applies to deterministic completion and generated suites wherever completion already runs, including all-phase reuse and restoration of missing auxiliary files; new coverage failures do not relabel prior historical acceptance. |

#### verification-72

When checking an artifact revision's loadability, exports, conformance, linked composition or entry lifecycle, SLC shall execute the check in a fresh process or isolated loader context with fresh transitive module state, perform function-valued checks inside that context, and return only authenticated, schema-validated complete JSON diagnostics over a checker-owned private reporting capability unavailable to the artifact, ignoring unrelated artifact IPC instead of treating a missing findings array as success, and requiring the current file digests and module format to match the selected build rather than using an import query string as CommonJS cache invalidation.

#### verification-73

When a required compiler-owned check finishes without acceptance, SLC shall report a structured cause and fail closed without converting one class of evidence into another:

| Cause | Diagnostic and repair |
| --- | --- |
| Missing or incompatible checker, SDK, runtime, declaration, or module environment | Environment failure naming the actual dependency or path and remedy; no request to change workflow semantics. |
| Established invalid artifact type, export, contract, ordered transition, or source-preservation mismatch | Artifact defect with phase, location and concrete finding, eligible for bounded same-Coder correction [[phase-execution-56](phase-execution.md#phase-execution-56)]. |
| Probe/search/time budget exhaustion, unsupported entry shape, or no discovered witness | Unverified coverage naming the selected limits and incomplete obligation; no claim that failure to find a path proves impossibility. |
| Caller cancellation or checker infrastructure crash | Canceled or checker-failed result, with cleanup and no accepted artifact. |

#### verification-74

Where an FSM exports optional `coverageWitnesses`, when bounded coverage evaluates its public entry, SLC shall admit only the following replay evidence under the selected coverage budgets [[verification-62](#verification-62)]:

- JSON data `{ schema: "sublang.slc.coverage-witnesses.v1", entries: [{ input?: <JSON startup-options record>, events: [<JSON public event>, ...] }, ...] }`, rejecting malformed, non-data or unbounded values before replay;
- source-permitted startup options and genuine public event payloads, with a nonempty startup-input witness remaining unverified while no independent Source-derived option-validation contract is available, including a valid absolute task path where the Source requires one, never fabricated enabled targets or private runtime state;
- execution from the real initial state with normal entry guards, actions, ordered transitions and existing scripted actor outcomes, with every witness and replay charged to the same finite attempt, invocation and duration budgets;
- observations of the audited target and result through actual transitions, with no private state jump, context patch, weakened guard or mere export of an asserted success;
- independent replay of each qualifying events-only controller injection under [[verification-86](#verification-86)];
- identical witness use in producer, consumer, retained completion and emitted checks, recorded with its artifact digest and current budget; an invalid witness never overrides a concrete defect or proves an otherwise unobserved route.

#### verification-75

When preparing a performing call or accepting its output, SLC shall make the compiler-owned check operation, selected environment and exact flags authoritative in the performing context and run the applicable gates itself before phase or entry acceptance, treating Agent-selected project/global `tsc` commands and self-reported success as advisory rather than proof, with an Agent `BLOCKED` report retained honestly instead of silently relabeled as acceptance [[phase-execution-56](phase-execution.md#phase-execution-56)].

### verification-79

Where a new or changed registry entry has passed typing and import checks, when SLC decides whether compilation or retained-bundle completion succeeds, it shall require a compiler-owned initialization probe for that exact entry and target environment before acceptance:

- probe the unpublished candidate through its explicit planned environment rather than requiring its not-yet-published accepted manifest, load the actual emitted entry in a fresh checking context, validate a Source-permitted option record, construct its runtime, initialize a fixture session with the required host capabilities and ports, and dispose it;
- use the empty option slice where valid, otherwise a concrete Source-permitted fixture, never invent domain defaults or remove genuine required options to make the check pass;
- use inert recording capabilities, send no business Boss turn, dispatch no real Agent or nested workflow, and perform no business repository or external-service mutation;
- report a concrete constructor, initializer or disposal failure as an artifact finding, and unavailable required fixture data or unsupported safe initialization as unverified rather than silently omitting the probe or declaring Source invalid;
- retain the current entry/runtime identity, options provenance, ordered lifecycle observations and final result, allowing a previous pass only while those checked identities remain unchanged ([DR-068](../decisions/068-standalone-compilation-environment.md)).

### verification-81

Where Source requires terminal returns, when SLC accepts text2gears output, it shall require a Source-aware return-contract check before any GEARS consumer:

- correlate each Source-required returned value and its condition with a GEARS workflow-output obligation and, where it consumes an acting result, a declared producer field with the correct value ownership;
- check actual Source and GEARS bytes, preserve source spans and item references in findings, and mechanically validate the resulting field declarations and bindings rather than accepting a Coder's success statement alone;
- return the concrete omission to the producer through bounded correction, or stop at that producer boundary with an artifact finding; ambiguity or an unsupported semantic determination remains clarification or unverified evidence, never a claim of complete mechanical understanding of arbitrary natural language;
- record the check operation and whether evidence came from deterministic parsing or Source-aware judgment, retaining the existing bounded correction policy [[phase-execution-56](phase-execution.md#phase-execution-56)].

### verification-83

Where a planned invocation will execute an Agent-backed phase, when SLC prepares that invocation, it shall preflight the compiler-owned TypeScript/Node checking tools, selected runtime environment, and actual Coder and configured Reviewer SDK/native-runtime availability through Cligent before the first phase call:

- report missing, damaged, unsupported or incompatible selected dependencies as environment failures with the actual identity and remedy, without asking the Coder to change workflow semantics;
- retain credential/provider readiness as a separate host concern, use an authoritative credential check where available without starting a business task, and classify a subsequently established authentication/access rejection as an environment failure rather than a generated-code defect;
- require neither an unselected optional adapter nor an Agent credential for completion-only or unchanged-reuse work that invokes no Agent, and do not claim provider access is proven merely because an SDK imports.

### Independently supplied startup input

#### verification-85

When a verification caller supplies `machineInput` independently of the artifact, SLC shall apply the caller-input contract without treating artifact-authored data as host authority [[verification-74](#verification-74)] ([DR-068](../decisions/068-standalone-compilation-environment.md)):

| Boundary | Required behavior |
| --- | --- |
| Public coverage and combined artifact APIs | Snapshot a plain JSON startup record before artifact access and pass a fresh independent copy through each real actor construction, isolating both caller data and compiler-owned catalog entries from earlier seed or replay mutations; cap at 32 levels, 4,096 visits and 1 MiB of string/key bytes, rejecting Proxies, accessors, cycles, custom prototypes, sparse arrays or named array properties and overrides of compiler-owned catalog, identity or private-runtime fields. |
| Artifact-declared nonempty witness input | Retain independent Source-contract refusal; a module cannot grant itself caller-input authority. |
| Repository artifact-review command | Supply only the exact `definition` bytes for its own current pinned meta-phase artifacts, after their definition identity and compiled-execution fidelity establish the runtime definition-relay contract; do not infer startup values for ordinary workflows ([DR-028](../decisions/028-contract-based-adoption-without-recompilation.md)). |

## Verification

### verification-80

Where the installed compiler receives entries that import successfully but fail in construction, initialization or disposal, plus entries with optional and genuinely required startup options, when full compilation, completion and unchanged reuse run, the integration suite shall verify mandatory current-identity lifecycle acceptance, no success after a failed or omitted probe, no invented required value, distinct unverified fixture absence, no business execution, and fresh checking after artifact or runtime changes [[verification-79](#verification-79)].

### verification-82

Where an explicit-return workflow fixture and its produced GEARS are supplied through the installed compiler, when the producer boundary is exercised with complete and deliberately omitted contracts, the integration suite shall verify these outcomes [[verification-81](#verification-81)]:

| Candidate | Outcome |
| --- | --- |
| Source requires a success message and a failure reason under distinct conditions; GEARS preserves both obligations and producer fields | Producer acceptance, with no added acting step or invented result field. |
| GEARS omits the terminal-return obligation, its consumed producer field, or one Source-required return condition | Finding at text2gears, followed by bounded producer correction or failure before optimize, gears2fsm or link; a downstream link failure alone does not satisfy this test. |
| Coder says verification passed while the explicit fixture's actual contract is incomplete | No producer acceptance based on that assertion. |
| The checker cannot establish a Source-to-GEARS correspondence | Honest clarification or unverified result, with no arbitrary-natural-language completeness claim. |

### Reference acceptance

#### verification-7

Where the installed `@sublang/playbook` provides the manual reference artifacts, when compilation-correctness acceptance runs, the checks shall produce the applicable outcome:

| Case | Required outcome |
| --- | --- |
| The conformance, introspection, prompt-contract, and transition-coverage checks run over the unchanged reference `gears`, `fsm`, and linked composers. | Report no finding from GEARS↔FSM conformance [[verification-1](#verification-1)], Boss-reply result conformance [[verification-3](#verification-3)], pinned introspection [[verification-4](#verification-4)], prompt contracts [[verification-5](#verification-5)], or transition coverage [[verification-6](#verification-6)]. |
| Reference drift is injected. | Report the corresponding drift: an inserted, deleted, split, or reordered prompt-body or quoted-context segment, a mutated Captain or player prompt, a concrete-player leak into schema-3 prompt identity, or an undeclared-role identity lookup [[verification-5](#verification-5)]; a direct Captain changed to a player or a delegated role/player changed to Captain, an invented or mis-bound canonical role, `invoke.input.player` substituted for schema-3 `role`, mismatched role metadata or concurrent-role sets, a dropped or mis-bound child playbook, mismatched `playbookIdContext` or `textContext` metadata, dynamic target or text wiring that does not return the named context sentinel, or a missing or mismatched explicit/public state id [[verification-1](#verification-1)]; a missing ordinary `needsBossReply` result or one invented for a controller-machine [[verification-20](#verification-20)] acting state [[verification-3](#verification-3)]; a changed hierarchy, type, tag, join, local wait, or pinned topology [[verification-4](#verification-4)]; or a recoverable failure state without `playbook.parked`, a synchronously throwing invocation input or actor start, a repeated parallel role, an invented controller Boss-reply wait, or an unreachable actor, controller action, nested `onDone`, nested `onError`, or other transition arm [[verification-6](#verification-6)]. Do not let an uncaught XState error escape the checker. |

### Emission acceptance

#### verification-8

Where a reserved pipeline's faked agents produce a conformant `gears` and `fsm` pair, when emitted-verification acceptance runs, the slc command shall produce the outcome for each applicable case:

| Case | Required outcome |
| --- | --- |
| A full run succeeds with the pair at its canonical locations. | Emit artifact-local checker support [[verification-12](#verification-12)] plus the conformance [[verification-2](#verification-2)], introspection [[verification-4](#verification-4)], prompt-contract [[verification-5](#verification-5)], and coverage [[verification-6](#verification-6)] tests beside the artifacts and list them among the outputs. |
| Root and nested initial transitions use string or object form. | Pin the same target for equivalent forms and detect changed root or nested targets, agreeing with real XState entry [[verification-4](#verification-4)]. |
| Generated tests address sibling TypeScript artifacts or read the FSM source. | Import sibling TypeScript artifacts through NodeNext `.js` specifiers while the coverage test reads the physical `.fsm.ts` source [[verification-2](#verification-2)]. |
| A linked TypeScript module imports its sibling FSM through the NodeNext-required `.js` specifier and exposes `composeCaptainPrompt`. | Run that composer check through an ephemeral TypeScript edge without changing the linked source and emit the direct-Captain composition checks [[verification-5](#verification-5)]. |
| A full-link run's concrete reviewed Playbook target selects a different schema from the compiled FSM phase's pin, its target is a later release whose installed engine declares `RUNTIME_ABI` `1` with artifact schema `3`, or a bare run retains a sibling linked factory. | Reconcile the concrete target when present — through its recorded provenance or its engine's declaration — the produced FSM, and the linked factory once, and bake the same schema decision and findings into the generated conformance and prompt tests, never the compiler phase's provenance [[verification-21](#verification-21)]. |
| A direct-Captain linked fixture has no pin, no generation-specific actor binding, and a callable compat-less factory. | Bake schema 1 and pass its historical continuation probe; with no linked factory either, report the missing schema [[verification-21](#verification-21)]. |
| Reviewed provenance, actor-generation structure, and linked-factory compatibility conflict, are malformed, or include a present unsupported provenance. | Report the schema decision finding and do not apply the compat-less fallback [[verification-21](#verification-21)]. |
| Standalone artifact review finds a pin record whose currency verdict is not current. | Exclude that record's provenance from the schema decision and review from the artifact's own valid signals without treating the non-current record as schema evidence [[verification-21](#verification-21)]. |
| The generated tests run from a temporary destination with `vitest` and the FSM's `xstate` dependency but no SLC package or sibling checkout. | Resolve the relative checker [[verification-12](#verification-12)], use a coverage timeout derived from the checker's bounded work rather than Vitest's default [[verification-6](#verification-6)], and pass the conformance [[verification-2](#verification-2)], introspection [[verification-4](#verification-4)], prompt-contract [[verification-5](#verification-5)], and coverage [[verification-6](#verification-6)] tests. |
| The produced `fsm` cannot be imported for derivation. | Still emit the checker support [[verification-12](#verification-12)] and conformance test [[verification-2](#verification-2)], report a diagnostic for each degraded introspection [[verification-4](#verification-4)], prompt-contract [[verification-5](#verification-5)], and coverage [[verification-6](#verification-6)] test, and leave the run successful. |

### Equivalence acceptance

#### verification-9

Where `slc playbook` output for the reference workflow may exist, when the equivalence harness compares it to the manual reference package, the harness shall produce the applicable outcome:

| Case | Required outcome |
| --- | --- |
| Produced output exists and is equivalent to the reference. | Accept the compilations: they have the same distinct direct-Captain, delegated-role or historical delegated-player, and playbook actor bindings; the same schema-3 canonical `role` metadata and concurrent-role sets or historical `player` bindings; the same controller or non-controller classification [[verification-20](#verification-20)]; the same literal target playbook ids and dynamic target/input context metadata; the same verbatim per-actor prompt or child-input line sets; each flat, structured, or controller `fsm` is conformant to its own `gears` with its applicable Boss surfaces declared and its transitions reachable [[verification-1](#verification-1)], [[verification-3](#verification-3)], [[verification-6](#verification-6)]; and each linked module plus applicable registry declaration honors the same exactly probed `legacy`, `session-v1`, six-port `composed-v2`, shared-factory `composed-v3`, or bespoke `composed-v3` runtime contract profile [[verification-10](#verification-10)], without requiring byte-identity, item-partition identity, or state-name identity. |
| The profiles or schema-3 implementation declarations differ, no exact boundary matches, multiple unmarked older boundaries match, a marker conflicts with the driven or callable boundary, or a required member or composed port is missing or non-callable. | Report the incompatibility [[verification-10](#verification-10)]. |
| No produced output exists. | Skip with a notice instead of failing. |

#### verification-11

Where synthetic artifacts contain distinct direct-Captain and delegated-role leaves with canonical schema-3 role metadata, a machine whose initial context types a relayed field as an array beside one whose context cannot resolve, optionless and nonempty-configured-option schema-3 registry fixtures, a separate immutable schema-1 delegated-player fixture, a structured prompt value rendered as deterministic JSON, a state-keyed branch continuation mapper, nested parallel regions with exact concurrent-role sets whose public parent alone is root-jumpable, public metadata ids distinct from config keys while matching explicit state ids, multiple branch-local Boss waits, a guarded parallel join, context-guarded interrupt targets whose initialized fields differ from satisfying accumulated fields, a literal nested-playbook actor, a typed interrupt requiring an additional Boss payload field, a dynamic nested-playbook actor with named target and text context, valid legacy and recovery-capable controller decision fixtures with no Boss-reply wait, one-key missing and extra near-miss fixtures for both domains, a schema-3 fixture whose root final states declare their terminal kinds beside one retained without any, and a nested call whose first `onError` arm accepts only a completed child's `ok` failure-terminal result, when the conformance, introspection, prompt, coverage, and runtime-profile checks run, the checks shall recognize the JSON-rendered prompt sentinel, preserve quoted-context text, resolve player-facing identity only through a declared canonical local role's lookup — accepting one role's prompt that names another declared role's identity and rejecting an undeclared role —, compose an ordinary turn from an array-typed field's initial shape while degrading to context sentinels with a diagnostic where no initial context resolves, retain that diagnostic without refusal when the same composition checks run through public retained-bundle completion while still refusing actual composer drift before derived writes, and verify scalar and state-keyed Boss question/reply continuation wiring [[verification-5](#verification-5)]; traverse every stable nested leaf without a missing-state false finding, accept the historical fixture's `invoke.input.player` without relabelling, and reject actor-kind swaps, `player` substituted for schema-3 `role`, canonical-role or concurrent-set drift, dynamic metadata or sentinel-wiring drift, and a root final state left without a terminal kind or given one that is neither `success` nor `failure` while the retained fixture that declares none stays exempt [[verification-1](#verification-1)]; require ordinary acting states but no Captain- or player-invoking controller-machine state to carry `needsBossReply` [[verification-3](#verification-3)]; classify the valid legacy and recovery-capable controller decision fixtures, not either near miss, as a controller [[verification-20](#verification-20)]; report each controller near miss by its missing or extra action and exact complete expected domain without selecting the controller contract or reporting ordinary wait and interrupt requirements [[verification-22](#verification-22)]; retain the existing flat representation for a flat control fixture [[verification-4](#verification-4)]; leave an unknown question id parked, prevent a blank reply from resuming the acting agent, address only the selected pending question, exercise reachable join arms and every controller action path under bounded probing without inventing a controller wait, exclude a final guard-free parked failure leaf shared only with the final guard-free error arm, reject a second action route and independently reject an error arm that is guarded or nonfinal or a leaf containing an invocation, child states, an `always` or `after` transition, or an inline or named event-raising entry or exit action while keeping the exemption for a leaf whose entry only assigns, establish satisfying context through real initial or public predecessor transitions before driving each guarded interrupt, report unverified coverage for an undiscovered route rather than restoring solver-created context through a persisted snapshot, and retain refusal of unsatisfiable context guards, synthesize the typed interrupt payload and structured Captain delegation output against an exact enabled catalog, enter a dynamic child through the assigning Captain transition, evaluate nested input against initialized or transition-produced context, drive every satisfiable nested `onDone` and `onError` arm independently, including independently validated bare aborted-child results with wrong-target, invented-session and shadowed-arm refusals and the arm that accepts only a completed child's `ok` failure-terminal result, and avoid generic interrupt findings for valid dynamic-call and final-state preconditions [[verification-6](#verification-6)]; and distinguish unmarked strict `legacy` and `session-v1` boundaries, recognize matching `legacy`, `session-v1`, resumable six-port `composed-v2`, shared-factory `composed-v3`, and bespoke `composed-v3` pairs using exact validated empty or nonempty configured options and exact plain live Captain-host capabilities, drive the roleless v3 fixtures without repository or ledger mutation while only initializing and disposing role-bearing profile fixtures, reject mismatched option validation, missing or mismatched shared compatibility, an ABI claim on bespoke output, non-plain or malformed capability records, every mixed pair and inconsistent marker, unpaired snapshot/restore or describe/apply members, non-callable adoption, malformed retained-generation metadata, and invalid unresolved-effect envelopes, key literal nested content by target playbook id, and key dynamic nested content by its context metadata [[verification-10](#verification-10)].

### Result-metadata acceptance

#### verification-52

When the integration suite sends result descriptions containing parenthetical guidance through the real compiler, it shall verify producer repair before downstream execution and protected-source rejection before executor selection for nested backticked spans, while accepting plain guidance, parentheses inside a complete field annotation, subsequent top-level declarations, and backticked prose before the output clause, preserving the Source, guards, descriptions, and runtime extraction of accepted fields [[verification-51](#verification-51)] [[verification-29](#verification-29)].

#### verification-14

Where synthetic GEARS may contain a canonical `Results:` block after an acting blockquote, when its FSM state and the conformance check process that block, the check shall produce the applicable outcome:

| Case | Required outcome |
| --- | --- |
| The FSM state contains the same domain guards plus compiler-owned `needsBossReply`. | Preserve the acting prompt without metadata, parse the source guards in declaration order, and report no finding [[verification-13](#verification-13)]. |
| A schema-3 controller decision state contains exactly its authored Results and no compiler-owned `needsBossReply`. | Recognize the state through the shared controller discriminator [[verification-20](#verification-20)], preserve the acting prompt without metadata, parse the source guards in declaration order, and report no finding [[verification-13](#verification-13)]. |
| The block has a misplaced or malformed label; malformed, empty, duplicate, source-owned `needsBossReply`, missing, extra, reordered, or description-drifted result entries; or appears on a nested-playbook call. | Produce a specific finding [[verification-13](#verification-13)]. |
| The label is `Results` with a full-width colon, or an entry carries a non-identifier guard name or a full-width colon after its guard. | Report the label or entry as malformed, naming the canonical `Results:` label or ``- `<guardName>`: <description>`` entry form to write [[verification-13](#verification-13)]. |

### Compiled-execution fidelity acceptance

#### verification-24

Where synthetic definitions and GEARS exercise a preserved section beside unrelated items, a rewritten prompt line, a transcribed extra prompt line, reordered and missing results, a delegated-role item carrying the prompt, a malformed section, and a definition without the section, when the fidelity check runs, it shall accept only the preserving direct-Captain item, name each drift, report the malformed section, and report the sectionless definition not applicable [[verification-23](#verification-23)].

### Source-fidelity acceptance

#### verification-26

Where maintained and fixture Sources are paired with their GEARS packages, when the Source-fidelity check runs over each pair, it shall accept every unmutated maintained pair, plain prose without authored fragments, English and Chinese mixtures of narrative-derived items and complete literal prompts, a wholly invented fragment-free item left to semantic review, authored raw-token lines, a relayed value the Source itself authored inside a command line — in the Captain item before the optimize pass and in the script item after it — shared lines contained in larger matched fragments, repeated identical fragments with an order-preserving attribution, a prefix-first item whose relays — a separate quoted relay or a blank-separated quoted block inside a fenced instruction — now trail its instructions with no listing in LF and CRLF forms alike, any legacy `## Prefixed prompts` section ignored whatever it lists, and prefix-first items whose prompt another item's fragment also tiles, that repeat a paragraph or a relay block, that mirror each other, that carry one fragment text across seven items or across sixty-five with one rewritten, that keep bare relays authored through prose alone or adjacent, that join fragments with the boundary the Source authored including none, that keep a relay in place with its authored blank lines, that keep an instruction's interior blank lines, or that keep a Source boundary of more than one blank line, while naming a relay moved before an instruction with or without a legacy listing, a relay block kept before the last instruction while another trails, a script item's commands in the prefix-first layout a prompted item may take, a foreign line added to an item carrying a complete literal, a dropped fragment, a relay dropped from or duplicated in a prefix-first prompt, a repeated relay block, a mirrored item's counterpart, one fragment of a two-fragment prompt, or one of seven identical items deleted, interior or kept-relay blank lines shortened or lengthened, genuinely reversed nonoverlapping fragments including later repeated occurrences, an unquoted relay with the two-layer GEARS example for an additional standalone token even in a fragment-free item, a non-identifier result property, or mixed result-field ownership [[verification-25](#verification-25)], and shall accept a Chinese Source whose relays are marked `` （`>`） `` inside Chinese prose while naming the same Source's relay with that marker removed as lacking `` (`>`) `` in one finding, with no foreign-line finding for its marked lines [[verification-25](#verification-25)].

### Source role-name acceptance

#### verification-55

Where fixture Sources declare roles, when the role-name check runs over each, it shall accept single-word English, all-capital, and backticked and bare Chinese role names and a Source without a `Roles:` label, report the two-word-role fixture's "Business Analyst" entry with its Source line, the rule, and `BusinessAnalyst` as the word to write, report a lowercase, a hyphenated, and a full-width-colon-labelled two-word entry each with its joined word, report a punctuated entry with the rule and no proposed word, and read no entry inside a four-backtick or four-tilde fence holding a three-character run, inside a fence whose closing run is followed by text, or inside a backtick fence a tilde run does not close, while reading the list that follows the fence [[verification-54](#verification-54)].

### Link-fidelity acceptance

#### verification-28

Where a linked module sits beside its FSM, when the link-fidelity check runs over each case, it shall report no finding for every installed maintained bundle whose composers honor the link contract or for a composer that names a declared peer role's identity, name the mismatch for a composer that resolves its player-facing identity from a role the artifact declares nowhere, name the import diagnostic for a module that cannot be imported, reject a private helper exposed with a Boolean second argument in place of the canonical identity lookup while accepting the actual runtime composer exposed in an isolated copy, and report no finding for an absent module, an unimportable FSM, or a module exposing no composer for an actor the machine invokes [[verification-27](#verification-27)].

#### verification-30

When fixture GEARS enters the real producer or consumer boundary, the integration suite shall verify that standalone result syntax reports the same item-prefixed findings as conformance for malformed, duplicate, empty, misplaced, compiler-owned, nested-call, and script metadata, accepts ordinary omitted Results and roleless work, and distinguishes malformed trailing result text from prose after a section boundary [[verification-29](#verification-29)].

### Script acceptance

#### verification-17

When a GEARS package and FSM contain script behavior, the conformance and coverage checks shall produce the applicable outcome:

| Case | Required outcome |
| --- | --- |
| A script item is realized by a matching `script` actor state. | Pass conformance [[verification-15](#verification-15)] and coverage [[verification-16](#verification-16)]. |
| Script success and failure outputs route through an explicit success arm and a selected failure fallback, including guards that inspect the required exit status. | Accept the runtime-valid transitions [[verification-16](#verification-16)] and the ordered fallback [[verification-6](#verification-6)]. |
| A script failure outcome is reachable through an arm accepting a nonzero candidate other than one. | Accept that outcome and drive its satisfying candidate through the real machine [[verification-16](#verification-16)]. |
| A script behind a validated opening result has no direct interrupt entry, and two nonzero statuses select the same arm but store different context. | Enter the script through its predecessor and reach a later target requiring the second status, using the same finite status candidates [[verification-16](#verification-16)] and real replay budget [[verification-62](#verification-62)]. |
| A script declares more status-specific failure arms than the per-arm candidate budget. | Preserve coverage of each reachable arm by prioritizing its own status constant [[verification-16](#verification-16)]. |
| A script arm accepts only an impossible guard/status pair or invented payload, a declared outcome has no accepting arm, or a preceding arm shadows another guarded arm. | Report the unreachable transition without satisfying it through malformed script outputs [[verification-16](#verification-16)], [[verification-6](#verification-6)]. |
| The command drifts, a guard is renamed or reordered, `needsBossReply` is added, or the item is realized by a Captain or player state. | Report the conformance drift [[verification-15](#verification-15)]. |

### Load-integrity acceptance

#### verification-19

Where a link phase writes a linked module, when the run completes after post-link settlement, the slc command shall produce the applicable load-integrity outcome:

| Relative imports | Required outcome |
| --- | --- |
| A relative import remains unresolved. | Exit non-zero with a diagnostic naming the module and the unresolvable specifier [[verification-18](#verification-18)]. |
| Every relative import is already in its settled form and resolves exactly beside the module. | Complete successfully without changing those imports [[verification-18](#verification-18)]. |

### Strict generated-test acceptance

#### verification-31

Where fixture artifacts yield empty or populated prompt contracts, introspection pins, substitution maps, and schema findings, when their real generated suites are checked with the installed TypeScript compiler in an isolated NodeNext destination using artifact-local checker support, the integration suite shall verify strict type-check success without unused symbols [[verification-2](#verification-2)], [[verification-5](#verification-5)], runtime acceptance of consistent empty evidence, and retained assertion failure for populated schema findings [[verification-21](#verification-21)].

### Machine-root identity acceptance

#### verification-32

Where real XState fixtures exercise machine-root and ordinary state identities, when conformance and the GEARS-to-FSM boundary run, the integration suite shall verify these identity cases [[verification-1](#verification-1)]:

| Fixture | Required evidence |
| --- | --- |
| A public identity on the machine root beside an ordinary active state's identity | The normalized snapshot exposes both identities, conformance names the prohibited root declaration, and the boundary rejects before any link call without rewriting its source or generated FSM. |
| An empty or null own `meta.playbook` namespace on the machine root | The installed runtime rejects snapshot metadata, and conformance rejects the namespace before linking with unchanged source and FSM bytes. |
| The same fixture with only the root's public-identity metadata removed | The snapshot exposes the ordinary state's identity, conformance accepts it, and the root's XState id, description, and unrelated metadata remain intact. |
| Existing flat, structured, and historical state-node identities | Conformance preserves their acceptance without relabelling them or extending the root restriction to ordinary nodes. |

### Strict FSM boundary acceptance

#### verification-34

Where real FSM, linked-module and `.mjs` entry fixtures include valid and invalid artifact types, unrelated project compiler settings and missing or conflicting ambient declarations, when the integration suite checks each accepted phase boundary and deterministic entry output, the suite shall verify compiler-owned TypeScript and Node ambient authority, selected runtime declarations, preserved actual module formats and filenames, strict artifact diagnostics, unchanged source/dependency bytes, cancellation and distinct checker-environment failure [[verification-33](#verification-33)].

### Continuation input acceptance

#### verification-36

Where real FSM input mappers use scalar, keyed, typed nested, historical-player, or direct-Captain continuation contexts, when the integration suite runs continuation verification, the suite shall verify acceptance of canonical question and reply wiring, rejection of omitted or privately nested-only wiring, preservation of unrelated typed context, and controller exemption [[verification-35](#verification-35)], with the linked composition probe reporting the same input defect [[verification-5](#verification-5)].

### Fixed coverage-event acceptance

#### verification-37

Where a real XState fixture reads supplied event type and target id through own-property descriptors, when transition coverage runs, the integration suite shall verify that the fixed event reaches its declared interrupt branch and is accepted by bounded probing, while a guard demanding another event type remains unreachable without changing the supplied type [[verification-6](#verification-6)].

### Continuation profile compatibility acceptance

#### verification-38

Where current installed composers and historical full-format composers process actual FSM continuation inputs, when the prompt-contract suite runs, the suite shall verify full question/reply/body preservation for fresh players and direct Captain, compact reply/body acceptance only for explicitly resumed schema-3 players, compatibility with older composers ignoring the resume argument, and rejection of missing or reordered blocks, compact fresh turns, changed bodies, and continuation framework text on ordinary turns [[verification-5](#verification-5)].

### Composed child-input acceptance

#### verification-40

Where real XState literal-child fixtures contain object-valued or function-composed inputs, when ordinary producer-to-consumer chains and emitted conformance suites execute the fixtures, the integration suite shall verify the following outcomes:

| Fixture | Required outcome |
| --- | --- |
| Literal text and scalar substitutions | Accept exact static text, domain metavariables outside explicit quoted relay notation, unrelated context-field names, repeated values, preserved non-string context, scalar properties in initialized records populated by a real predecessor, multiline literal quoting and empty standalone relays. Accept an inline commit supplied before child entry and refuse loss of its surrounding sentence on an entry where the commit is empty [[verification-39](#verification-39)]. |
| Mutually exclusive optional relays | Accept the mappings established through real public entries with control values preserved. Refuse deletion of nonempty or stale inactive payloads, a relay missing in every case, and unresolved required relays in static or partially composed inputs [[verification-39](#verification-39)]. |
| A public entry changes an initialized boolean or string control before calling the child. An initial or subsequent static probe selects an unreached branch that emits different literal text or JSON-encodes a string slot in an otherwise matching template. | Defer the static mismatch and accept the exact template and raw substitution proved with the reached control held fixed. If the reached branch also encodes the string, report the reached slot defect [[verification-39](#verification-39)]. |
| Scalar and structured JSON relays | Report unconditional JSON encoding of an initialized string as an immediate artifact defect. For the same composer and initially absent field, accept canonical JSON of a predecessor-supplied populated array or record with proved leaf mapping, and report a reached artifact defect when the predecessor instead supplies a string. Preserve all values and separators in canonical arrays and nested records from real public-entry and Coordinator predecessors [[verification-39](#verification-39)]. |
| Invalid text, evidence or input shape | Refuse literal deletion or invention, inconsistent repeated-token mappings, recursive substitution, unquoted continuations including blank lines, cyclic or excessive-depth record reads, dropped, reordered, corrupted or noncanonical structured encodings, hardcoded leaves coinciding with the baseline, unsafe descriptors or hooks, exhausted traversal or encoding bounds, delayed structured drift, and unprovable input shapes [[verification-39](#verification-39)]. |
| Composition diagnostics and dynamic calls | Report expanded-composition findings without claiming missing authored text or quoting reached baseline payloads [[verification-39](#verification-39)]. Retain dynamic-call metadata checks [[verification-1](#verification-1)]. |

#### verification-69

Where real XState literal-child fixtures relay a list of strings accumulated by real predecessor transitions, when ordinary producer-to-consumer chains and emitted conformance suites execute the fixtures, the integration suite shall accept the list joined by `, ` in an inline slot and in a labelled quoted relay, with one element and with several, beside unchanged scalar and canonical JSON relays, while rejecting another separator and a dropped, reordered or altered element, also where one element alone is reached, a hardcoded element coinciding with the baseline, a list rendered partly as JSON, a non-string element, a list relay whose only reached case is empty, and an absent scalar relay reached beside an empty list it does not relay [[verification-39](#verification-39)].

#### verification-70

Where real XState literal-child fixtures carry labelled quoted relays whose values real predecessor transitions leave empty or absent in some reached cases, when ordinary producer-to-consumer chains and emitted conformance suites execute the fixtures, the integration suite shall accept an invocation that keeps every such label with an empty value and one that omits every such line, including a trailing relay with the blank line before it, while rejecting an invocation that mixes the two, omits a labelled line whose value is present, leaves or removes another blank line, or leaves a relay unshown by every reached case and probe [[verification-39](#verification-39)].

### Literal prompt-relay acceptance

#### verification-42

Where real composers process FSM-derived string inputs, when the integration suite executes link checking, same-Coder repair, and emitted prompt tests, it shall accept installed literal and quoted composers with their supported full or compact continuation profiles, preserve typed structures, aliases and role lookup, and reject replacement expansion, recursive substitution, missing multiline quote markers, or static drift while retaining the original failed artifact bytes [[verification-41](#verification-41)].

### Reached child-context acceptance

#### verification-43

Where a real XState child invocation requires context from a preceding actor and is not a public interrupt target, when the coverage integration suite runs, it shall accept distinct predecessor results selecting different child-success arms and authored or control error paths, while retaining findings for dead predecessors, unsatisfiable or shadowed child arms and actual input failures, without direct child-state jumps or context patches [[verification-6](#verification-6)].

### Non-preemptive path acceptance

#### verification-44

Where real XState fixtures contain actor and child paths with or without public preemption, when the coverage integration suite runs, it shall verify the bounded path matrix [[verification-6](#verification-6)]:

| Fixture | Required evidence |
| --- | --- |
| Planner routes through branch, decision, coding and pull-request children with context assigned only by preceding transitions | Accept every declared actor result and child arm, including a discussion outcome reached only after an actual question/wait/reply revisit. |
| Initial configuration, public event, or predecessor outcome enters nested compound or parallel parents | Accept string and object initial forms at the root and nested levels through real XState execution, including context established by initial-transition actions, retaining findings for inactive non-initial descendants and preserving the same entry-event timeout allowance. |
| Two parallel regions declare result fields and either sibling can complete last | Prove both completion orders and the real parent join. Include a guard that requires a specific available declared field value, a parallel parent entered only through a predecessor, successive invocations within a region, an already-final region, a nested join that completes the last outer region, and two ordered join arms sharing a target. Keep an impossible ordered arm or a disabled join unproved. Identify an unsupported action-only sibling completion on an unproved leaf. A pending child retains its original rendered input when a sibling assigns new context. |
| Public-entry routing compares identifier-like literals captured by a helper closure | Reach routes whose exact source-defined identifiers exceed 32 characters, including beside incidental hash-like identifiers, using real entry actions and ordered transition replay; preserve rejected-entry, shadowing and false-context findings under unchanged probe, path and depth limits. |
| A public entry arm accepts multiple field values whose real actions select different later routes | Cover both the original and alternate routes, retain the exact event type and other fields, and require action-produced context, while retaining findings for ordered shadowing, guard-rejected entry values and impossible context instead of fabricating a snapshot. |
| Public entry guards read required fields and their values through own-property descriptors | Reach the ordinary and alternate paths through actual entry actions with the original descriptor results, while retaining inherited-only, false-guard, ordered-shadowing and fixed-context refusals and the existing variable-field and path limits. |
| A valid interrupt enters a predecessor whose reached context excludes an alternate route that public entry actions establish | Retain the interrupt's ordinary route and cover the alternate multi-step public route, preserving ordered, rejected-entry and false-context refusals and the same depth and replay-limit findings. |
| A selected legacy child predecessor has no required direct interrupt, while a public entry chain reaches the acting state | Cover the real predecessor and canonical question/reply route, retain false-guard, ordered-shadowing, false-context and malformed-question findings, and leave valid legacy dispatch and existing limits unchanged. |
| A guarded result requires successive canonical questions and replies | Reach it through actual waits and addressed nonblank replies within the unchanged limits, including after four binary child predecessors whose unrelated queued paths would otherwise exhaust the attempt budget, preserving every reached question identity; reject a malformed later question and report depth exhaustion when more revisits are required than the path permits. |
| A real prefix discovers a successor into the audited invocation while unrelated prefixes remain queued | Replay that successor before unrelated prefixes in its root family under the unchanged bounds; preserve same-priority candidate order and later alternative eligibility, including an alternate public route completing the pull-request child with branch and code evidence while a separate code-arm search still reports exhaustion; reject a shadowed arm or a named target that actual replay does not enter. |
| Multiple public root invocations feed shared stages whose ordered final arms need different reached contexts | Cover the shallow mode-specific paths through actual entry actions and predecessor completions without earlier target/question revisits starving later root families, preserving lazy alternatives and distinct contexts within one family, ordered-shadowing, false-entry, false-predecessor and fixed-context refusal controls and the single unchanged replay/depth budgets. |
| Competing predecessors in one root family repeatedly reach a target in the wrong context while another predecessor establishes the required context | Reach the arm from the other predecessor even with canonical question revisits queued. Obtain the same transition verdict with and without a pending child-input check, retain the other root family's turn and lazy public entries, and leave a shadowed arm unproved. A fresh identifier at each root replay leaves an equal question revisit at FIFO priority. Changed or unsupported context within the replay retains direct priority. |
| Dead decision, repeated-child dependency, or blank reply that resumes an actor | Retain an unverified budget-exhaustion or unreachable finding when no actual finite route is observed, and retain the blank-reply finding. |
| Runnable paths exceeding the default eight invocations or 64 replay attempts | Report the specific exhausted limit without treating the finite search as proof of semantic impossibility. |
| Actor output seeds with standard data, accessors, non-enumerable or immutable data properties, symbol keys, an own `__proto__` key and a null or custom prototype | Agree with actual XState guard execution while preserving original descriptors, own-key order and shallow aliases, getter-free copying, assigned inherited-setter behavior and fresh candidate isolation; preserve ordinary reached-context child routes and wrong-revision, absent-field, extra-field, false-success and ordered-shadowing refusals. |
| Emitted maintained DEV coverage test and a shorter bounded fixture | Execute the emitted test with the default derived timeout capped at 300,000 milliseconds, and preserve the shorter fixture's smaller derived bound. |

### Declared coverage-output acceptance

#### verification-89

When the integration suite checks the maintained PR GEARS/FSM pair, the recorded seven- and eighteen-script pairs, and their derivatives, it shall verify the following cases at 24 invocations, 512 attempts and a 600,000 ms ceiling unless the case selects a smaller bound:

| Fixture | Required evidence |
| --- | --- |
| Maintained PR at Playbook `1eeff49`, GEARS SHA-256 `871f74dd4128efbcd5134bdb167b9ae0d8f2cefc0c41eef901a80b06e8b0aecc` and FSM SHA-256 `cd1b2b8672d17d88b0a5e52b0adb446bdc9ea4ab5bfda48797fd80b020920c0e` | Fail conformance in the artifact category with five verbatim-command defects at `pr-2`, `pr-4`, `pr-5`, `pr-6` and `pr-7` [[verification-15](#verification-15)] [[verification-73](#verification-73)]. Identify `pr-3`'s `<repair-history>` as unverified because those defects stopped replay before any reached case [[verification-39](#verification-39)]. |
| Frozen seven-script GEARS `1c313f7ecdc2332bb22d7578c6470ec1a9ca55116b01f6a3df0a363cd0da03b9` and FSM `825d30a2bad04f366689349f2f815b1cd9cc7d55f8d1007eee775899b04d8191`, and eighteen-script GEARS `93a71c883f43c53f859c19997176f6b7ad5693fb9534f0f7157aa7fc6f5e4e36` and FSM `acea5bea2542e5eed6c0577b9ac5bb11728d02fee30d7d07b45ed39b47249907` (SHA-256) | From public entry, drive a valid opening to the request script and cover the downstream ordered transitions, including all four policy routes in the eighteen-script form [[verification-6](#verification-6)] and predecessor-only script entries [[verification-16](#verification-16)]. Report a concrete expanded child-input defect at `pr-3` or `pr-27`, respectively, on reached evidence [[verification-39](#verification-39)] [[verification-73](#verification-73)]. |
| Same pairs with only the child renderer corrected to emit canonical compact repair history and preserve LF and CRLF, including empty continuations with either allowed quote marker | Both combined FSM checks and their emitted coverage and conformance suites pass [[verification-6](#verification-6)] [[verification-39](#verification-39)]. Observe CODE first with `[]` and again after confirmed repair with the exact prior head, diagnosis and confirmed revision in canonical JSON. Holding the other corrections fixed, each of insertion-order record keys, CRLF normalized to LF, an unmarked blank continuation, lost whitespace from a whitespace-only continuation, a dropped history field or a literal unresolved diagnosis fails the reached composition check on both forms [[verification-39](#verification-39)]. |
| Seven-script fixture whose independent public-entry controls normalize `108`, `"108"` and `"00108"` to `"108"` and start the request script, reject `"#108"` and an unknown policy separately before any script, detect a failure rerouted to success, and reach `merged` after 17 invocations in the two-repair replay | Observe the opening and downstream ordered arms from real entry within the selected bounds [[verification-6](#verification-6)]. |
| Recorded seven-script history-erasing mutant (FSM SHA-256 `2e4fc0a78bd41675e06f51eceb640e20127e3d490d643439e2dcbe7da40e31c2`) and the same one-line mutation on the corrected renderer, each detected by the independent replay on the second CODE call | Refuse the constant relay even though the machine can reach its terminal [[verification-39](#verification-39)]. Separately, changing only a script body fails verbatim conformance [[verification-15](#verification-15)]. |
| Corrected seven-script fixture at the default 8 invocations and 64 attempts | Report the outstanding obligation and applicable limit as unverified [[verification-62](#verification-62)] [[verification-73](#verification-73)]. |
| Seven-script derivatives whose opening rejects every candidate policy or requires an unavailable value type, with equivalent failed searches across replay attempts | Finish before a 300,000 ms caller deadline inside the recorded 600,000 ms ceiling. Observe multiple actual replay arrivals with equivalent inputs and exactly one completed unsuccessful declared-field search for those inputs [[verification-6](#verification-6)]. Name the unproved opening arm and its exhausted bound or missing witness [[verification-62](#verification-62)] [[verification-73](#verification-73)]. |
| Seven-script read-order derivative (FSM SHA-256 `1cafb749091c5820985b70635ff4088fb8d1986c1e0071cbe0d1d2d7e486d8c5`) with only the three reads in `acceptedOpening` reordered to destructure the six already-valid fields first, then read the policy, then parse the PR number | Finish before the 300,000 ms caller deadline with either an opening-specific unverified finding naming the exhausted bound or missing witness [[verification-73](#verification-73)], or an observed valid opening through the original ordered arm from real entry [[verification-6](#verification-6)]. |
| Public predecessors revisit the same result and arm after an earlier miss, changing a guard-read context value to admit an in-pool string | Drive the newly admitted output through the ordered arm to its declared target within the same check [[verification-6](#verification-6)]. |

#### verification-53

Where real XState fixtures reject extra output fields, when transition coverage executes English and Chinese explicit output clauses in single-line and multiline descriptions, the integration suite shall accept every declared field without adding generic Captain field names appearing only in outcome prose, retain findings for a guard requiring an undeclared field even under an empty clause, and preserve generic Captain field synthesis for historical descriptions without an output clause [[verification-6](#verification-6)].

#### verification-87

When the integration suite runs controller coverage on the recorded Captain GEARS (SHA-256 `ed9ec192cb4db19aa92891fd0646ee773be2ffdd018b92d880741611356c1169`), reconciled FSM (`05c72963b6239ae1f098090a259c58be4ceaaacc90b73390d81962e66d85ad5b`), fresh FSM (`8a7aafad250becbcd91cb02220616cbf037e1806d6e3354d43d478e2fd905fdd`), and mutations of those inputs, it shall verify the following cases using fixture producer and linker definitions that declare `sublang.playbook.controller-completion.v1` [[verification-88](#verification-88)] unless the case varies that pair:

| Input | Required outcome |
| --- | --- |
| Exact GEARS and reconciled FSM, with schema inferred and explicitly set to 3 | The controller structure supplies schema 3 [[verification-21](#verification-21)]. Both modes pass at the FSM coverage gate and in the emitted coverage test [[verification-6](#verification-6)]. Every decision completion carries the minimal settlement record, with a singleton fixture ID list on `start` and `switch` and no `attachmentIds` on `deliver` [[verification-86](#verification-86)]. All eight selections reach distinct ordered arms. Each of the seven acting selections enters reporting and its payload-free `done` returns to the hub under each of the three statuses [[verification-6](#verification-6)] [[verification-86](#verification-86)]. |
| Compatible installed peer and explicitly selected development definitions with different file digests and the same supported identifier | Both selections pass the producer gate and its standalone check on the reconciled FSM. On a valid retained bundle, `--complete` applies the same selection. Its emitted suite passes after relocation, and independent artifact review with matching provenance passes despite an unmarked checker default [[verification-88](#verification-88)] [[verification-86](#verification-86)]. |
| Unmarked Playbook 20.0.0 pair, and an unmarked derivative quoting the declaration in a fenced example | Both select declared-field coverage and retain the settlement-related findings on the reconciled FSM. Independently emitting the coverage test through the public emitter and running it with the unmarked pair’s captured selection reproduces those findings [[verification-88](#verification-88)] [[verification-6](#verification-6)]. |
| Identifier on either side alone, different identifiers, matching unknown identifiers, a duplicate or empty section, an unreadable selected file, or an independent check with recorded contract evidence conflicting with the target pair | Each check reports an environment failure identifying the incompatible evidence before controller replay, even with explicit schema 3 or a supported checker default [[verification-88](#verification-88)] [[verification-73](#verification-73)]. |
| Standalone check with neither target nor contract-specific provenance | Its result matches the checker’s reviewed default pair [[verification-88](#verification-88)]. |
| Separate derivative of the reconciled FSM exporting `coverageWitnesses` with schema `sublang.slc.coverage-witnesses.v1` and one entry containing only `events: [{ type: "PARSED_ACTION", bossText: "Close delivered", decision: { action: "runtime", actionId: "close-delivered" } }]` | Require the observed public entry, the exact injected selection on the decision invocation, its matching `runtime` arm, one reporting invocation, and return to the hub for each of `ok`, `rejected`, and `failed` [[verification-74](#verification-74)] [[verification-86](#verification-86)]. Without the witness, a mutant that parks only the injected close passes ordinary result coverage. With the witness, refuse mutants that ignore the event, route it to `failed`, or park only the injected close while ordinary `runtime` succeeds [[verification-86](#verification-86)]. |
| Optional attachment guidance moved before the required-field marker in both the GEARS and FSM `start` and `switch` results | Preserve exact result-map conformance [[verification-13](#verification-13)] and accept the reconciled guards on omission for each status. On those same descriptions, refuse a mutant requiring the field to be present [[verification-6](#verification-6)] [[verification-86](#verification-86)]. |
| Recorded GEARS with its `start` and `switch` field declarations after the marker | Accept guards that require a valid `attachmentIds` list to be present. Refuse guards that accept only omission or a string, even when the rest of the route works [[verification-86](#verification-86)]. |
| The `runtime` arm is disabled or shadowed, reporting always enters the parked failure state, or a decision guard accepts only a completion containing a second `action` key | Retain a finding for the missing or shared arm, failed return, or missing accepting transition on a contract-valid completion, respectively [[verification-6](#verification-6)] [[verification-86](#verification-86)]. |
| The selected budget expires during a required controller case | Fail closed with the result, outstanding case and exhausted limit identified as unverified [[verification-86](#verification-86)] [[verification-73](#verification-73)]. |
| Exact fresh FSM with its exported startup witness | Refuse its overrides of `selfPlaybookId` and `enabledPlaybooks` before transition replay [[verification-74](#verification-74)] [[verification-85](#verification-85)]. |

### Literal-child catalog acceptance

#### verification-58

Where real XState fixtures require initialized catalog membership before entering literal children, when transition coverage runs, the integration suite shall accept function-valued and object-valued literal bindings through their real initialized input and predecessor transitions, retain a finding for a guard demanding an undeclared target even when that target appears in source text, and preserve dynamic-child coverage without adding its context field name as a catalog entry [[verification-6](#verification-6)].

### Child-call quiescence

#### verification-46

Where real XState fixtures include child invocations with leaf, ancestor, root and sibling busy tags, when the integration suite runs, it shall verify that the child-call findings agree with actual tag inheritance and shared-runtime quiescence under a pending child, preserving valid suspended children and independently busy siblings [[verification-45](#verification-45)].

### GEARS actor contract acceptance

#### verification-48

Where GEARS fixtures include malformed nested-call sequencing, canonical actor clauses, quoted text, and result prose, when the integration suite runs, it shall verify that the actor-contract check catches the actual malformed DEV-5 shape, all four literal and dynamic near-miss words, produced-GEARS findings before downstream work, supplied-GEARS findings before consumer execution, and same-Coder repair to the canonical clause without changing the Source, while accepting canonical nested calls, ordinary direct-Captain clauses, blockquoted literals, and control-result prose [[verification-47](#verification-47)], and that GEARS↔FSM conformance includes those actor-clause findings [[verification-1](#verification-1)].

### Coverage lifetime acceptance

#### verification-50

Where real XState fixtures expose actor lifetimes and bounded work, when the coverage integration suite supplies cancellation or a shortened deadline, the suite shall verify no actor work for an already canceled call, cleanup after active cancellation and finite synchronous deadline exhaustion, isolation between concurrent canceled and successful checks, clean subsequent checks, and unchanged findings without interruption [[verification-49](#verification-49)].

### Topology-bound Boss-question acceptance

#### verification-56

Where real XState flat and root-child-parallel machines include branch and sequential acting leaves, when continuation and transition-coverage checks drive them, the suite shall accept scalar flat and keyed parallel question records with exact reached invocation identity, including when entry actions change guard selection from the initialized fallback, reject an indirect non-wait target even when a subsequent transition reaches a wait, preserve controller exemption and both-form historical schema-1 player behavior, cover a malformed boolean question's defensive parked-failure arm without admitting a question/reply prefix, and reject schema-3 keyed-only flat, scalar-only parallel, private-wrapper, mismatched question identity or text at the actual wait before a reply, and an actual string question admitted to a failed-looking park without its canonical record [[verification-5](#verification-5)], [[verification-6](#verification-6)], [[verification-35](#verification-35)].

### Enumerated child-output acceptance

#### verification-57

Where real XState child invocations require exact three- or four-field raw outputs or equality with predecessor-produced primitive context data, when transition coverage drives their ordered success arms, the integration suite shall cover them with the key-count predicate before or after named-field predicates, including fixed-context preconditions before cardinality with an actually reached entry assignment and false-precondition refusals, plain JSON descriptor validation with values read through present own data descriptors, including an earlier saved descriptor value compared to actual predecessor-produced context after a later assigned descriptor read, in either field-read order, required own-field checks before helper-hidden value predicates with a broad artifact candidate pool, an already valid native seed with an absent optional own field, guided fields alongside a valid absent optional field, a required compact normalized child error whose actually replayed data matches the installed public normalizer with malformed and shadowed refusals, both boolean values hidden inside a helper, disjoint earlier child-arm shapes whose combined field union exceeds the bound with their own-field checks before cardinality, selected-arm value guidance followed by discovery of fields needed to reject an earlier arm, and exact reached values absent from artifact literals, a two-field Boolean-and-revision result whose revision is read before its Boolean check and must equal actual predecessor context amid a broad independent candidate pool, separate broad-pool synthetic required-null and nonblank success cases, genuine null baselines, partial-mask fallback and later reached-value guidance across resumed traversals with stable masks and one unchanged shared budget, while retaining findings for contradictory field counts or equality, shadowed arms and requirements beyond the four-field bound; actual public-entry descriptor fixtures shall retain concrete acceptance and refusal while observing that identical ordinary-data padding shapes do not repeat within a selected-shape read pass, without changing logical probe charges or real replay, and retain a finding for mixed-value searches left unproved within those bounds without claiming exhaustive reachability [[verification-6](#verification-6)].

### Absent child-output acceptance

#### verification-61

Where a real XState child completes through a validated successful public result with no output, when transition coverage runs, the integration suite shall cover the original ordered `undefined` arm and a downstream child reached through that completion, while retaining findings for shadowed or false-context arms and a guard requiring null or an error as resolved output, without treating a pending script or maintained failure terminal as that successful completion [[verification-6](#verification-6)].

### Resumed acting-arm acceptance

#### verification-59

Where real XState ordinary acting states require a canonical question record and nonblank Boss reply before accepting their approved or refused results, when transition coverage audits their guarded arms, the integration suite shall establish both arms through actual question/reply replay and retain findings for wrong question identity, shadowed or contradictory guards, blank replies admitted as valid continuations, and an accepted guard whose declared target does not settle [[verification-6](#verification-6)].

### Declared acting-result value acceptance

#### verification-60

Where real XState acting results declare complete field sets, when transition coverage drives the result, the integration suite shall verify each actor’s admitted values by observing the actual selected target with the discriminator and other declared fields intact [[verification-6](#verification-6)].

| Fixture | Expected behavior |
| --- | --- |
| One or two string fields must equal actual predecessor-produced context, including among more than four declared fields | Reach the matching arm, including when a decoder copies several own data descriptor values into a fresh record before two revision equalities and a distinct-report-revision comparison. Keep contradictions, shadowed arms, false context preconditions, values available only through nested objects or accessors, and more than four necessary overrides unproved. |
| Direct Captain guards require admitted JSON booleans or finite numbers | Reach their ordered arms and successor invocations. Keep unavailable and undeclared values unproved and refuse those typed payloads for delegated players. |

### Explicit budget acceptance

#### verification-63

Where real public-entry XState fixtures include a path exceeding eight invocations, competing legal prefixes, an impossible guard, and invalid budget inputs, when the integration suite checks and emits them through public APIs and compiler boundaries, it shall preserve default exhaustion, accept only actually replayed paths under explicit sufficient finite limits, preserve negative findings, retain the default 300,000 ms ceiling, permit an explicitly larger ceiling without extending a smaller derived allowance or caller deadline, clean up after shortened deadlines, reject invalid limits before artifact or actor access, keep concurrent policies independent, and execute emitted tests with their serialized policy while budget-only reuse preserves transformation history and model-call counts but regenerates auxiliary tests with the current policy [[verification-62](#verification-62)].

### Typed JSON prompt fidelity

#### verification-64

Where a real XState artifact supplies typed JSON data to a linked player or direct-Captain composer, when the public link gate and emitted prompt suite inspect it, the integration matrix shall accept canonical empty and populated arrays and plain records with nested escaped strings, preserve raw strings and original readonly inputs across ordinary and continuation modes and repeated slots, and refuse malformed or noncanonical JSON, dropped or inconsistent repeated values, static body, ordering, quote, absence or identity drift, while leaving unsupported unused fields unrelated and unsafe required values unproved without serialization hooks [[verification-5](#verification-5)] [[verification-41](#verification-41)].

### Reentering result coverage

#### verification-65

Where real XState acting-result transitions target their own working leaf, when coverage runs, the integration suite shall accept an observed completion with explicit reentry and reject the same self-target without reentry [[verification-6](#verification-6)].

### Package-form GEARS acceptance

#### verification-67

Where synthetic `gears` artifacts in the spec-package form carry lowercase action, requirement, and test items beside FSM states citing uppercase `sourceItem` values, when the integration suite checks their conformance, the check shall produce the applicable outcome:

| Case | Required outcome |
| --- | --- |
| Lowercase action items cited by uppercase direct-Captain, delegated-role, script, and nested-playbook leaves. | No finding [[verification-1](#verification-1)] [[verification-66](#verification-66)]. |
| Requirement and test items, including a plain bullet list and a table, mapped to no leaf. | No conformance, result-contract, or actor-contract finding [[verification-1](#verification-1)] [[verification-71](#verification-71)]. |
| A declarative item with a prompt blockquote, with a `Results:` label, or cited by a leaf. | A finding naming that item [[verification-1](#verification-1)]. |
| Two item IDs equal ignoring ASCII letter case. | A finding naming both [[verification-1](#verification-1)]. |
| A produced artifact whose authored prompt lost its acting clause, or whose IDs collide ignoring case, with no FSM yet. | The package-contract check returns the same findings as conformance, and the real producer boundary fails with them before downstream work [[verification-68](#verification-68)]. |
| A package-form artifact with no such defect, checked with no FSM. | No package-contract finding [[verification-68](#verification-68)]. |
| An artifact in the earlier form, with prose around each action item's statement. | No finding [[verification-1](#verification-1)]. |

### verification-76

Where fresh ESM/CommonJS fixtures are rewritten between checks in the same parent process, when the actual compiler gates run, the integration suite shall verify current-revision exports and behavior, function-valued checks completed inside the isolated context, JSON-only reports and no stale transitive module state [[verification-72](#verification-72)].

### verification-77

Where real XState fixtures require an absolute-path public entry, a legitimate predecessor context, an impossible guard, or more work than selected limits allow, when the checker and its emitted suites replay valid, invalid and absent witnesses, the integration suite shall verify observed initial-to-target traces, unchanged ordered guards and budgets, rejection of fabricated/private-context evidence [[verification-74](#verification-74)], and distinct artifact, environment, unverified, canceled and checker-failed causes [[verification-73](#verification-73)].

### verification-78

When installed-compiler integration drives an Agent reporting success after a wrong project `tsc`, an Agent reporting `BLOCKED`, and an Agent correcting a compiler finding, the suite shall verify compiler-owned gate authority and truthful final phase status without treating Agent prose as acceptance [[verification-75](#verification-75)].

### verification-84

When installed-compiler integration crosses selected-Coder and selected-Reviewer missing SDK/native runtime, incompatible toolchain, known authentication rejection, and valid setup with credential-free completion/reuse controls, the suite shall verify pre-phase environment refusal, selected-runtime-only admission, separate authentication classification and no invented credential requirement for Agent-free work [[verification-83](#verification-83)].

## References

[1]: https://spec.commonmark.org/0.31.2/#backslash-escapes "CommonMark Spec: backslash escapes"
