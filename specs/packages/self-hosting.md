<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# self-hosting: Self-Hosting Meta-Pipeline

## Intent

This package specifies the user-facing and component contracts of the reserved `slc` meta-pipeline: how a user compiles a phase or link definition into a runnable compiled artifact, and how `slc` realizes that pipeline and its distinct `playbook` linked format, per [DR-005](../decisions/005-slc-self-hosting-meta-pipeline.md).
The reserved pipeline uses directory execution and pins, while the public compiler playbooks of [DR-078](../decisions/078-public-compiler-playbooks.md) produce user workflows in the same linked format under [DR-009](../decisions/009-slc-playbook-pipeline-compilation.md).

The definition and artifact set adopted under [DR-024](../decisions/024-playbook-10-schema-3-adoption.md) is current at whichever Playbook release the dependency lock resolves, the compiler emits the entries of [DR-077](../decisions/077-playbook-schema-4-adoption.md), and schema-1 support is retained only for historical artifacts; releases are adopted routinely under [DR-028](../decisions/028-contract-based-adoption-without-recompilation.md), which rebuilt the three meta-phase bundles once as compiled-execution control shells and retains each thereafter by verified equivalence.
Verification exercises the reserved `slc` directory runner with fixture and adopted definitions, the public Playbook session host and agentless retained-bundle completion.
Essential project-specific references: `slc`, this project's compiler CLI; the reserved `slc` pipeline, the `playbook` linked format, and the host-side phase-runner facade of [DR-005](../decisions/005-slc-self-hosting-meta-pipeline.md); and `@sublang/playbook`, which provides the meta-pipeline definitions `slc` consumes.

## External Behavior

### Compiling definitions

#### self-hosting-1

When the user runs the reserved `slc` pipeline on a phase or link definition, the slc command shall compile that definition through the meta-pipeline's phases into an `fsm` object artifact in the invocation working directory's artifact directory, and, when the user links it against an explicit runtime target, into a runnable compiled `playbook` artifact, so the user authors no transformation code to obtain a reviewable compiled phase ([DR-005](../decisions/005-slc-self-hosting-meta-pipeline.md), [DR-002](../decisions/002-slc-link-phases.md), [DR-014](../decisions/014-cwd-output-invocation-defaults-entry-emission.md)).

#### self-hosting-14

Where `-o` is absent, the deterministic entry path does not alias the raw source, and no two distinct declared role names collide case-insensitively, when the user runs the `playbook` pipeline on a source without `--link`, the slc command shall additionally produce a runnable entry module at its canonical invocation-directory location, using `<basename>.mjs` for newly emitted entries while preserving historical `.ts` entry consumption [[standalone-compilation-4](standalone-compilation.md#standalone-compilation-4)] — a current registry entry for a source declaring `Roles` or no roles, which a Playbook host performs through its effective slash command once the entry is enabled and each declared role is bound in Playbook configuration, or a historical `Players` source's schema-1 entry, consumed as `playbook run ./<basename>.ts "<task>"` under its historical host — so the compiled workflow runs with no hand-written wiring ([DR-014](../decisions/014-cwd-output-invocation-defaults-entry-emission.md), [DR-017](../decisions/017-playbook-2-0-thin-runtime-adoption.md), [DR-024](../decisions/024-playbook-10-schema-3-adoption.md), [[self-hosting-15](#self-hosting-15)]).

### Reserved pipeline

#### self-hosting-2

The slc command shall reserve the pipeline name `slc` for the meta-pipeline that compiles phase and link definitions into runnable artifacts, resolving that reference to the Playbook-authored meta-pipeline definitions [[self-hosting-9](#self-hosting-9)] rather than a duplicate, requiring it to be named explicitly (claiming no default), and leaving the invocation grammar unchanged ([DR-005](../decisions/005-slc-self-hosting-meta-pipeline.md), [DR-001](../decisions/001-slc-pipeline-layout-naming-invocation.md)).

#### self-hosting-6

When preparing a public pipeline or phase for the SLC launcher [[compiler-playbooks-5](compiler-playbooks.md#compiler-playbooks-5)] or for a root or child call from another host [[compiler-playbooks-6](compiler-playbooks.md#compiler-playbooks-6)], SLC shall use the selected peer’s transformation definitions and helpers and SLC’s normalization definition [[standalone-compilation-3](standalone-compilation.md#standalone-compilation-3)], independently of directory search, meta-pipeline artifacts and pins ([DR-078](../decisions/078-public-compiler-playbooks.md)).

#### self-hosting-9

When resolving the reserved `slc` pipeline reference, the slc command shall use the applicable meta-pipeline definitions ([DR-005](../decisions/005-slc-self-hosting-meta-pipeline.md), [DR-009](../decisions/009-slc-playbook-pipeline-compilation.md)):

| Case | Meta-pipeline definitions |
| --- | --- |
| At least one pipeline search root contains a directory named `playbook`. | The pipeline-search-root `playbook` directories — a committed vendor of Playbook's definitions, whose pin index can select compiled execution [[phase-execution-27](phase-execution.md#phase-execution-27)]. |
| No pipeline search root contains a directory named `playbook`. | The meta-pipeline definitions the installed `@sublang/playbook` provides. |

#### self-hosting-13

When selecting a runtime without an explicit runtime path, SLC shall apply the following defaults ([DR-014](../decisions/014-cwd-output-invocation-defaults-entry-emission.md), [DR-078](../decisions/078-public-compiler-playbooks.md)):

| Invocation | Default |
| --- | --- |
| `slc-compile`, `slc-gears2fsm` or `slc-link` with `Runtime` omitted in a root or child request [[compiler-playbooks-6](compiler-playbooks.md#compiler-playbooks-6)], including requests from the SLC launcher [[compiler-playbooks-5](compiler-playbooks.md#compiler-playbooks-5)] | Use `src/runtime.ts` from the selected compatible Playbook installation [[standalone-compilation-3](standalone-compilation.md#standalone-compilation-3)] for FSM production and linking as applicable. The pipeline still links [[compiler-playbooks-2](compiler-playbooks.md#compiler-playbooks-2)]. |
| `slc playbook <source> --complete` without `--link` | Check the retained link against the same installed default [[standalone-compilation-3](standalone-compilation.md#standalone-compilation-3)]. |
| Full directory pipeline, including the reserved `slc`, without `--link` | Infer no target and stop at the compile-chain output [[pipeline-13](pipeline.md#pipeline-13)]. |

### Playbook format

#### self-hosting-3

Where the reserved `slc` pipeline links an `fsm` `.ts` object, the slc command shall produce the distinct `playbook` linked format as a `.ts` artifact at its [DR-001](../decisions/001-slc-pipeline-layout-naming-invocation.md) output location, whose runnable module is a `createPlaybookRuntime` factory driven through the host-side phase-runner facade [[phase-execution-23](phase-execution.md#phase-execution-23)], making it the artifact that a current pin selects for compiled execution [[phase-execution-27](phase-execution.md#phase-execution-27)] ([DR-005](../decisions/005-slc-self-hosting-meta-pipeline.md), [DR-002](../decisions/002-slc-link-phases.md)).

### Entry-module emission

#### self-hosting-15

Where a full-link run of the `playbook` pipeline has produced its linked artifact or a completion-only invocation has checked its retained bundle [[completion-3](completion.md#completion-3)], when the slc command settles deterministic outputs, the command shall apply the entry-module outcome for the applicable case, selecting the emitted generation from the gears role declaration alone — a historical `Players` source retains the schema-1 entry and every other source, whether it declares `Roles` or no roles, emits the current entry — without inspecting link-target provenance or factory compatibility ([DR-014](../decisions/014-cwd-output-invocation-defaults-entry-emission.md), [DR-017](../decisions/017-playbook-2-0-thin-runtime-adoption.md), [DR-024](../decisions/024-playbook-10-schema-3-adoption.md), [DR-054](../decisions/054-deterministic-bundle-completion.md), [DR-077](../decisions/077-playbook-schema-4-adoption.md)):

| Case | Entry-module outcome |
| --- | --- |
| An explicit linked output (`-o` or the pipeline’s `Target`) is supplied, even at the canonical path. | Skip entry-module emission. |
| No linked output override is supplied and the raw source physically aliases the selected entry path. | Preserve the compiled bundle, omit the entry, and report the diagnostic required by [[phase-execution-42](phase-execution.md#phase-execution-42)]. |
| No linked output override is supplied, the entry path does not alias the raw source, and no two distinct declared role names collide case-insensitively. | Deterministically emit the workflow entry [[standalone-compilation-4](standalone-compilation.md#standalone-compilation-4)] — a true JavaScript `.mjs` module importing the linked module through the relative path derived from the actual artifact and entry directories, with its manifest header derived from those same locations and default-exporting a registry entry with `id` and `command` set to `<basename>`, `requiredRoleIds` set in source order to a `Roles` source's canonical lowercase local role ids — the exact ids its compiled machine's delegated states name — to the empty list for a source declaring no roles, or to a historical `Players` source's verbatim non-alias declared names, `intent` derived from the normalized source's title and first prose paragraph (its hard-wrapped lines joined with single spaces, ending before a blank line, heading, comment, role-declaration label, or new list item whose `-`, `*`, `+`, `N.`, or `N)` marker is followed by whitespace) after skipping Markdown headings, comments, role-declaration labels (`Roles:` or historical `Players:`), and role-list bullets, falling back to the basename only when neither title nor prose exists, `validateOptions` of the source generation's option boundary [[self-hosting-17](#self-hosting-17)], and `createRuntime` validating the configured options it receives, or a historical schema-1 argument's `captainOptions`, through that boundary before calling the linked default factory once with nothing else — a current entry additionally advertising `artifactSchema: 4`, a `runtimeProfile` holding exactly `kind` `shared-factory` and, as `compat`, the linked factory's own captured `{ artifactSchema, runtimeAbi }` compatibility record rather than any compiler-internal contract name, and the declared concurrent-role sets, empty where none is declared, and returning that factory call's runtime unchanged, while a historical `Players` source's entry wraps sessions passed to `init` and optional `restore` so a lowercased runtime player id maps back to its declared form and unknown ids and every other port, runtime member, and optional capability cross unchanged. |
| No linked output override is supplied, the entry path does not alias the raw source, and two distinct declared role names collide case-insensitively. | Fail entry-module emission closed with a diagnostic. |

#### self-hosting-17

When emitting an entry's option boundary, the emitter shall apply this capability-based decision without inferring an option schema, invoking the runtime constructor, or using package version, date, or function arity ([DR-044](../decisions/044-artifact-owned-entry-options.md), [DR-077](../decisions/077-playbook-schema-4-adoption.md)):

| Linked artifact | Entry validation and construction |
| --- | --- |
| Current artifact exports callable `validateOptions` | Import that function statically, require its TypeScript return type to satisfy the linked factory's configured-options type, and forward its synchronous validated snapshot unchanged as the factory's one argument; the linked validator owns requiredness, defaults and JSON validation, including treating absent `undefined` as an empty option slice and rejecting null. |
| Current artifact, new or retained, exports no callable `validateOptions` | Fail. |
| Historical `Players` generation | Retain the existing fail-closed allowlist accepting only nonempty string `cwd` for a script workflow and no options otherwise, including absent-slice acceptance and script-only `process.cwd()` defaulting. |

#### self-hosting-18

Where a full link is requested without a linked output override, when executing that link, the compiler shall apply the public validator contract as follows:

1. Tell the link Coder that a current entry requires the synchronous pure `validateOptions` contract [[self-hosting-17](#self-hosting-17)].
2. Use `slc check link` with `--original` [[cli-54](cli.md#cli-54)] to select the entry outcome [[self-hosting-15](#self-hosting-15)] from the GEARS role declaration and the original input. Apply the remaining checks only for a current entry that will be emitted.
3. Include missing or non-callable exports, invalid accepted probe results, and strict validator-to-factory type incompatibility using the real linked and declared FSM filenames as ESM roots while preserving their relative imports in the bounded same-Coder repair loop [[compiler-playbooks-10](compiler-playbooks.md#compiler-playbooks-10)].
4. Probe only absent or empty option slices and universally invalid non-object inputs, allow validation rejection where real required options are unknown, and require accepted results to be plain JSON records without calling the runtime constructor or inventing a valid required catalog.
5. Recheck the actual output before link acceptance and preserve ordinary input protection.

#### self-hosting-23

Where a linked artifact will be imported by a current entry [[self-hosting-15](#self-hosting-15)], when the slc command decides whether to accept that artifact, the command shall require its default factory to carry as its own property the exact immutable compatibility record of artifact schema 4 and runtime ABI 1 [[verification-21](verification.md#verification-21)], even where that schema decision classifies a factory without the record as historical, and shall dispose of a factory without it before writing any post-link verification suite, verification support file or registry entry ([DR-024](../decisions/024-playbook-10-schema-3-adoption.md), [DR-077](../decisions/077-playbook-schema-4-adoption.md)):

| Linked artifact | Disposition |
| --- | --- |
| Newly executed link | Apply the public link phase’s bounded mechanical repair before acceptance [[compiler-playbooks-10](compiler-playbooks.md#compiler-playbooks-10)]. |
| Retained bundle being completed | Refuse completion with the diagnostic [[completion-3](completion.md#completion-3)]. |

#### self-hosting-25

Where a full link or a completion will write a registry entry of either generation [[self-hosting-15](#self-hosting-15)], when the slc command has prepared the entry's content, the command shall require that content to pass the compiler-owned strict check as the module at its intended path, importing the actual linked factory [[verification-33](verification.md#verification-33)], before writing any post-link verification suite, verification support file or registry entry:

| Route | Disposition of a finding |
| --- | --- |
| Full link | Fail deterministic completion with the diagnostic before publication and call no agent for it. |
| Completion | Refuse completion with the diagnostic [[completion-3](completion.md#completion-3)]. |

- A historical entry whose option allowlist [[self-hosting-17](#self-hosting-17)] yields options the factory's type does not accept is such a finding.

### Immutable definition adoption

#### self-hosting-11

When the SLC repository maintains the reserved meta-pipeline’s Playbook definition set, it shall accept the dependencies, shared definitions, reviewed artifacts and pins only as one current set verified from a clean registry install without a sibling checkout ([DR-011](../decisions/011-playbook-1-0-captain-contract-adoption.md), [DR-024](../decisions/024-playbook-10-schema-3-adoption.md), [DR-027](../decisions/027-complete-playbook-10-activation.md), [DR-028](../decisions/028-contract-based-adoption-without-recompilation.md)):

| Part | Acceptance condition |
| --- | --- |
| Playbook | The exact development dependency matches the immutable release resolved by the lock ([DR-061](../decisions/061-consumer-supplied-playbook.md)). |
| Cligent | SLC's ordinary dependency admits its locked release through a single stable caret range with minimum at least `0.41.0` or an exact coordinated candidate [[release-30](release.md#release-30)] with the same minimum base version ([DR-072](../decisions/072-cligent-host-dependencies.md)). The lock satisfies SLC's and Playbook's respective requirements, allowing separate resolutions. |
| Definitions | Synchronize `text2gears`, `gears2fsm`, `link`, `prefix` and their published sidecar-declared local inputs byte-for-byte from the installed release. Include every such input in its semantic closure through SLC's `slc.pin-inputs.json` sidecar [[pinning-17](pinning.md#pinning-17)] without inline `## Pin Inputs` sections ([DR-026](../decisions/026-slc-owned-pin-input-declarations.md)). |
| Bundles and demos | Retain each of the three reviewed shared-factory current meta-phase bundles when its GEARS preserves the definition's `## Compiled execution` section verbatim [[verification-23](verification.md#verification-23)] and its generated verification and independent review pass against the installed engine. Rebuild a bundle through interpreted real-agent runs only if the section is missing or a check fails ([DR-018](../decisions/018-playbook-3-1-adoption.md)). Complete both demo references [[completion-3](completion.md#completion-3)] against that engine and retain each that passes. |
| Pins | Regenerate every corresponding pin in `slc.pins.json` with exact link-target provenance and runtime identities for both `@sublang/playbook` and `xstate` [[pinning-15](pinning.md#pinning-15)]. |
| Contract changes | Require a decision record for a change to the engine's declared contract, any definition's compiled-execution section, or the identifier or semantics of the current controller input and completion contract [[self-hosting-21](#self-hosting-21)]. |

#### self-hosting-21

When adopting a current controller completion contract, SLC shall require the same controller contract in the released Playbook FSM producer and linker definitions adopted together [[self-hosting-11](#self-hosting-11)] ([DR-069](../decisions/069-controller-completion-coverage.md)):

| Definition | Required declaration |
| --- | --- |
| Both `gears2fsm.md` and `link.md` | Each has one top-level Markdown section headed exactly `## Controller completion contract`. Its only nonblank line is the bare, case-sensitive identifier `sublang.playbook.controller-completion.v1`. Ignore apparent headings inside fenced code, block quotes and HTML comments. Keep this identifier across revisions that preserve the following semantics. A change to those semantics requires a new identifier in both definitions and an SLC decision to support it. |
| `gears2fsm.md`, controller decision class and result-field rule | The decision output carries the selected `guard`, its declared selection fields, and a required, host-owned `settlement` that a guard or evidence action may validate without listing it as a GEARS selection field. Its required members are `status` (`ok`, `rejected`, or `failed`), `facts` (a string array), and `unresolvedEffects` (a list of validated effect records). Both arrays may be empty. Controller prose invocations return their declared outcome without decision settlement. |
| `gears2fsm.md`, controller selection and entry | On `start`, `switch`, and `deliver`, the controller supports `attachmentIds` as an optional selection of unique supplied identifiers of the form `sha256:` followed by 64 lowercase hexadecimal digits. A result that explicitly declares the field in its required-output clause requires it. Where the controller supports host injection, an injected acting decision enters through the public `PARSED_ACTION` event's `decision` payload and reaches the decision invocation as `parsedDecision`, preserving the chosen `action` and its permitted payload. |
| `link.md`, controller adjudication | The linker follows the producer’s controller types. The adapter takes an injected selection from `parsedDecision` without a new decision call, validates the selection’s required fields and the port's settlement before resolving the invocation, and returns the agreed decision output by projecting `action` to `guard` once, preserving the permitted payload and adding `settlement`. A malformed settlement rejects the invocation. An injection selects an existing declared guard. |

## Verification

### Meta-pipeline runs

#### self-hosting-4

Where a fixture reserves an `slc` pipeline that chains `text2gears` and `gears2fsm` and a `link.md` emitting `playbook`, when meta-pipeline acceptance runs, the slc command shall produce the required outcome for each case ([DR-014](../decisions/014-cwd-output-invocation-defaults-entry-emission.md)):

| Case | Required outcome |
| --- | --- |
| Run `slc slc <definition>` and then the same run with an explicit `--link <target>`. | Stop at the canonical `fsm` object on the first run [[self-hosting-13](#self-hosting-13)] and produce the canonical `playbook` artifact on the second [[self-hosting-1](#self-hosting-1)]. Verify that the artifact resolves to a `createPlaybookRuntime` factory [[self-hosting-3](#self-hosting-3)]. |
| The `slc` reference itself does not resolve. | Fail the run [[self-hosting-2](#self-hosting-2)]. |

#### self-hosting-5

Where the reserved `slc` resolves to the meta-pipeline definitions `@sublang/playbook` provides — whose `link.md` declares no `## Link Targets` — when the user runs `slc slc <definition> --link <target>`, the slc command shall chain those shared definitions [[self-hosting-2](#self-hosting-2)] and link the result to a `playbook` artifact [[self-hosting-3](#self-hosting-3)] at its canonical location under the working directory ([DR-014](../decisions/014-cwd-output-invocation-defaults-entry-emission.md)).

#### self-hosting-7

Where the installed peer’s `link.md` declares no `## Link Targets`, when the user runs `slc playbook <source> --link <target>`, the integration suite shall verify that the public link phase uses that definition [[self-hosting-6](#self-hosting-6)] with the explicit runtime target and writes `<basename>.playbook.ts` in the canonical artifact directory ([DR-014](../decisions/014-cwd-output-invocation-defaults-entry-emission.md)).

#### self-hosting-8

When public compiler acceptance runs from a parent directory and from its `code.playbook/` directory with `code.md` available in each, the integration suite shall verify both invocations in each location:

| Invocation | Required outcome |
| --- | --- |
| `slc playbook code.md --link <target>` | Write `code.gears.raw.md`, `code.gears.md`, `code.fsm.ts` and `code.playbook.ts` through the public compiler host [[self-hosting-6](#self-hosting-6)], each directly in `code.playbook/` without nesting. |
| `slc playbook code.md` | Run the same full-link form against the installed `@sublang/playbook` runtime as the default target [[self-hosting-13](#self-hosting-13)]. |

#### self-hosting-16

Where the `playbook` pipeline can produce a full-link linked artifact, when entry-module acceptance runs, the slc command shall produce the required outcome for each case:

| Case | Required outcome |
| --- | --- |
| `-o` names a relocated or canonical linked artifact | Write no entry module [[self-hosting-15](#self-hosting-15)]. |
| `-o` is absent and the raw source aliases the canonical entry path | Preserve the bundle, preserve the source, omit the entry, and report the omission [[self-hosting-15](#self-hosting-15)]. |
| No linked output override is supplied, the entry path does not alias the raw source, and no two distinct declared role names collide case-insensitively | Write the workflow entry [[self-hosting-15](#self-hosting-15)] default-exporting the source generation's registry entry — a historical `Players` fixture's schema-1 entry, or a `Roles` fixture's current entry advertising `artifactSchema: 4`, a `runtimeProfile` whose own `kind` is `shared-factory` and whose `compat` is the linked factory's own compatibility record by identity, and the declared concurrent-role sets and handing the factory the validated options alone — whose `id` is `<basename>`, importing the linked module by its source-only relative specifier, and whose `createRuntime` hands the host's `callPlayer` port only ids the entry declares: a display-named `Roles` fixture's `requiredRoleIds` are the canonical lowercase role ids its FSM's delegated states name and reach the port unchanged, while a `Players` fixture's `requiredRoleIds` are the verbatim declared names, a lowercased declared id maps back to its declared form, an unknown id passes through, and the runtime's optional capabilities keep their presence [[self-hosting-15](#self-hosting-15)]; the entry performs the compiled workflow with no hand-written wiring through its generation's host [[self-hosting-14](#self-hosting-14)]. |
| No linked output override is supplied, the entry path does not alias the raw source, and two distinct declared role names collide case-insensitively | Fail entry emission with a diagnostic [[self-hosting-15](#self-hosting-15)]. |
| `-o` is absent, the entry path does not alias the raw source, and the link is newly executed for a source with no role declaration or an explicitly empty `Roles:` one | State the public validator requirement to the link phase [[self-hosting-18](#self-hosting-18)] and emit the current entry with empty `requiredRoleIds` and concurrent-role sets [[self-hosting-15](#self-hosting-15)], which a host of the exact six ports constructs, initializes in the session's working directory and runs to its successful end on the installed engine [[self-hosting-14](#self-hosting-14)]. |
| English or Chinese normalized source begins with a `Roles:` declaration; historical source begins with `Players:` | Emit the title and actual prose as `intent`, the title alone where no prose exists, or the basename where neither exists; preserve historical role declarations [[self-hosting-15](#self-hosting-15)]. |
| Normalized source hard-wraps its first prose paragraph, including a line starting with `#` or `-` not followed by whitespace, before a heading or a new list item | Emit the title and the whole paragraph as `intent`, its lines joined with single spaces and nothing after its end included [[self-hosting-15](#self-hosting-15)]. |

#### self-hosting-10

When the integration suite runs `slc slc` and exercises the public pipeline and individual phases through the CLI and another Playbook host against each search-root fixture, it shall verify the resolution matrix:

| Search-root fixture | Reserved pipeline | Public full and named runs |
| --- | --- | --- |
| A vendored `playbook` directory with a stale phase pin | Resolve the vendor and refuse the stale pinned phase [[self-hosting-9](#self-hosting-9)]. | Use the public playbooks and installed peer independently of the vendor and pin [[self-hosting-6](#self-hosting-6)]. |
| No `playbook` directory | Use the installed peer’s meta-pipeline definitions [[self-hosting-9](#self-hosting-9)]. | Use the same installed definitions and helpers as before [[self-hosting-6](#self-hosting-6)]. |
| A vendor with a different runtime | Use the vendor’s definitions [[self-hosting-9](#self-hosting-9)]. | With no runtime override, verify the installed runtime for the pipeline’s nested FSM and link calls, direct host calls to both phases and retained completion [[self-hosting-13](#self-hosting-13)]. Verify the installed definitions and helpers and SLC normalization throughout transformation [[self-hosting-6](#self-hosting-6)]. |

### Artifact-owned option acceptance

#### self-hosting-19

Where real linked modules expose required structured, optional primitive, script, missing, malformed, asynchronous, or runtime-valid but factory-incompatible validator surfaces, when entry emission and an ordinary full-link correction flow run, the integration suite shall verify strict entry typing and validator-to-factory assignability, exact option forwarding, no constructor calls during validation, invalid-input rejection, historical `Players` behavior, and same-Coder repair before acceptance [[self-hosting-17](#self-hosting-17)] [[self-hosting-18](#self-hosting-18)].

#### self-hosting-20

Where a generated current entry requires a structured option, when a host loads and constructs it with that configured slice, the integration suite shall verify successful entry construction with the exact validated option values as the factory's one argument, refusal of missing options before construction, and no provider effects, while a historical `Players` entry retains its `captainOptions` envelope [[self-hosting-15](#self-hosting-15)].

#### self-hosting-24

Where a source has no role declaration or an explicitly empty `Roles:` one, or is a historical `Players` source, when a full compile links it, the integration suite shall verify the required outcome for each case:

| Case | Required outcome |
| --- | --- |
| After bounded repair, a source without `Players` still yields a factory missing its compatibility record or a schema-1 factory over flat options | Fail the link phase with the compatibility diagnostic and write no post-link verification suite, verification support file or registry entry [[self-hosting-23](#self-hosting-23)]. |
| The link newly executed for a `Players` source yields a schema-1 factory whose type rejects the historical entry’s allowed options | Fail deterministic completion with the type diagnostic, call no agent for repair and write no post-link verification suite, verification support file or registry entry [[self-hosting-25](#self-hosting-25)]. |
| A `Players` source over a compatible schema-1 factory | Emit the unchanged schema-1 entry [[self-hosting-15](#self-hosting-15)]. |

### Adoption acceptance

#### self-hosting-22

When the integration suite runs the adoption check on otherwise eligible shared definition sets, it shall verify the following outcomes for adoption of `sublang.playbook.controller-completion.v1`:

| `gears2fsm.md` and `link.md` fixtures | Expected outcome |
| --- | --- |
| Both define the supported identifier in one valid section each. Repeat after editing only prose outside the controller contract. | Accept v1 in both runs [[self-hosting-21](#self-hosting-21)]. |
| Neither file has a top-level contract section. Include fixtures where the declaration appears only inside fenced code, block quotes or HTML comments. | Leave v1 unadopted [[self-hosting-21](#self-hosting-21)]. |
| Only one file declares the contract, either file has a duplicate or malformed section, the identifiers differ, or both declare the same unknown identifier. | Refuse adoption of v1 [[self-hosting-21](#self-hosting-21)]. |

#### self-hosting-12

Where a clean registry install resolves the locked development Playbook and ordinary Cligent dependencies, when adoption acceptance runs, the suite shall verify the complete adoption matrix [[self-hosting-11](#self-hosting-11)]:

- The reserved `slc` reference resolves to the vendored definitions and their published sidecar-declared local inputs, byte-identical to the installed release and covered by the SLC-owned semantic closures.
- All three shared-factory current bundles pass generated verification and independent review, including compiled-execution fidelity wherever declared, and both demo references complete against the installed engine.
- Every pin is current with the exact release's link-target provenance and shared-engine runtime dependency.
- A malformed direct Cligent range, union or minimum base version below `0.41.0` fails. Separate valid Cligent resolutions are accepted.
- A mismatched Playbook dependency, definition, bundle or pin fails acceptance.
