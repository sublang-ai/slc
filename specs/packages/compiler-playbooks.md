<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# compiler-playbooks: Public compiler workflows

## Intent

This package defines the public Playbook compiler, its independently callable phases and the SLC launcher under [DR-078](../decisions/078-public-compiler-playbooks.md).
A host can run each entry directly or as a child of another playbook.
A Source describes a workflow, GEARS states its requirements and an FSM is its executable state machine.
The shared checks apply to products regardless of their caller.
Execution strategies, pins and transport protocols for directory pipelines stay with that runner.

## External Behavior

### Distribution

#### compiler-playbooks-1

When releasing the compiler, SLC shall deliver one reviewed set of runnable workflows:

- Maintain one Source at `packages/<id>/playbooks/<id>/<id>.md` and the format 3 manifest at `packages/<id>/meta.yaml`, with description and license. Set each version to the exact npm version, including any candidate suffix, and publish in dependency order [[release-36](release.md#release-36)].
- Publish `slc-compile`, `slc-normalize`, `slc-text2gears`, `slc-prefix`, `slc-gears2fsm` and `slc-link` individually as public `sublang/<id>` packages on https://spex.sublang.ai with `playbooks/<id>` in `meta.yaml`’s `main` and exact dependencies from `slc-compile` to the five phase releases.
- Build the first set in a clean installation with `@sublang/slc@0.26.0` and the first stable Playbook `23.x` release containing both invoking-state reentry and classified-interrupt text [[1]] [[2]]. Lock the exact build pair and use the installed peer's definitions without a local override. For later sets use the preceding compatible released `slc playbook`. Require both fixes and noninteractive invocation support [[compiler-playbooks-16](#compiler-playbooks-16)] in the release that hosts the packages.
- Ship the same Source, compiled modules, companions and `<id>.registry.mjs` under each entry in Spex and npm. The registry is a package companion that wraps the generated workflow entry with the invocation lifecycle [[compiler-playbooks-16](#compiler-playbooks-16)]. It exposes its native id and command, intent, schema-4 factory profile, required roles, concurrency, option validation and runtime construction. It loads from the entry and host runtime dependencies without an SLC build manifest, history, repository checkout or an installed sibling phase.
- Require the matching SLC release for script operations. The launcher binds the `slc` option on each entry to its absolute executable path. Other hosts can set the same option or use its default `slc` on the search path. Embed the package version in each registry and supply it to `slc check env` [[cli-56](cli.md#cli-56)] independently of the request and user settings. Refuse an incompatible host or mismatched tool before work.

### Composition

#### compiler-playbooks-2

When called with an entry Source, `slc-compile` shall execute the following sequence in its own Source through literal child calls, advancing only on the expected checked result [[compiler-playbooks-7](#compiler-playbooks-7)]:

| Order | Action |
| --- | --- |
| Prepare | Require the environment and Source checks [[compiler-playbooks-8](#compiler-playbooks-8)]. Start at the entry regardless of the filename, including a name that resembles an intermediate [[pipeline-6](pipeline.md#pipeline-6)]. |
| Normalize | Call `slc-normalize` on raw input or explicit `--normalize`, using the resulting `.text.md` as the Source thereafter [[compiler-7](compiler.md#compiler-7)]. |
| Specify | Call `slc-text2gears` to produce `.gears.raw.md` when optimizing, otherwise `.gears.md`. |
| Optimize | Call `slc-prefix` by default or with `-O` or `--optimize`, retaining the raw GEARS and producing `.gears.md`. Skip only for `--no-optimize` [[compiler-8](compiler.md#compiler-8)]. |
| Compile | Call `slc-gears2fsm` on the accepted GEARS to produce `.fsm.ts`. |
| Link | Call `slc-link` on that FSM with the explicit or default runtime [[self-hosting-13](self-hosting.md#self-hosting-13)] to produce `.playbook.ts`. |
| Finish | Request success only after accepting the linked result. Require deterministic completion [[compiler-playbooks-11](#compiler-playbooks-11)] before returning it to the caller. |

- Perform every selected child afresh, without consulting or publishing incremental history, selecting pins or interpreting a phase.
- On success keep inspectable intermediates under the invocation directory [[pipeline-7](pipeline.md#pipeline-7)] with canonical names [[pipeline-8](pipeline.md#pipeline-8)]. An explicit `target` or `-o` designates only the linked artifact [[pipeline-15](pipeline.md#pipeline-15)].

#### compiler-playbooks-3

When invoked independently, each phase shall perform the same checked transformation [[compiler-playbooks-8](#compiler-playbooks-8)] [[compiler-playbooks-9](#compiler-playbooks-9)] [[compiler-playbooks-10](#compiler-playbooks-10)] as a nested call, using the selected definition and its adjacent references [[self-hosting-6](self-hosting.md#self-hosting-6)], restricting worker writes to the requested product [[phase-execution-3](phase-execution.md#phase-execution-3)] and emitting no workflow entry or generated tests:

| Entry | Input → product | Additional input |
| --- | --- | --- |
| `slc-normalize` | Raw text → entry Source | Read-only text-to-GEARS definition |
| `slc-text2gears` | Source → GEARS | None |
| `slc-prefix` | GEARS → GEARS | Original entry Source for fidelity [[verification-25](verification.md#verification-25)] |
| `slc-gears2fsm` | GEARS → FSM | Selected runtime contract |
| `slc-link` | FSM → linked module | Runtime target and link options [[pipeline-14](pipeline.md#pipeline-14)] |

### Agent selection and invocation

#### compiler-playbooks-4

When preparing a public invocation, the SLC launcher shall compose Playbook's `${SPEX_HOME:-$HOME/.spex}/config/playbook.config.yaml` and any repeated `--with <path>` fragments in order, using Playbook's validation and precedence [[4]]:

- Require an existing global config with a working Captain. On a missing file, refuse before starting the session, name the path and explain how to create the Playbook configuration. Never seed it or depend on first opening the IDE.
- Use the global `captain` and flat `players` map. Honor each player's supported `adapter`, `model`, `effort`, `subagentModel`, `subagentEffort` and other Playbook settings without an SLC adapter list or model default.
- Supply the bundled module locations for the requested entry and its dependencies [[compiler-playbooks-1](#compiler-playbooks-1)] independently of user configuration. No `from` is needed. Select only these entries and their agents.
- `slc-compile` has no worker roles. Each phase declares `Coder` and `Reviewer`, bound by `playbooks.<id>.roles.coder` and `playbooks.<id>.roles.reviewer` to player ids. In the absence of an entry use `dev.coder` and `dev.reviewer` respectively. Equal player ids share a conversation within one run. Distinct ids permit independent phases.
- `playbooks.<id>.review` is a phase boolean, off by default. Require complete bindings even with review off and distinct Coder and Reviewer players when on. Refuse missing players, invalid options or unavailable selected agents [[verification-83](verification.md#verification-83)] before work.
- Ignore `slc.config.yaml`, the SLC user config and `SLC_*` variables. Do not seed an SLC config. Refuse `--config` and `--rebuild` with the migration described in [DR-078](../decisions/078-public-compiler-playbooks.md).

#### compiler-playbooks-5

When running `slc playbook <source>` or `slc playbook.<phase>`, the executable and public `runSlc` invocation shall launch only the requested bundled workflow [[compiler-playbooks-1](#compiler-playbooks-1)] in a fresh Playbook session with the selected configuration [[compiler-playbooks-4](#compiler-playbooks-4)] and a private store for that invocation:

- Map the full command to `slc-compile` [[compiler-playbooks-2](#compiler-playbooks-2)] and a named phase to `slc-<phase>` [[compiler-playbooks-3](#compiler-playbooks-3)]. Translate the operands and flags into the request [[compiler-playbooks-6](#compiler-playbooks-6)], retaining phase naming and `-o` [[pipeline-6](pipeline.md#pipeline-6)] [[pipeline-8](pipeline.md#pipeline-8)], standalone pass output and `--upstream` [[pipeline-33](pipeline.md#pipeline-33)] [[pipeline-45](pipeline.md#pipeline-45)], and single-object direct link syntax [[pipeline-12](pipeline.md#pipeline-12)] [[pipeline-18](pipeline.md#pipeline-18)]. Default `playbook.normalize` to `<basename>.text.md` in the artifact directory. Require `--upstream` for `playbook.prefix`. Reject full-only flags on individual phases [[pipeline-37](pipeline.md#pipeline-37)].
- Isolate session data from normal Playbook history even if the config selects a sessions directory. Disable adoption, never resume an existing session and dispose and remove the private store on completion or failure. Retain only the separate compilation evidence [[standalone-compilation-8](standalone-compilation.md#standalone-compilation-8)].
- Pass the original compiler argument vector to the root registry as launcher arguments [[compiler-playbooks-16](#compiler-playbooks-16)], separate from the public request. Submit one explicit slash-command turn through Playbook's public session host in the invocation directory, forwarding cancellation [[cli-5](cli.md#cli-5)] and phase progress [[cli-32](cli.md#cli-32)]. Never schedule phases or fall back to directory resolution.
- Take only the requested root's `playbook.trace` event `boss.input.settled` for that turn [[5]], matched by playbook id and the root frame’s own session id at depth zero. Require exactly one terminal result [[compiler-playbooks-7](#compiler-playbooks-7)] with matching terminal kind, successful turn settlement and disposal. Missing, contradictory or uncertain evidence fails closed.
- For the CLI, map compiled success to paths and exit 0 [[cli-3](cli.md#cli-3)], clarification to the noninteractive report and exit 2 [[clarification-8](clarification.md#clarification-8)], and other failures to stderr and exit 1 [[cli-4](cli.md#cli-4)]. Include the refusal report path and the retained product paths [[compiler-playbooks-7](#compiler-playbooks-7)] when available, without a resume command. Neither Captain prose nor a child's trace establishes root success.
- `--complete` remains an agentless retained-bundle operation [[completion-1](completion.md#completion-1)] [[completion-2](completion.md#completion-2)].

#### compiler-playbooks-15

When a program uses the public npm interface, `@sublang/slc` shall expose the same compiler entries and results as the CLI [[compiler-playbooks-5](#compiler-playbooks-5)]:

- `compilerModules` is a read-only map from the six native ids [[compiler-playbooks-1](#compiler-playbooks-1)] to absolute registry file URLs, suitable for merging into a host's launch modules alongside its own entries. The host owns its root workflow and session.
- `runSlc(argv, options)` accepts the compiler argument strings without `slc` and optional `cwd` (default process working directory), `signal` (abort signal) and `progress` (phase event sink). It uses the same flags and player configuration [[compiler-playbooks-4](#compiler-playbooks-4)] and resolves to a `SlcResult` without printing or exiting. Set `SPEX_HOME` for the embedding process to isolate its Playbook configuration.
- When supplied, send `progress` a `{ kind: "phase-start", phase, target }` event at phase start, with string phase name and planned destination path. On termination send the same fields with `kind` set to `phase-finish` or `phase-fail` and a numeric `elapsedMs`.
- Return `ok`, ordered absolute `outputs` (empty on failure), `diagnostics`, applicable `coverageInformation` [[compiler-13](compiler.md#compiler-13)] and the absolute `report` path when available [[compiler-playbooks-7](#compiler-playbooks-7)]. On clarification return `ok: false`, `outcome: clarification-required` and the decoded `clarification` report [[clarification-4](clarification.md#clarification-4)]. Other refusals include the applicable `cause` [[compiler-11](compiler.md#compiler-11)].
- Keep the `runSlc(argv, deps)` form with `buildSlcDeps` for directory pipelines. Reject injected directory resolvers or executors on public invocations with guidance to pass the options above.

### Call contract

#### compiler-playbooks-6

When receiving a root or child call, each entry shall accept one text containing a JSON object with the following fields, resolving paths against the absolute session working directory and refusing malformed or inapplicable input before work:

- `source` is the required input path string. For a pipeline, omit `target` for the whole canonical bundle in the session working directory’s artifact location [[pipeline-7](pipeline.md#pipeline-7)]. An explicit `target` selects the linked output and skips entry emission [[self-hosting-15](self-hosting.md#self-hosting-15)] and verification suites and support [[verification-2](verification.md#verification-2)], even at the canonical path.
- For a standalone phase, `target` names the requested destination. For a joined child it is the absolute path of that phase’s product in the parent's staging area [[compiler-playbooks-8](#compiler-playbooks-8)]. Only the parent of a joined phase publishes to final destinations [[compiler-playbooks-11](#compiler-playbooks-11)].
- The pipeline accepts boolean `normalize` and `optimize`, defaulting to false and true respectively, with raw input always normalized [[compiler-playbooks-2](#compiler-playbooks-2)].
- `upstream` is the required entry Source path for `slc-prefix`. The pipeline, FSM producer and link accept `runtime` as a path with the installed runtime as default [[self-hosting-13](self-hosting.md#self-hosting-13)]. The pipeline and link accept `linkOptions` as an ordered array of `name=value` strings, empty by default.
- The pipeline supplies its children with the path of the current attempt's evidence [[standalone-compilation-8](standalone-compilation.md#standalone-compilation-8)] in `attempt`. A standalone call starts its own attempt. Only a matching active attempt may be joined.
- Use one deterministic text entry event. Callers serialize the entire object as JSON. For each literal phase call the pipeline requests one complete serialized input from `slc check request` [[cli-56](cli.md#cli-56)] and relays that one retained string as the entire child text. Pass path and option values through bound script variables as data. No template interpolates raw paths into JSON or shell syntax.

#### compiler-playbooks-7

When settling a completed invocation, the compiler entry shall return a typed record with `outcome` and `report`, the absolute path of this invocation’s finalized JSON report [[compiler-playbooks-11](#compiler-playbooks-11)]:

| Terminal and `outcome` | Contents of the report |
| --- | --- |
| Phase success, `compiled` | Accepted `target` path and digest. |
| Pipeline success, `compiled` | Absolute `source` (effective Source), `gears`, `fsm` and `linked` paths and their digests, plus `entry` and `manifest` paths and digests exactly when emitted. |
| Failure, `clarification-required` | The complete structured clarification with original input paths, phase, target and questions [[clarification-4](clarification.md#clarification-4)]. |
| Failure, `refused` | The failed phase, target and applicable `cause` [[compiler-11](compiler.md#compiler-11)]. A pipeline refusal includes `retained`, an array of `{ phase, path, digest }` records naming the absolute evidence paths of this attempt’s accepted products and receipts [[compiler-playbooks-11](#compiler-playbooks-11)]. |

- Include diagnostics and applicable `coverageInformation` on every outcome, carrying child obligations into the pipeline report [[compiler-13](compiler.md#compiler-13)]. Retained files are evidence, never successful outputs.
- Bind each report to its invocation, requested entry and outcome. The caller checks identity, expected product paths and digests before consuming it. The pipeline propagates a failed child's evidence through the error arm [[3]] without invoking another phase.
- The result carries no inline file content. A failure before a report can be written, invalid or stale evidence, cancellation or a host fault is a failed call, never a fabricated terminal record.

#### compiler-playbooks-16

When a host invokes a public compiler entry [[compiler-playbooks-1](#compiler-playbooks-1)] directly or as a child, the SLC registry shall require Playbook's noninteractive lifecycle for that invocation ([DR-078](../decisions/078-public-compiler-playbooks.md)):

1. Refuse before work unless the host supports a single invocation that cannot be saved, restored or adopted, with finalization before settlement. An interruption fails the call.
2. Open once with the entry id, exact request text, absolute session directory, resolved non-secret configuration for this invocation and any launcher arguments [[compiler-playbooks-5](#compiler-playbooks-5)]. Pass these to `slc check env` [[cli-56](cli.md#cli-56)]. Retain its attempt path and bind that path, validated request fields and applicable normalization and optimization flags from the record as workflow inputs. Refuse missing required open values or an unsuccessful open.
3. Preserve the standard `needsBossReply` guard and question binding [[verification-35](verification.md#verification-35)]. Route a pending question directly to finalization without parking, answering or resuming. An unexplained pause fails the call.
4. Require the host to drain work and await finalization exactly once for each opened invocation, children before parents, on terminal return, question, interruption, worker or control error, cancellation or early disposal. Finalize with the attempted outcome, authored output or pending questions and any error [[compiler-playbooks-11](#compiler-playbooks-11)], even with the work signal aborted.
5. Return the finalized outcome [[compiler-playbooks-7](#compiler-playbooks-7)] consistently for root and child calls. A failed audit or finalization precludes success or clarification. Never promote an abort or fault to success.

### Protecting the product

#### compiler-playbooks-8

When preparing a workflow, the compiler shall protect its inputs and destinations from the registry’s `slc check env` [[cli-56](cli.md#cli-56)] through the final audit [[compiler-playbooks-11](#compiler-playbooks-11)]:

- Prepare the workflow environment [[standalone-compilation-1](standalone-compilation.md#standalone-compilation-1)] [[standalone-compilation-2](standalone-compilation.md#standalone-compilation-2)] with one compatible Playbook and XState pair [[standalone-compilation-3](standalone-compilation.md#standalone-compilation-3)]. Supply workers with a record listing absolute paths to the selected definitions and helpers [[self-hosting-6](self-hosting.md#self-hosting-6)], read-only references, the writable candidate and authoritative check commands [[verification-75](verification.md#verification-75)].
- Give each root attempt a fresh staging area for its products, separate from evidence and from any accepted files. Preserve the intended relative layout. A joined phase gets a separate record under the parent and writes only its own candidate.
- Check the safety of candidates, destinations and derived paths [[phase-execution-39](phase-execution.md#phase-execution-39)] [[phase-execution-42](phase-execution.md#phase-execution-42)], including report files. Record identities and digests for the original inputs, definitions, helpers, compiler playbooks, upstream products, local semantic inputs and runtime. These selected inputs take the place of directory pin inputs in the physical checks.
- Before a consuming worker runs, require script checks of Source role names, commands and milestones [[verification-54](verification.md#verification-54)] [[verification-93](verification.md#verification-93)] before normalization or text-to-GEARS work, and GEARS actor, result and package contracts [[verification-47](verification.md#verification-47)] [[verification-29](verification.md#verification-29)] [[verification-68](verification.md#verification-68)] before any GEARS consumer.
- Before linking, check strict types [[verification-33](verification.md#verification-33)], schema and continuation [[verification-21](verification.md#verification-21)] [[verification-35](verification.md#verification-35)], child tags [[verification-45](verification.md#verification-45)], then transition and relay coverage [[verification-6](verification.md#verification-6)] [[verification-39](verification.md#verification-39)] against this run's GEARS or, for a direct call, the compatible sibling if present. Recheck protected inputs after every probe, including failed probes [[completion-4](completion.md#completion-4)].

#### compiler-playbooks-9

When the Coder reports a product, the phase shall require the applicable agentless checks [[cli-56](cli.md#cli-56)] on the live candidate before accepting it or submitting it for review:

| Product | Required checks |
| --- | --- |
| Every product | A newly written regular file of the requested format, unchanged protected inputs [[phase-execution-5](phase-execution.md#phase-execution-5)] and safe write scope [[phase-execution-6](phase-execution.md#phase-execution-6)]. |
| Normalized Source | Command conservation against the raw input [[verification-98](verification.md#verification-98)] and valid Source form [[verification-54](verification.md#verification-54)] [[verification-93](verification.md#verification-93)]. |
| GEARS, including the prefix pass | Actor, result and package contracts [[verification-47](verification.md#verification-47)] [[verification-29](verification.md#verification-29)] [[verification-68](verification.md#verification-68)] and fidelity to the entry Source [[verification-25](verification.md#verification-25)]. |
| FSM | Strict types, schema, continuation, child tags and coverage as for link input [[compiler-playbooks-8](#compiler-playbooks-8)], GEARS conformance [[verification-1](verification.md#verification-1)], script arms [[verification-15](verification.md#verification-15)] [[verification-16](verification.md#verification-16)], milestone and relay fidelity [[verification-95](verification.md#verification-95)] and successful module loading [[verification-73](verification.md#verification-73)]. Use the selected producer and linker definitions for fresh controller evidence [[verification-88](verification.md#verification-88)]. |
| Link | Before checking fidelity, `slc check link` in the producing attempt rewrites only relative `.js` or `.ts` specifiers matching the extensionless declared FSM path to that `.ts` object even beside a `.js` sibling. Report each changed specifier and its replacement. Require strict types [[verification-33](verification.md#verification-33)], imports [[verification-18](verification.md#verification-18)], fidelity [[verification-27](verification.md#verification-27)] and the actual TypeScript object edge [[completion-3](completion.md#completion-3)]. For a planned current entry include its validator and factory compatibility [[self-hosting-18](self-hosting.md#self-hosting-18)] [[self-hosting-23](self-hosting.md#self-hosting-23)]. |

#### compiler-playbooks-10

When a phase delegates a transformation, the phase shall settle it in at most three checking rounds with at most two corrections by the same Coder:

1. Require the Coder to return a product under its definition [[phase-execution-2](phase-execution.md#phase-execution-2)], a structured request for clarification [[clarification-1](clarification.md#clarification-1)] or a concrete refusal. Treat `BLOCKED` as refusal. Stop on clarification or refusal [[compiler-playbooks-7](#compiler-playbooks-7)]. A pending Boss question ends work through the host boundary [[compiler-playbooks-16](#compiler-playbooks-16)] [[clarification-11](clarification.md#clarification-11)].
2. Check the product [[compiler-playbooks-9](#compiler-playbooks-9)]. Admit repair only for demonstrated, correctable defects in this product [[verification-73](verification.md#verification-73)]. Keep informational obligations in diagnostics [[compiler-13](compiler.md#compiler-13)].
3. Only after mechanical acceptance and with review enabled [[compiler-playbooks-4](#compiler-playbooks-4)], ask the bound Reviewer for a read-only assessment. Require an explicit clean verdict or numbered material findings, with evidence for disposition of disputed findings.
4. Return the current round's mechanical or review findings to the Coder for minimal correction and repeat from the product check. Stop on a malformed verdict, cancellation, unavailable evidence for a required gate, environment fault, checker failure or unresolved findings in the third round. A clean verdict applies only to the bytes reviewed.

#### compiler-playbooks-11

When any opened invocation ends, its registry finalizer [[compiler-playbooks-16](#compiler-playbooks-16)] shall run `slc check finish` [[cli-56](cli.md#cli-56)] once to settle that attempt, even on refusal, question, cancellation or host error:

1. Audit the protected identities and write scope [[compiler-playbooks-8](#compiler-playbooks-8)] regardless of earlier failures. Report detected mutations even if a probe failed. Missing evidence, an unsafe path or an incomplete audit overrides a proposed success or clarification [[compiler-11](compiler.md#compiler-11)].
2. On proposed phase success require the last accepted digest and recheck those bytes without modification [[compiler-playbooks-9](#compiler-playbooks-9)], including after review. For a fresh FSM write its controller receipt only after successful verification [[verification-88](verification.md#verification-88)]. For a joined call, promote the candidate and any receipt to the parent’s staged products and retain digest-checked copies in the attempt record [[standalone-compilation-8](standalone-compilation.md#standalone-compilation-8)] before returning success. Preserve the artifact-relative names and directory layout of each product and its receipt, including the FSM receipt under `.slc-verify/` [[verification-88](verification.md#verification-88)]. For a standalone phase, publish to the requested destination.
3. On proposed pipeline success require all selected child reports and matching digests. Check the bundle and receipt again [[completion-3](completion.md#completion-3)] [[verification-88](verification.md#verification-88)], protecting inputs throughout [[completion-4](completion.md#completion-4)]. Unless an explicit linked target was supplied, prepare artifact-local verification support and tests [[verification-2](verification.md#verification-2)] [[verification-4](verification.md#verification-4)] [[verification-5](verification.md#verification-5)] [[verification-90](verification.md#verification-90)] and apply the entry and alias rules [[self-hosting-15](self-hosting.md#self-hosting-15)]. Require strict entry typing [[self-hosting-25](self-hosting.md#self-hosting-25)] and initialization and disposal [[verification-79](verification.md#verification-79)] where an entry is emitted.
4. Publish only checked bytes to their planned locations. Keep restorable copies of displaced files, including managed environment changes, until promotion, final-path checks and the report write all succeed. Publish the managed manifest last among bundle files and only for an accepted entry [[standalone-compilation-5](standalone-compilation.md#standalone-compilation-5)]. On any failure or cancellation before commitment, including during preparation, remove newly published files and restore any displaced files, reporting restoration failures [[compiler-12](compiler.md#compiler-12)].
5. Close the record with the actual disposition and evidence [[standalone-compilation-8](standalone-compilation.md#standalone-compilation-8)], including original-source questions [[clarification-4](clarification.md#clarification-4)] or failure diagnostics. Only the attempt owner discards the staging area, after all joined calls have closed. On pipeline failure, including cancellation, keep the accepted phase copies and receipts in the attempt record. In a refusal report, list only copies that still match their accepted digests and diagnose missing or changed evidence. Return the finalized record [[compiler-playbooks-7](#compiler-playbooks-7)] when available. Never pass off an earlier product as this attempt's result.

## Verification

### compiler-playbooks-12

When an ordinary Playbook host loads the six installed Spex entries and separately the packed npm entries, the integration suite shall verify equal runnable contents and dependencies [[compiler-playbooks-1](#compiler-playbooks-1)], run each phase alone [[compiler-playbooks-3](#compiler-playbooks-3)] and call the pipeline from a wrapper that invokes its own packaging step only on verified success [[compiler-playbooks-7](#compiler-playbooks-7)]:

- Verify the exact locked bootstrap pair for the first release and execute its artifacts with the adopted hosting release [[compiler-playbooks-1](#compiler-playbooks-1)].
- Run a raw Source twice, then an entry Source with optimization disabled. Observe the declared call order, fresh work, intermediate names [[compiler-playbooks-2](#compiler-playbooks-2)] and a usable checked bundle [[compiler-playbooks-11](#compiler-playbooks-11)].
- Interrupt an active generated workflow with classified `bossIntent` text and repeat an invoking step, verifying both behaviors in the release artifacts [[compiler-playbooks-1](#compiler-playbooks-1)].
- Load the registries through the npm `compilerModules` map alongside a private wrapper in its own working directory [[compiler-playbooks-15](#compiler-playbooks-15)]. Require the canonical entry and manifest there when the wrapper omits `target`, and neither for an explicit linked target. Require each joined phase to return its staged path and the pipeline alone to return final paths [[compiler-playbooks-6](#compiler-playbooks-6)] [[compiler-playbooks-7](#compiler-playbooks-7)].
- Relay paths with spaces, quotes, Unicode and shell metacharacters unchanged through calls and scripts and refuse malformed requests before work [[compiler-playbooks-6](#compiler-playbooks-6)].
- Refuse a missing dependency, a tool version mismatch [[compiler-playbooks-1](#compiler-playbooks-1)], a stale target, an unexpected child result and a child failure, without invoking packaging [[compiler-playbooks-7](#compiler-playbooks-7)].

### compiler-playbooks-13

When the installed CLI runs full and named commands through the session host, the system suite shall verify the following cases:

| Case | Assertion |
| --- | --- |
| Per-phase bindings and fragments | Two adapters and different primary and subagent settings reach their selected workers, one shared id preserves continuity and missing players or conflicting review bindings stop before work [[compiler-playbooks-4](#compiler-playbooks-4)]. |
| First run without global configuration or without a usable Captain | Refuse with setup guidance, leave the configuration absent or unchanged and start no worker [[compiler-playbooks-4](#compiler-playbooks-4)]. |
| Programmatic invocation | Exercise `runSlc` with an explicit working directory, isolated `SPEX_HOME`, progress and abort signal. Verify the selected players and the phase name, planned target and event kind at start, with duration added on finish or failure [[compiler-playbooks-15](#compiler-playbooks-15)]. Verify the CLI-equivalent success paths, failure cause and clarification, no process output, and refusal of injected directory executors [[compiler-playbooks-15](#compiler-playbooks-15)]. |
| Old configuration and directory override present | Only the shipped workflows run, the old files and variables have no effect and obsolete flags fail with guidance [[compiler-playbooks-4](#compiler-playbooks-4)] [[compiler-playbooks-5](#compiler-playbooks-5)]. |
| Named commands | Each phase writes its requested target without a workflow entry. Require `--upstream` for `playbook.prefix`, reject multiple FSM operands and full-only flags, and resolve the declared TypeScript object even beside JavaScript [[compiler-playbooks-5](#compiler-playbooks-5)] [[compiler-playbooks-9](#compiler-playbooks-9)]. |
| Settlement | Only the matching root success yields paths and exit 0. A child success followed by root refusal, an absent terminal, uncertain settlement, failed disposal or interrupt fails. An existing unfinished session remains the latest session even with a configured store, and the private store is removed. A nested clarification yields the original-source report and exit 2 [[compiler-playbooks-5](#compiler-playbooks-5)] [[compiler-playbooks-7](#compiler-playbooks-7)]. |

### compiler-playbooks-14

When the integration suite exercises the applicable failure cases directly and through the pipeline, it shall verify each outcome:

| Case | Assertion |
| --- | --- |
| Bad Source, invalid GEARS, invalid input FSM or aliased output | No consuming worker runs [[compiler-playbooks-8](#compiler-playbooks-8)]. |
| Lost command, changed prompt in prefix, invalid FSM transition, incompatible link or missing validator on a planned current entry | The producing phase catches the defect before the next phase [[compiler-playbooks-9](#compiler-playbooks-9)]. |
| Mechanical defect then review finding, followed by a valid correction or another finding | The same Coder makes two corrections, repeated invoking states reenter, review sees only mechanically valid work, and only the clean final product passes [[compiler-playbooks-10](#compiler-playbooks-10)]. |
| Environment error, mutation during a failing probe, missing required evidence or cancellation | No repair or later phase runs [[compiler-playbooks-10](#compiler-playbooks-10)]. The previous accepted bundle remains usable. On cancellation, verify accepted copies survive staging cleanup [[compiler-playbooks-11](#compiler-playbooks-11)] without fabricating a refusal report [[compiler-playbooks-7](#compiler-playbooks-7)]. |
| Host without lifecycle support or missing required open values | Refuse before starting a worker [[compiler-playbooks-16](#compiler-playbooks-16)]. |
| Worker question, worker fault, interruption or disposal while active | Finalize each opened record once, child before parent, without parking or requiring a later script. Verify interruption fails and another host cannot restore or adopt the invocation [[compiler-playbooks-16](#compiler-playbooks-16)]. Preserve the question only on clean audit [[compiler-playbooks-7](#compiler-playbooks-7)]. |
| FSM producer succeeds, then a second production fails | Accept only the first verified receipt and preserve it with the original FSM [[compiler-playbooks-11](#compiler-playbooks-11)]. |
| Prefix refuses after normalization and text-to-GEARS succeed | Restore the reported raw GEARS and effective entry Source in a clean workspace [[compiler-playbooks-7](#compiler-playbooks-7)]. Run `slc playbook.prefix <art-dir>/<basename>.gears.raw.md --upstream <entry-source> -o <art-dir>/<basename>.gears.md` [[compiler-playbooks-5](#compiler-playbooks-5)]. Verify that the named FSM and link phases accept the result in sequence [[compiler-playbooks-3](#compiler-playbooks-3)] and that `--complete` succeeds [[compiler-playbooks-5](#compiler-playbooks-5)]. |
| A link fails after successful GEARS and FSM production | Keep any previous bundle unchanged and verify the saved GEARS, FSM and receipt by digest after staging cleanup [[compiler-playbooks-11](#compiler-playbooks-11)]. Require the refusal report to identify those copies, exclude the failed link [[compiler-playbooks-7](#compiler-playbooks-7)] and show the paths on stderr without a resume command [[compiler-playbooks-5](#compiler-playbooks-5)]. Restore the files together in a clean artifact directory without renaming, verify the receipt still matches its FSM [[compiler-playbooks-11](#compiler-playbooks-11)] and run the link independently [[compiler-playbooks-3](#compiler-playbooks-3)]. |
| Failure or cancellation during promotion | Restore displaced outputs, remove new ones and record any restoration error for a standalone product and a full bundle [[compiler-playbooks-11](#compiler-playbooks-11)]. |
| Changed accepted intermediate or entry that fails initialization, with one damaged evidence copy | Refuse publication on an altered intermediate or initialization failure [[compiler-playbooks-11](#compiler-playbooks-11)]. Exclude any damaged copy from the refusal report with a diagnostic [[compiler-playbooks-7](#compiler-playbooks-7)]. |

## References

[1]: https://github.com/sublang-ai/playbook/commit/6d05d9f32096da47d5a19d9864d8bfc62ddfbf8d "Playbook invoking-state reentry"
[2]: https://github.com/sublang-ai/playbook/commit/a24eb54e33b06fce241b5a6cdbb1d703fa6d42a1 "Classified interrupt payload"
[3]: https://github.com/sublang-ai/playbook/blob/v23.0.0/slc/gears2fsm.md#nested-playbook-calls "Playbook child results"
[4]: https://github.com/sublang-ai/playbook/blob/v23.0.0/docs/configuration.md "Playbook configuration"
[5]: https://github.com/sublang-ai/playbook/blob/v23.0.0/slc/link.md#L855-L863 "Playbook structured settlement"
