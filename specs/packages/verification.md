<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# verification: Compilation-Correctness Verification

## Intent

This package specifies how `slc` verifies that a compiled `playbook` artifact faithfully represents its source, per [DR-009](../decisions/009-slc-playbook-pipeline-compilation.md) and the Playbook 1.0 actor and dynamic-call adoption of [DR-011](../decisions/011-playbook-1-0-captain-contract-adoption.md).
A compiled routing workflow also separates source-owned result metadata from acting prose per [DR-012](../decisions/012-playbook-routing-control-separation.md).
Current checks use the Roles and runtime contracts of [DR-024](../decisions/024-playbook-10-schema-3-adoption.md) and [DR-077](../decisions/077-playbook-schema-4-adoption.md); under [DR-028](../decisions/028-contract-based-adoption-without-recompilation.md), a release is current evidence through its installed engine's declaration, and a bundle is retained across adoptions by the compiled-execution fidelity check.
A compiled artifact is judgment-produced, so `slc` re-checks it deterministically against the `gears` and `fsm` it was built from and emits that check as a test beside the artifacts under `<basename>.playbook/`, so each build re-verifies faithfulness.
The package covers GEARS↔FSM conformance, FSM introspection, prompt contracts, local FSM coverage per [DR-071](../decisions/071-fsm-coverage-scope.md), runtime equivalence, Source fidelity under [DR-029](../decisions/029-source-fidelity-gate.md) with the relay marker of [DR-057](../decisions/057-language-neutral-relay-marker.md), Source role names under [DR-056](../decisions/056-source-role-names.md), stated commands, delivery milestones and script actors under [DR-077](../decisions/077-playbook-schema-4-adoption.md), link fidelity under [DR-030](../decisions/030-link-fidelity-gate.md), and emitted-module load integrity.
Verification exercises those deterministic checks against the manual reference artifacts `@sublang/playbook` ships, detects injected drift, and runs generated tests beside reserved-pipeline artifacts.
Essential project-specific references: `slc`, this project's compiler CLI; and `@sublang/playbook`, whose installed package provides the manual reference artifacts, compiler definitions, and linked runtime contract.

## External Behavior

### GEARS↔FSM conformance

#### verification-1

When checking a compiled `playbook` artifact's GEARS↔FSM conformance, the slc command shall recursively traverse nested and parallel state nodes, recover each leaf's binding from its declared `invoke.input`, using resolved initial context for contracts that require it and only the literal-child evidence sources for relay text [[verification-39](#verification-39)], require every `gears` action item [[verification-71](#verification-71)] to map to exactly one executable working leaf of its declared actor kind and every such leaf to bind an existing action item — by its `sourceItem` [[verification-66](#verification-66)], or, for a nested-call leaf that carries none, by the call it makes: its literal target with the one-to-one matching and separate relay verdict [[verification-39](#verification-39)], or the context fields a dynamic call names — and apply all applicable conformance requirements ([DR-009](../decisions/009-slc-playbook-pipeline-compilation.md), [DR-011](../decisions/011-playbook-1-0-captain-contract-adoption.md), [DR-024](../decisions/024-playbook-10-schema-3-adoption.md), [DR-028](../decisions/028-contract-based-adoption-without-recompilation.md), [DR-065](../decisions/065-compiled-gears-as-a-spec-package.md)):

| Case | Required conformance |
| --- | --- |
| The machine root | Omit an own `meta.playbook` namespace, regardless of its value: public playbook metadata belongs only to state nodes declared under `states`; the root's XState `id`, description, and other metadata namespaces remain outside this restriction ([DR-036](../decisions/036-machine-root-public-identity.md)). |
| Declarative item [[verification-71](#verification-71)] | Map to no leaf and report no finding for its text, except one finding for a prompt blockquote it carries and one for a `Results:` label it carries unless a result-contract finding [[verification-13](#verification-13)] already reports that label. |
| Leaf whose `sourceItem` cites a declarative item [[verification-66](#verification-66)] | Report a finding naming the leaf and the item. |
| Two item IDs of one `gears` artifact equal ignoring ASCII letter case | Report a finding naming both IDs as written. |
| Every state node declared under `states` in a structured machine | Carry a non-empty explicit state id and matching `meta.playbook.stateId`. |
| Direct-Captain leaf | Invoke `captain` and carry that same id plus the item's prompt body verbatim without `player` or `role` binding. |
| Current delegated-role leaf | Invoke `player`, carry `meta.playbook.role` and `invoke.input.role` equal to the source role's canonical lowercase local id, omit `invoke.input.player`, and preserve the role locally without encoding a concrete player or alias. |
| Current `Roles` declaration | Derive each local role id by lowercasing its source name, require it to match `[a-z][a-z0-9_-]*`, reject the reserved id `captain`, and reject removed aliases, repeated declarations, or distinct names that collide after derivation. |
| Immutable schema-1 delegated-player leaf | Invoke `player` and carry its source-declared player through the historical `invoke.input.player` contract without being relabelled as schema 3. |
| Literal nested-playbook leaf | Invoke `playbook`, carry the same id and literal target, and preserve the child-input template under the composed-text check [[verification-39](#verification-39)]. |
| Dynamic nested-playbook leaf | Invoke `playbook`, carry the same id, preserve the GEARS target-field name and sole child-text placeholder as literal `playbookIdContext` and `textContext` metadata, and evaluate `playbookId` and `text` to independent sentinel values supplied through those exact named context fields without source-text inspection. |
| Nested-playbook invocation | Pass the child-call busy-tag check [[verification-45](#verification-45)]. |
| GEARS actor clause | Pass the canonical actor-clause check [[verification-47](#verification-47)]. |
| Current parallel group | Represent each simultaneously active region by its canonical role id, require those region ids to be pairwise distinct, and appear exactly once in the FSM's `concurrentRoleSets` export in source group and region order. |
| Current artifact with no parallel group | Export `concurrentRoleSets` as the exact empty array. |
| Current root final state, once any root final state of the artifact declares a terminal kind | Carry `meta.playbook.terminal` equal to exactly `success` or `failure`, so a caller reads the reached outcome's published meaning from the machine; a final inside a parallel region stages the join and declares no kind, and an artifact retained from before the kind was compiled declares none at all and is exempt. |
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

When checking a literal nested-playbook input [[verification-1](#verification-1)], the conformance check shall classify the evidence for the complete GEARS child-text template under the following evidence and rendering rules ([DR-071](../decisions/071-fsm-coverage-scope.md)):

| Case | Required behavior |
| --- | --- |
| Sources of evidence | Read the own string-valued `text` data property of a plain, non-Proxy invocation input without invoking accessors, or inspect a closed source expression unambiguously bound to the effective loaded invocation in the checked FSM revision, using the forms below. The data property supplies final bytes only. No artifact-supplied assertion, initial context, caller `machineInput`, TypeScript annotation, sampled composer result or field name supplies a slot binding or an admissible invocation case. If the actual binding cannot be identified in the supplied revision, use only directly available text data. Never run a function-valued input, perturb context, or drive a transition to check its literal relay text. |
| Closed forms | Inspect a directly bound object literal, or a synchronous, non-generator inline function with an object-literal return, no parameter defaults or destructuring, and at most local `const` declarations of literal data before the return. Admit strings and finite JSON literals with plain data members, dense arrays, and references to these local constants. For its `text`, admit a string literal, untagged template interpolation or string concatenation of literal fragments with these operands, including `list.join(separator)` on such a dense string list with a literal string separator, or `JSON.stringify(value)` on such a JSON literal with no other arguments. For those two operations require the ordinary unmodified built-in on the literal data. A shadowed or unidentifiable operation is unsupported. Evaluate only these forms by their literal semantics. Control flow, input or captured reads, arbitrary calls, computed members, getters, coercions with user hooks, or an unresolved binding leave the function's text unproved. |
| Matching the source template | Compare literal text, order, whitespace and line separators exactly. A complete unescaped `> <token>` or `> Label: <token>` line requires substitution of that token ([DR-050](../decisions/050-required-child-relay-substitution.md)). Exclude escaped and inline-code tokens. Ordinary domain metavariables may remain literal. Refuse a closed expression that reproduces the exact required token at its own slot, including across literal fragments, interpolation, local constants or a list join. Computed final bytes alone cannot distinguish a copied token from supplied data with the same spelling. |
| Slot evidence | In a closed expression, use an operand as a slot's value only when the GEARS literal fragments on either side and the order of occurrences uniquely place that operand at that slot. For a join or serialization the operand is the original list or JSON value, before rendering. For a repeated token, each mapped operand must permit its own rendering and one evidenced value must permit all occurrences. Distinct operand types may yield the same text. A mapped occurrence between retained literal fragments can therefore supply the value for another occurrence on an omitted line. Missing or ambiguous correspondence, including an omitted line alone, supplies no value. A plain string with a comma supplies no list. |
| Rendering a known value | Substitute once into the original template. Preserve raw string content including embedded placeholder-looking text, whitespace and each LF or CRLF. Render a finite number, boolean or null using its JavaScript string conversion. In complete quoted slots prefix a nonempty continuation with `> ` and permit either `>` or `> ` on an empty continuation. Keep the surrounding sentence for an empty inline slot. For a complete quoted slot accept compact JSON of a dense array or plain record with recursively sorted keys, ordinary numeric-index ordering and preserved array order. A dense string list may instead fill a quoted or inline slot with its elements joined in order by `, ` ([DR-066](../decisions/066-string-list-child-input-relay.md)). |
| Empty lines | An empty string or empty joined list supplies empty text. A complete unlabelled relay with an empty or absent value may be omitted with its separator. For empty or absent labelled relays an invocation may keep every label with an empty value or consistently omit each such line and separator. Trim the trailing separators of omitted final lines up to the last retained content. Preserve the rest of the template and every populated labelled line ([DR-067](../decisions/067-empty-labelled-relay-omission.md)). |
| Disposition | Accept an exact match for the supported evidence. Refuse only a demonstrated mismatch, such as drift in a slot-free literal or a uniquely mapped slot whose rendered bytes contradict every permitted rendering. Where required binding or origin evidence is missing, or unknown data could explain the difference, identify the item and unresolved relay as unproved information [[verification-73](#verification-73)]. Keep independently demonstrated defects, including in mixed reports, and keep payloads out of diagnostics. |
| Matching without `sourceItem` | Honor explicit source-item bindings [[verification-66](#verification-66)]. For the same literal target, pair remaining calls and items one-to-one, preferring exact signatures and established template matches. Do not infer a text defect from declaration order when a pairing without a demonstrated mismatch exists. Where a composer’s text cannot be established, report the unproved relay separately from any actual surplus or missing leaf. |

#### verification-3

When checking a compiled `playbook` artifact's GEARS↔FSM conformance [[verification-1](#verification-1)], the slc command shall report a finding unless every direct-Captain or delegated-player FSM state outside a current controller machine [[verification-20](#verification-20)] declares the Boss-reply suspension key `needsBossReply` with a description containing the adjudicator contract substring ``Output shall include `question:``, with only the precisely diagnosed near-miss state exempt from that ordinary state requirement [[verification-22](#verification-22)], and every Captain- or player-invoking state inside a controller machine omits that compiler-owned key ([DR-009](../decisions/009-slc-playbook-pipeline-compilation.md), [DR-011](../decisions/011-playbook-1-0-captain-contract-adoption.md), [DR-024](../decisions/024-playbook-10-schema-3-adoption.md)).

#### verification-20

When a compilation-correctness check determines whether a machine uses the current controller contract, the check shall use one shared structural discriminator: after excluding compiler-owned `needsBossReply`, a Captain decision state's domain result keys are exactly `respond`, `resume`, `start`, `switch`, `dismiss`, `deliver`, and `runtime`, optionally extended by the single payload-free `recover` guard for host-owned recovery preparation ([DR-053](../decisions/053-recovery-controller-discrimination.md)), and a machine is a controller exactly when it contains such a state; GEARS prose, prompt blockquotes, and any other proper subset or superset of those domains shall not independently select the controller contract ([DR-024](../decisions/024-playbook-10-schema-3-adoption.md)).

#### verification-21

When a compilation-correctness check selects the artifact schema used by generation-specific conformance, continuation, or runtime-profile probes, the check shall apply one fail-closed decision ([DR-024](../decisions/024-playbook-10-schema-3-adoption.md), [DR-028](../decisions/028-contract-based-adoption-without-recompilation.md), [DR-077](../decisions/077-playbook-schema-4-adoption.md)):

| Evidence case | Required schema decision |
| --- | --- |
| A running full-link compile knows the concrete link target's owning package, or standalone review has the artifact's own matching pin whose currency validator reports current [[pinning-2](pinning.md#pinning-2)]. | In this verification-only schema decision, map exact `@sublang/playbook@0.10.0`, `@sublang/playbook@1.0.0`, `@sublang/playbook@2.0.0`, `@sublang/playbook@3.1.0`, and `@sublang/playbook@4.0.0` provenance to schema 1; map any other provenance to schema 4 only through the declaration of the installed `@sublang/playbook` engine owning the full-link target or the current pin's recorded link-target locator — `RUNTIME_ABI` `1` with `SUPPORTED_ARTIFACT_SCHEMAS` containing `4`, whatever the release —, reporting an unsupported provenance when no declaration could be read and an unsupported contract naming the declaration otherwise; and never substitute the pin of a compiler phase that produced an intermediate artifact. |
| Standalone review finds an artifact pin record whose currency verdict is stale or malformed [[pinning-3](pinning.md#pinning-3)], [[pinning-5](pinning.md#pinning-5)]. | Exclude that record's provenance from the schema decision and decide from the artifact's other valid signals without replacing the pin validator's verdict. |
| The FSM contains historical `invoke.input.player` bindings and no current role binding or controller. | Supply a schema-1 actor-generation signal. |
| The FSM contains a current `invoke.input.role` binding or controller [[verification-20](#verification-20)] and no historical player binding. | Supply a schema-4 actor-generation signal. |
| The FSM contains both historical player and current role or controller structure. | Report conflicting actor-generation signals. |
| A linked callable factory has an own `compat` property. | Supply a schema-4 signal only for an enumerable, non-writable, non-configurable data property whose value is a frozen exact own-data `{ artifactSchema: 4, runtimeAbi: 1 }` record; otherwise report malformed compatibility. |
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
| A linked `<basename>.playbook.ts` beside the artifacts exposes its Captain and player prompt composers. | Additionally fail the emitted test when the matching composer stops substituting a placeholder it substituted at build time, stops preserving the complete prompt body — including authored quoted-context lines — verbatim as one contiguous ordered block, leaks the Boss-reply adjudicator contract into an acting-agent prompt, introduces a player or role binding or resume instruction into a direct-Captain prompt, resolves a current player-facing identity from a concrete player or alias, or from a role no state of the artifact declares, instead of the invocation-scoped prompt-identity lookup of a declared canonical local role — one role's prompt may name any other declared role's identity, so only an undeclared role is drift —, exposes such a concrete binding in composed text, composes continuation blocks on an ordinary turn, or composes a continuation turn outside the exact continuation profiles below, while recognizing raw string sentinels, their deterministic JSON string forms, and finite exact canonical JSON encodings captured from actual own non-contract input values without changing their types. Select the continuation generation through [[verification-21](#verification-21)]; synthesize each probed turn's input from the machine's resolved initial context, overlaying one string sentinel per traced context read whose initial value is absent or itself a string and per placeholder-derived input field the prompt relays, so a typed context field keeps its initial shape and every relayed placeholder still evidences substitution, and where no initial context resolves degrade to the context sentinels alone, reported as a diagnostic and not a finding; probe schema-1 composers without occupying their historical placeholder-fields argument and carry the historical continuation `player`; probe current role identity with a callable lookup that exposes no placeholder-field properties and carry the current continuation `asker`; probe current players with the third `resuming` argument absent, false, and true, allowing the compact profile only for true while retaining full-profile compatibility for composers that ignore it; call direct-Captain composers with input alone and require a full profile; and for selected schema 3 seed the question and reply only in scalar `pendingBossQuestion` / `bossReply` context when no direct root child declares `type: 'parallel'`, or only in keyed `pendingBossQuestions[stateId]` / `bossReplies[stateId]` context otherwise, including sequential working leaves of that machine, without populating the other representation, preserving both-form historical schema-1 probes ([DR-058](../decisions/058-topology-bound-boss-questions.md)). |
| Observed typed JSON placeholder data | Capture supported own non-contract input data before invoking the composer; admit only exact compact JSON of finite primitives, dense arrays and plain records with enumerable own data properties, recursively sorted record keys with ordinary numeric-index ordering, preserved array order and JSON string escaping, within 32 levels, 128 visits and 65,536 UTF-8 bytes, considering at most 128 actual non-contract input fields. Inspect descriptors and encode detached copies without getters, `toJSON` or arbitrary hooks; Proxies, accessors, custom prototypes, symbols, cycles and non-JSON data provide no rendering evidence, but unsupported unused fields alone add no unrelated finding. Observe initial context, invocation input and sentinel wiring through own data descriptors before composing, without executing accessors or JSON hooks. Carry each turn’s finite forms through derivation, ordinary and continuation whole-template matching and literal probes; repeated occurrences of one token shall select the same exact value, with static segments, order, quote syntax, absence rules and role identity unchanged. Search finite exact candidate assignments across adjacent slots with at most 30,000 visits shared by all line starts of one body match; exhausting that bound is unproved rather than accepted. Captured data shall remain unchanged after composition and probes; encoded `[]` and `{}` remain data, not empty relays. |
| A linked module exposes no matching composer. | Degrade to the artifact-only test with a diagnostic. |
| The composed prompt contains the complete ordered body, with some placeholder values absent. | Derive substitutions from each token's position in that complete body; a sentinel on another line does not prove substitution of an unchanged token, even when the lines share the same literal prefix and suffix. |
| Emission-time derivation imports a NodeNext TypeScript linked module before its sibling FSM has been built. | Resolve the linked module's required runtime-safe `./<basename>.fsm.js` edge against the sibling `<basename>.fsm.ts` only in an ephemeral verification copy, preserve the linked source and its `.js` specifier unchanged, and still emit the matching composition checks. |

Continuation profiles use exactly two line feeds between the preamble, each labelled block, and the unchanged body, with one line feed between a label and its verbatim value:

| Profile | Exact preamble | Ordered blocks before the body | Admitted use |
| --- | --- | --- | --- |
| Historical full | `You previously paused this task to ask Boss a question; Boss has now replied. Continue the same task using the reply below.` | `Boss question:` and question, then `Boss reply:` and reply | Schema-1; current full-profile compatibility |
| Current full | `Continue the same task using Boss’s reply below.` | `Your previous question:` and question, then `Boss reply:` and reply | Current Captain and fresh or resumed player |
| Current compact | `Continue the same task using Boss’s reply below.` | `Boss reply:` and reply | Current player with explicit `resuming: true` only |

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

When checking a Playbook FSM for local coverage, SLC shall classify the following obligations against the declared machine and result contracts, naming the state, result or arm and the evidence for each finding ([DR-071](../decisions/071-fsm-coverage-scope.md)):

| Case | Required check |
| --- | --- |
| Declared structure | Require a top-level final state. Require a root `BOSS_INTERRUPT` handler when a descendant declares that event, except for the controller near-miss diagnostic [[verification-22](#verification-22)] or a recognized controller [[verification-20](#verification-20)]; a workflow may declare no interrupt surface. Require a target-bearing root `BOSS_INTERRUPT` arm to resolve to a declared public state identity. Require `playbook.parked` on a recoverable `failed` state with `meta.playbook`, and distinct canonical roles in simultaneously active regions. Require a scalar Boss-reply wait or a `playbook.parked` branch-local wait declaring `BOSS_REPLY` for ordinary non-controller Playbook workflows, with the near-miss exception [[verification-22](#verification-22)]. Reject a Boss-reply wait, delegated player, nested playbook or parallel work in a recognized controller [[verification-20](#verification-20)]. |
| Declared result facts | For declared-result acceptance, use exact actor completion discriminators and facts declared by their contracts, including the script relation [[verification-16](#verification-16)] and the selected controller contract [[verification-88](#verification-88)] [[verification-86](#verification-86)]. `Output shall include` and `输出应包含` declare plain or annotated backticked identifier fields from the marker to the end of the description, independent of line breaks. A field name in preceding or legacy free text establishes no payload fact. Under the default delegated-player contract, adjudicated fields are strings. An ordinary direct Captain may also return JSON booleans and finite numbers in declared non-presentation fields. Runtime-owned question and response text remain strings. A field name alone fixes neither a value nor a finite enumeration. Deducing an undeclared field is absent requires an independently closed shape. |
| Ordered guards | Use only unconditional arms, constant booleans, direct strict tests of the declared result discriminator or a field against a primitive literal, direct strict tests of whether a field's `typeof` is `string`, and finite boolean combinations of those tests, including explicit exclusions of earlier arms. Apply these forms only to the guard actually bound to the arm and use exact contract facts for its operands. Treat unresolved bindings, unsupported expressions, helper calls, context-dependent predicates and unconstrained values as unknown unless the remaining facts decide the obligation independently. Do not execute arbitrary guards, mine candidate values, synthesize context, or infer domains from result prose. |
| Missing acceptance | Report a missing continuation only where every contract-valid value for a declared result or an exact required case makes the ordered arms reject it or select an arm that cannot supply the required continuation. Apply the original order: a fallback is selected only when the earlier arms reject that case. A result required to exit or reenter its own invocation needs a resolvable destination outside that invocation or explicit reentry; a targetless arm still participates in ordered selection. For a recognized controller, report known violations of distinct action-arm selection when exact facts establish the same arm selects different results or a declared result selects different action arms across its completion cases [[verification-86](#verification-86)]. Report an unresolved obligation as information when unknown applicability prevents a decision. |
| Impossible ordered arm | Report an arm only when it cannot be selected for any event deliverable to its local transition list. For this proof the only closed actor output is the runtime-constructed script `onDone` completion [[verification-16](#verification-16)]. Treat ordinary Captain, controller, player and child completions and actor errors as open to undeclared or malformed data. A default adjudicator’s validation does not close the event domain of a supplied FSM. Where the domain is open, report an impossibility only from conditions that hold across the open domain, such as a constant-false guard or an earlier unconditional arm. Treat exhaustion of the contract-valid results alone as unproved arm selection. Apply this to declared entry or local event, `onDone` and `onError` arms without attempting to establish that their state can be entered. |
| Defensive controller fallback | The decision's final unguarded result arm is defensive error routing when it shares the final unguarded error arm's parked target, no earlier result arm targets that leaf, and the route into it is passive. Require an atomic leaf and no invocation, `always` or `after` transition on it or on any newly entered ancestor. Check the exited states' exit actions, the result arm's actions, the entered states' entry actions and the leaf's exit actions. Raising, sending or enqueuing an event defeats this classification. An assignment of literal data alone leaves the fallback defensive. An action whose effect cannot be established leaves that classification unproved. A declared result or exact required case proved to select this fallback has no accepting action continuation. Apply the same deliverable-event proof to this arm ([DR-053](../decisions/053-recovery-controller-discrimination.md)). |
| Required parallel join | Require a target-bearing `onDone` join on a declared Playbook parallel group. Report a missing join, a required region containing no final state, or a join whose target-bearing arms the local facts exclude for every parent completion event. Where selection depends on unknown context or sibling order, report it as unproved. |
| Scope of the result | Do not search entry paths, replay witnesses or predecessor and sibling outcomes, or synthesize machine state, event payloads or history to obtain coverage. A clean local report establishes only that no local defect was found. An established structural or local contradiction is an artifact defect, and an undecidable local obligation is informational coverage [[verification-73](#verification-73)]. |

#### verification-90

Where a compiled `playbook` artifact's `gears` and `fsm` are produced at their canonical `<basename>.playbook/` locations [[pipeline-7](pipeline.md#pipeline-7)] [[pipeline-8](pipeline.md#pipeline-8)], when SLC derives its verification suites, it shall emit `<basename>.fsm.coverage.test.ts` beside the artifacts with the portable local check [[verification-6](#verification-6)] and its artifact-local support [[verification-12](#verification-12)], using the captured controller completion contract [[verification-88](#verification-88)], reporting each unproved obligation as machine-readable information, and failing the suite on demonstrated defects or required check failures [[verification-73](#verification-73)].

#### verification-88

When selecting the completion contract for a current controller [[verification-20](#verification-20)], SLC shall resolve the controller completion contract by the declarations in the selected FSM producer and linker definitions [[self-hosting-21](self-hosting.md#self-hosting-21)]:

| Evidence | Required outcome |
| --- | --- |
| Build or retained completion | Read both definitions selected for the target environment [[standalone-compilation-3](standalone-compilation.md#standalone-compilation-3)], including explicit pipeline definitions, even for an FSM-only gate. Verify the producer pair before calling the FSM Coder. A fresh production and its standalone producer check select from these definitions alone, even when a previous receipt binds identical FSM bytes. Replace the receipt only after successful production. Retained completion checks existing evidence against the target pair. |
| Both definitions declare `sublang.playbook.controller-completion.v1` | Apply the declared host completion facts [[verification-86](#verification-86)] regardless of the package version or unrelated definition bytes. |
| Both definitions are readable and neither declares a section | Use declared-result facts without adding a host settlement contract [[verification-6](#verification-6)]. |
| Either definition is unavailable, exactly one declares a section, a section is duplicate or malformed, or the identifiers differ or are unsupported | Fail with an unsupported controller contract environment finding under [[verification-73](#verification-73)]. Identify both definitions, their identifiers or declaration problems, and the need for a compatible pair and checker. |
| Later checks of the artifact | Record the resolved identifier or explicit unmarked result in `.slc-verify/<FSM filename>.controller-contract.json` with the SHA-256 of the exact FSM bytes, and capture that selection in newly emitted suites. A relocated suite uses its captured selection without reading the originating installation. Independent checks use evidence binding the selection to the artifact, rejecting incomplete, unsupported or conflicting contract evidence as an environment failure [[verification-73](#verification-73)]. Only a standalone check with neither a target nor contract-specific provenance uses the selection captured from the checker’s own locked definition pair [[self-hosting-11](self-hosting.md#self-hosting-11)]. |

#### verification-86

Where the selected definitions declare `sublang.playbook.controller-completion.v1` [[verification-88](#verification-88)] and the FSM has a recognized current decision invocation [[verification-20](#verification-20)], when checking its ordered completion arms, SLC shall use these exact host completion facts ([DR-069](../decisions/069-controller-completion-coverage.md)):

| Case | Contract facts |
| --- | --- |
| Decision completion | The selection discriminator is `guard`; no second `action` field accompanies it. The output carries the selection fields required by the output clause [[verification-6](#verification-6)] and host-owned `settlement` with exactly `status`, `facts` and `unresolvedEffects`. For `respond`, the local contract uses settlement status `ok`; for `resume`, `start`, `switch`, `dismiss`, `deliver`, `runtime`, and declared `recover`, it uses `ok`, `rejected` and `failed`. Empty `facts` and `unresolvedEffects` lists are valid in each case. |
| Attachment selection | For an uninjected `start`, `switch` or `deliver`, a clause-declared `attachmentIds` contains a list of identifiers of the form `sha256:` and 64 lowercase hexadecimal digits; a singleton list is valid. Otherwise omission of `attachmentIds` is valid, including when optional guidance names it before the required-field marker. |
| Other local results | Use their own declared results. For a reporting invocation declaring payload-free `done`, the valid output is exactly `{ guard: "done" }`. |
| Host-selected entry and return to hub | Draw no conclusion about injection or return to the session hub from the decision's local completion facts. Those are separate workflow assertions. |

#### verification-12

When a full reserved-pipeline run for the reserved `slc` or `playbook` identities [[self-hosting-2](self-hosting.md#self-hosting-2)], [[self-hosting-6](self-hosting.md#self-hosting-6)] emits compilation-correctness tests at canonical artifact locations [[pipeline-7](pipeline.md#pipeline-7)], [[pipeline-8](pipeline.md#pipeline-8)], the slc command shall apply the applicable support outcome ([DR-009](../decisions/009-slc-playbook-pipeline-compilation.md), [DR-011](../decisions/011-playbook-1-0-captain-contract-adoption.md)):

| Artifact generation | Support outcome |
| --- | --- |
| Current emitted bundle | First copy its built `verify`, `verify-coverage`, `verify-literal-child`, `controller-contract-value`, and `hash` JavaScript modules plus matching declarations into the artifact-local `.slc-verify/` directory, list every support file among the outputs, and make all four generated tests import `./.slc-verify/verify.js`; retain `xstate` as the copied checker's destination-resolved bare dependency already required by the FSM, and require no `@sublang/slc` installation in the destination project. |
| Immutable Playbook 0.9 bundle predating the atomic Playbook 1.0 reviewed-asset refresh | Continue accepting the layout without the new support directory during pin validation [[pinning-2](pinning.md#pinning-2)]. |

### Runtime equivalence

#### verification-10

When comparing produced and reference compiled outputs, the slc equivalence harness shall derive and compare each exact runtime contract profile through all applicable cases ([DR-009](../decisions/009-slc-playbook-pipeline-compilation.md), [DR-010](../decisions/010-playbook-runtime-contract-evolution.md), [DR-011](../decisions/011-playbook-1-0-captain-contract-adoption.md), [DR-024](../decisions/024-playbook-10-schema-3-adoption.md), [DR-028](../decisions/028-contract-based-adoption-without-recompilation.md)):

| Profile case | Required derivation and comparison |
| --- | --- |
| `legacy`, `session-v1`, and `composed-v2` | Construct fresh runtimes, require the exact callable surface, initialize and drive one inert non-empty turn with exactly four ports for the first two profiles or exactly six ports including `callCaptain` and `callPlaybook` for `composed-v2`, require a void result from the first two and a profile-exact structured result plus callable `resumePlaybookCall` from `composed-v2`, and dispose every initialized probe. |
| `current` declaration | Require current selection to fail closed rather than fall through to a `composed-v2` probe under [[verification-21](#verification-21)]; require current link-target evidence under that verification-only decision — exact recorded current provenance or an installed engine declaring `RUNTIME_ABI` `1` with artifact schema `3`, whatever its release — and an own-data current registry carrying exactly `id`, `command`, `intent`, `artifactSchema`, `runtimeProfile`, `requiredRoleIds`, `concurrentRoleSets`, `validateOptions`, and `createRuntime`, plus only the host-supported optional `summaryPolicy` and `repositoryEntry`, with the same non-empty `id` and `command`; when present, require `repositoryEntry` to be a plain own-data map from trimmed nonblank state keys to `new-work` or `existing-work` with only enumerable string keys, leaving preparation to the session host; when present, require `summaryPolicy` to have exact own-data members `stateCountLabels`, `copyPasteGuardNames`, and `savedCountsLine`, with a plain string-valued label map, an exact string array, and a callable formatter without comparing formatter prose; for `{ kind: 'shared-factory', compat }`, require `compat` to be the same frozen object held by the factory's enumerable, non-writable, non-configurable own `compat` data property and to contain exactly `{ artifactSchema: 3, runtimeAbi: 1 }`; for `{ kind: 'bespoke', artifactSchema: 3 }`, require exactly those fields and no runtime-ABI or factory-compatibility claim; and reject an absent, extra, accessor-backed, mutable, mismatched, or cross-kind declaration without using either declaration to map another provenance. |
| `current` Captain-hosted registry construction | Load the entry a produced bundle's build manifest names or, where it has no manifest, the only `.mjs` entry in the bundle's directory or its parent, or the only historical `.ts` one where neither holds an `.mjs` entry; before loading a shared registry, interpose a comparison-owned recording factory, beside the linked module's own `validateOptions` where it exports one, at its linked-module import so the candidate receives no writable observation channel; pass one comparison-supplied deterministic option slice through each registry's `validateOptions`, require both validators to accept it and return deeply equal plain JSON, and pass each exact validated value with a live `hostCapabilities` object as separate `createRuntime` arguments — using an absent slice and exact empty result only for entries whose configured-option schema is empty — while requiring the private observations to show that the entry calls its linked factory exactly once with the plain own-data `{ configuredOptions, hostCapabilities }` argument carrying those same two identities and directly returns that call's runtime; make the capability and each nested record plain and accessor-free with exactly enumerable own data; give authority exactly `playbookId`, `artifactSchema`, `cwd`, `sessionId`, `leaseOwnerToken`, `canonicalWorktree`, `requiredRoleIds`, and `concurrentRoleSets` matching the registry and an isolated temporary Git worktree; give repository exactly matching `identity` plus callable recording `observe`, `acquire`, `runExclusive`, `runCohort`, and `runDeferred`; and give the effect ledger exactly a synchronous `snapshot` returning detached `{ schemaVersion: 1, revision: 0, boundaries: [], logicalOperations: [] }` plus recording `writeAhead`. |
| `current` runtime probe | Initialize a fresh runtime with one causal-root session and exactly six ports, require callable `handleBossInput`, `resumePlaybookCall`, and `dispose`, and dispose it; for a roleless fixture, additionally drive one inert non-empty turn and fail if it invokes a player, repository operation, or ledger write; for a role-bearing fixture, perform no Boss turn in this profile probe and instead verify canonical local-role behavior through conformance, prompt-contract, and transition coverage [[verification-1](#verification-1)], [[verification-5](#verification-5)], [[verification-6](#verification-6)], so the profile probe neither simulates nor rejects a real current host's governed effects. |
| `current` result and optional surface | Require every driven result to be plain accessor-free data and exactly one of `{ outcome: 'quiescent' | 'no-action', state }`, `{ outcome: 'unresolved-effect', state }`, `{ outcome: 'failed' | 'aborted', state, error? }`, `{ outcome: 'terminal', state, stateDescription?, output? }` with string `stateDescription` only there, or `{ outcome: 'suspended', state, pendingCall }`; require `exportSnapshot` and `restore` to be callable together or absent together, callable `adopt` when present, a plain exact retained-generation record with string-array `unfinishedFinalStateIds` when present, callable `describe` and `apply` together or neither, and `unresolvedEffectEnvelopes()` when present to return only exact `{ kind: 'boundary', boundaryId }` or `{ kind: 'logical-operation', operationId }` string records; and use none of those optional members to select a profile. |
| Profile mismatch or semantic drift | Reject no match, multiple matches, a missing or non-callable required member, unsupported marker, marker/boundary conflict, or unequal produced and reference profiles, while allowing an immutable `runtimeContractProfile` export to resolve a deliberately multi-shape older runtime whose declared boundary passes; recursively recognize scalar or `playbook.parked` Boss-reply surfaces; key literal nested-call content by target playbook id and dynamic nested-call content by its context metadata; distinguish direct-Captain, delegated-role, historical delegated-player, and playbook actor bindings; treat an omitted and an empty `Roles:` declaration as the same declaration in a `current` compilation only; compare each script item's complete command verbatim, blank lines and every escape but a `<placeholder>`'s included, in item order and apart from the role declaration; and compare verbatim prompt or child-input lines and structured-machine conformance, applying the local transition check [[verification-6](#verification-6)] to each FSM without requiring byte, item-partition, or state-name identity. |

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
| Stated command | A Source blockquote whose directly preceding paragraph, or list item, carries the command marker, a backticked `$` in ASCII or full-width parentheses, its lines with a Markdown backslash escape resolved only around a `<token>`; the token that paragraph or item names, if any, is the output the command keeps. |
| Authored fragment | A Source fenced `markdown` block's lines, or the lines of a Source blockquote other than a stated command, each with a Markdown backslash escape of `<` or `>` resolved to that character [[1]]. |
| Quoted relay fragment | An authored blockquote fragment whose introducing prose — the nearest preceding non-blank lines before any heading or fence — carries the relay marker, a backticked `>` in ASCII or full-width parentheses (`` (`>`) `` or `` （`>`） ``), whatever words and language surround it ([DR-057](../decisions/057-language-neutral-relay-marker.md)); its lines keep their literal `>` markers, and each `<token>` in them names a relayed field. |
| Relayed field name | A relay placeholder's canonical name: its kebab segments joined camel-case, with the lone `#` token naming the IR number. |
| Item prompt | A GEARS item's contiguous blockquote lines, escapes resolved, beginning at its first blockquote; in a script item, the whole command conformance requires the machine to run [[verification-15](#verification-15)]. |
| Result field | A backticked whitespace-free `` `<name>` `` or `` `<name>: <ownership>` `` entry listed after `Output shall include` in one of the item's ``- `<guardName>`: <description>`` result bullets, its name read as authored, and owned verbatim exactly when its ownership reads `verbatim final text`, and a kept output exactly when it reads `standard output`. |
| Milestone | In the Source, a marker `` `complete milestone: <key>` `` or `` `partial milestone: <key>` `` in ASCII or full-width parentheses, then its quoted meaning, then the tokens that identify what was delivered, up to the next marker or the end of its paragraph or list item; in GEARS, an item whose statement is Playbook's fixed milestone sentence [[2]]. |
| Milestone relay | In the Source, the marker `` `relay milestones` `` in the same parentheses; in GEARS, an item whose statement is Playbook's fixed relay sentence [[2]]. |
| Relay block | A blank-bounded run of `>`-leading lines in an item prompt; the prompt's trailing relay blocks are those after its last non-blank line outside every relay block. |
| Prompt unit | A quoted relay fragment as one relay unit; in an instruction or plain-blockquote fragment, each blank-separated paragraph of only `>`-leading lines a relay unit, and the lines between relay units, without their bounding blank lines, one instruction unit keeping its interior blank lines — each keeping its Source position. |

| Rule | Reported violation |
| --- | --- |
| The Source breaks no rule of form [[verification-93](#verification-93)]. | Each finding of that check. |
| Every stated command is the whole prompt of one script item of its own, whose results keep exactly the output the Source names, if any. | That command, named by its Source line, has no such item; or that item's field is kept though the Source does not name it, or is named and not kept. |
| Every script item carries a stated command and declares at most one output property, a kept output; no other item declares a kept output. | That item's departure. |
| Every milestone the Source marks is declared by at least one GEARS item of its own with the same key, completeness, meaning and ordered relayed field names, and GEARS declares no other. | That milestone was dropped or changed, or is not the Source's. |
| Every GEARS milestone cites a nested call, a declared guard of a delegated item, or the zero-exit guard of a script item, and is identified by distinct fields that no item owns verbatim; a delegated item's guard declares each of them, and an output the script item keeps is declared by its zero exit. | That item's departure. |
| GEARS relays the milestones of nested calls alone, of at least as many as the Source marks, and of none where it marks none. | The two counts, or the item cited that is no nested call. |
| Every authored fragment text is carried as many times as the Source authors it, each item carrying the texts of one layout the next rule accepts it in — its nonoverlapping occurrences when in Source order, or the fragments of one of its prefix-first tilings — and an item accepted in neither its nonoverlapping occurrences, the choices together covering every text, so one occurrence never stands for two authored fragments. | That fragment — the last authored occurrences of a text short of its count — named by its Source line, was dropped or changed; a plain-blockquote fragment some item carries with each line behind a literal `>` marker — blank lines as a lone `>` — is instead named as a relay whose introducing prose lacks the relay marker, with `` (`>`) `` as the marker to write ([DR-057](../decisions/057-language-neutral-relay-marker.md)). |
| Every prompt of an item other than a script item is in Source order — its complete nonoverlapping authored fragment occurrences have an order-preserving Source attribution, an occurrence contained in a larger fully matched fragment belonging to that larger fragment and identical source fragments being alternative attributions of one occurrence — or prefix-first: no relay block precedes a non-blank line outside every relay block, and whole fragments in Source order tile the prompt, their instruction units in the region before the trailing relay blocks and their relay units among the trailing blocks or, where the raw layout kept a relay beside instruction text, in place; each unit occurrence used once; blank lines and bare quoted placeholder lines free among the trailing blocks; before each unit exactly the one blank line the pass leaves where a moved relay unit stood, exactly the authored blank lines after a unit of the same fragment that kept its place, or the boundary the Source composed before a fragment; and every alternative tiling kept as the fragment texts it carries ([DR-052](../decisions/052-prefixed-prompt-acceptance.md)). | That item's authored prompt fragments are out of Source order; or that item's prompt admits more tilings than the checker verifies. |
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

### Source form

#### verification-93

When the slc command checks the form of a `text` Source's stated commands and delivery milestones, it shall report each of these faults with its Source line, as a pure function of the Source text ([DR-077](../decisions/077-playbook-schema-4-adoption.md)):

| Part of the Source | Fault |
| --- | --- |
| Paragraph carrying the command marker, a backticked `$` in ASCII or full-width parentheses | No blockquote with its `>` at the line start follows it; a second one follows the first with only blank lines between; a line without `>` directly follows the blockquote; it also carries the quoted-relay marker, a backticked `>` in such parentheses; or it names more than one `<token>`. |
| Blockquote that paragraph introduces | It has no nonblank line, or a `<token>` stands outside the lines that open it, each exactly `name='<token>'`. |
| Milestone marker: code in such parentheses that opens with `milestone` or `milestones`, by itself or after one other word | It is none of `complete milestone: <key>`, `partial milestone: <key>` and `relay milestones`, a key matching `[a-z][a-z0-9-]*`; a `complete` or `partial` marker is not followed by a quoted meaning that holds no `"` and then one or more distinct `<token>` before the next marker or the end of its paragraph; or its paragraph also carries the command marker. |
| Fenced `markdown` block | It is not closed. |

- A marker inside a heading, a blockquote or a code fence is ordinary text.
- A list item opens a paragraph of its own.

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

When checking GEARS↔FSM conformance, the slc command shall recognize as the script kind every GEARS item with the literal `Captain shall run:` clause, a blockquoted command, which is every blockquote line of the item, and exactly two exit-status `Results:` guards, and pair each script item with exactly one `script` actor state citing it [[verification-66](#verification-66)] whose input is what the item states, reporting drift, an agent-actor realization of a script item, and a script state realizing a non-script item as findings ([DR-077](../decisions/077-playbook-schema-4-adoption.md)):

| Input | Required value |
| --- | --- |
| `command` | The blockquote verbatim, a Markdown backslash escape resolved only around a `<placeholder>`, with every placeholder still in it. |
| `values` | A plain object whose keys are exactly the names of the command's placeholders, without their angle brackets, and whose values are strings, or `undefined` where the run has retained none; empty for a command without one. |
| `result` | The item's two guards in declared order, with no `needsBossReply`. |
| `keepStdout` | `true` exactly where a result of the item declares an output property annotated `<standard output>`, otherwise absent. |

#### verification-16

When checking a script invocation's result arms [[verification-6](#verification-6)], SLC shall treat its entire deliverable `onDone` output domain as the exact completion whose `guard` equals the first declared result precisely when its integer `exitStatus` is zero and equals the second declared result precisely when `exitStatus` is nonzero, and which carries a string `stdout` under either result exactly where the invocation's `keepStdout` is `true` [[verification-15](#verification-15)], taking all nonzero statuses into account for direct strict literal tests without inventing additional fields or trying representative statuses or outputs ([DR-071](../decisions/071-fsm-coverage-scope.md), [DR-077](../decisions/077-playbook-schema-4-adoption.md)).

### Delivery milestones

#### verification-95

When checking GEARS↔FSM conformance, the slc command shall require the machine to annotate exactly the milestones and milestone relays the `gears` package declares [[2]], reporting each one the machine omits and each one it invents ([DR-077](../decisions/077-playbook-schema-4-adoption.md)):

| Declaration | Annotation |
| --- | --- |
| Milestone on a guard of a delegated or script item | A `playbook.deliveryMilestone` action with the same key, completeness, meaning and ordered identifier names, on an `invoke.onDone` arm of the state that realizes the item [[verification-1](#verification-1)], beside a `playbook.acceptedOutcome` naming that guard or, for a script, on any arm. |
| Milestone on a nested call | The same action on an arm of the state that realizes the call; the condition of its declaration is prose and is not compared. |
| Relay of a nested call | `meta.playbook.delivery.relay` equal to `true` on the state that realizes the call. |

### Emitted-module load integrity

#### verification-18

When the slc command emits a `.ts`, `.js`, or `.mjs` module as a linked target after full or direct linking [[pipeline-15](pipeline.md#pipeline-15)], [[pipeline-18](pipeline.md#pipeline-18)] and generic post-link settlement [[pipeline-40](pipeline.md#pipeline-40)], or as a `playbook` entry module [[self-hosting-15](self-hosting.md#self-hosting-15)], it shall verify that every relative import specifier in the emitted module resolves exactly from the module's own location and shall fail the run with a diagnostic naming the module and each unresolvable specifier ([DR-023](../decisions/023-host-settled-link-object-imports.md)); a compile whose output cannot load is a failed compile, not a success with a latent runtime error, as exposed by the [[release-17](release.md#release-17)] acceptance gate when an interpreted link emitted `./<basename>.fsm.js` beside a `.ts`-only bundle.

### Child-call tags

#### verification-45

When checking an FSM's child-call suspension contract, the verifier shall report each nested-playbook invocation whose state, an ancestor state, or the machine root carries `playbook.busy`, identifying the invocation and the offending tag locations while excluding sibling states from inheritance and accepting either string or array tag declarations ([DR-047](../decisions/047-child-call-quiescence.md)).

### GEARS actor clauses

#### verification-47

When checking a GEARS actor contract, the verifier shall scan item-scoped unquoted clause lines for the exact near-miss family `Captain shall (first|then|next|finally) call playbook` with word boundaries, report each finding with the item id and canonical `Captain shall call playbook ...:` repair, and ignore blockquotes, `Results:` descriptions, canonical nested-playbook clauses, and other Captain actor clauses ([DR-048](../decisions/048-canonical-actor-diagnostic.md)).

### Verification lifetime

#### verification-49

When an asynchronous verification check executes, the checker shall observe caller cancellation before local work and yield to observe it during work, honor an explicit caller deadline where supported, and release owned resources on every exit, preserving cancellation or checker failure as distinct outcomes [[verification-73](#verification-73)] without claiming preemption of synchronous artifact code.

### Legacy coverage settings

#### verification-62

When a public checker, timeout estimator, test emitter or compiler verification boundary accepts legacy coverage budget parameters, SLC shall preserve their validation without giving valid values any effect on check scope, result, time allowance, or emitted verification:

| Parameter | Accepted values |
| --- | --- |
| `coverage.maxInvocations` | Optional positive safe integer at most 64. |
| `coverage.maxAttempts` | Optional positive safe integer at most 1024. |
| `coverage.maxDurationMs` | Optional positive safe integer at most 1,800,000. |
| `coverage` | Object containing only those optional keys; reject other keys and invalid values before artifact access without coercion or clamping. |

#### verification-72

When checking an artifact revision's loadability, exports, conformance, linked composition or entry lifecycle, SLC shall execute the check in a fresh process or isolated loader context with fresh transitive module state, perform function-valued checks inside that context, and return only authenticated, schema-validated complete JSON diagnostics over a checker-owned private reporting capability unavailable to the artifact, ignoring unrelated artifact IPC instead of treating a missing findings array as success, and requiring the current file digests and module format to match the selected build rather than using an import query string as CommonJS cache invalidation.

#### verification-73

When a compiler-owned check returns findings or fails to finish, SLC shall report the cause of each finding or failure independently in structured diagnostics and apply its own acceptance and repair consequence:

| Cause | Diagnostic and consequence |
| --- | --- |
| Missing or incompatible checker, SDK, runtime, declaration, or module environment | Environment failure naming the actual dependency or path and remedy. |
| Established invalid artifact type, export, structural or local transition contract, relay, or source preservation in a mandatory check | Artifact defect with phase, location and concrete finding, eligible for bounded same-Coder correction where applicable [[phase-execution-56](phase-execution.md#phase-execution-56)]. |
| Unproved local coverage [[verification-6](#verification-6)] or child-input composition [[verification-39](#verification-39)] | Identify the state or item, the unresolved obligation and the missing evidence as machine-readable information, including when an analysis limit is reached or mandatory findings appear beside it. Retain it without refusal, Coder correction, a change in Reviewer scheduling, or a change to acceptance history at the producer, post-acceptance recheck, supplied-input preflight, retained completion, standalone check, CI or emitted suite. |
| Missing evidence for an independently required check | Unverified, naming the missing evidence and requirement. Apply that check's mandatory acceptance rule. |
| Caller cancellation or checker infrastructure crash | Canceled or checker-failed result, with cleanup and no accepted artifact. |

#### verification-75

When preparing a performing call or accepting its output, SLC shall make the compiler-owned check operation, selected environment and exact flags authoritative in the performing context and run the applicable gates itself before phase or entry acceptance, treating Agent-selected project/global `tsc` commands and self-reported success as advisory rather than proof, with an Agent `BLOCKED` report retained honestly instead of silently relabeled as acceptance [[phase-execution-56](phase-execution.md#phase-execution-56)].

### verification-79

Where a new or changed registry entry has passed typing and import checks, when SLC decides whether compilation or retained-bundle completion succeeds, it shall require a compiler-owned initialization probe for that exact entry and target environment before acceptance:

- probe the unpublished candidate through its explicit planned environment rather than requiring its not-yet-published accepted manifest, load the actual emitted entry in a fresh checking context, validate a Source-permitted option record, construct its runtime, initialize a fixture session with the exact ports of its generation, whose `cwd` for a current entry is that entry's directory, and dispose it;
- use the empty option slice where valid, otherwise a concrete Source-permitted fixture, never invent domain defaults or remove genuine required options to make the check pass;
- use inert ports, send no business Boss turn, dispatch no real Agent or nested workflow, and perform no business repository or external-service mutation;
- report a concrete constructor, initializer or disposal failure as an artifact finding, and unavailable required fixture data or unsupported safe initialization as unverified rather than silently omitting the probe or declaring Source invalid;
- retain the current entry/runtime identity, options provenance, ordered lifecycle observations and final result, allowing a previous pass only while those checked identities remain unchanged ([DR-068](../decisions/068-standalone-compilation-environment.md)).

### verification-81

Where Source requires terminal returns, when SLC accepts text2gears output, it shall require a Source-aware return-contract check before any GEARS consumer:

- correlate each Source-required returned value and its condition with a GEARS workflow-output obligation and, where it consumes an acting result, a declared producer field with the correct value ownership;
- check actual Source and GEARS bytes, preserve source spans and item references in findings, and mechanically validate the resulting field declarations and bindings rather than accepting a Coder's success statement alone;
- return the concrete omission to the producer through bounded correction, or stop at that producer boundary with an artifact finding; ambiguity or an unsupported semantic determination remains clarification or unverified evidence, never a claim of complete mechanical understanding of arbitrary natural language;
- record the check operation and whether evidence came from deterministic parsing or Source-aware judgment, retaining the existing bounded correction policy [[phase-execution-56](phase-execution.md#phase-execution-56)].

### verification-83

Where a planned invocation will execute an Agent-backed phase, when SLC prepares that invocation, it shall preflight the compiler-owned TypeScript/Node checking tools, selected runtime environment, and actual Coder and configured Reviewer SDK/native-runtime readiness through the compiler's own Cligent before the first phase call ([DR-072](../decisions/072-cligent-host-dependencies.md)):

- Check each configured role once per client at the first transport call, independently of Reviewer construction [[phase-execution-56](phase-execution.md#phase-execution-56)]. Use Cligent's structured readiness verdicts for built-in adapters, including during measured runs, admitting a usable `untested` runtime above the tested version.
- Report missing, damaged, unsupported or incompatible selected dependencies as environment failures with the actual identity and remedy, without asking the Coder to change workflow semantics. Use Cligent's installation-specific repair guidance for SDK and native runtime failures.
- Check provider access separately with an authoritative credential check where available without starting a business task. Classify an authentication or access rejection established during preflight or later as an environment failure and never as a generated-code defect.
- Require neither an unselected optional adapter nor an Agent credential for completion-only or unchanged-reuse work that invokes no Agent, and never infer provider access from an SDK import.

### Independently supplied startup input

#### verification-85

When a verification caller supplies `machineInput` independently of the artifact, SLC shall apply the caller-input contract:

| Boundary | Required behavior |
| --- | --- |
| Public verification APIs | Snapshot a plain JSON startup record before artifact access and give each independent probe that needs startup options its own copy. Cap at 32 levels, 4,096 visits and 1 MiB of string/key bytes, rejecting Proxies, accessors, cycles, custom prototypes, sparse arrays or named array properties and overrides of compiler-owned catalog, identity or private-runtime fields. Local coverage does not use startup options to discover paths [[verification-6](#verification-6)]. |
| Startup authority | Use only caller-supplied or otherwise independently Source-permitted startup options for checks that require them, including entry initialization [[verification-79](#verification-79)]. An artifact's exported `coverageWitnesses` cannot authorize startup values or add an obligation to local coverage [[verification-6](#verification-6)]. |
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
| The conformance, introspection, prompt-contract, and local FSM coverage checks run over the unchanged reference `gears`, `fsm`, and linked composers. | Accept the reference under GEARS↔FSM conformance [[verification-1](#verification-1)], Boss-reply result conformance [[verification-3](#verification-3)], pinned introspection [[verification-4](#verification-4)], prompt contracts [[verification-5](#verification-5)] and local coverage [[verification-6](#verification-6)], preserving any unproved obligations as information [[verification-73](#verification-73)]. |
| Reference drift is injected. | Report the corresponding drift: an inserted, deleted, split, or reordered prompt-body or quoted-context segment, a mutated Captain or player prompt, a concrete-player leak into current prompt identity, or an undeclared-role identity lookup [[verification-5](#verification-5)]; a direct Captain changed to a player or a delegated role/player changed to Captain, an invented or mis-bound canonical role, `invoke.input.player` substituted for current `role`, mismatched role metadata or concurrent-role sets, a dropped or mis-bound child playbook, mismatched `playbookIdContext` or `textContext` metadata, dynamic target or text wiring that does not return the named context sentinel, or a missing or mismatched explicit/public state id [[verification-1](#verification-1)]; a missing ordinary `needsBossReply` result or one invented for a controller-machine [[verification-20](#verification-20)] acting state [[verification-3](#verification-3)]; a changed hierarchy, type, tag, join, local wait, or pinned topology [[verification-4](#verification-4)]; or a metadata-bearing recoverable failure without `playbook.parked`, a repeated parallel role, an invented controller wait, or a completion arm disabled by a constant-false guard or prevented from selection for every deliverable event by earlier arms [[verification-6](#verification-6)]. |

### Emission acceptance

#### verification-8

Where a reserved pipeline's faked agents produce a conformant `gears` and `fsm` pair, when emitted-verification acceptance runs, the slc command shall produce the outcome for each applicable case:

| Case | Required outcome |
| --- | --- |
| A full run succeeds with the pair at its canonical locations. | Emit artifact-local checker support [[verification-12](#verification-12)] plus the conformance [[verification-2](#verification-2)], introspection [[verification-4](#verification-4)], prompt-contract [[verification-5](#verification-5)], and `<basename>.fsm.coverage.test.ts` [[verification-90](#verification-90)] beside the artifacts and list them among the outputs. |
| Root and nested initial transitions use string or object form. | Pin the same target for equivalent forms and detect changed root or nested targets, agreeing with real XState entry [[verification-4](#verification-4)]. |
| Generated tests address sibling TypeScript artifacts or read the FSM source. | Import sibling TypeScript artifacts through NodeNext `.js` specifiers and use the physical `.fsm.ts` filename for any source-text read [[verification-2](#verification-2)]. |
| A linked TypeScript module imports its sibling FSM through the NodeNext-required `.js` specifier and exposes `composeCaptainPrompt`. | Run that composer check through an ephemeral TypeScript edge without changing the linked source and emit the direct-Captain composition checks [[verification-5](#verification-5)]. |
| A full-link run's concrete reviewed Playbook target selects a different schema from the compiled FSM phase's pin, its target is a release whose installed engine declares `RUNTIME_ABI` `1` with artifact schema `4`, or a bare run retains a sibling linked factory. | Reconcile the concrete target when present — through its recorded provenance or its engine's declaration — the produced FSM, and the linked factory once, and bake the same schema decision and findings into the generated conformance and prompt tests, never the compiler phase's provenance [[verification-21](#verification-21)]. |
| A direct-Captain linked fixture has no pin, no generation-specific actor binding, and a callable compat-less factory. | Bake schema 1 and pass its historical continuation probe; with no linked factory either, report the missing schema [[verification-21](#verification-21)]. |
| Reviewed provenance, actor-generation structure, and linked-factory compatibility conflict, are malformed, or include a present unsupported provenance. | Report the schema decision finding and do not apply the compat-less fallback [[verification-21](#verification-21)]. |
| Standalone artifact review finds a pin record whose currency verdict is not current. | Exclude that record's provenance from the schema decision and review from the artifact's own valid signals without treating the non-current record as schema evidence [[verification-21](#verification-21)]. |
| The generated tests run from a temporary destination with `vitest` and the FSM's `xstate` dependency but no SLC package or sibling checkout. | Resolve the relative checker [[verification-12](#verification-12)], pass the conformance [[verification-2](#verification-2)], introspection [[verification-4](#verification-4)], and prompt-contract [[verification-5](#verification-5)] tests, and run the local coverage suite with an unproved obligation visible without failing the test and with a demonstrated defect failing it [[verification-90](#verification-90)]. |
| The produced `fsm` cannot be imported for derivation. | Still emit the checker support [[verification-12](#verification-12)] and conformance test [[verification-2](#verification-2)], report a diagnostic for each degraded introspection [[verification-4](#verification-4)], prompt-contract [[verification-5](#verification-5)], and coverage [[verification-90](#verification-90)] test that cannot be derived. Leave the previously established run outcome unchanged at this best-effort derivation step. A required artifact import or check still fails under [[verification-73](#verification-73)]. |

### Equivalence acceptance

#### verification-9

Where `slc playbook` output for the reference workflow may exist, when the equivalence harness compares it to the manual reference package, the harness shall produce the applicable outcome:

| Case | Required outcome |
| --- | --- |
| Produced output exists and is equivalent to the reference. | Accept the compilations: they have the same distinct direct-Captain, delegated-role or historical delegated-player, and playbook actor bindings; the same current canonical `role` metadata and concurrent-role sets or historical `player` bindings; the same controller or non-controller classification [[verification-20](#verification-20)]; the same literal target playbook ids and dynamic target/input context metadata; the same verbatim per-actor prompt or child-input line sets; the same complete script commands in the same order; each flat, structured, or controller `fsm` is conformant to its own `gears` with its applicable Boss surfaces declared and no demonstrated local coverage defect [[verification-1](#verification-1)], [[verification-3](#verification-3)], [[verification-6](#verification-6)]; and each linked module plus applicable registry declaration honors the same exactly probed `legacy`, `session-v1`, six-port `composed-v2`, shared-factory `current`, or bespoke `current` runtime contract profile [[verification-10](#verification-10)], without requiring byte-identity, item-partition identity, or state-name identity. |
| The profiles or current implementation declarations differ, no exact boundary matches, multiple unmarked older boundaries match, a marker conflicts with the driven or callable boundary, or a required member or composed port is missing or non-callable. | Report the incompatibility [[verification-10](#verification-10)]. |
| No produced output exists. | Skip with a notice instead of failing. |

#### verification-11

Where synthetic artifacts contain distinct direct-Captain and delegated-role leaves with canonical current role metadata, a machine whose initial context types a relayed field as an array beside one whose context cannot resolve, optionless and nonempty-configured-option current registry fixtures, a separate immutable schema-1 delegated-player fixture, a structured prompt value rendered as deterministic JSON, a state-keyed branch continuation mapper, nested parallel regions with exact concurrent-role sets whose public parent alone is root-jumpable, public metadata ids distinct from config keys while matching explicit state ids, branch-local Boss waits, a guarded parallel join, a literal nested-playbook actor, a dynamic nested-playbook actor with named target and text context, valid legacy and recovery-capable controller decision fixtures with no Boss-reply wait, one-key missing and extra near-miss fixtures for both domains, a current fixture whose root final states declare their terminal kinds beside one retained without any, when the conformance, introspection, prompt, coverage, and runtime-profile checks run, the checks shall recognize the JSON-rendered prompt sentinel, preserve quoted-context text, resolve player-facing identity only through a declared canonical local role's lookup — accepting one role's prompt that names another declared role's identity and rejecting an undeclared role —, compose an ordinary turn from an array-typed field's initial shape while degrading to context sentinels with a diagnostic where no initial context resolves, retain that diagnostic without refusal when the same composition checks run through public retained-bundle completion while still refusing actual composer drift before derived writes, and verify scalar and state-keyed Boss question/reply continuation wiring [[verification-5](#verification-5)]; traverse every stable nested leaf without a missing-state false finding, accept the historical fixture's `invoke.input.player` without relabelling, and reject actor-kind swaps, `player` substituted for current `role`, canonical-role or concurrent-set drift, dynamic metadata or sentinel-wiring drift, and a root final state left without a terminal kind or given one that is neither `success` nor `failure` while the retained fixture that declares none stays exempt [[verification-1](#verification-1)]; require ordinary acting states but no Captain- or player-invoking controller-machine state to carry `needsBossReply` [[verification-3](#verification-3)]; classify the valid legacy and recovery-capable controller decision fixtures, not either near miss, as a controller [[verification-20](#verification-20)]; report each controller near miss by its missing or extra action and exact complete expected domain without selecting the controller contract or reporting ordinary wait and interrupt requirements [[verification-22](#verification-22)]; retain the existing flat representation for a flat control fixture [[verification-4](#verification-4)]; report only local coverage findings for a required join, controller structure, or an ordered arm with decidable contract facts [[verification-6](#verification-6)]; and distinguish unmarked strict `legacy` and `session-v1` boundaries, recognize matching `legacy`, `session-v1`, resumable six-port `composed-v2`, shared-factory `current`, and bespoke `current` pairs using exact validated empty or nonempty configured options and exact plain live Captain-host capabilities, drive the roleless v3 fixtures without repository or ledger mutation while only initializing and disposing role-bearing profile fixtures, accept a `current` pair differing only by an omitted versus an empty `Roles:` declaration while reporting that difference against an older profile, report script commands differing only by an interior blank line, whitespace, an escape, or their order, load a currently emitted entry through its linked module's exported validator or its option fallback and a `.ts` entry only where no `.mjs` one exists, each from the bundle's parent or its own directory, prefer the entry its build manifest names, refuse two equally eligible entries, accept a registry entry map with either repository mode and reject malformed keys, modes or descriptors, mismatched option validation, missing or mismatched shared compatibility, an ABI claim on bespoke output, non-plain or malformed capability records, every mixed pair and inconsistent marker, unpaired snapshot/restore or describe/apply members, non-callable adoption, malformed retained-generation metadata, and invalid unresolved-effect envelopes, key literal nested content by target playbook id, and key dynamic nested content by its context metadata [[verification-10](#verification-10)].

### Result-metadata acceptance

#### verification-52

When the integration suite sends result descriptions containing parenthetical guidance through the real compiler, it shall verify producer repair before downstream execution and protected-source rejection before executor selection for nested backticked spans, while accepting plain guidance, parentheses inside a complete field annotation, subsequent top-level declarations, and backticked prose before the output clause, preserving the Source, guards, descriptions, and runtime extraction of accepted fields [[verification-51](#verification-51)] [[verification-29](#verification-29)].

#### verification-14

Where synthetic GEARS may contain a canonical `Results:` block after an acting blockquote, when its FSM state and the conformance check process that block, the check shall produce the applicable outcome:

| Case | Required outcome |
| --- | --- |
| The FSM state contains the same domain guards plus compiler-owned `needsBossReply`. | Preserve the acting prompt without metadata, parse the source guards in declaration order, and report no finding [[verification-13](#verification-13)]. |
| A current controller decision state contains exactly its authored Results and no compiler-owned `needsBossReply`. | Recognize the state through the shared controller discriminator [[verification-20](#verification-20)], preserve the acting prompt without metadata, parse the source guards in declaration order, and report no finding [[verification-13](#verification-13)]. |
| The block has a misplaced or malformed label; malformed, empty, duplicate, source-owned `needsBossReply`, missing, extra, reordered, or description-drifted result entries; or appears on a nested-playbook call. | Produce a specific finding [[verification-13](#verification-13)]. |
| The label is `Results` with a full-width colon, or an entry carries a non-identifier guard name or a full-width colon after its guard. | Report the label or entry as malformed, naming the canonical `Results:` label or ``- `<guardName>`: <description>`` entry form to write [[verification-13](#verification-13)]. |

### Compiled-execution fidelity acceptance

#### verification-24

Where synthetic definitions and GEARS exercise a preserved section beside unrelated items, a rewritten prompt line, a transcribed extra prompt line, reordered and missing results, a delegated-role item carrying the prompt, a malformed section, and a definition without the section, when the fidelity check runs, it shall accept only the preserving direct-Captain item, name each drift, report the malformed section, and report the sectionless definition not applicable [[verification-23](#verification-23)].

### Source-fidelity acceptance

#### verification-26

Where maintained and fixture Sources are paired with their GEARS packages, when the Source-fidelity check runs over each pair, it shall accept every unmutated maintained pair whose scripts its Source states, plain prose without authored fragments, English and Chinese mixtures of narrative-derived items and complete literal prompts, a wholly invented fragment-free item left to semantic review, authored raw-token lines, a relayed value the Source itself authored inside a command line in a Captain item, shared lines contained in larger matched fragments, repeated identical fragments with an order-preserving attribution, a prefix-first item whose relays — a separate quoted relay or a blank-separated quoted block inside a fenced instruction — now trail its instructions with no listing in LF and CRLF forms alike, any legacy `## Prefixed prompts` section ignored whatever it lists, and prefix-first items whose prompt another item's fragment also tiles, that repeat a paragraph or a relay block, that mirror each other, that carry one fragment text across seven items or across sixty-five with one rewritten, that keep bare relays authored through prose alone or adjacent, that join fragments with the boundary the Source authored including none, that keep a relay in place with its authored blank lines, that keep an instruction's interior blank lines, or that keep a Source boundary of more than one blank line, while naming a relay moved before an instruction with or without a legacy listing, a relay block kept before the last instruction while another trails, a foreign line added to an item carrying a complete literal, a dropped fragment, a relay dropped from or duplicated in a prefix-first prompt, a repeated relay block, a mirrored item's counterpart, one fragment of a two-fragment prompt, or one of seven identical items deleted, interior or kept-relay blank lines shortened or lengthened, genuinely reversed nonoverlapping fragments including later repeated occurrences, an unquoted relay with the two-layer GEARS example for an additional standalone token even in a fragment-free item, a non-identifier result property, or mixed result-field ownership [[verification-25](#verification-25)], and shall accept a Chinese Source whose relays are marked `` （`>`） `` inside Chinese prose while naming the same Source's relay with that marker removed as lacking `` (`>`) `` in one finding, with no foreign-line finding for its marked lines [[verification-25](#verification-25)].

### Source role-name acceptance

#### verification-55

Where fixture Sources declare roles, when the role-name check runs over each, it shall accept single-word English, all-capital, and backticked and bare Chinese role names and a Source without a `Roles:` label, report the two-word-role fixture's "Business Analyst" entry with its Source line, the rule, and `BusinessAnalyst` as the word to write, report a lowercase, a hyphenated, and a full-width-colon-labelled two-word entry each with its joined word, report a punctuated entry with the rule and no proposed word, and read no entry inside a four-backtick or four-tilde fence holding a three-character run, inside a fence whose closing run is followed by text, or inside a backtick fence a tilde run does not close, while reading the list that follows the fence [[verification-54](#verification-54)].

### Link-fidelity acceptance

#### verification-28

Where a linked module sits beside its FSM, when the link-fidelity check runs over each case, it shall report no finding for every installed maintained bundle whose composers honor the link contract or for a composer that names a declared peer role's identity, name the mismatch for a composer that resolves its player-facing identity from a role the artifact declares nowhere, name the import diagnostic for a module that cannot be imported, reject a private helper exposed with a Boolean second argument in place of the canonical identity lookup while accepting the actual runtime composer exposed in an isolated copy, and report no finding for an absent module, an unimportable FSM, or a module exposing no composer for an actor the machine invokes [[verification-27](#verification-27)].

#### verification-30

When fixture GEARS enters the real producer or consumer boundary, the integration suite shall verify that standalone result syntax reports the same item-prefixed findings as conformance for malformed, duplicate, empty, misplaced, compiler-owned, nested-call, and script metadata, accepts ordinary omitted Results and roleless work, and distinguishes malformed trailing result text from prose after a section boundary [[verification-29](#verification-29)].

### Source-form acceptance

#### verification-94

Where fixture Sources state commands and mark milestones, when the Source-form check runs over each, it shall accept both markers in ASCII and full-width parentheses and in English and Chinese prose, a command whose placeholders all stand in its opening assignment lines, and markers written inside a fence or a blockquote, and shall report each fault of the check once with its Source line [[verification-93](#verification-93)].

#### verification-97

Where fixture Sources with stated commands and milestones are paired with their GEARS packages, when the Source-fidelity check runs over each pair, it shall accept each unmutated pair, a kept output and a declaration stated for several outcomes among them, and shall name a command handed to an agent, changed, merged, split or dropped, a script item the Source does not state or that adds a blockquote to its command, a kept output that is missing, invented or on an agent's result, a milestone that is dropped, changed or invented, one on an outcome that cannot establish it, and a missing or misplaced relay [[verification-25](#verification-25)].

### Script acceptance

#### verification-17

When a GEARS package and FSM contain script behavior, the conformance and local coverage checks shall produce the applicable outcome:

| Case | Required outcome |
| --- | --- |
| The matching `script` actor declares success for status zero and a failure fallback or a partition that includes nonzero statuses other than one. | No script-conformance finding or local missing/impossible-arm finding, including when the script starts behind a validated opening result [[verification-15](#verification-15)] [[verification-16](#verification-16)] [[verification-6](#verification-6)]. |
| A script arm accepts only an impossible guard/status pair or requires an extra completion field, a declared result has no accepting arm, or earlier arms exhaust all deliverable script completions. | Report the corresponding local missing result or impossible arm even beside a context comparison in either operand order [[verification-16](#verification-16)] [[verification-6](#verification-6)]. |
| A script keeps its output and its zero-exit arm also requires `typeof output.stdout === 'string'`. | No local coverage finding or unproved obligation for its arms, while the same test on a script that keeps none leaves the zero-exit result without an accepting arm [[verification-16](#verification-16)] [[verification-6](#verification-6)]. |
| The command drifts, a guard is renamed or reordered, `needsBossReply` is added, `values` is missing or names other than the command's placeholders, `keepStdout` differs from the item's declaration, or a Captain or player realizes the item. | Refuse conformance independently of any unproved coverage obligation [[verification-15](#verification-15)] [[verification-73](#verification-73)]. |

### Milestone acceptance

#### verification-96

When a machine is checked against a GEARS package that declares milestones on a delegated outcome, a script's zero exit and a nested call and relays one call, the conformance check shall accept the exact annotations and report each one omitted, moved to another outcome, changed in any declared part, malformed or invented [[verification-95](#verification-95)].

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

### Continuation profile compatibility acceptance

#### verification-38

Where current installed composers and historical full-format composers process actual FSM continuation inputs, when the prompt-contract suite runs, the suite shall verify full question/reply/body preservation for fresh players and direct Captain, compact reply/body acceptance only for explicitly resumed current players, compatibility with older composers ignoring the resume argument, and rejection of missing or reordered blocks, compact fresh turns, changed bodies, and continuation framework text on ordinary turns [[verification-5](#verification-5)].

### Composed child-input acceptance

#### verification-40

Where real GEARS and XState fixtures bind literal child calls, when the integration suite runs conformance and its emitted test, it shall verify these relay verdicts [[verification-39](#verification-39)]:

| Fixture | Checker outcome |
| --- | --- |
| Fixed text and a closed return expression with repeated slots | Accept exact literal fragments, ordinary domain metavariables and single-pass insertion of values containing placeholder-looking text. Accept primitive scalar substitutions and consistent repetitions across string, scalar and joined-list operands. Refuse a wrong rendering even if another operand supplies those same bytes. Refuse changed slot-free text and a copied required raw relay token even when split across closed operands. A computed data property equal to a token spelling leaves its origin unproved. |
| Literal operand in a quoted slot beside a repeated mapped occurrence | Compare the actual bytes for LF, CRLF, empty and whitespace-only continuations. Accept the permitted blank-line prefixes and refuse a demonstrably missing quote prefix or changed repeated value. |
| Input-dependent branch, captured helper, or ambiguous mapping | Keep the relay informational, including when its initial-context branch would drop text or encode a string. Run through both the compiler and emitted suite and verify that a separate literal defect remains actionable [[verification-73](#verification-73)]. |
| Uncited calls with a shared literal target | Accept matching expanded templates in reversed declaration order and report unproved pairings separately from surplus or missing calls. |
| Dynamic child call | Preserve independent checks on the declared target and text context fields [[verification-1](#verification-1)]. |

#### verification-69

Where real GEARS and FSM fixtures render a string list in a literal child call, when the integration suite runs the compiler's child-input check and its emitted conformance suite, it shall verify the local list verdicts [[verification-39](#verification-39)]:

| Binding | Expected result |
| --- | --- |
| Closed direct return interpolates a local list containing two distinct strings, one itself containing a comma and space | Accept its exact comma-space join and, in a complete quoted slot, its canonical JSON rendering. Refuse a semicolon join on the same operands where its bytes differ from both permitted renderings. A one-element list yields no separator defect when the bytes coincide. |
| The maintained CODE-style composer takes the list from predecessor context | Accept the artifact with the mapping reported as unproved, whether the function would join or drop an element. Other demonstrated defects retain their own disposition [[verification-73](#verification-73)]. |

#### verification-70

Where real GEARS and FSM fixtures contain complete labelled child relay lines with literal or context-dependent bindings, when the integration suite runs the compiler's child-input check and its emitted conformance suite, it shall verify the local omission verdicts [[verification-39](#verification-39)]:

| Binding | Expected result |
| --- | --- |
| A closed return binds the repeated operand to an empty string | Accept keeping both empty labels or omitting both lines with their separators, including the final blank separator. Refuse a mixture of kept and omitted labels with that same known empty value. |
| The inline operand, between retained literal fragments, supplies a nonempty literal string | Accept its exact labelled repetitions and refuse an omitted populated line. |
| The omitted label has no independent operand binding or its value comes from a prior actor | Preserve the unproved mapping in the report without failing either check [[verification-73](#verification-73)]. |

### Literal prompt-relay acceptance

#### verification-42

Where real composers process FSM-derived string inputs, when the integration suite executes link checking, same-Coder repair, and emitted prompt tests, it shall accept installed literal and quoted composers with their supported full or compact continuation profiles, preserve typed structures, aliases and role lookup, and reject replacement expansion, recursive substitution, missing multiline quote markers, or static drift while retaining the original failed artifact bytes [[verification-41](#verification-41)].

### Local coverage acceptance

#### verification-44

When the integration suite runs local coverage on paired real XState fixtures through the compiler boundary, standalone check, and emitted suite as applicable, it shall verify these local distinctions [[verification-6](#verification-6)]:

| Positive control | Local negative control |
| --- | --- |
| Nested work reached through an eventless transition, a context-dependent opening or a valid workflow with neither root nor descendant preemption | A missing top-level final state, missing declared structural wait or a descendant-only `BOSS_INTERRUPT` handler fails with a finding naming the missing surface. The positive control produces no path-search finding. |
| An explicit discriminator arm with an unguarded fallback that accepts a second declared result, and a closed completion contract partitioned across strict ordered tests | Removing one result's accepting arm fails with a finding naming the result. A target-bearing arm after earlier arms that exhaust the deliverable domain fails with a finding naming the arm. |
| In separate delegated-player and non-controller direct-Captain fixtures, inline `onDone` guards route every declared result by strict equality on `event.output.guard`, followed by an unguarded fallback to `failed`. Accept each fixture and report that fallback as unproved information [[verification-73](#verification-73)]. | Insert an unconditional arm immediately before the same fallback in each fixture. Refuse each variant and identify the fallback to `failed` as the impossible arm [[verification-6](#verification-6)]. |
| A child `onDone` or `onError` predicate needs predecessor context, own descriptors, or an open raw-output value | A constant-false child arm fails. The unknown predicate is informational, and neither check uses synthetic output or predecessor state. |
| A parallel join may depend on sibling order or reached context | Removing the target-bearing join, removing every final state from a required region, or setting the join guard to constant false fails with a finding naming the region or join. Unknown sibling or context conditions remain informational. |
| A recognized controller with an open deliverable completion domain and a final defensive parked fallback, checked with inline discriminator guards and equivalent named helper guards | Neither variant yields an impossible-arm finding solely because the preceding guards cover the declared valid results. A passive assignment preserves defensive routing. A guarded error arm or activity on exit, on the arm, on an entered ancestor or at the leaf defeats it. An opaque action leaves it unproved. A demonstrated duplicate action route, a valid result known to select the defensive fallback, or a fallback preceded by an unconditional arm fails. |
| The same FSM with an absent, malformed or nonempty legacy `coverageWitnesses` export | The export has no effect on local findings, as do arbitrary unused source literals; the checker does not call unsupported guard functions. |

### Recorded PR checker acceptance

#### verification-89

When the integration suite checks the maintained PR artifact and the recorded seven- and eighteen-script PR artifacts through the public FSM checker, it shall verify these outcomes:

| Fixture | Required outcome |
| --- | --- |
| Any script of the three, recorded before its input carried `values` | Conformance reports that its `values` are missing [[verification-15](#verification-15)]. |
| Maintained PR at Playbook `1eeff49` with command drift | Conformance reports the five verbatim-command defects at `pr-2`, `pr-4`, `pr-5`, `pr-6` and `pr-7` even when coverage also reports unproved obligations [[verification-15](#verification-15)] [[verification-73](#verification-73)], and the three milestones its machine annotates and its package does not declare [[verification-95](#verification-95)]. |
| Recorded seven- and eighteen-script PRs with context-dependent opening guards and later repair-history relays | An opening guard whose acceptance depends on a PR number or policy outside the known local facts remains unproved, without a path-search finding [[verification-6](#verification-6)]. Where the repair-history renderer cannot be assessed from established facts, conformance reports the unresolved composition as information alongside any independently demonstrable defects [[verification-39](#verification-39)] [[verification-73](#verification-73)]. |

#### verification-53

Where real XState fixtures declare result output fields in one-line and multiline English and Chinese clauses, when local coverage checks ordered guards, the integration suite shall verify that explicitly declared fields are recognized, generic Captain field names in preceding or legacy prose add no facts, and a field omission supports an impossible-arm finding only under an established closed shape for all deliverable events [[verification-6](#verification-6)].

#### verification-87

When the integration suite checks the recorded reconciled Captain and related contract controls, it shall verify the following outcomes through the real definition-selection and portable coverage interfaces:

| Input | Required outcome |
| --- | --- |
| Recorded Captain GEARS and reconciled FSM with schema inferred or explicitly set to 3, and compatible installed or explicitly selected definition pairs declaring `sublang.playbook.controller-completion.v1` | Recognize the structural controller and schema [[verification-20](#verification-20)] [[verification-21](#verification-21)]. Preserve the selected identity through the producer, standalone review, retained completion and a relocated emitted suite even when compatible definition digests differ [[verification-88](#verification-88)] [[verification-90](#verification-90)]. Apply the specified exact settlement status and attachment facts and add no failure based on helper guards whose semantics the local check cannot establish [[verification-86](#verification-86)] [[verification-6](#verification-6)]. |
| Unmarked pair or declaration quoted only in a fenced example | Select the unmarked contract without adding settlement facts; use the checker’s reviewed default only with neither a target nor artifact evidence [[verification-88](#verification-88)]. |
| One-sided declaration, incompatible or unknown identifier, duplicate or empty section, unreadable definition, or evidence that conflicts with the target pair | Environment refusal with the incompatible evidence even when schema 3 is explicit or the checker has a supported default [[verification-88](#verification-88)] [[verification-73](#verification-73)]. |
| Small exact controller shape with clause-required `attachmentIds`, beside a variant mentioning the optional field only before the marker | Use a valid list in the declared case and allow omission in the optional case. A declared `runtime` result without an accepting action continuation fails where established, including when an earlier arm selects it incorrectly or the action arm relies on a second `action` discriminator. A disabled or shadowed arm fails as impossible only where no deliverable event can select it [[verification-86](#verification-86)] [[verification-6](#verification-6)] [[verification-73](#verification-73)]. |
| Controller reporting state declaring payload-free `done`, beside a variant whose only target-bearing arm requires an extra output field | Accept the declared payload-free completion and report the variant's missing continuation when no contract-valid completion selects that arm [[verification-86](#verification-86)] [[verification-6](#verification-6)]. |

### Child-call quiescence

#### verification-46

Where real XState fixtures include child invocations with leaf, ancestor, root and sibling busy tags, when the integration suite runs, it shall verify that the child-call findings agree with actual tag inheritance and shared-runtime quiescence under a pending child, preserving valid suspended children and independently busy siblings [[verification-45](#verification-45)].

### GEARS actor contract acceptance

#### verification-48

Where GEARS fixtures include malformed nested-call sequencing, canonical actor clauses, quoted text, and result prose, when the integration suite runs, it shall verify that the actor-contract check catches the actual malformed DEV-5 shape, all four literal and dynamic near-miss words, produced-GEARS findings before downstream work, supplied-GEARS findings before consumer execution, and same-Coder repair to the canonical clause without changing the Source, while accepting canonical nested calls, ordinary direct-Captain clauses, blockquoted literals, and control-result prose [[verification-47](#verification-47)], and that GEARS↔FSM conformance includes those actor-clause findings [[verification-1](#verification-1)].

### Verification lifetime acceptance

#### verification-50

When the integration suite runs an asynchronous checker with pending work, it shall verify cancellation before artifact work and during a running check, caller-deadline handling where supported, cleanup, and isolation from a concurrent or later successful check [[verification-49](#verification-49)], with separate machine-readable canceled and checker-failed results [[verification-73](#verification-73)].

### Topology-bound continuation acceptance

#### verification-56

Where real XState flat and root-child-parallel current machines include branch and sequential acting leaves, when the integration suite runs the compiler continuation check and emitted prompt-contract suite, it shall verify that scalar question and reply inputs pass for flat machines and leaf-keyed inputs pass for root-child-parallel machines, including sequential leaves, with fixtures requiring the unused representation failing the applicable mapper [[verification-35](#verification-35)] or composer [[verification-5](#verification-5)] check.

### Legacy coverage settings acceptance

#### verification-63

When the integration suite varies legacy coverage budgets through public verification APIs and compiler configuration, it shall verify that invalid options fail before artifact access and every valid lower or higher value has the same findings, verification work, emitted tests and reuse behavior as omission [[verification-62](#verification-62)].

### Typed JSON prompt fidelity

#### verification-64

Where a real XState artifact supplies typed JSON data to a linked player or direct-Captain composer, when the public link gate and emitted prompt suite inspect it, the integration matrix shall accept canonical empty and populated arrays and plain records with nested escaped strings, preserve raw strings and original readonly inputs across ordinary and continuation modes and repeated slots, and refuse malformed or noncanonical JSON, dropped or inconsistent repeated values, static body, ordering, quote, absence or identity drift, while leaving unsupported unused fields unrelated and unsafe required values unproved without serialization hooks [[verification-5](#verification-5)] [[verification-41](#verification-41)].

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

### verification-91

When the integration suite sends good and defective FSMs through producer, supplied-input consumer, retained completion and standalone verification, it shall verify that unproved local obligations remain visible without rejection or Coder repair, demonstrated local contradictions and independent conformance defects retain mandatory refusal or applicable producer correction, mixed reports retain each finding’s disposition, and environment failure and cancellation retain their respective outcomes [[verification-73](#verification-73)].

### verification-92

When the integration suite checks artifacts with independently supplied startup records and artifact-authored startup claims, it shall verify the authority of the caller's validated plain data, isolation from mutations in earlier startup probes, rejection of unsafe or reserved-field caller inputs, and no inferred options for ordinary workflows [[verification-85](#verification-85)], with missing mandatory options still preventing required entry initialization [[verification-79](#verification-79)].

### verification-78

When installed-compiler integration drives an Agent reporting success after a wrong project `tsc`, an Agent reporting `BLOCKED`, and an Agent correcting a compiler finding, the suite shall verify compiler-owned gate authority and truthful final phase status without treating Agent prose as acceptance [[verification-75](#verification-75)].

### verification-84

When installed-compiler integration exercises selected Coder and Reviewer prerequisites, the suite shall verify these outcomes [[verification-83](#verification-83)]:

| Case | Expected outcome |
| --- | --- |
| Missing or unsupported SDK or native component, or incompatible toolchain | Environment refusal before the first phase with the affected identity and remedy, including Cligent's installation-specific guidance for SDK and native runtime failures. No request to change workflow semantics. |
| Usable runtime classified as `untested` | Admit the runtime without imposing a second version limit. |
| Missing unselected adapter | No refusal for that adapter. |
| Authentication or access rejection during preflight or a subsequent call | Environment failure even if the SDK loads, with no generated-code defect attributed to the rejection. |
| Completion or unchanged reuse without Agent work | No credential required. |

## References

[1]: https://spec.commonmark.org/0.31.2/#backslash-escapes "CommonMark Spec: backslash escapes"
[2]: https://github.com/sublang-ai/playbook/blob/main/slc/text2gears.md#delivery-milestones "Playbook: delivery milestones"
