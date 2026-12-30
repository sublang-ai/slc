<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# Dependency adoption

## Playbook 23.0.1 adoption — 2026-12-29

The public compiler workflows need Playbook `^23.0.1` for invoking-step
reentry and classified interrupts. Only `gears2fsm.md` changed among the
shared definitions. Its compiled execution contract stayed the same.
The three directory bundles passed artifact review and both retained demos
passed completion with this release. The directory pins now name 23.0.1.

## Playbook 23.0.0 adoption — 2026-12-26

SLC 0.26.0 uses the published Playbook 23.0.0 definitions and requires the
`^23.0.0` peer. Playbook 23 has no repository in its runtime: the engine
declares ABI 1 and artifact schema 4, a linked factory takes the configured
options alone, and Git work belongs to the commands a Source states
([DR-077](../specs/decisions/077-playbook-schema-4-adoption.md)). The release
carries no optimize pass and no workflow catalog, so neither is vendored.

The `## Compiled execution` sections are unchanged, but schema 3 no longer
loads, so all three phase bundles and both demo references were compiled again
with Codex (`gpt-6.3-astra`, medium effort) and their pins regenerated.

## Playbook 20.0.0 adoption — 2026-11-30

SLC 0.24.0 uses the published Playbook 20.0.0 definitions and requires the
`^20.0.0` peer. Playbook 20 stores sessions as a manifest and a replay log
(its DR-111). Among the vendored inputs, only `link.md` changes: two
decision-record citations, outside its `## Compiled execution` section. The
engine still declares ABI 1 and artifact schema 3, and the public subpath
exports are unchanged. The adoption re-synchronizes `link.md`, retains the
three compiled phase bundles and both demo references, and refreshes their
pins under [DR-028](../specs/decisions/028-contract-based-adoption-without-recompilation.md).

Real-agent installed-package acceptance (`npm run test:acceptance`): NOT RUN.
The compiler's execution behavior does not change, so release-13 does not
require it. The deterministic release checks apply.

## Playbook 19.0.0 adoption — 2026-11-15

SLC 0.22.0 uses the published Playbook 19.0.0 definitions and requires the
`^19.0.0` peer. The adoption retains the three compiled phase bundles and
refreshes their pins under [DR-028](../specs/decisions/028-contract-based-adoption-without-recompilation.md).

Real-agent installed-package acceptance (`npm run test:acceptance`): NOT RUN,
waived by the owner on 2026-11-15. The deterministic release checks apply.

## Release adoption — 2026-10-02

SLC adopts published Cligent `^0.33.1` and Playbook `^17.4.0` together. The
registry lock resolves one copy of each runtime, without a sibling checkout or
development tarball. Cligent's published source is
`b3ef72e09f2d0e6398908dd4bbba3e353d67cc0f`; Playbook's is
`0e8c1e397b5fa69f57643eef929730078fc0ee75`. Their registry integrity values match
the independently verified public release receipts.

The five compiler definitions, published pin-input sidecar, link materializer,
prefix helper, and public runtime TypeScript retain the installed 17.3.0 bytes.
The workflow catalog adds only Inspect and its literal target binding; all
prior workflow contracts remain identical. The engine still declares ABI 1 and
artifact schema 3. Live approval forwarding changes the session-host facade and
its callback lifecycle without changing those compiler inputs. SLC installs no
approval callback in compilation calls and adds no media or approval syntax.

This dependency adoption follows
[DR-028](../specs/decisions/028-contract-based-adoption-without-recompilation.md).
The three meta-phase bundles and both demo references retain all 75 files
unchanged. Their generated verification, independent reviews and installed
engine checks pass, and all three regenerated pins are reproducibly current
against the published inputs and exact lock. Validation passes 1,535 tests with
two existing skips, immutable definitions, release-workflow checks, both demos
and the 181-file installed-package smoke. The English demo initially exposed
this host's global SSH signing without a fixture signing key; the remaining
demo and package stages passed with signing disabled only in the test process.
Repository signing configuration is unchanged.

The single installed live acceptance passes cold compilation, exact unchanged
reuse without agent calls, incremental update preserving a manual refinement,
and the freshly compiled workflow's real edit-and-commit run. Its durable root
settlement is successful with no unresolved effects; the original sample
remains in the baseline, an agent commit follows, and the executable median
check passes. It uses Node 24.19.0 and the fresh consumer's published Playbook
17.4.0 / Cligent 0.33.1 closure with Claude Opus 5.5 at high effort. The installed
Claude SDK is 0.3.287; the repository's existing development SDK locks remain
unchanged. Evidence is retained at `/private/tmp/slc-0151-evidence-r6rmunwr`,
including the original fixture failure and the complete successful live log.
The live consumer is retained as `slc-acceptance-C7Xkkr`.

[SLC 0.15.1](https://github.com/sublang-ai/slc/releases/tag/v0.15.1) is published
from `82846aa22c11e48efdc24c39bbdea32e31f25791`, following
[PR #34](https://github.com/sublang-ai/slc/pull/34), successful
[main CI](https://github.com/sublang-ai/slc/actions/runs/37023297714), and
[trusted publication](https://github.com/sublang-ai/slc/actions/runs/37023854614).
The Linux release gate passes 1,536 tests with one existing skip and the
181-file package smoke. npm initially returned 404 while processing the
accepted publication; the first failed availability check is preserved, and
the fresh consumer began only after the exact version became available.

The public tarball is byte-identical to the accepted candidate, with SHA-256
`e8155e0ef174a6ea154b53d3c5d08617a9ba62a18eed7b9cf8b66ef6f6d3fc92`.
A separate empty-cache registry install resolves one Cligent 0.33.1 and one
Playbook 17.4.0 with their independently verified integrity values. Its CLI,
both public exports, engine contract and Inspect catalog pass without provider
calls. The successful npm signature audit returns the exact installed SLC
package's verified attestation bundles; their archive digest, source, tag and
publisher attempt match the release. The complete receipt is retained at
`/private/tmp/slc-0151-evidence-r6rmunwr/public-proof/runs/public-Ob6O24/receipt.json`.

## Release adoption — 2026-10-01

SLC adopts Playbook 17.3.0 and Cligent 0.30.0. Playbook 17.3 changes no vendored definition and no published sidecar — it adds the host-level subagent effort, resolves an unset Claude subagent model to the agent's own in its launcher's configuration, and requires Cligent 0.30 — so the engine contract (`RUNTIME_ABI` `1`, a frozen `SUPPORTED_ARTIFACT_SCHEMAS` of `[3]`), the compiled-execution sections, and the vendored set are those of 17.2.0, every bundle and both demo references are retained, and the regenerated pins change only the lockfile identity, the link-target identities, and their provenance. Cligent 0.30 adds `subagentEffort` and the subagent definitions its Claude adapter registers for it, which the compiler's own agent does not set, and SLC reads its own configuration rather than Playbook's launcher blocks, so a compile's queries are unchanged. Cligent 0.30 adds the subagent effort as a fourth `AgentAdapter` type parameter whose default keeps SLC's adapter factory annotation, `AgentAdapter<string, boolean, string>`, assignable, so the build needs no source change. SLC's direct Cligent dependency moves to `^0.30.0` with Playbook's, so the lock resolves one Cligent and one engine. Cligent 0.30 tests the same agent SDKs as 0.29, so the locked development SDKs stay at Claude Agent SDK 0.3.284 and Codex SDK 0.159.0. The validation passes 1,535 tests with two skips, immutable definitions, both demos, artifact reviews, and reproducible pins.

## Release adoption — 2026-09-30

SLC adopts Playbook 17.2.0 and Cligent 0.29.0. Playbook 17.2 changes no vendored definition and no published sidecar — it adds the host-level subagent model and requires Cligent 0.29 — so the engine contract (`RUNTIME_ABI` `1`, a frozen `SUPPORTED_ARTIFACT_SCHEMAS` of `[3]`), the compiled-execution sections, and the vendored set are those of 17.1.0, every bundle and both demo references are retained, and the regenerated pins change only the lockfile identity, the link-target identities, and their provenance. Cligent 0.29 adds `subagentModel`, which only its Claude adapter serves and which the compiler's own agent does not set, and adds it as a third `AgentAdapter` type argument; SLC's adapter factory annotation, which widens the effort type, takes `string` there so every built-in adapter stays assignable, with no runtime change. SLC's direct Cligent dependency moves to `^0.29.0` with Playbook's, so the lock resolves one Cligent and one engine. Cligent 0.29 tests the same agent SDKs as 0.28, so the locked development SDKs stay at Claude Agent SDK 0.3.284 and Codex SDK 0.159.0. The validation passes 1,535 tests with two skips, immutable definitions, both demos, artifact reviews, and reproducible pins.

## Release adoption — 2026-09-29

SLC adopts Playbook 17.1.0 and Cligent 0.28.0, the final set the 2026-09-28 adoption below prepared for. Playbook 17.1 changes no vendored definition and no published sidecar — it seeds the latest models and requires Cligent 0.28 — so the engine contract, the compiled-execution sections, and the vendored set are those of 17.0.0, every bundle and both demo references are retained, and the regenerated pins change only the lockfile identity, the link-target identities, and their provenance. Cligent 0.28 reports each model's description, the runtime's default model, and the model a call's runtime names, and raises its runtime floors to the oldest releases serving the latest models: Claude Agent SDK 0.3.284 and Codex SDK 0.156.1. SLC's direct Cligent dependency moves to `^0.28.0` with Playbook's, so the lock resolves one Cligent and one engine. The locked development SDKs are Claude Agent SDK 0.3.284 and Codex SDK 0.159.0. The validation passes 1,535 tests with two skips, immutable definitions, both demos, artifact reviews, and reproducible pins.

## Release adoption — 2026-09-28

SLC adopts the published Playbook 17.0.0 package ahead of the final Playbook 17.1.0 and Cligent 0.28.0 set, which is not yet published. Its engine still declares ABI 1 and artifact schema 3 — `RUNTIME_ABI` `1` and a frozen `SUPPORTED_ARTIFACT_SCHEMAS` of `[3]`, read from both installed engines — and the three compiled-execution sections are byte-identical to 16.0.0's. Of the eight vendored files only two change. `gears2fsm.md` admits the Captain's payload-free `recover` action in the controller contract where a Source declares recovery preparation, which SLC's controller discriminator already accepts ([DR-053](../specs/decisions/053-recovery-controller-discrimination.md)). `link.md` specifies that a failed step retries only from its saved invocation checkpoint instead of an `entryEvent.contextField` replay, describes step records and recovery offers, and has shared and bespoke judge prompts state the `{ blocked: … }` answer when no declared outcome matches. The published sidecar is unchanged, so the SLC-owned sidecar needs no edit. No new runtime profile or agent rebuild is required under [DR-028](../specs/decisions/028-contract-based-adoption-without-recompilation.md): the pin generator's compiled-execution gate, the three independent artifact reviews, the generated bundle suites, and both demo references pass against the installed engine, and regenerated pins record the published dependency and lockfile.

Playbook 17 requires Cligent `^0.27.0`, the release SLC already depends on, so the lock resolves one Cligent 0.27.0 where Playbook 16's `^0.26.0` requirement had kept a nested second copy. The retained text2gears and gears2fsm bundles still declare the deprecated `entryEvent.contextField`, which the 17 engine's types accept and its runtime ignores; the compiled executor never retries through the control surface, so nothing SLC runs depends on it. The locked development SDKs are Claude Agent SDK 0.3.283 and Codex SDK 0.158.0. The validation passes 1,535 tests with two skips, immutable definitions, both demos, artifact reviews, and reproducible pins.

## Release adoption — 2026-09-26

SLC 0.11.0 adopts the published Playbook 16.0.0 package. Its engine still declares ABI 1 and artifact schema 3, and all three compiled-execution sections are unchanged from the retained bundles. The five vendored definitions and every published local input are synchronized byte-identically, including the workflow catalog, link materializer, and prefix tool. The definitions bind shared calls to the catalog, identify accepted outcomes at their next public snapshot (including parallel joins), and link supported parallel groups through the shared engine. The SLC-owned sidecar includes the catalog in the text2gears closure, and regenerated pins record the published dependency and lockfile. No new runtime profile or agent rebuild is required under [DR-028](../specs/decisions/028-contract-based-adoption-without-recompilation.md); all three retained meta-phase bundles and both demo references pass their generated and independent checks against the installed engine.

SLC retains direct Cligent 0.27.0 and Spex 3.0.0 dependencies. The locked Claude Agent SDK is 0.3.282. The default pipeline applies `optimize` and `prefix` before `gears2fsm`; `--no-optimize` skips both passes. The Source-fidelity check accepts each prompt's Source-order or prefix-first layout without depending on a separate prefixed-prompt section ([DR-052](../specs/decisions/052-prefixed-prompt-acceptance.md)).

The release validation passes 1,517 tests with two skips, immutable definitions, release metadata, reproducible pins, both demos, and the 181-file installed-package smoke. The installed candidate also passes cold compilation, exact unchanged reuse, incremental Update/Reuse, and a real-agent run with a successful durable terminal and a verified committed repair on Opus 5.5. Scratch-only signing overrides accommodate the local global signing setting; registry and model interruptions were resumed without repeating completed gates or rebuilding the unchanged candidate.

## Release adoption — 2026-09-24

SLC adopts the published Playbook 15.1.0 package. Its engine still declares ABI 1 and artifact schema 3, and all three compiled-execution sections are unchanged from the retained bundles; `link.md` changes only the TypeScript interface excerpts that describe the failure-cause and control-standing contract Playbook 14.1 added. The vendored set gains the `prefix` pass definition and its `prefix-prompts.mjs` tool, which the published sidecar declares as the pass's local input; the SLC-owned sidecar declares the pass's flattened closure the way it declares `optimize`'s, the definition gate verifies all five definitions and every published closure member, and regenerated pins record the new exact dependency set. No new runtime profile or agent rebuild is required under [DR-028](../specs/decisions/028-contract-based-adoption-without-recompilation.md).

SLC keeps its direct Cligent 0.27.0 dependency; Playbook's declared `^0.26.0` requirement resolves separately in the lock. Playbook 15.0 names its shared configuration directory `config/`, so the demo checker seeds its scratch host configuration there rather than at the former location the host would relocate. The maintained reference bundles Playbook ships are unchanged until their next recompile, so the installed workflows carry no prefixed prompt yet. The Source-fidelity check reads the prefix-first layout from each prompt itself ([DR-052](../specs/decisions/052-prefixed-prompt-acceptance.md)), so a recompiled bundle needs no `## Prefixed prompts` section, and one a 15.1-era artifact carries is ignored.

## Release adoption — 2026-09-15

SLC 0.10.0 adopts the published Playbook 14.0.0 package. Its engine still declares ABI 1 and artifact schema 3, and all three compiled-execution sections are unchanged from the retained bundles. The four definitions, their published workflow catalog and link materializer, and their semantic-input closures move together; the adoption gate verifies both byte identity and closure membership. Pins record the new exact dependency set. No new runtime profile or agent rebuild is required under [DR-028](../specs/decisions/028-contract-based-adoption-without-recompilation.md).

SLC retains its direct Cligent 0.27.0 dependency; Playbook's declared `^0.26.0` requirement resolves separately in the lock. The adoption spec now describes those independently resolved requirements. Playbook 14 also publishes the DEV composer export correction and compiler/runtime improvements that were still upstream work at the checkpoint below. The historical performance measurements remain evidence for their recorded dependency graphs.

## Dependency adoption checkpoint — 2026-09-12

The working repository selects current published dependencies for the next experiments. **The dependency adoption passes release validation.** The isolated experiment cohort is frozen separately before provider measurements. The [version record](performance/dependency-baseline-2026-09-12.json) captures every top-level manifest range, locked and installed version, manifest/lock hashes, and private audit identities. This is a dependency checkpoint, not a new compilation-speed result ([IR-040](../specs/intents/040-current-dependency-baseline.md)).

Runtime selections are Cligent 0.27.0, Playbook 13.2.0, Spex 3.0.0, XState 5.33.0, YAML 2.9.1, TypeScript 6.0.3 and Node declarations 25.9.6. The registry's `npm outdated` audit reports only the intentional TypeScript and Node-declaration exceptions. `@types/node` stays at `^25.9.6` for the current Node 25 environment: `latest` points to the older 22.20.2 line, while `ts6.0` points to 26.5.1. A dist-tag alone does not establish the appropriate runtime declaration version.

TypeScript 7.0.2 supplies the native development build through `@typescript/native: npm:typescript@^7.0.2`. SLC retains direct `typescript: ^6.0.3` for its stable compiler APIs; native 7 does not provide compatible `createProgram`/`createSourceFile` exports. The build explicitly invokes `node node_modules/@typescript/native/bin/tsc --project tsconfig.json`, avoiding competing `tsc` executable names. Native platform optional dependencies must remain installed. The private audit proved that the official compatibility wrapper 6.0.2 forwards compiler 6.0.3, but the selected manifest does **not** adopt that wrapper. Native emission and execution of a synthetic TypeScript-API consumer and the repository build passed. Microsoft documents the [TypeScript 7 API compatibility boundary](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/).

Spex 3 changes both published grammar files; they are not byte-equivalent to 0.3. The reviewed English pattern removes the leading `The` and permits related behaviors; the Chinese wording also changes. Existing package locators remain valid. Playbook still owns fixed-English actor, result and placeholder syntax. The repository's own `specs/meta.md` was not migrated ([DR-016](../specs/decisions/016-gears-grammar-provenance.md)).

Installed Playbook 13.2 declares ABI 1 and schema 3. Its three Compiled execution sections remain identical to the reviewed prior definitions; its link definition changes continuation composition. Bundle retention requires regenerated identities, generated suites and independent installed-engine checks under [DR-028](../specs/decisions/028-contract-based-adoption-without-recompilation.md). Compatibility corrections cover current fresh/resumed continuation formats without relaxing exact Q&A checks, and complete Source-fragment attribution without mistaking contained relay text for a reorder. All three meta bundles and both demos pass independent retention review: 56 of 74 recorded files are byte-identical, three FSM changes exactly match formatting with unchanged ASTs, and fifteen checker-support files match the current compiled and formatted verifier. No model rebuild was needed.

Claude SDK 0.3.270 and Codex SDK 0.154.0 are development dependencies, but real compiler adapters import those installed SDKs. Their placement does not make them irrelevant to provider measurements or install them automatically for production consumers.

Private audits are retained under `/private/tmp/slc-spex-adoption-audit` and `/private/tmp/slc-typescript-7-audit`; the JSON also hashes the registry snapshots. The [historical reproduction](compilation-reproduction.md) privately installs commit `6ba16d0`'s old lock for Claude. Its unused Codex SDK is 0.146.1 versus the measured graph's 0.153.4. The accepted 196.601-second minimal result used Playbook 12.3 and the earlier dependency graph; it is not evidence for this new graph.

The full working-tree suite passed 1,326 tests with two skips, including the separately prepared phase recorder. Formatting, ESLint, native build, definitions, release-workflow audit, current pins, and the 177-file package smoke passed. Both demo runtime smokes passed with signing disabled only for their disposable synthetic commits. Independent retention evidence is `/private/tmp/slc-current-retention-review/evidence.json`.

Published DEV exposes a private two-argument helper through its verification export while its runtime uses the correct three-argument composer. SLC records that raw finding and verifies the actual runtime composer through an isolated copy. The upstream export correction stays on the authorized Playbook branch until published; the registry dependency remains untouched.
