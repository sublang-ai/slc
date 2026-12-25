<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# Spec Map

Quick-reference index for locating decisions and spec packages.
Spec items are the source of truth.
Code can be inconsistent with specs during development.

## Authoring and reviewing specs

Know the rules in [`meta.md`](meta.md) before authoring, modifying, or reviewing a DR, IR, or item.

## Layout

```text
decisions/    Decision records (DRs)
intents/      Intent records (IRs)
packages/     Spec packages (one file per package)
map.md        This index
meta.md       The spec of specs
```

## Decisions

| ID | File | Summary |
| --- | --- | --- |
| [DR-000](decisions/000-spec-structure-format.md) | 000-spec-structure-format.md | Spec structure, format, and naming conventions |
| [DR-001](decisions/001-slc-pipeline-layout-naming-invocation.md) | 001-slc-pipeline-layout-naming-invocation.md | Pipeline layout, naming, CLI invocation, and output locations |
| [DR-002](decisions/002-slc-link-phases.md) | 002-slc-link-phases.md | Generic link phases and link-target invocation |
| [DR-003](decisions/003-slc-phase-execution.md) | 003-slc-phase-execution.md | Phase execution boundary: generic slc vs phase-specific |
| [DR-004](decisions/004-slc-interpreted-phase-execution.md) | 004-slc-interpreted-phase-execution.md | Interpreted phase execution: agent bootstrap and reference semantics |
| [DR-005](decisions/005-slc-self-hosting-meta-pipeline.md) | 005-slc-self-hosting-meta-pipeline.md | Self-hosting meta pipeline: compiled phase artifacts that write through agents under the DR-003 generic checks, with no host-side file capability or sandbox |
| [DR-006](decisions/006-slc-configuration-sources.md) | 006-slc-configuration-sources.md | Configuration sources and precedence: env over config file, discovery, schema |
| [DR-007](decisions/007-slc-phase-artifact-pinning.md) | 007-slc-phase-artifact-pinning.md | Phase artifact pinning: currentness, semantic inputs, and compiled selection |
| [DR-009](decisions/009-slc-playbook-pipeline-compilation.md) | 009-slc-playbook-pipeline-compilation.md | `playbook` pipeline compilation: generic invocation, compile-output scope, compiled performing, link reconciliation, and artifact-derived verification of action items |
| [DR-010](decisions/010-playbook-runtime-contract-evolution.md) | 010-playbook-runtime-contract-evolution.md | Playbook runtime evolution: exact legacy/session-v1/composed-v2 profiles, fail-closed adoption, structured outcomes, host ports, trace privacy, and immutable reviewed-asset adoption |
| [DR-011](decisions/011-playbook-1-0-captain-contract-adoption.md) | 011-playbook-1-0-captain-contract-adoption.md | Playbook 1.0 adoption with the six-port composed profile, distinct Captain and player contracts, dynamic child wiring and atomic reviewed assets |
| [DR-012](decisions/012-playbook-routing-control-separation.md) | 012-playbook-routing-control-separation.md | Playbook routing/control separation: source-owned result metadata, exact Boss text, isolated Captain calls, and visible-prose ownership |
| [DR-013](decisions/013-normalize-and-pass-phases.md) | 013-normalize-and-pass-phases.md | Generic input normalization (`--normalize` over a pipeline-agnostic built-in definition) and LLVM-style format-preserving pass phases scheduled by default |
| [DR-014](decisions/014-cwd-output-invocation-defaults-entry-emission.md) | 014-cwd-output-invocation-defaults-entry-emission.md | Artifacts in the invocation CWD, raw-entry auto-normalization, default-on passes, a default playbook link target, and deterministic entry-module emission |
| [DR-015](decisions/015-first-run-config-seeding.md) | 015-first-run-config-seeding.md | First-run seeding of `~/.config/slc/config.yaml` from a bundled starter template (`agent: claude-code`) when discovery misses |
| [DR-016](decisions/016-gears-grammar-provenance.md) | 016-gears-grammar-provenance.md | The pinned GEARS grammar comes from the published `@sublang/spex` package (en + zh), replacing this repo's drifted local copies in the compile-pin closure |
| [DR-017](decisions/017-playbook-2-0-thin-runtime-adoption.md) | 017-playbook-2-0-thin-runtime-adoption.md | Playbook 2.0 adoption: 2.0.0 provenance to `composed-v2`, resolved Captain-failure mapping, thin-artifact pin closure with the shared engine, registry-entry role binding, and atomic reviewed assets |
| [DR-018](decisions/018-playbook-3-1-adoption.md) | 018-playbook-3-1-adoption.md | Playbook 3.1 adoption: 3.1.0 provenance to `composed-v2`, link.md judge-envelope and compat-stamping re-sync, coupled demo manifest, and the global-first consumption model |
| [DR-019](decisions/019-compile-progress-stall-watchdog.md) | 019-compile-progress-stall-watchdog.md | In-run progress on stderr: per-phase lines with elapsed times, live compiled-status streaming, a 30 s silence-bounded heartbeat, a configurable agent-inactivity watchdog, and measured time estimates |
| [DR-020](decisions/020-playbook-4-0-adoption.md) | 020-playbook-4-0-adoption.md | Playbook 4.0.0 provenance selects `composed-v2` on the same runtime as 3.1.0 |
| [DR-021](decisions/021-incremental-compilation.md) | 021-incremental-compilation.md | Incremental compilation through complete versioned snapshots, exact phase reuse, and ordinary execution with prior-input/diff update context |
| [DR-022](decisions/022-two-agent-reviewed-compilation.md) | 022-two-agent-reviewed-compilation.md | Opt-in independent review/fix/re-review for transformation-performing compilation calls |
| [DR-023](decisions/023-host-settled-link-object-imports.md) | 023-host-settled-link-object-imports.md | Generic post-link settlement and reporting of declared-object import extensions from materialized siblings |
| [DR-024](decisions/024-playbook-10-schema-3-adoption.md) | 024-playbook-10-schema-3-adoption.md | Playbook 10 adoption: the `current` contract profile with a roleless phase host, Roles migration, registry entries by role declaration, and atomic reviewed assets |
| [DR-026](decisions/026-slc-owned-pin-input-declarations.md) | 026-slc-owned-pin-input-declarations.md | SLC-owned sidecar semantic-input closures and boundary-contained installed-package definition pins, with inline compatibility |
| [DR-027](decisions/027-complete-playbook-10-activation.md) | 027-complete-playbook-10-activation.md | Playbook 10 activation completed: the DR-024 set is current, definitions verify byte-identically with sidecar pin inputs, and demo references regenerate until checker-clean |
| [DR-028](decisions/028-contract-based-adoption-without-recompilation.md) | 028-contract-based-adoption-without-recompilation.md | Profile selection by declared ABI and schema, verified bundle and demo retention, run-time definition relay, and routine adoption preserving the engine, compiled-execution and controller contracts |
| [DR-029](decisions/029-source-fidelity-gate.md) | 029-source-fidelity-gate.md | Deterministic Source-fidelity gate at the text2gears seam: authored fragments conserved verbatim in Source order or the prefix-first layout, no foreign prompt line in a fragment-bearing item, every stated command one script item, every marked milestone declared, findings relayed through bounded same-Coder repair |
| [DR-030](decisions/030-link-fidelity-gate.md) | 030-link-fidelity-gate.md | Deterministic link-fidelity gate before review: the emitted prompt-contract suite's own checks run on the live linked module, relayed as a correction round with bounded same-Coder repair under DR-033 |
| [DR-031](decisions/031-measured-compilation-performance.md) | 031-measured-compilation-performance.md | Opt-in bounded cold-compilation measurements, per-call accounting, separate artifact validation, and evidence requirements for performance experiments |
| [DR-032](decisions/032-noninteractive-source-clarification.md) | 032-noninteractive-source-clarification.md | Stateless structured questions for unresolved source behavior at any phase; edit the source and repeat the command |
| [DR-033](decisions/033-early-conformance-and-mechanical-repair.md) | 033-early-conformance-and-mechanical-repair.md | Existing FSM conformance before linking and bounded same-Coder mechanical repairs with optional lazy independent review |
| [DR-035](decisions/035-gears-contract-at-producer.md) | 035-gears-contract-at-producer.md | Existing GEARS result-contract findings at every producer and before consumer execution |
| [DR-036](decisions/036-machine-root-public-identity.md) | 036-machine-root-public-identity.md | Public state identities belong under `states`, with extra machine-root identity rejected before linking |
| [DR-037](decisions/037-definition-reference-origin.md) | 037-definition-reference-origin.md | Definition locations supplied to performing calls for direct resolution of cited relative inputs |
| [DR-038](decisions/038-quoted-task-runtime-acceptance.md) | 038-quoted-task-runtime-acceptance.md | Exact literal or quoted task text in runtime benchmark acceptance, with separate retrospective validation |
| [DR-039](decisions/039-strict-fsm-boundary.md) | 039-strict-fsm-boundary.md | Strict standalone FSM type checking at the producer and before protected-input consumers |
| [DR-040](decisions/040-early-continuation-input-contract.md) | 040-early-continuation-input-contract.md | Existing canonical Boss-continuation input probe at the FSM producer and before protected-input consumers |
| [DR-041](decisions/041-composed-child-input-fidelity.md) | 041-composed-child-input-fidelity.md | Whole-template fidelity for literal child inputs with established substitutions, exact line endings and preserved literal text |
| [DR-042](decisions/042-literal-prompt-relay-fidelity.md) | 042-literal-prompt-relay-fidelity.md | Literal single-pass and multiline quoted prompt-relay verification |
| [DR-043](decisions/043-stall-watchdog-default-window.md) | 043-stall-watchdog-default-window.md | The agent-stall watchdog's default window is 2400 seconds |
| [DR-044](decisions/044-artifact-owned-entry-options.md) | 044-artifact-owned-entry-options.md | Artifact-owned entry options: every current link exports its validator, historical `Players` entries keep their allowlist, and the prepared entry is type-checked before post-link verification and entry writes |
| [DR-047](decisions/047-child-call-quiescence.md) | 047-child-call-quiescence.md | Reject inherited busy tags that prevent nested-child suspension |
| [DR-048](decisions/048-canonical-actor-diagnostic.md) | 048-canonical-actor-diagnostic.md | Canonical nested-playbook actor-clause diagnostics at the GEARS boundary |
| [DR-050](decisions/050-required-child-relay-substitution.md) | 050-required-child-relay-substitution.md | Observable substitution for explicit child-input relay slots, preserving ordinary literal text and inserted payloads |
| [DR-051](decisions/051-output-field-guidance-boundary.md) | 051-output-field-guidance-boundary.md | Reject parenthesized backticked output declarations at the GEARS producer while preserving runtime field extraction |
| [DR-052](decisions/052-prefixed-prompt-acceptance.md) | 052-prefixed-prompt-acceptance.md | The Source-fidelity check accepts, for any non-script item, Source order or the prefix-first layout read from the prompt itself — whole fragments tiling the prompt in Source order with relayed values trailing, conserved by text count — ignoring any legacy `## Prefixed prompts` section, mirroring Playbook's checker |
| [DR-053](decisions/053-recovery-controller-discrimination.md) | 053-recovery-controller-discrimination.md | Recovery-capable controller domain beside the legacy seven actions, and ordered result acceptance that ignores a defensive parked fallback |
| [DR-054](decisions/054-deterministic-bundle-completion.md) | 054-deterministic-bundle-completion.md | Check explicitly selected retained Playbook artifacts and emit derived outputs without agents or history authority |
| [DR-055](decisions/055-mixed-source-prompt-fidelity.md) | 055-mixed-source-prompt-fidelity.md | Scope foreign-line rejection to items carrying complete authored fragments while retaining global conservation and quote checks |
| [DR-056](decisions/056-source-role-names.md) | 056-source-role-names.md | Source `Roles:` entries are single capitalized words, refused with the entry, rule and fix before any agent runs |
| [DR-057](decisions/057-language-neutral-relay-marker.md) | 057-language-neutral-relay-marker.md | The parenthesized backticked `>` marks a quoted relay in any language; marker findings name what to write |
| [DR-058](decisions/058-topology-bound-boss-questions.md) | 058-topology-bound-boss-questions.md | Current continuation probes select scalar or leaf-keyed question and reply storage by root parallel topology |
| [DR-059](decisions/059-compiler-calls-turn-native-skills-off.md) | 059-compiler-calls-turn-native-skills-off.md | Every agent call requests `nativeSkills: false` only where Cligent reports the adapter can honor it |
| [DR-060](decisions/060-merge-on-green.md) | 060-merge-on-green.md | Auto-merge on green with `quality` and the separate artifact policy required and no up-to-date requirement, CI on pushes to `main` and once per pull-request head, the pre-push check and the shared artifact policy for introduced PR commits and text, allowing attribution footers in descriptions alone, retention of open pull requests' base branches, deterministic suites and no macOS matrix |
| [DR-061](decisions/061-consumer-supplied-playbook.md) | 061-consumer-supplied-playbook.md | Required consumer Playbook peer with exact development provenance and installed-package acceptance |
| [DR-062](decisions/062-independent-ultracode-configuration.md) | 062-independent-ultracode-configuration.md | Independent Coder/Reviewer Ultracode YAML and environment switches checked through Cligent's capability |
| [DR-063](decisions/063-adapter-model-defaults-and-subagent-selection.md) | 063-adapter-model-defaults-and-subagent-selection.md | Opt-in adapter primary-model defaults and independent Coder/Reviewer native subagent selection |
| [DR-064](decisions/064-runtime-owned-model-defaults.md) | 064-runtime-owned-model-defaults.md | Required Cligent supplies the primary-model default, with chosen subagent models sent only on performing calls |
| [DR-065](decisions/065-compiled-gears-as-a-spec-package.md) | 065-compiled-gears-as-a-spec-package.md | Compiled GEARS as a spec package: item kind from `Captain shall` alone, action items mapped one-to-one to leaves, declarative items mapped to none, citations matched ignoring ASCII letter case |
| [DR-066](decisions/066-string-list-child-input-relay.md) | 066-string-list-child-input-relay.md | A string-list relay may render its elements in order separated by a comma and a space |
| [DR-067](decisions/067-empty-labelled-relay-omission.md) | 067-empty-labelled-relay-omission.md | An invocation consistently keeps or omits complete empty labelled relay lines and preserves populated lines |
| [DR-068](decisions/068-standalone-compilation-environment.md) | 068-standalone-compilation-environment.md | Global standalone compilation, selected runtime identity, ESM entries and compiler-owned checks |
| [DR-069](decisions/069-controller-completion-coverage.md) | 069-controller-completion-coverage.md | A shared producer and linker identifier selects the controller completion contract, including settlement and clause-declared attachment fields |
| [DR-071](decisions/071-fsm-coverage-scope.md) | 071-fsm-coverage-scope.md | FSM coverage refuses demonstrated local contract defects and reports unproved obligations without triggering repair |
| [DR-072](decisions/072-cligent-host-dependencies.md) | 072-cligent-host-dependencies.md | Cligent 0.41 adoption, Claude Code, Codex and OpenCode selection, and SLC installation of both default SDKs with Cligent-owned compatibility |
| [DR-073](decisions/073-release-what-was-checked.md) | 073-release-what-was-checked.md | Minimal merge checks, full checks containing them, and a dispatched release that runs the full checks on its commit, tags only after they pass and publishes the checked package |
| [DR-074](decisions/074-subagent-models-only-by-choice.md) | 074-subagent-models-only-by-choice.md | `modelDefaults` fills only the primary model; a subagent model is sent only where the user chose one, `false` is explicit Off, and no existing configuration file is rewritten |
| [DR-075](decisions/075-format-checks-follow-the-format.md) | 075-format-checks-follow-the-format.md | A full-pipeline link only from the chain exit `link.md` declares as its object source, each pass output checked as its format's producer is, against the same Source or GEARS, that file named with `--upstream` by a pass run alone, never the pass's own source, and by the resume line of a run stopped at such a pass, and named in the report of a pass whose run or retained output fails |
| [DR-076](decisions/076-a-pipeline-is-extended-through-playbooks.md) | 076-a-pipeline-is-extended-through-playbooks.md | No pipeline package, overlay or phase package; an extension is a pass, an owning phase, named phase runs with `--complete`, a script or a wrapping playbook, or a whole directory on a search root, by what the step is; a script judges an extension by what it produced, with no exit status or structured output of `playbook run` that says whether the work succeeded; a phase others may call is a playbook; a pipeline directory may travel as a package's companion files; a full run starts at the entry phase whatever the file's name; no check of a called playbook's package or version |
| [DR-077](decisions/077-playbook-schema-4-adoption.md) | 077-playbook-schema-4-adoption.md | Playbook schema 4 alone in place of schema 3: script steps only from commands the Source states, with bound values and kept output; delivery milestones conserved from Source to machine; the form of both checked before any agent; terminal records accepted; factories built from the configured options alone, the working directory in the session, and nothing of a repository in the phase host |

## Packages

| File | Summary |
| --- | --- |
| [delivery-acceptance.md](packages/delivery-acceptance.md) | Core native macOS/Linux/Windows CLI goal, parent-state matrix and separate local/registry acceptance |
| [standalone-compilation.md](packages/standalone-compilation.md) | One workflow-owned internal environment, entry format and reproducible build evidence |
| [clarification.md](packages/clarification.md) | Generic noninteractive source questions, executor stopping, structured diagnostics, and original-source reruns |
| [cli.md](packages/cli.md) | Published executable behavior, host wiring, configuration, successful-diagnostic routing, progress and heartbeat reporting, cancellation, and bin-boundary verification |
| [compilation-measurement.md](packages/compilation-measurement.md) | Opt-in cold-compilation and fixed-FSM link benchmarks, explicit settings, phase and agent-call measurements, cancellation, private local evidence, and artifact validation |
| [completion.md](packages/completion.md) | Explicit retained-bundle verification and registry/test emission without phase execution, agent configuration, or build history |
| [compiler.md](packages/compiler.md) | User-facing compiler contract: invocation forms, artifacts, run outcomes, optional reviewed execution, compiled-pin selection, raw-input normalization, and optimization passes |
| [continuous-integration.md](packages/continuous-integration.md) | Minimal checks on pushes to `main` and pull requests, and full checks for the whole test suite, reviewed artifacts, reproducible current pins, exact multi-profile runtime contracts, routine locked Playbook adoption, demo acceptance and package publication, plus merging on green, one run per pull-request head, the pre-push check and the shared artifact policy for introduced PR commits and text, and deterministic suites |
| [git.md](packages/git.md) | Commit preparation, message format, exact AI co-authorship, prohibited attribution and the shared outgoing commit check |
| [incremental-compilation.md](packages/incremental-compilation.md) | Complete build history, sidecar-aware input identity, reuse/update/ordinary selection, update context, success-only publication, rebuilds, exclusions, and fixture acceptance |
| [licensing.md](packages/licensing.md) | SPDX header scope, license detection, required headers, upstream preservation, and verification |
| [phase-execution.md](packages/phase-execution.md) | Execution boundary, generic checks, blocked protocol, interpreted and optional reviewed execution, the text-to-GEARS Source role-name boundary and Source-fidelity gate, pass outputs checked as their format's producer is, the `playbook` link-fidelity gate, compiled runtime profiles selected by the declared engine contract, run-time definition relay, pin selection, status streaming, the agent-stall watchdog, and native skill isolation |
| [pinning.md](packages/pinning.md) | Closure derivation, pin-currency validation, and generation: SLC-owned declarations, context-selected path boundaries, boundary-contained definitions, currency verdicts, the compiled-execution fidelity gate, and fixture acceptance |
| [pipeline.md](packages/pipeline.md) | Pipeline resolution, format and chain validation, source and artifact paths, invocation and link mechanics, the chain exit a full-pipeline link accepts, the file a pass run alone is checked against, link-object import settlement, pass and normalization scheduling, and system acceptance |
| [release.md](packages/release.md) | SemVer and changelog policy, dispatched releases through the full checks, a tag created only after they pass, trusted idempotent publication of the checked package with verified sources and notes, installed-package smoke, required Playbook peer and opt-in live acceptance |
| [self-hosting.md](packages/self-hosting.md) | Reserved and `playbook` pipeline resolution, runnable `playbook` artifacts and entry modules, routine adoption retaining bundles by verified equivalence, and system acceptance |
| [verification.md](packages/verification.md) | Compilation correctness: actor, child, and script conformance; introspection, prompt, local FSM coverage, runtime, compiled-execution, Source-fidelity, Source role-name, and link-fidelity checks; portable generated tests; and emitted-module load integrity |
| [workflow-acceptance.md](packages/workflow-acceptance.md) | Opt-in maintained CODE and DEV runtime acceptance harness with scripted children, question-profile ledger oracles, protected hashes, and nested Git receipts |
