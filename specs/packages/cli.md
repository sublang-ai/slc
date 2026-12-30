<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# cli: Command-Line Entry

## Intent

This package specifies the user-facing contract of the published `slc` executable: the command-line entry that runs the compiler and reports its progress and outcome through process streams and exit status, together with the `--version`/`--help` conveniences and cancellation.
The public compiler playbooks own the `playbook` launch and agent contract under [DR-078](../decisions/078-public-compiler-playbooks.md).
The directory configuration, transport, progress injection and watchdog rules here apply only to directory pipelines, including `slc slc`.
For these pipelines this package specifies how the executable wires the `runSlc` core to a concrete host: resolving pipeline references, constructing configured interpreted and compiled execution, passing cancellation and progress, short-circuiting conveniences, and mapping results to process output.
Its verification drives the bin entry end to end over those process, configuration, execution, and cancellation seams with faked dependencies so no real agent runs.
Compile outcomes belong to the `compiler` package, while generic mechanics and execution boundaries belong to the `pipeline` and `phase-execution` packages.
Essential project-specific references are `slc`, this project's compiler CLI whose core `runSlc` API takes an injected pipeline resolver and phase executor for directory pipelines, and Cligent (`@sublang/cligent` [[1]]), the SDK through which the executable reaches coding agents.

## External Behavior

### cli-1

When the user runs `slc` with `--version` or `-v`, the slc executable shall print its version to standard output and exit zero, without resolving a pipeline or executing any phase.

### cli-2

When the user runs `slc` with `--help` or `-h`, the slc executable shall print usage that names the documented invocation forms, public player configuration and `--with` [[compiler-playbooks-4](compiler-playbooks.md#compiler-playbooks-4)], `--complete` for retained-bundle emission without agents or history [[completion-1](completion.md#completion-1)], [[completion-2](completion.md#completion-2)], [[completion-5](completion.md#completion-5)], and the directory pipeline controls `--rebuild`, `--config` and their active configuration including the Coder and optional Reviewer keys and environment variables, with each supported child-model and Ultracode environment variable printed by its exact name [[cli-46](#cli-46)], [[cli-50](#cli-50)], to standard output and exit zero, without resolving a pipeline, advertising the legacy coverage-budget settings as controls [[cli-44](#cli-44)], or executing any phase ([DR-001](../decisions/001-slc-pipeline-layout-naming-invocation.md), [DR-002](../decisions/002-slc-link-phases.md), [DR-006](../decisions/006-slc-configuration-sources.md), [DR-021](../decisions/021-incremental-compilation.md), [[cli-6](#cli-6)], [[cli-7](#cli-7)], [[cli-40](#cli-40)]).

### cli-3

When a run completes successfully, the slc executable shall print to standard output either the paths of the artifacts it wrote — including the `-o` output path when one was given — or `up to date` when directory pipeline incremental selection invoked no phase executor, print every diagnostic returned with the successful run to standard error, including any informational FSM coverage summary [[compiler-13](compiler.md#compiler-13)], and exit zero ([DR-001](../decisions/001-slc-pipeline-layout-naming-invocation.md), [DR-021](../decisions/021-incremental-compilation.md), [DR-023](../decisions/023-host-settled-link-object-imports.md), [[compiler-1](compiler.md#compiler-1)], [[compiler-3](compiler.md#compiler-3)]).

### cli-4

When a run cannot complete — because the invocation or pipeline is rejected, a phase fails, or a phase reports `BLOCKED` — the slc executable shall print the failure report to standard error, naming the failing phase, reason and any known target when a phase is at fault, and exit with a non-zero status ([DR-003](../decisions/003-slc-phase-execution.md), [[compiler-4](compiler.md#compiler-4)]).

### cli-5

While a run is in progress, when the process is interrupted, the slc executable shall cancel the in-flight execution, exit with a non-zero status, and not print a success report.

### cli-32

While a run is in progress, when a phase starts and when it finishes or fails, the slc executable shall report the event on standard error — naming the phase, its target artifact, and, on finish or failure, the elapsed time — and shall additionally report a compiled directory phase's streamed runtime status lines as they occur, keeping standard output reserved for the success report ([DR-019](../decisions/019-compile-progress-stall-watchdog.md), [[cli-3](#cli-3)], [[cli-4](#cli-4)], [[phase-execution-25](phase-execution.md#phase-execution-25)]).

### cli-33

While a directory phase is executing, when no progress has been reported for the 30-second silence bound, the slc executable shall report a heartbeat on standard error naming the running phase and its elapsed time, so silence never exceeds the bound while work is in flight ([DR-019](../decisions/019-compile-progress-stall-watchdog.md)).

### cli-34

Where the directory pipeline stall timeout — a non-blank `SLC_STALL_TIMEOUT` environment variable, otherwise the config file's `stallTimeout` field, otherwise 2400, each in seconds with `0` disabling the watchdog and a value too large to serve as a timer delay refused — elapses while an in-flight agent call reports no activity, the slc executable shall abort that call and fail the run with a failure report naming the phase, its target artifact, and the inactivity duration, rather than waiting indefinitely ([DR-019](../decisions/019-compile-progress-stall-watchdog.md), [DR-043](../decisions/043-stall-watchdog-default-window.md), [[cli-4](#cli-4)], [[phase-execution-36](phase-execution.md#phase-execution-36)]).

### cli-22

Where a config file is present — `slc.config.yaml` in the working directory, `${XDG_CONFIG_HOME:-~/.config}/slc/config.yaml`, or a file named by `--config <path>` — when the user runs a directory pipeline, the slc executable shall take its pipeline search path and its agent and model from that file except where a matching, non-blank environment variable overrides it, so a run is configurable without environment variables ([DR-006](../decisions/006-slc-configuration-sources.md)).

### cli-39

Where `reviewerAgent` or `SLC_REVIEWER_AGENT` selects a supported independent Reviewer, when the user runs a directory pipeline, the slc executable shall enable reviewed compilation using the independently resolved optional Reviewer model, effort, and fast mode; whereas Reviewer model, effort, or fast mode without a Reviewer agent shall refuse the run clearly, and absent Reviewer configuration shall leave execution unreviewed ([DR-022](../decisions/022-two-agent-reviewed-compilation.md), [DR-006](../decisions/006-slc-configuration-sources.md)).

### cli-29

Where no config file exists in the working directory or the user config location and `--config` is not given, when the user runs a directory pipeline, the slc executable shall seed `${XDG_CONFIG_HOME:-~/.config}/slc/config.yaml` with the bundled starter defaults — `agent: claude-code` and `modelDefaults: true` active, Coder model/effort/fast mode and Reviewer agent/model/effort/fast mode as commented examples so reviewed compilation remains disabled — name the created file on stderr, and carry out the run with those defaults, so a first run needs no prior setup ([DR-015](../decisions/015-first-run-config-seeding.md)).

### cli-54

When invoked as `slc check` on a machine or module, the CLI shall run the selected check on the supplied files without agents or transformations:

| Operation | Check |
| --- | --- |
| `types <target>` | Strict types [[verification-33](verification.md#verification-33)]. |
| `fsm <gears> <fsm> [runtime-contract]` or `fsm <fsm> [--runtime <path>]` | Strict types, loading, schema, continuation and child suspension [[verification-33](verification.md#verification-33)] [[verification-72](verification.md#verification-72)] [[verification-21](verification.md#verification-21)] [[verification-35](verification.md#verification-35)] [[verification-45](verification.md#verification-45)]. With GEARS, require conformance, scripts, milestones, transition coverage and relays [[verification-1](verification.md#verification-1)] [[verification-15](verification.md#verification-15)] [[verification-16](verification.md#verification-16)] [[verification-95](verification.md#verification-95)] [[verification-6](verification.md#verification-6)] [[verification-39](verification.md#verification-39)]. The single-file form uses compatible sibling GEARS when present. |
| `link <linked> <fsm> [--original <path>]` | Strict types, imports, fidelity and the actual TypeScript FSM edge even beside JavaScript [[verification-33](verification.md#verification-33)] [[verification-18](verification.md#verification-18)] [[verification-27](verification.md#verification-27)] [[completion-3](completion.md#completion-3)]. With `--original`, determine entry eligibility from the sibling GEARS, canonical entry path and original input [[self-hosting-15](self-hosting.md#self-hosting-15)]. For a current entry check the validator and factory [[self-hosting-18](self-hosting.md#self-hosting-18)] [[self-hosting-23](self-hosting.md#self-hosting-23)]. Report an incorrect object import without editing it. |
| `entry <entry> <fsm>` | Entry typing [[self-hosting-25](self-hosting.md#self-hosting-25)] and initialization and disposal [[verification-79](verification.md#verification-79)]. |

- Check the FSM against the supplied runtime or the installed default [[self-hosting-13](self-hosting.md#self-hosting-13)]. For `fsm`, select the installed producer and linker definitions [[verification-88](verification.md#verification-88)] unless `--definitions <directory>` or its existing producer spelling `--producer-definitions <directory>` follows the operands.
- Reject both together, a missing directory argument or use on another operation with usage naming both forms.

### cli-56

When invoked by a script or directly, `slc check` shall also provide the following agentless operations on explicit operands, independently of SLC configuration ([DR-078](../decisions/078-public-compiler-playbooks.md)):

| Operation | Effect |
| --- | --- |
| `definition <phase>` | For `normalize`, `text2gears`, `prefix`, `gears2fsm` or `link` print the selected definition’s absolute path for the Coder to resolve adjacent references [[self-hosting-6](self-hosting.md#self-hosting-6)]. Accept `runtime` for the default runtime path [[self-hosting-13](self-hosting.md#self-hosting-13)]. For FSM production validate the producer and linker pair [[verification-88](verification.md#verification-88)]. |
| `input [--target <path>]… <file>…` | Require each destination to be absent or a single-link regular file, outside reserved `.slc` and `.slc-verify` directories and physically distinct from inputs and other destinations. Print one fingerprint of the ordered input files’ contents. Fail on missing or unreadable files. |
| `input --same <fingerprint> <file>…` | Succeed silently on a match. Fail if an input is missing, unreadable or changed. |
| `source <source>` | Check role names [[verification-54](verification.md#verification-54)], commands and milestones [[verification-93](verification.md#verification-93)]. |
| `normalized <raw> <source>` | Check Source form and command preservation [[verification-98](verification.md#verification-98)]. |
| `gears <gears> [source]` | Check actor, result and package contracts [[verification-47](verification.md#verification-47)] [[verification-29](verification.md#verification-29)] [[verification-68](verification.md#verification-68)] and fidelity when given a Source [[verification-25](verification.md#verification-25)]. |

- Print paths and fingerprints without a trailing newline.
- For runtime-dependent checks [[cli-54](#cli-54)], use the Playbook/XState pair from the compiler installation [[standalone-compilation-3](standalone-compilation.md#standalone-compilation-3)]. Prepare the workflow environment [[standalone-compilation-2](standalone-compilation.md#standalone-compilation-2)] for canonical artifacts. For files elsewhere check the actual module format and imports in place. Refuse unresolved or mismatched dependencies without changing the surrounding project [[standalone-compilation-3](standalone-compilation.md#standalone-compilation-3)].

### cli-57

When reporting a `slc check` operation [[cli-54](#cli-54)] [[cli-56](#cli-56)], the CLI shall distinguish the following outcomes [[verification-73](verification.md#verification-73)]:

| Exit | Output |
| --- | --- |
| 0 | Requested value, silent match or a JSON check result on stdout with empty `findings` and a separate `information` array for any coverage obligations. |
| 1 | Demonstrated file defects only. Failures while loading or running the file count as defects unless a package the file or its helpers import by name cannot be resolved or the checker’s own environment is at fault. Write JSON with nonempty `findings` and independent `information` to stdout. |
| 2 | Usage, unsafe destination, unreadable or changed input, missing evidence, environment or checker fault. Any such failure known at report time takes precedence over file defects. Write a single-line reason without `findings` to stdout for the calling script. Send any additional detail to stderr. |

- Bound diagnostic output on stdout to Playbook’s 16,384 UTF-8 bytes [[2]]. For oversized reports keep a valid JSON summary prioritizing findings with an omitted count, send full diagnostics to stderr and preserve the exit status.
- For checks that execute the file, wait for the worker to exit cleanly before reporting success. If the check finds a file defect, report immediately without waiting for background work started by the file. Apply the same failure rule to uncaught exceptions, unhandled rejections and attempts by the file to exit the worker.
- At the five-minute verification deadline, report a file defect if the worker has reported success but work started by the file keeps it running. Without a complete report, report a checker fault.

## Internal Behavior

### cli-6

When resolving a directory pipeline reference other than the reserved `slc` [[self-hosting-9](self-hosting.md#self-hosting-9)], the executable shall resolve it to the directories named `<reference>` directly under each pipeline search root — taking the roots from a non-blank `SLC_PIPELINE_PATH` environment variable (an OS path-list), otherwise from the config file's `pipelinePath` sequence when present, otherwise the working directory, and resolving relative roots against the working directory — and supply those candidates to `runSlc` so that exactly one is required and zero or many is refused ([DR-001](../decisions/001-slc-pipeline-layout-naming-invocation.md), [DR-006](../decisions/006-slc-configuration-sources.md), [[pipeline-16](pipeline.md#pipeline-16)]).

### cli-7

Where a directory pipeline’s resolved agent — a non-blank `SLC_AGENT` environment variable, otherwise the config file's `agent` field — names one of the Cligent agent adapters the executable registers — `claude-code`, `codex`, or `opencode` — and the resolved model — a non-blank `SLC_MODEL`, otherwise the config file's `model` field — optionally names a model, the resolved effort — a non-blank `SLC_EFFORT`, otherwise the config file's `effort` field — optionally names a reasoning effort the selected agent supports per Cligent's adapter-scoped effort metadata (an unsupported value refuses the run), and the resolved fast mode — a non-blank `SLC_FAST_MODE` holding exactly `true` or `false`, otherwise the config file's boolean `fastMode` field — optionally requests fast mode as a literal, `false` included, that Cligent's adapter-scoped fast-mode capability contract accepts for the selected agent (a literal for an agent that contract reports unsupported refuses the run naming the agent, and any other environment value refuses the run naming the variable, each before any agent call), the executable shall construct the coding-agent transport for that agent CLI through Cligent [[1]] with that model, effort, and fast mode in its call settings — leaving omitted settings to the agent CLI except for explicitly enabled model defaults [[cli-49](#cli-49)] — leaving the agent CLI to read its credentials from the inherited process environment, keeping no adapter capability list of its own wherever Cligent publishes that capability — its one exception being tool-restriction enforcement, for which Cligent publishes no metadata [[phase-execution-31](phase-execution.md#phase-execution-31)] — and shall treat the selection as configuration that does not change phase semantics ([DR-004](../decisions/004-slc-interpreted-phase-execution.md), [DR-006](../decisions/006-slc-configuration-sources.md), [DR-072](../decisions/072-cligent-host-dependencies.md), [[phase-execution-13](phase-execution.md#phase-execution-13)]).

### cli-12

Where neither a non-blank `SLC_AGENT` environment variable nor the config file's `agent` field supplies an agent, or the resolved agent names an agent CLI outside the set [[cli-7](#cli-7)] registers, when the executable prepares a directory pipeline, it shall refuse the run with a diagnostic and execute no phase, applying no implicit default agent ([DR-004](../decisions/004-slc-interpreted-phase-execution.md), [DR-006](../decisions/006-slc-configuration-sources.md), [[cli-4](#cli-4)]).

### cli-20

When the slc executable builds directory pipeline dependencies, the executable shall load configuration from the path given by `--config <path>` when present — disabling discovery — otherwise from the first existing of `slc.config.yaml` in the working directory then `${XDG_CONFIG_HOME:-~/.config}/slc/config.yaml`, and shall apply each loaded value only where the corresponding environment variable does not supply a non-blank value ([DR-006](../decisions/006-slc-configuration-sources.md)).

### cli-21

Where `--config <path>` names a file that does not exist, or a loaded config file is malformed, declares an unknown key, or holds a wrong-typed value, when the executable prepares a directory pipeline, it shall refuse the run with a diagnostic and execute no phase, while a directory configuration discovery miss instead seeds the user config file [[cli-30](#cli-30)] and proceeds from it ([DR-006](../decisions/006-slc-configuration-sources.md), [DR-015](../decisions/015-first-run-config-seeding.md), [[cli-4](#cli-4)]).

### cli-30

When directory configuration discovery finds neither the working-directory `slc.config.yaml` nor the user config file, the executable shall create `${XDG_CONFIG_HOME:-~/.config}/slc/config.yaml` from the starter template bundled with the host — `agent: claude-code` and `modelDefaults: true` set, Coder `model`, `effort`, and `fastMode` plus `reviewerAgent`, `reviewerModel`, `reviewerEffort`, and `reviewerFastMode` as commented examples so reviewed compilation is disabled — report the created path on stderr, load the seeded file, and shall not seed when `--config` is given or when either discovered file exists ([DR-015](../decisions/015-first-run-config-seeding.md)).

### cli-8

When the slc executable runs a directory pipeline, its phase or its link, the executable shall inject into `runSlc` an interpreted executor built on the agent transport — the execution for every unpinned phase — and a compiled-execution factory that runs a current pin whose contract decision selects `legacy`, `composed-v2`, or `current` through its artifact resolved against the pipeline directory, backs each `legacy` and `composed-v2` player port with one configured agent transport per player id while the roleless `current` player port rejects without an agent transport, backs every profile's Captain and judge ports with one shared configured transport, applies the selected model as the default per-player model, and rejects every pin whose contract decision fails before artifact execution without interpreting that pinned phase ([DR-004](../decisions/004-slc-interpreted-phase-execution.md), [DR-005](../decisions/005-slc-self-hosting-meta-pipeline.md), [DR-024](../decisions/024-playbook-10-schema-3-adoption.md), [DR-028](../decisions/028-contract-based-adoption-without-recompilation.md), [[phase-execution-25](phase-execution.md#phase-execution-25)], [[phase-execution-27](phase-execution.md#phase-execution-27)], [[phase-execution-30](phase-execution.md#phase-execution-30)]).

### cli-40

Where a non-blank `SLC_REVIEWER_AGENT` environment variable, otherwise the config file's `reviewerAgent`, supplies the optional Reviewer selection, when the slc executable constructs interpreted and compiled executors for a directory pipeline, the executable shall refuse an unsupported Reviewer adapter or Reviewer model/effort/fast mode without a Reviewer agent, validate a supported optional Reviewer model, adapter-scoped effort, and adapter-scoped fast mode through the same selection rules as the Coder [[cli-7](#cli-7)], lazily wrap each transformation-capable client with a fresh read-only Reviewer per performing call carrying that Reviewer selection in its call settings, preserve separate compiled-player clients, and apply each non-blank environment value over its corresponding flat YAML key independently ([DR-022](../decisions/022-two-agent-reviewed-compilation.md), [DR-006](../decisions/006-slc-configuration-sources.md), [[phase-execution-46](phase-execution.md#phase-execution-46)]).

### cli-35

When the slc executable builds directory pipeline dependencies for a documented invocation form, the executable shall construct a progress reporter that renders phase, streamed-status, and heartbeat events as lines on standard error, inject it into `runSlc` as the run's progress sink, thread it into the compiled-execution factory so streamed runtime status reaches the same reporter, and resolve the stall timeout — a non-blank `SLC_STALL_TIMEOUT` environment variable, otherwise the config file's `stallTimeout` field, otherwise 2400 seconds, `0` disabling — into every agent transport it constructs ([DR-019](../decisions/019-compile-progress-stall-watchdog.md), [DR-043](../decisions/043-stall-watchdog-default-window.md), [[cli-8](#cli-8)], [[cli-32](#cli-32)], [[cli-34](#cli-34)], [[phase-execution-36](phase-execution.md#phase-execution-36)]).

### cli-9

When argv requests `--version`/`-v` or `--help`/`-h`, the slc executable shall handle the request and return a zero exit code before it resolves a pipeline, selects an agent, or invokes `runSlc`.

### cli-10

While `runSlc` is in progress, when the process receives an interrupt, the slc executable shall abort the run through a cancellation signal it passed into `runSlc`.

### cli-11

Where the result is not a source-clarification outcome [[clarification-8](clarification.md#clarification-8)], when `runSlc` returns its result, the slc executable shall, on success, write the produced artifact paths or a directory pipeline’s `up to date` outcome to standard output, write every returned diagnostic to standard error, and return a zero exit code, and otherwise write the failure diagnostics to standard error and return a non-zero exit code ([DR-003](../decisions/003-slc-phase-execution.md), [DR-021](../decisions/021-incremental-compilation.md), [DR-023](../decisions/023-host-settled-link-object-imports.md)).

### cli-44

When the executable resolves verification configuration for directory pipeline compilation, it shall accept legacy flat YAML `coverageMaxInvocations`, `coverageMaxAttempts` and `coverageMaxDurationMs` and corresponding `SLC_COVERAGE_MAX_INVOCATIONS`, `SLC_COVERAGE_MAX_ATTEMPTS` and `SLC_COVERAGE_MAX_DURATION_MS` solely for compatibility [[verification-62](verification.md#verification-62)], applying existing file discovery and strict schema validation [[cli-20](#cli-20)], [[cli-21](#cli-21)] and per-key non-blank environment precedence, and refusing resolved values outside the positive safe integer ranges 1–64, 1–1024 and 1–1,800,000 respectively before verification or phase execution.

### cli-46

When configuring a directory pipeline under [DR-062](../decisions/062-independent-ultracode-configuration.md), the executable shall resolve independent optional Coder `ultracode` and Reviewer `reviewerUltracode` booleans from YAML, overridden respectively by nonblank `SLC_ULTRACODE` and `SLC_REVIEWER_ULTRACODE` holding exactly `true` or `false`, requiring a Reviewer agent for Reviewer settings and leaving omitted switches at their native defaults.

### cli-47

When a directory pipeline role requests Ultracode, the executable shall convey the literal boolean according to installed Cligent’s capability ([DR-062](../decisions/062-independent-ultracode-configuration.md)):

| Capability | Outcome |
| --- | --- |
| Supported | Forward either boolean unchanged. |
| Unsupported adapter | Omit false and refuse true before execution, naming the adapter. |

### cli-49

Where a directory pipeline’s YAML configuration sets `modelDefaults: true`, the executable shall fill each omitted primary model for the Coder and configured Reviewer from Cligent’s `defaultAgentModels(adapter, env, homeDir)`, passing the role’s effective adapter, the run’s environment and its user home (the first nonempty `HOME`, `USERPROFILE`, or OS home), leaving the model unset where Cligent returns none, and taking no subagent model from the result even where it holds one; this is an environment and user-level lookup, not resolution of effective project, working-directory or managed provider settings ([DR-063](../decisions/063-adapter-model-defaults-and-subagent-selection.md), [DR-064](../decisions/064-runtime-owned-model-defaults.md), [DR-074](../decisions/074-subagent-models-only-by-choice.md)).

### cli-50

When resolving Coder or Reviewer subagent configuration for a directory pipeline, the executable shall use the nonblank `SLC_SUBAGENT_MODEL` or `SLC_REVIEWER_SUBAGENT_MODEL` over the corresponding YAML `subagentModel` or `reviewerSubagentModel` and send a subagent model only where that selection names one, with the applicable result ([DR-063](../decisions/063-adapter-model-defaults-and-subagent-selection.md), [DR-074](../decisions/074-subagent-models-only-by-choice.md)):

| Selection | Result |
| --- | --- |
| Neither the variable nor the YAML field set | Send no subagent model on any adapter. |
| `false` | Send no subagent model on any adapter, including where the variable holds `false` over a YAML model. |
| `inherit` or named model | Pass it unchanged to performing calls on a supported adapter, and refuse it before execution with a diagnostic naming the field and adapter on an unsupported adapter. Tool-free controls omit child tuning [[phase-execution-31](phase-execution.md#phase-execution-31)]. |
| Reviewer child setting without a Reviewer agent | Refuse before execution. |

### cli-52

When showing `playbook` compilation help, the executable shall describe automatic preparation of the workflow-owned internal environment [[standalone-compilation-1](standalone-compilation.md#standalone-compilation-1)] and the new `.mjs` entry [[standalone-compilation-4](standalone-compilation.md#standalone-compilation-4)], without presenting an independent/project environment-mode choice.

## Verification

### cli-13

Where no agent is configured, when the slc executable is run with `--version` or `-v`, the slc executable shall print its version to standard output and exit zero without resolving a pipeline, selecting an agent, or invoking `runSlc` [[cli-1](#cli-1)], [[cli-9](#cli-9)].

### cli-14

Where no agent is configured, when the slc executable is run with `--help` or `-h`, the slc executable shall print usage naming the documented invocation forms, public player settings and `--with`, directory-only `--rebuild` and `--config`, and the directory Coder and optional Reviewer config keys and environment variables to standard output and exit zero without advertising legacy coverage settings as controls, resolving a pipeline or selecting an agent [[cli-2](#cli-2)], [[cli-9](#cli-9)].

### cli-15

Where the run succeeds, when the slc executable runs a documented invocation form with an `-o` override, the slc executable shall print the written artifact paths — including the `-o` path — to standard output and exit zero [[cli-3](#cli-3)], [[cli-11](#cli-11)].

### cli-16

Where a run is rejected, a phase fails, or a phase reports `BLOCKED`, when the slc executable runs, the slc executable shall print the failure report — naming the failing phase, reason and any known target when a phase is at fault — to standard error, write nothing to standard output, and exit non-zero [[cli-4](#cli-4)], [[cli-11](#cli-11)].

### cli-38

Where `runSlc` reports an incremental `up to date` outcome for a directory pipeline, when the slc executable completes the run, the slc executable shall print `up to date` to standard output and exit zero [[cli-3](#cli-3)], [[cli-11](#cli-11)].

### cli-42

Where `runSlc` returns a successful result carrying diagnostics including an informational FSM coverage summary, when the slc executable completes the run, the slc executable shall write every returned diagnostic to standard error, keep standard output limited to artifact paths or `up to date`, and exit zero [[cli-3](#cli-3)], [[cli-11](#cli-11)].

### cli-36

Where a run succeeds over faked dependencies, when the slc executable runs a full directory pipeline, the slc executable shall write each phase's start line and its finish line carrying the elapsed time to standard error in execution order, shall write recurring heartbeats naming the phase and its elapsed time while an in-flight phase remains silent across 30-second bounds, and shall keep standard output limited to the written artifact paths [[cli-3](#cli-3)], [[cli-32](#cli-32)], [[cli-33](#cli-33)], [[cli-35](#cli-35)].

### cli-37

Where a faked agent transport stalls after its first event and a short stall timeout is configured, when the slc executable runs a directory pipeline phase, the slc executable shall abort the call once the timeout elapses, print a failure report naming the phase, its target, and the inactivity duration to standard error, write nothing to standard output, and exit non-zero [[cli-34](#cli-34)], [[cli-35](#cli-35)].

### cli-17

While a run is in progress, when the process is interrupted, the slc executable shall abort the run through the cancellation signal, exit non-zero, and print no success report [[cli-5](#cli-5)], [[cli-10](#cli-10)].

### cli-18

Where neither `SLC_AGENT` nor a config file supplies an agent, or the resolved agent names an unsupported agent CLI, when the slc executable runs a directory pipeline, the slc executable shall print a diagnostic to standard error, run no phase, and exit non-zero [[cli-4](#cli-4)], [[cli-12](#cli-12)].

### cli-19

Where `SLC_PIPELINE_PATH` locates the pipeline directory and `SLC_AGENT` with an optional `SLC_MODEL` are configured, when the slc executable runs a directory pipeline, the slc executable shall resolve the reference to that directory and interpret every unpinned phase through the configured agent CLI with that model [[cli-6](#cli-6)], [[cli-7](#cli-7)], [[cli-8](#cli-8)].

### cli-23

Where a config file supplies the agent, model, and pipeline search path and no `SLC_*` variables are set, when the slc executable runs a directory pipeline, the slc executable shall resolve the reference through the file's search path and interpret every unpinned phase through the file's agent CLI with the file's model, writing the artifact and exiting zero [[cli-6](#cli-6)], [[cli-7](#cli-7)], [[cli-22](#cli-22)].

### cli-24

Where both a config file and a non-blank `SLC_AGENT`, `SLC_MODEL`, or `SLC_PIPELINE_PATH` supply the corresponding key — agent, model, or pipeline search path — when the slc executable runs a directory pipeline, the slc executable shall use the environment value over the file value for that key, resolving the reference through `SLC_PIPELINE_PATH` rather than the file's `pipelinePath` and interpreting every unpinned phase through the environment's agent CLI and model rather than the file's [[cli-6](#cli-6)], [[cli-7](#cli-7)], [[cli-20](#cli-20)].

### cli-25

Where `--config <path>` names an existing config file and a different config file sits in the working directory, when the slc executable runs a directory pipeline, the slc executable shall load configuration from the `--config` file and ignore the discovered file [[cli-20](#cli-20)], [[cli-22](#cli-22)].

### cli-26

Where `--config <path>` names a file that does not exist, when the slc executable runs a directory pipeline, the slc executable shall print a diagnostic to standard error, run no phase, and exit non-zero [[cli-21](#cli-21)].

### cli-27

Where a loaded config file is malformed YAML, declares an unknown key, or holds a wrong-typed value, when the slc executable runs a directory pipeline, the slc executable shall print a diagnostic to standard error, run no phase, and exit non-zero [[cli-21](#cli-21)].

### cli-31

Where neither the working-directory `slc.config.yaml` nor the user config file exists and `--config` is absent, when the slc executable runs a full directory pipeline, the slc executable shall create the user config file with active `agent: claude-code` and `modelDefaults: true`, commented `model`, `effort`, `fastMode`, `reviewerAgent`, `reviewerModel`, `reviewerEffort`, and `reviewerFastMode` examples, and no active Reviewer or fast-mode selection, name it on stderr, and complete the run with the seeded Coder selection; where the working-directory file exists, where the user file exists, or where `--config` is given, the slc executable shall create no file [[cli-29](#cli-29)], [[cli-30](#cli-30)].

### cli-41

Where a directory pipeline’s Reviewer configuration is supplied to the config-loader and run-config seams by a strict flat config file and matching environment values, when those seams and the configured executor factories are exercised, each non-blank environment Reviewer value shall override its file value, supported adapter-scoped selections shall lazily build reviewed interpreted and compiled-player execution whose Reviewer calls carry the Reviewer's model, effort, and literal fast mode, and an unsupported Reviewer, a Reviewer fast mode the installed Cligent contract reports unsupported, or Reviewer model/effort/fast mode without Reviewer agent shall refuse before phase execution [[cli-20](#cli-20)], [[cli-39](#cli-39)], [[cli-40](#cli-40)].

### cli-43

Where a directory pipeline’s Coder fast mode is supplied by `fastMode`, `SLC_FAST_MODE`, or both, when the config-loader and run-config seams and the configured executor factories are exercised over faked adapters with the installed Cligent capability contract deciding support, the slc executable shall produce the outcome for the applicable case [[cli-7](#cli-7)], [[cli-20](#cli-20)], [[cli-21](#cli-21)]:

| Case | Required outcome |
| --- | --- |
| Both sources supply a value. | The non-blank environment value wins, and a blank one falls through to the file. |
| A literal `true` or `false` on an agent the installed contract reports supported. | Every interpreted and compiled-player Coder call carries that literal — `false` included — in its call settings, whereas omission leaves it unset. |
| A literal from either source on an agent the installed contract reports unsupported. | The run is refused before any agent call, naming the agent. |
| A file value that is not a YAML boolean. | The run is refused as wrong-typed. |
| An environment value other than exactly `true` or `false`. | The run is refused naming the variable. |

### cli-28

Where a pipeline directory pins a phase to a current compiled `playbook` artifact, when the slc executable runs that phase, the slc executable shall apply the compiled-execution outcome for the applicable case [[cli-8](#cli-8)]:

| Case | Required outcome |
| --- | --- |
| The pin's contract decision selects `legacy`, `composed-v2`, or `current` and the artifact completes. | Write the artifact's declared target, exit zero, use the configured agent transport and selected per-player model for any player call, and never invoke the interpreted executor. |
| The pin's contract decision rejects — including exact `@sublang/playbook@9.0.0` on a link target outside any installed engine. | Fail closed before artifact execution without invoking a player transport or the interpreted executor. |

### cli-45

Where configuration files and environment values provide legacy coverage settings, when the integration suite runs a directory pipeline, it shall verify per-key precedence, blank-variable fallback, identical coverage outcomes for valid settings and omitted settings, and refusal of invalid effective values before verification or phase execution [[cli-44](#cli-44)].

### cli-48

When both roles in a directory pipeline use YAML and environment Ultracode settings, the integration check shall verify precedence, exact boolean validation, missing Reviewer rejection, and unchanged omission defaults [[cli-46](#cli-46)], plus exact supported forwarding and adapter-naming errors for unsupported activation [[cli-47](#cli-47)].

### cli-51

When a fresh starter and a hand-authored config drive the directory pipeline executors, the integration suite shall verify the primary default for both roles against the required Cligent release, literal pins at the adapter, the run environment and home reaching the policy, an explicit primary model over its default, and provider selection with missing or disabled opt-in [[cli-49](#cli-49)]; no subagent model at the adapter on each registered adapter for a role that selected none, with `modelDefaults: true` set and Cligent’s result holding one [[cli-49](#cli-49)], [[cli-50](#cli-50)]; and a named model and `inherit` reaching performing calls unchanged beside a default primary, `false` sending none from YAML and from a variable set over a YAML model, and refusal of unsupported child pins naming the setting and adapter [[cli-50](#cli-50)].

### cli-53

When subprocess integration invokes help and compiles fixtures from an empty directory and from beneath projects with absent, compatible and incompatible runtime dependencies, the suite shall verify that help describes the single automatic workflow environment and `.mjs` entry, with no environment-mode selection [[cli-52](#cli-52)].

### cli-55

When integration runs the built `slc check fsm` on a recorded Captain, the suite shall verify these cases:

| Case | Assertion |
| --- | --- |
| Compatible definition pair selected by either option, with and without a stale sidecar | Use the selected pair without creating or changing a sidecar [[cli-54](#cli-54)]. |
| Unsupported later-path obligation, alone and alongside a contradictory local guard | Retain the information on both checks. Exit 0 then 1 with the concrete finding [[cli-57](#cli-57)]. |
| Both options, missing directory argument, or either option on `link` | Report usage for both options [[cli-54](#cli-54)] as a one-line reason on stdout without JSON [[cli-57](#cli-57)]. |

### cli-58

When integration runs the installed checker directly and through Playbook scripts, the suite shall verify these cases:

| Case | Assertion |
| --- | --- |
| Stale SLC configuration and a fresh canonical bundle | Resolve all five definitions, adjacent helpers and runtime, print paths without a trailing newline and prepare the installed runtime pair [[cli-56](#cli-56)]. Pass every machine and module check through entry without agents [[cli-54](#cli-54)]. |
| Multiple inputs and destinations | Print one fingerprint without a trailing newline, match silently, detect reordering, changes and removal, and reject reserved, nonregular or aliased targets without writing [[cli-56](#cli-56)]. Fail with exit 2 and a one-line reason [[cli-57](#cli-57)]. |
| Invalid roles, command or instruction fence, lost command, malformed GEARS results or changed prefix prompt | Identify the defect against the supplied files [[cli-56](#cli-56)] and return findings with exit 1 [[cli-57](#cli-57)]. |
| External project with absent, untyped or explicit package metadata | Follow ESM imports through entry, accept a value export under an unrecognized package `type`, apply ESM resolution even to an erased default interface export, accept a CommonJS helper and refuse a different runtime installation without changing the project [[cli-56](#cli-56)]. |
| CommonJS helper beside malformed `package.json` | Pass `types` on the helper [[cli-54](#cli-54)] and report Node’s refusal to load it through `fsm` with exit 1 [[cli-57](#cli-57)]. |
| FSM importing a `.cts` helper or a `.ts` helper under `type: commonjs` | Exit 1 for a value export or `export {}` and 0 for type-only imports and exports [[cli-57](#cli-57)]. |
| FSM with sibling GEARS or with a custom runtime alone | Detect command drift, child suspension defects and missing continuation inputs even for states named like diagnostic categories [[cli-54](#cli-54)]. Report these and strict type errors as findings with exit 1 [[cli-57](#cli-57)]. |
| Link with an absent FSM edge, a JavaScript sibling or `--original` | Ignore import examples in comments and strings. Report wrong imports without editing. Check compatibility and validator exports for an eligible current entry only, skipping historical GEARS and an entry alias of the original input [[cli-54](#cli-54)]. Pass a valid current link even when the temporary directory is in a CommonJS scope [[cli-57](#cli-57)]. |
| Dynamically loaded helper outside the bundle during an FSM or link check | Resolve XState from the helper [[cli-56](#cli-56)]. Exit 2 for a missing or different installation and 0 for the selected installation [[cli-57](#cli-57)]. |
| Missing imports or type references during typing, FSM loading or loading a link helper | Exit 1 for a missing relative reference, even with a TypeScript sibling. Exit 2 for a missing package known at report time, even with declarations or a concurrent file defect. If only the file defect is known while an unawaited dynamic import is pending, exit 1 immediately. After repair, wait for the import and exit 2 for the missing package [[cli-57](#cli-57)]. |
| FSM or link helper opens a missing file synchronously, with an unawaited promise or with a stream, leaves a rejection unhandled, throws from work scheduled at shutdown, calls `process.exit` or sets a nonzero exit code | Report the file failure with exit 1 in every case [[cli-57](#cli-57)]. |
| Verification deadline before a report or with an interval left running by the FSM or link helper after a successful report | Exit 2 for the missing report and 1 for work keeping the worker alive [[cli-57](#cli-57)]. |
| Forbidden writes during import or validation, failed reads or attempted exit during validation, or missing startup data | Preserve the file and report failed I/O or attempted exit as findings with exit 1. Report missing evidence with exit 2 [[cli-57](#cli-57)]. |
| Unreadable inputs to `types`, `fsm` (including sibling GEARS), `gears` or `link`, missing or changed runtime, or premature checker exit | Exit 2 with the concrete one-line reason on stdout and no findings [[cli-57](#cli-57)]. |
| Oversized UTF-8 findings and a missing Source through Playbook scripts | Retain the same stdout and exit as direct checks. For exit 1 keep valid JSON within 16,384 bytes with findings and an omitted count and send full diagnostics to stderr. For exit 2 retain the missing path [[cli-57](#cli-57)]. |

## References

[1]: https://www.npmjs.com/package/@sublang/cligent "Cligent: Unified TypeScript SDK for AI Coding Agent CLIs"
[2]: https://github.com/sublang-ai/playbook/blob/v23.0.0/slc/link.md#script-execution "Playbook script output"
