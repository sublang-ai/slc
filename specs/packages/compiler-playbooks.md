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

- Publish `slc-compile`, `slc-normalize`, `slc-text2gears`, `slc-prefix`, `slc-gears2fsm` and `slc-link` individually as public `sublang/<id>` packages on https://spex.sublang.ai with `playbooks/<id>` in `meta.yaml`’s `main` and exact dependencies from `slc-compile` to the five phase releases.
- Build their Sources with the preceding compatible released `slc playbook` and a released Playbook incorporating invoking-state reentry and classified-interrupt text [[1]] [[2]].
- Ship the same Source, compiled modules, companions and `<id>.registry.mjs` under each entry in Spex and npm. The registry exposes its native id and command, intent, schema-4 factory profile, required roles, concurrency, option validation and runtime construction. It loads from the entry and host runtime dependencies without an SLC build manifest, history, repository checkout or an installed sibling phase.
- Require the matching SLC release for script operations. The launcher binds the `slc` option on each entry to its absolute executable path. Other hosts can set the same option or use its default `slc` on the search path. Check tool identity before work and refuse a mismatch.

### Composition

#### compiler-playbooks-2

When called with an entry Source, `slc-compile` shall execute the following sequence in its own Source through literal child calls, advancing only on the expected checked result [[compiler-playbooks-7](#compiler-playbooks-7)]:

| Order | Action |
| --- | --- |
| Prepare | Run the environment and Source checks [[compiler-playbooks-8](#compiler-playbooks-8)]. Start at the entry regardless of the filename, including a name that resembles an intermediate [[pipeline-6](pipeline.md#pipeline-6)]. |
| Normalize | Call `slc-normalize` on raw input or explicit `--normalize`, using the resulting `.text.md` as the Source thereafter [[compiler-7](compiler.md#compiler-7)]. |
| Specify | Call `slc-text2gears` to produce `.gears.raw.md` when optimizing, otherwise `.gears.md`. |
| Optimize | Call `slc-prefix` by default or with `-O` or `--optimize`, retaining the raw GEARS and producing `.gears.md`. Skip only for `--no-optimize` [[compiler-8](compiler.md#compiler-8)]. |
| Compile | Call `slc-gears2fsm` on the accepted GEARS to produce `.fsm.ts`. |
| Link | Call `slc-link` on that FSM with the explicit or default runtime [[self-hosting-13](self-hosting.md#self-hosting-13)] to produce `.playbook.ts`. |
| Finish | Require deterministic completion [[compiler-playbooks-11](#compiler-playbooks-11)] before returning success. |

- Perform every selected child afresh, without consulting or publishing incremental history, selecting pins or interpreting a phase.
- Keep inspectable intermediates under the invocation directory [[pipeline-7](pipeline.md#pipeline-7)] with canonical names [[pipeline-8](pipeline.md#pipeline-8)]. An output override relocates only the linked artifact [[pipeline-15](pipeline.md#pipeline-15)].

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

- Use the global `captain` and flat `players` map. Honor each player's supported `adapter`, `model`, `effort`, `subagentModel`, `subagentEffort` and other Playbook settings without an SLC adapter list or model default.
- Supply the bundled module locations for the requested entry and its dependencies [[compiler-playbooks-1](#compiler-playbooks-1)] independently of user configuration. No `from` is needed. Select only these entries and their agents.
- `slc-compile` has no worker roles. Each phase declares `Coder` and `Reviewer`, bound by `playbooks.<id>.roles.coder` and `playbooks.<id>.roles.reviewer` to player ids. In the absence of an entry use `dev.coder` and `dev.reviewer` respectively. Equal player ids share a conversation within one run. Distinct ids permit independent phases.
- `playbooks.<id>.review` is a phase boolean, off by default. Require complete bindings even with review off and distinct Coder and Reviewer players when on. Refuse missing players, invalid options or unavailable selected agents [[verification-83](verification.md#verification-83)] before work.
- Ignore `slc.config.yaml`, the SLC user config and `SLC_*` variables. Do not seed an SLC config. Refuse `--config` and `--rebuild` with the migration described in [DR-078](../decisions/078-public-compiler-playbooks.md).

#### compiler-playbooks-5

When running `slc playbook <source>` or `slc playbook.<phase>`, the executable and public `runSlc` invocation shall launch only the requested bundled workflow [[compiler-playbooks-1](#compiler-playbooks-1)] in a fresh Playbook session with the selected configuration [[compiler-playbooks-4](#compiler-playbooks-4)] and adoption from other sessions disabled:

- Map the full command to `slc-compile` [[compiler-playbooks-2](#compiler-playbooks-2)] and a named phase to `slc-<phase>` [[compiler-playbooks-3](#compiler-playbooks-3)]. Translate the operands and flags into the request [[compiler-playbooks-6](#compiler-playbooks-6)], retaining phase naming and `-o` [[pipeline-6](pipeline.md#pipeline-6)] [[pipeline-8](pipeline.md#pipeline-8)], standalone pass output and `--upstream` [[pipeline-33](pipeline.md#pipeline-33)] [[pipeline-45](pipeline.md#pipeline-45)], and single-object direct link syntax [[pipeline-12](pipeline.md#pipeline-12)] [[pipeline-18](pipeline.md#pipeline-18)]. Default `playbook.normalize` to `<basename>.text.md` in the artifact directory. Require `--upstream` for `playbook.prefix`. Reject full-only flags on individual phases [[pipeline-37](pipeline.md#pipeline-37)].
- Submit one explicit slash-command turn through Playbook's public session host in the invocation directory, forwarding cancellation [[cli-5](cli.md#cli-5)] and phase progress [[cli-32](cli.md#cli-32)]. Never schedule phases or fall back to directory resolution.
- Take only the requested root's `playbook.trace` event `boss.input.settled` for that turn [[5]], matched by playbook id and the root frame’s own session id at depth zero. Require exactly one terminal result [[compiler-playbooks-7](#compiler-playbooks-7)] with matching terminal kind, successful turn settlement and disposal. Missing, contradictory or uncertain evidence fails closed.
- Map compiled success to paths and exit 0 [[cli-3](cli.md#cli-3)], clarification to the noninteractive report and exit 2 [[clarification-8](clarification.md#clarification-8)], and other failures to stderr and exit 1 [[cli-4](cli.md#cli-4)]. Neither Captain prose nor a child's trace establishes root success.
- `--complete` remains an agentless retained-bundle operation [[completion-1](completion.md#completion-1)] [[completion-2](completion.md#completion-2)].

### Call contract

#### compiler-playbooks-6

When receiving a root or child call, each entry shall accept one text containing a JSON object with the following fields, resolving paths against the absolute session working directory and refusing malformed or inapplicable input before work:

- `source` is the required input path string. For a pipeline, `target` optionally overrides the linked output. For a phase, `target` names its required output.
- The pipeline accepts boolean `normalize` and `optimize`, defaulting to false and true respectively, with raw input always normalized [[compiler-playbooks-2](#compiler-playbooks-2)].
- `upstream` is the required entry Source path for `slc-prefix`. The pipeline, FSM producer and link accept `runtime` as a path with the installed runtime as default [[self-hosting-13](self-hosting.md#self-hosting-13)]. The pipeline and link accept `linkOptions` as an ordered array of `name=value` strings, empty by default.
- The pipeline supplies its children with the path of the current attempt's evidence [[standalone-compilation-8](standalone-compilation.md#standalone-compilation-8)] in `attempt`. A standalone call starts its own attempt. Only a matching active attempt may be joined.
- Use one deterministic text entry event. Pass path and option values through bound script variables as data, including spaces, quotes and shell metacharacters.

#### compiler-playbooks-7

When settling a call, the playbook shall report its outcome as a typed JSON record for that attempt:

| Terminal | Output |
| --- | --- |
| Phase success | `outcome: compiled` and `target`, the absolute path of the accepted product. |
| Pipeline success | `outcome: compiled`, absolute `source` (effective Source), `gears`, `fsm` and `linked` paths, plus `entry` and `manifest` paths exactly when emitted [[compiler-playbooks-11](#compiler-playbooks-11)]. |
| Source clarification | Failure terminal with `outcome: clarification` and the complete `report` naming the original inputs and questions [[clarification-4](clarification.md#clarification-4)]. |
| Other authored refusal | Failure terminal with `outcome: refused`, the failed `phase`, `target` and diagnostic `report` preserving the check cause [[compiler-11](compiler.md#compiler-11)]. |

- Check a child's success against the requested product and this attempt's accepted bytes. Propagate an authored failure through the child error arm [[3]], preserving its record without proceeding.
- A missing or malformed result, a different target, an unexpected pause, cancellation or a host fault stops the run without success. No previous output proves success.

### Protecting the product

#### compiler-playbooks-8

When preparing a request for execution, each workflow shall run SLC script checks [[cli-56](cli.md#cli-56)] on the applicable inputs and outputs before any worker call:

- Prepare the workflow environment [[standalone-compilation-1](standalone-compilation.md#standalone-compilation-1)] [[standalone-compilation-2](standalone-compilation.md#standalone-compilation-2)] with one compatible Playbook and XState pair [[standalone-compilation-3](standalone-compilation.md#standalone-compilation-3)]. Give workers absolute definition and helper locations, writable target, read-only references and authoritative check commands [[verification-75](verification.md#verification-75)].
- Require safe physical targets and derived paths [[phase-execution-39](phase-execution.md#phase-execution-39)] [[phase-execution-42](phase-execution.md#phase-execution-42)], including report files. Record path identities and digests for the original inputs, definitions, helpers, compiler playbooks, upstream products and runtime. These selected inputs take the place of directory pin inputs in the physical checks. Keep each new candidate separate from previously accepted bytes.
- Validate Source role names, scripts and milestones before normalization or text-to-GEARS work [[phase-execution-69](phase-execution.md#phase-execution-69)], GEARS contracts before a GEARS consumer [[phase-execution-60](phase-execution.md#phase-execution-60)], and strict typing, continuation, schema, child calls and transition checks before linking [[phase-execution-64](phase-execution.md#phase-execution-64)] [[phase-execution-66](phase-execution.md#phase-execution-66)].

#### compiler-playbooks-9

When the Coder reports a product, the phase shall require SLC's deterministic checks on the live target before accepting it or submitting it for review [[cli-56](cli.md#cli-56)]:

| Product | Required checks |
| --- | --- |
| Every product | Newly written file of the requested format [[phase-execution-4](phase-execution.md#phase-execution-4)], protected inputs unchanged [[phase-execution-5](phase-execution.md#phase-execution-5)] and safe write scope [[phase-execution-6](phase-execution.md#phase-execution-6)]. |
| Normalized Source | Command conservation against the raw input [[phase-execution-79](phase-execution.md#phase-execution-79)] and valid Source form [[phase-execution-69](phase-execution.md#phase-execution-69)]. |
| GEARS, including the prefix pass | Actor, result and package contracts [[phase-execution-59](phase-execution.md#phase-execution-59)] and fidelity to the entry Source [[verification-25](verification.md#verification-25)]. |
| FSM | Strict types, GEARS conformance, continuation, script, relay, milestone and coverage checks [[phase-execution-55](phase-execution.md#phase-execution-55)], using the selected producer and linker definitions for fresh controller evidence [[verification-88](verification.md#verification-88)]. |
| Link | Resolve matching relative FSM imports to the declared `.ts` object even beside a `.js` sibling, report any extension correction, verify fidelity [[phase-execution-53](phase-execution.md#phase-execution-53)] and require the actual TypeScript object edge [[completion-3](completion.md#completion-3)]. For a planned current entry include its validator and factory compatibility in the link checks [[self-hosting-18](self-hosting.md#self-hosting-18)] [[self-hosting-23](self-hosting.md#self-hosting-23)]. |

#### compiler-playbooks-10

When a phase delegates a transformation, the phase shall settle it in at most three checking rounds with at most two corrections by the same Coder:

1. Require the Coder to return a product under its definition [[phase-execution-2](phase-execution.md#phase-execution-2)], a structured request for clarification [[clarification-1](clarification.md#clarification-1)] or a concrete refusal. Treat `BLOCKED` as refusal and ambiguous Source behavior as clarification without waiting for a Boss reply. Stop on clarification or refusal [[compiler-playbooks-7](#compiler-playbooks-7)].
2. Check the product [[compiler-playbooks-9](#compiler-playbooks-9)]. Admit repair only for demonstrated, correctable defects in this product [[verification-73](verification.md#verification-73)]. Keep informational obligations in diagnostics [[compiler-13](compiler.md#compiler-13)].
3. Only after mechanical acceptance and with review enabled [[compiler-playbooks-4](#compiler-playbooks-4)], ask the bound Reviewer for a read-only assessment. Require an explicit clean verdict or numbered material findings, with evidence for disposition of disputed findings.
4. Return the current round's mechanical or review findings to the Coder for minimal correction and repeat from the product check. Stop on a malformed verdict, cancellation, unavailable evidence for a required gate, environment fault, checker failure or unresolved findings in the third round.
5. Recheck the accepted bytes after review and record controller evidence only on successful FSM production [[verification-88](verification.md#verification-88)]. Audit protected inputs and target safety [[compiler-playbooks-8](#compiler-playbooks-8)] on every exit, including clarification and failure. Report detected changes even after a failed check and never accept an incomplete audit [[compiler-11](compiler.md#compiler-11)].

#### compiler-playbooks-11

When all children have succeeded, `slc-compile` shall run SLC's agentless finalization on this attempt's products:

- Revalidate their identities, required bundle checks and protection during probes [[completion-3](completion.md#completion-3)] [[completion-4](completion.md#completion-4)], including the controller contract receipt for the produced FSM [[verification-88](verification.md#verification-88)].
- For canonical output emit the checked verification support and tests [[completion-5](completion.md#completion-5)] and apply the entry and alias rules [[self-hosting-15](self-hosting.md#self-hosting-15)] with strict typing [[self-hosting-25](self-hosting.md#self-hosting-25)] and initialization and disposal [[verification-79](verification.md#verification-79)]. A relocated link skips entry and test emission [[standalone-compilation-1](standalone-compilation.md#standalone-compilation-1)].
- Publish the managed manifest only for an accepted entry [[standalone-compilation-5](standalone-compilation.md#standalone-compilation-5)]. Keep the previous accepted bundle intact on failure or cancellation and retain the attempt evidence [[standalone-compilation-8](standalone-compilation.md#standalone-compilation-8)] including any restoration failure [[compiler-12](compiler.md#compiler-12)].

## Verification

### compiler-playbooks-12

When an ordinary Playbook host loads the six installed Spex entries and separately the packed npm entries, the integration suite shall verify equal runnable contents and dependencies [[compiler-playbooks-1](#compiler-playbooks-1)], run each phase alone [[compiler-playbooks-3](#compiler-playbooks-3)] and call the pipeline from a wrapper that invokes its own packaging step only on verified success [[compiler-playbooks-7](#compiler-playbooks-7)]:

- Run a raw Source twice, then an entry Source with optimization disabled. Observe the declared call order, fresh work, intermediate names [[compiler-playbooks-2](#compiler-playbooks-2)] and a usable checked bundle [[compiler-playbooks-11](#compiler-playbooks-11)].
- Interrupt an active generated workflow with classified `bossIntent` text and repeat an invoking step, verifying both behaviors in the release artifacts [[compiler-playbooks-1](#compiler-playbooks-1)].
- Relay paths with spaces, quotes, Unicode and shell metacharacters unchanged through calls and scripts and refuse malformed requests before work [[compiler-playbooks-6](#compiler-playbooks-6)].
- Refuse a missing dependency, a tool version mismatch [[compiler-playbooks-1](#compiler-playbooks-1)], a stale target, an unexpected child result and a child failure, without invoking packaging [[compiler-playbooks-7](#compiler-playbooks-7)].

### compiler-playbooks-13

When the installed CLI runs full and named commands through the session host, the system suite shall verify the following cases:

| Case | Assertion |
| --- | --- |
| Per-phase bindings and fragments | Two adapters and different primary and subagent settings reach their selected workers, one shared id preserves continuity and missing players or conflicting review bindings stop before work [[compiler-playbooks-4](#compiler-playbooks-4)]. |
| Old configuration and directory override present | Only the shipped workflows run, the old files and variables have no effect and obsolete flags fail with guidance [[compiler-playbooks-4](#compiler-playbooks-4)] [[compiler-playbooks-5](#compiler-playbooks-5)]. |
| Named commands | Each phase writes its requested target without a workflow entry. Require `--upstream` for `playbook.prefix`, reject multiple FSM operands and full-only flags, and resolve the declared TypeScript object even beside JavaScript [[compiler-playbooks-5](#compiler-playbooks-5)] [[compiler-playbooks-9](#compiler-playbooks-9)]. |
| Settlement | Only the matching root success yields paths and exit 0. A child success followed by root refusal, an absent terminal, uncertain settlement, failed disposal or interrupt fails. An existing unfinished session remains untouched. A nested clarification yields the original-source report and exit 2 [[compiler-playbooks-5](#compiler-playbooks-5)] [[compiler-playbooks-7](#compiler-playbooks-7)]. |

### compiler-playbooks-14

When the integration suite exercises the applicable failure cases directly and through the pipeline, it shall verify each outcome:

| Case | Assertion |
| --- | --- |
| Bad Source, invalid GEARS, invalid input FSM or aliased output | No consuming worker runs [[compiler-playbooks-8](#compiler-playbooks-8)]. |
| Lost command, changed prompt in prefix, invalid FSM transition, incompatible link or missing validator on a planned current entry | The producing phase catches the defect before the next phase [[compiler-playbooks-9](#compiler-playbooks-9)]. |
| Mechanical defect then review finding, followed by a valid correction or another finding | The same Coder makes two corrections, repeated invoking states reenter, review sees only mechanically valid work, and only the clean final product passes [[compiler-playbooks-10](#compiler-playbooks-10)]. |
| Environment error, mutation during a failing probe, missing required evidence or cancellation | No repair or later phase runs [[compiler-playbooks-10](#compiler-playbooks-10)]. The previous accepted bundle remains usable [[compiler-playbooks-11](#compiler-playbooks-11)]. |
| Changed accepted intermediate or entry that fails initialization | Finalization refuses publication and records the failure [[compiler-playbooks-11](#compiler-playbooks-11)]. |

## References

[1]: https://github.com/sublang-ai/playbook/commit/6d05d9f32096da47d5a19d9864d8bfc62ddfbf8d "Playbook invoking-state reentry"
[2]: https://github.com/sublang-ai/playbook/commit/a24eb54e33b06fce241b5a6cdbb1d703fa6d42a1 "Classified interrupt payload"
[3]: https://github.com/sublang-ai/playbook/blob/v23.0.0/slc/gears2fsm.md#nested-playbook-calls "Playbook child results"
[4]: https://github.com/sublang-ai/playbook/blob/v23.0.0/docs/configuration.md "Playbook configuration"
[5]: https://github.com/sublang-ai/playbook/blob/v23.0.0/slc/link.md#L855-L863 "Playbook structured settlement"
