<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.27.0] - 2026-12-30

### Added

- Six composable compiler playbooks under `packages/`. Call `slc-compile`
  or a single phase and use the returned paths in a subsequent step.
  The npm and Spex installations share the same checked runnable files.
  [Maintainer instructions](README.md#completing-the-spex-release) cover
  ordered publication and retries after the GitHub and npm release.
- `runCompilerPlaybook` lets another package launch a roleless root with
  SLC’s compiler phases and receive its terminal result, pending questions
  or failure reason.
- `slc check` can locate phase definitions, fingerprint inputs, check output
  paths and validate Source, normalized text and GEARS without agents.
- `slc check fsm <fsm> [--runtime <path>]` checks a machine on its own
  and uses compatible sibling GEARS when available.
- After normalization, `slc playbook <source> --complete --original <path>`
  protects the raw input. If the entry would overwrite that file,
  completion skips the entry and its build manifest.

### Changed

- **Breaking** — `slc playbook`, its named phases and the corresponding
  `runSlc` calls now use a fresh private Playbook session. These workflows
  require a POSIX `sh` on `PATH`, including on Windows. Configure Captain,
  `dev.coder` and `dev.reviewer` in `playbook.config.yaml` and enable review
  per phase. Replace `--config` with `--with` fragments and drop `--rebuild`.
  Public runs ignore SLC settings and write directly to targets. Directory
  pipelines retain SLC settings and incremental builds. See the
  [migration guide](README.md#migrating-public-compilation).
- **Breaking** — `slc playbook <source> --complete` rejects both `--config`
  and `--with`. Drop these flags for agentless completion. It uses the
  installed definitions and ignores SLC configuration, local `playbook`
  directories and `SLC_PIPELINE_PATH`.
- **Breaking** — `slc check` now reserves exit 1 and JSON findings for
  file defects. Usage errors, unsafe paths, unreadable or changed inputs,
  missing evidence and environment or checker failures take precedence.
  They return exit 2 with a single line of plain text on stdout. Reports
  over 16,384 bytes get a JSON summary on stdout and the full report on
  stderr.
- `slc check link` now requires a value import of the checked TypeScript
  FSM. Pass `--original <path>` to check the options validator and runtime
  factory for eligible current entries. Without the flag, the link check
  skips entry validation. It never emits an entry.
- Public builds, standalone checks and `--complete` use the selected FSM
  producer and linker definitions directly. Only directory pipelines
  use recorded controller receipts.
- Require Playbook `^23.0.1` for repeated steps and interrupted requests.

### Removed

- SLC no longer archives phase, agent and checker evidence for each run
  under `<art-dir>/.slc/attempts/<id>/`. A successful build that emits an
  entry records its checks in `<art-dir>/build-manifest.json`. A failed run
  can leave changed files beside the previous manifest.

### Fixed

- `slc check` detects missing XState dependencies in dynamically loaded
  helpers and ignores import examples in comments and strings.
- `slc playbook --with` accepts a complete settings file, including
  [Spex IDE settings](README.md#quick-start), when the shared file is absent.

## [0.26.0] - 2026-12-26

SLC now needs Playbook 23. Playbooks compiled by earlier versions do not run
on Playbook 23: compile them again with this version. To keep running them as
they are, stay on SLC 0.25 with Playbook 21.

### Added

- `slc <pipeline>.<pass> <source>` accepts `--upstream <path>` to name the
  upstream file the pass's output is checked against. That is the file the
  pass's format was produced from, however many passes ran in between: the
  Source for a `gears` pass, the GEARS for an `fsm` pass. The resume line of
  a run that stopped at such a pass includes it. The option is refused when
  it names the pass's own source, and where the run of a pass checked
  against another file fails, the failure report names that file.

- A Source's stated commands and delivery milestones are checked from end to
  end. A command is a blockquote whose paragraph is marked (`$`); the marked
  paragraph may name a placeholder for what the command prints. A malformed
  command or milestone marker is refused with its Source line before any
  agent runs.
  For a raw input such as a `.txt` file, the text SLC normalizes it into must
  state the same commands: one that adds, drops or changes a command is
  refused.

### Changed

- A script step comes only from a command the Source states. A script item
  derived from prose, as the optimize pass wrote it, is refused, and so is an
  FSM script state that does not hand over its command's placeholders as
  `values`: compile such an artifact again.
- Compiled playbooks carry Playbook artifact schema 4 in place of 3. Their
  factory takes the configured options alone, a script step runs in the
  session's working directory, and an emitted entry accepts no `cwd` option of
  its own. Every linked module of a source that declares `Roles:` or no roles
  exports `validateOptions`; a retained one that does not is refused.
- Require Playbook `^23.0.0` in place of `^21.0.0`. The compiler uses the
  published 23.0.0 definitions, with its compiled phase bundles and both demo
  references compiled again for schema 4. The `playbook` pipeline no longer
  has an optimize pass, which guessed commands from prose: state a command in
  the Source instead. Its remaining pass moves each prompt's changing values
  after its instructions, and `--no-optimize` still skips it.
- The demo Sources state their Git command, name their two roles and say how
  each ending is reported.
- `@sublang/slc/verify` exports `declaresCurrentContract` in place of
  `declaresComposedV3`, and names the current profile `current`.
- SLC no longer reads "return" followed by a word in a Source, in English or
  Chinese, as a promised terminal return. Such findings stopped compiles over
  prose that promised none.
- Releases start from a dispatched workflow instead of a pushed tag. The tag
  is created only after the full checks pass, and npm receives the package
  they checked.
- `modelDefaults: true` now fills only the primary model. SLC sends a
  subagent model only where `subagentModel`, `reviewerSubagentModel` or their
  `SLC_*` variables choose one. A config that relied on `modelDefaults: true`
  for a subagent model, the first-run config included, sends none after
  upgrade: the Coder and Reviewer receive no delegation directive, and their
  subagents follow the agent CLI's own defaults. On Claude Code those
  subagents run at the main agent's effort again unless their own definition
  sets one, because Cligent's subagent
  definitions are sent only with a subagent model. To get the earlier behavior
  back, set `subagentModel` for the Coder and `reviewerSubagentModel` for the
  Reviewer to the earlier default: `claude-opus-5-5` on Claude Code or
  `gpt-6.1-sol` on Codex. Set `inherit` instead to delegate on the agent's own
  model. Existing config files are not rewritten, and a subagent model already
  written in one stays in force. `false` still means explicit Off.

### Fixed

- After a failed compile of a changed source, the next run starts from the
  first phase. It used to take a phase output the failed run had written as
  the accepted one, and could fail the same way again.
- A full run with `--link` is refused before its first phase when the
  compile chain's exit format or extension differs from the object source
  `link.md` declares. Such a run used to pass the exit artifact to the link
  step with no link checks and could end successfully. Direct
  `<pipeline>.link` invocations are unchanged.
- The output of a `gears` pass that follows a text-to-GEARS phase in a full
  run is checked for Source fidelity against the Source that phase read. An
  altered authored fragment returns to the pass's Coder for repair, or fails
  the pass, instead of reaching the next phase.
- The output of an `fsm` pass is checked against the GEARS its FSM was
  produced from, as the producing phase's output is, and the check operation
  stated to the agent names that GEARS. It used to name the pass's FSM
  source as the GEARS file, and the output had no conformance check. Where the
  pipeline produces FSM from GEARS, a pass run alone on an FSM now needs
  that GEARS, from its `<basename>.gears.<ext>` sibling or `--upstream`, and
  is refused when it is missing or malformed. In a pipeline whose entry
  format is `gears`, the GEARS is the invocation Source, so `--upstream` is
  needed unless that Source is the FSM's `<basename>.gears.<ext>` sibling.
  A phase that produces `fsm` from a format other than `gears` is no longer
  told to run `slc check fsm`.
- A `gears` pass that rewrites text the Source authored, into a script for
  example, now fails at the pass in a full run. `--complete` already
  rejected such a bundle.
- A Source that declares no roles compiles, and completes with `--complete`,
  to an entry a current Playbook host runs: the one an empty `Roles:` already
  gave. It used to get the historical schema-1 entry, which the installed
  Playbook refuses. A `Players:` source is unchanged.
- A linked module whose factory lacks the exact compatibility record is refused
  before the entry that would import it, the generated verification suites and
  their support files are written, in a full run, including one that reuses the
  module, and under `--complete`. Such a run could end successfully with an
  entry the installed Playbook refuses. A run that emits no such entry, because
  the Source declares `Players:`, `-o` moves the module, or the entry would
  overwrite the Source, is unchanged.
- An entry that does not type-check against its linked factory is refused
  before the entry, the generated verification suites and their support
  files are written, in a full run and under `--complete`. Such a failure could
  leave replacements of them behind.
- The generated introspection test pins each script step with its command and
  the steps that follow either exit status. It used to list the step without
  them, so a changed route went unnoticed.

## [0.25.0] - 2026-12-17

### Added

- `slc check fsm` accepts `--definitions <directory>` to check an existing
  FSM against the producer and linker definitions and any recorded receipt.
  Use `--producer-definitions <directory>` for a fresh FSM to check those
  definitions alone and leave the receipt untouched.

### Changed

- Require Playbook `^21.0.0`. Projects that pin Playbook 20 must upgrade.
  The compiler uses the published 21.0.0 definitions with the existing
  compiled phase bundles and both demo references.
- Install the Claude Agent and Codex SDKs directly with SLC. Cligent 0.41
  checks the selected Coder and Reviewer runtimes before the first agent
  call and reports how to repair missing or incompatible installations.
- FSM coverage now rejects defects that can be proved locally, such as a
  declared result with no accepting transition. Checks that depend on
  earlier workflow state can remain open without blocking compilation.
  Find them in `information` on CLI check reports and `coverageInformation`
  on `runSlc` results. Legacy search limits are still validated but no
  longer affect verification or generated tests.
- Before publishing, the release workflow requires GitHub to verify the
  source commit's signature and checks the commit message and release notes.

### Removed

- Removed the Gemini adapter. Replace `gemini` in Coder or Reviewer settings
  with `claude-code`, `codex` or `opencode`. OpenCode requires its own SDK
  and CLI.

### Fixed

- Preserve the original failure cause and diagnostic when a pinned phase
  fails or a later input audit or restoration also fails. Managed Playbook
  runs record the same result in `result.json` when writable.

## [0.24.0] - 2026-11-30

### Changed

- Adopt Playbook 20.0.0 and require the `^20.0.0` peer, so this release no
  longer installs beside Playbook 19. Playbook 20 stores sessions as a
  manifest and a replay log; among the vendored definitions only two
  decision-record citations in `link.md` change. The three compiled phase
  bundles and both demo references are retained with refreshed pins.

## [0.23.0] - 2026-11-18

### Added

- Compile workflows with a workflow-owned ESM environment and a canonical JavaScript entry that Playbook can register directly.
- Retain phase, agent, and checker evidence for each compilation.

### Changed

- Adopt the public Cligent 0.40.0 and Playbook 19.1.0 releases with included Claude and Codex SDKs. Select the agent and model through environment variables.
- Use compiler-owned TypeScript and Node typings to prepare and verify outputs independently of the surrounding Node project.
- Require reachable public-entry evidence for finite FSM checking and preserve explicit Source return contracts.

### Fixed

- Preserve the last successful artifact when a new compilation fails.
- Preserve supported relocated outputs and reject inconsistent runtime or entry metadata.

## [0.23.0-rc.13] - 2026-11-18

### Changed

- Prepare a workflow-owned ESM environment with compiler-owned TypeScript and Node typings, canonical `.mjs` entries, checked runtime identity and safe entry initialization/disposal across parent-directory states.
- Pin coordinated public-registry Cligent and Playbook candidates, automatically acquiring both Codex and Claude SDK runtime stacks; select the Agent and model through environment variables.
- Refresh compatible locked transitive dependencies to remove existing production advisories and unrelated development advisories; retain only the explicitly deferred development-only picomatch advisory, with its raw audit evidence preserved.

## [0.23.0-rc.11] - 2026-11-18

- Supply independently caller-owned startup data through actual actor input; the repository review binds only its own current pinned meta-definition contract, while artifact-authored startup witnesses remain unverified.
- Require actual public-entry/predecessor replay instead of synthetic context restoration, including bounded loops, observed self-reentry, reached-context interrupts into the audited target and finite progress-aware question scheduling.
- Apply configured finite coverage policy consistently to the standalone FSM check and artifact-review commands without constructing an Agent.

- Preserve environment attribution for occupied workflow metadata and established provider routing/proxy refusals.

### Added

- Prepare one workflow-owned environment from the installed Playbook runtime, emit a real JavaScript registry entry and publish an identity-checked build manifest after safe initialization and disposal. Retain per-invocation phase, Agent and checker evidence.

### Changed

- Require coordinated Cligent and Playbook candidates with included Claude/Codex SDKs. Use compiler-owned TypeScript and Node typings, fresh checking contexts and bounded public-entry witnesses without fabricated host authority.

### Fixed

- Require actual initial/public predecessor replay for coverage, retain observed explicit self-reentry, and never restore a solver-created private context as proof.

- Isolate generated modules from ancestor project settings, validate explicit Source terminal returns, preserve the last successful runtime after candidate failure and preserve supported relocated outputs.

## [0.22.0] - 2026-11-15

### Changed

- Adopt Playbook 19.0.0 and require the `^19.0.0` peer. Full compiles now
  produce the reviewable GEARS package form. The three compiled phase
  bundles are retained with updated definitions and pins.

- Check a `gears` artifact in the spec-package form (DR-065): only an item
  with an unquoted `Captain shall` line is an action item mapped to one leaf;
  requirement and test items map to none, a leaf's `sourceItem` matches an
  item ID ignoring ASCII letter case, and a declarative item carrying a
  prompt or `Results:`, a leaf citing one, and IDs equal ignoring case are
  findings. Artifacts in the earlier form stay conformant.
- Report a declarative `gears` item that carries a prompt or `Results:`, and
  item IDs equal ignoring case, where the artifact is produced or consumed
  as well as at conformance, so the phase that can still edit it repairs it.
- Prove a literal child input that relays a list of strings (DR-066): a
  reached array of strings fills a token as its elements joined by `, `, in
  an inline slot or a quoted relay, verified in every reached case; another
  separator, a dropped or altered element, and a list proved only from an
  empty case remain findings.
- Admit an omitted empty labelled relay in reached-case proof (DR-067): an
  invocation keeps the label with an empty value or omits the line, one way
  for every such line; a mixture, and omitting a present value, are findings.

## [0.21.0] - 2026-11-15

### Added

- First-run configs opt into adapter-aware Claude Fable 5.2 / Opus 5.5 and
  Codex GPT-6 Astra / GPT-6.1 Sol model pairs when Cligent supplies
  them for the selected provider.
  Tool-free control turns omit child tuning. Existing configs keep provider
  defaults unless `modelDefaults: true` is set. Independent Coder/Reviewer
  subagent model settings support named pins, `inherit`, and `false`.

- Configure Claude Ultracode independently of effort for Coder and Reviewer
  roles with `ultracode` / `reviewerUltracode` YAML settings and
  `SLC_ULTRACODE` / `SLC_REVIEWER_ULTRACODE` environment overrides.
  Unsupported adapters ignore false and reject true.

### Changed

- Verify the standalone compiler with Claude Agent SDK 0.3.325 (development
  range `^0.3.325`), which supports the seeded Fable 5.2 model. Published
  consumers still supply their SDK independently.

- Require Cligent `^0.39.0` and Playbook `^18.3.1` so the compiler and
  launcher share the same model-selection and Ultracode capabilities.
  Adopt Playbook’s REVIEW output contract for unsettled findings and its
  canonical CODE child-call clause with verifiable commit-scope relays.

### Fixed

- Accept observed reentering result transitions when an acting phase loops
  back to its own working leaf, while rejecting self-targets without reentry.

## [0.20.2] - 2026-11-03

### Changed

- Require Cligent `^0.38.0` and the Playbook peer `^18.1.3`, so an
  application on Playbook 18.1.3 shares one Cligent with the compiler.
  Cligent 0.38.0 admits resuming a Claude session on the provider default
  model and passes the Claude Code executable to model discovery.
- Adopt Playbook 18.1.3 for development. Its compilation definitions are
  unchanged, so the retained compiler and demo artifacts stay as they are
  and only the provenance pins are refreshed.

## [0.20.1] - 2026-11-02

### Changed

- Require Cligent `^0.37.0` and the Playbook peer `^18.1.2`, so an
  application on Playbook 18.1.2 shares one Cligent with the compiler.
  Cligent 0.37.0 raises the Codex runtime floor to 0.159.1, which serves
  `gpt-6.1-sol`.
- Adopt Playbook 18.1.2 for development. Its compilation definitions are
  unchanged, so the retained compiler and demo artifacts stay as they are
  and only the provenance pins are refreshed.

## [0.20.0] - 2026-10-29

### Changed

- Require Playbook `^18.1.0` as a peer so an application and its compiler
  share the application-supplied runtime. npm installs the peer for standalone
  consumers and rejects an incompatible explicit runtime. Development keeps
  the exact Playbook 18.1.0 reference and its reviewed definitions, bundles,
  and provenance pins.
- Adopt Playbook 18.1.0, synchronize its published compilation definitions
  and local inputs, and verify the retained compiler and demo artifacts
  against that engine. The demo now requests SLC 0.20 and Playbook 18.1.

## [0.19.1] - 2026-10-25

### Fixed

- Require Cligent 0.36.1 for bounded recovery from the exact empty-image
  browser-capture error within the original readiness deadline.

### Security

- Adopt Cligent's patched Zod 4.6.6 runtime dependency.

## [0.19.0] - 2026-10-20

### Changed

- **Compiler calls turn native skills off.** Every Coder, Reviewer, compiled
  player, Captain, and judge call asks its agent to turn off, as far as the
  runtime allows, the skills it discovers by itself in project and user skill
  folders, so skills installed there no longer become compiler inputs no pin
  records. Claude Code, Codex, Gemini CLI, and managed OpenCode honor it,
  except that Claude Code subagents still list project and user skills under
  an administrator policy tier that does not merge parent settings; a library
  host's Kimi Code adapter, which has no per-run lever, keeps its native
  skills ([DR-059](specs/decisions/059-compiler-calls-turn-native-skills-off.md)).
  A call the runtime cannot isolate now fails rather than running with native
  skills: Codex with an unreadable skill root or more disabled skill paths
  than the process arguments hold, Gemini CLI when its per-run home or skill
  settings cannot be prepared, and a library host's external-mode OpenCode
  adapter.

- **Adopt Playbook 17.11.0 and Cligent 0.36.0.** Playbook's Captain control
  calls take the same native-skill switch on Cligent 0.36.0, so an install
  again resolves one Cligent shared by the compiler and the host. The vendored
  `text2gears` definition is re-synchronized byte-identically; it keeps the
  compiler's standard Boss-question description, its compiled-execution
  section is unchanged, so the reviewed bundle is retained, and the
  provenance pins are regenerated
  ([DR-028](specs/decisions/028-contract-based-adoption-without-recompilation.md)).
- **The demo installs the coming releases.** Its consumer project declares
  `@sublang/playbook` `^17.11.0` and `@sublang/slc` `^0.19.0`.

## [0.18.1] - 2026-10-19

### Fixed

- Prompt fidelity accepts exact canonical JSON from typed input values while
  retaining whole-template, repeated-token and continuation checks.

- Child-input composition findings distinguish expanded relay rendering from
  authored template omission and omit reached baseline payload snippets.

- Compilation failures identify the final checking round and actual mechanical or
  Reviewer findings without miscounting model calls; correction transcripts retain that origin.

- Coverage guides declared result placeholders read through own data descriptors,
  retaining earlier unresolved fields across later assigned reads within existing bounds.

- Coverage tries newly observed bounded reached-context values before remaining
  static child-output candidates while preserving seeds, search limits and actual replay.

## [0.18.0] - 2026-10-18

### Added

- Optional finite coverage duration ceilings through API, YAML and environment,
  defaulting to five minutes and capped at thirty minutes; smaller derived
  allowances and caller deadlines still apply to checks and emitted tests.

### Fixed

- Coverage interleaves synthetic-null-first and deferred value searches within
  the same finite budget, preserving genuine baselines and actual transition proof.

- Coverage avoids duplicate ordinary-data padding guidance while retaining every
  logical probe charge, distinct shape and actual ordered transition replay.

- Coverage copies ordinary guard-candidate data from a per-probe snapshot while
  retaining descriptor fallback, fresh candidates and unchanged search limits.

- Coverage retains an unresolved child-output descriptor hint across later reads
  of already assigned fields, preserving actual guards and bounded replay.

## [0.17.0] - 2026-10-18

### Added

- Explicit finite coverage budgets through API, configuration and environment,
  with unchanged defaults, actual replay, and a five-minute deadline; generated
  tests and deterministic completion use the selected policy.

## [0.16.9] - 2026-10-18

### Fixed

- Coverage fairly schedules admitted root invocations without expanding replay
  limits or changing actual transition proof.

## [0.16.8] - 2026-10-18

### Fixed

- Coverage discovers source-defined routing identifiers beyond 32 characters,
  preserving actual guards, ordered replay and existing search limits.

- Reached child conformance proves bounded canonical structured JSON relays
  without replacing container types or accepting unobserved payload mappings.

- Literal child conformance preserves reached control values while proving
  optional relays across the existing bounded replay, retaining required
  mappings, actual nonempty payloads and exact authored separators.

## [0.16.7] - 2026-10-18

### Fixed

- Child coverage guides eligible own-data descriptor values and replays successful
  children with absent output, preserving actual guards and finite search limits.

## [0.16.6] - 2026-10-18

### Fixed

- Coverage replays discovered target successors before unrelated queued paths,
  retaining actual ordered transitions and the existing search limits.

## [0.16.5] - 2026-10-18

### Fixed

- Prompt substitution derivation keeps absent values distinct from populated
  relays on other lines with the same quoted shape.

- Coverage falls back to bounded public paths when a selected legacy child
  predecessor cannot be driven directly, retaining real questions, guards and
  target replay.
- Coverage observes missing own-descriptor payload reads as bounded hints,
  retaining actual descriptors, original guards and concrete path replay.

## [0.16.4] - 2026-10-18

### Fixed

- Acting-result coverage preserves every declared field while guiding bounded
  placeholder values from nonempty strings in actual reached context, retaining
  the original result discriminator, ordered guards and replay limits.

- A valid interrupt plan no longer suppresses lawful public entry routes;
  coverage retains the interrupt first and reuses bounded lazy alternatives
  with original guards and actual target replay.
- Public-entry coverage explores finite values of already assigned event fields,
  preserving the first drive, ordered admission, actual context-producing
  transitions and the existing shared probe and replay limits.
- Child-output value guidance satisfies the selected arm before searching for
  earlier-arm exclusions, preserving ordered acceptance, actual target replay
  and the existing shared search limits.
- Coverage can follow successive canonical questions and replies within its
  existing path limits, prioritizing a reached target before unrelated paths
  while retaining honest exhaustion and target-failure diagnostics.
- Generated schema-3 entries accept the configured option slice from the
  current Captain interface; historical Players entries retain their envelope.
- Retained-bundle completion preserves prompt-probe advisories without treating them as verification failures; actual composition and validation failures still block output.
- Child-error coverage distinguishes a bare aborted result from an error or
  failure terminal, preserving target identity, original ordered guards and
  bounded actual replay without inventing optional session data.
- Immutable context reads no longer suppress bounded child-output shape
  guidance, while false context preconditions, ordered guards and actual
  target replay retain their existing limits.
- Raw-child completion coverage includes one compact normalized-error record
  without adding a dependency to emitted checkers, retaining ordered guard
  acceptance, actual target replay and existing search limits.
- Child-output shape hints stay local to the selected guarded arm across
  initial and later padding probes, preserving the original ordered predicate,
  actual target replay and shared search limits.
- Question-wait coverage follows the acting invocation's actual completion
  after entry actions and predecessor work, retaining declared-target and
  canonical question/reply checks.
- Child-output coverage preserves optional own-field absence while guiding
  values and includes both boolean candidates, retaining the same concrete
  ordered guards, actual replay and bounded search.
- Child-output coverage tests a valid unmodified seed before discovering extra
  fields, preserving an absent optional field without weakening ordered guards
  or actual replay.
- Acting-arm coverage replays a validated canonical question and Boss reply
  before refusing guards that need that history. Resumed context stays fixed,
  and the original ordered arm must actually reach its declared target.
- Child-output coverage reuses bounded primitive values read from fixed reached
  context, preserving exact predecessor result identities that are absent from
  artifact literals. Context stays unchanged and unproved paths remain refused.
- Child-output coverage discovers required own-field names before guiding their
  values, so exact-key guards do not exhaust the bounded search beneath an early
  wrong discriminant. Concrete ordered guards and actual XState replay still
  reject contradictory shapes, shadowed arms and outputs beyond four fields.

## [0.16.3] - 2026-10-17

### Fixed

- Literal child-input verification observes scalar values inside initialized
  records without replacing their shape, so a predecessor's nested request
  and report fields can establish exact relay composition. Cyclic or excessively
  deep reads and incomplete multiline quotation remain refused.

## [0.16.2] - 2026-10-16

### Changed

- Align the dependency closure with Cligent 0.34.0 and Playbook 17.10.1,
  including native skill delivery for Playbook hosts, and refresh the
  vendored compiler definitions and provenance pins.

### Fixed

- The role-name check reads nothing inside a code fence until a run of its own character at least as long as the opening closes it, so a four-backtick fence holding triple backticks, a longer tilde fence or a closing run followed by text no longer exposes example `Roles:` text to the check ([[verification-54](specs/packages/verification.md#verification-54)]).

- Schema-3 Boss-question admission now selects scalar or keyed storage from
  actual machine topology and checks reached schema-3 question identity before
  replying, rejecting flat artifacts whose questions are invisible to runtime.

## [0.16.1] - 2026-10-11

### Fixed

- Sources can combine narrative-derived instructions with complete literal
  prompts. Items carrying literals still reject foreign lines, and every
  authored fragment remains conserved; fragment-free items require semantic
  review.
- `--complete` refuses a linked module without a value import of the checked
  TypeScript FSM, such as one importing a stale copy, inlining its own
  machine, or importing the checked FSM only as a type, so the emitted entry
  cannot load machine bytes completion never verified.
- Registry `intent` carries the whole first prose paragraph of the
  normalized source, joining its hard-wrapped lines, instead of a
  mid-sentence fragment of its first line.
- Registry `intent` keeps a lead line opening with `#123` or `-1` as prose
  instead of ending or skipping the paragraph there as a heading or bullet.
- A `Roles:` entry that is not one capitalized word, such as "Business
  Analyst", is refused before any agent runs, with the entry, the rule, and
  the word to write (`BusinessAnalyst`), instead of failing at the machine
  phase after reading "Business" as the role.
- A quoted relay is marked by the parenthesized backticked `>` in any
  language — `` (`>`) `` or `` （`>`） `` — so a Chinese Source writing
  "以引用形式（`>`）附上" passes the Source-fidelity gate without the English
  phrase "in quotes". A blockquote compiled as a relay whose prose lacks the
  marker is named once with the marker to write, instead of as a dropped
  fragment plus a foreign line per relayed line.
- Malformed `Results` label and entry findings name the canonical form to
  write, and `Results：` with a full-width colon is reported as malformed
  instead of silently dropping the item's results.

## [0.16.0] - 2026-10-02

### Added

- `slc playbook <entry-form-source> --complete` checks a retained canonical bundle and emits its registry entry and verification files without agents, configuration seeding, or build history.

### Fixed

- Transition coverage honors explicit English and Chinese output-field clauses without adding fields from outcome prose, while retaining historical Captain descriptions.

- Retained English and Chinese demo machines now publish explicit successful-review and failed-loop-limit terminal kinds, verified through both actual shared-runtime paths, so the live release gate receives the outcome it requires.

- Transition coverage supplies plain and annotated declared result fields
  and replays actual prior role outcomes when nested prerequisites prevent
  direct interrupts from the initial context, preserving dead-route failures.
- Registry descriptions skip structural `Roles:` declarations, preserving
  the actual source title and lead in English and Chinese entries.
- The quick start and English/Chinese demos activate schema-3 registry
  entries with explicit role bindings before invoking their slash commands.
  A supplied demo configuration keeps both language entries and their
  explicitly selected agents in an isolated local home.

## [0.15.1] - 2026-10-02

### Changed

- **Adopt Playbook 17.4.0 and Cligent 0.33.1.** Align the compiler's direct
  dependencies with the host releases for attachments, browser tools, media
  output, and live tool approvals. Playbook's shared workflow catalog adds
  Inspect. These remain runtime and host capabilities; the compiler adds no
  media transport, approval interface, or workflow syntax.
- **Update the demo's consumer requirements** to Playbook `^17.4.0` and
  SLC `^0.15.1`.

## [0.15.0] - 2026-10-01

### Changed

- **Adopts Playbook 17.3.0 and Cligent 0.30.0.** Playbook 17.3 changes no
  vendored definition or sidecar and requires Cligent 0.30, whose Claude
  adapter serves the host-level subagent effort and subagent definitions,
  settings the compiler's own agent does not use, so a compile's queries are
  unchanged. SLC's own Cligent dependency moves to `^0.30.0` with it, so an
  install still resolves one Cligent and one engine instead of a nested second
  copy. The engine still declares ABI 1 and schema 3, so all three bundles and
  both demo references are retained and pins record the new dependency set
  ([DR-028](specs/decisions/028-contract-based-adoption-without-recompilation.md)).

- **The demo installs the coming releases.** Its consumer project declares
  `@sublang/playbook` `^17.3.0` and `@sublang/slc` `^0.15.0`, so it resolves
  one Cligent with the compiler.

## [0.14.0] - 2026-10-01

### Changed

- **Adopts Playbook 17.2.0 and Cligent 0.29.0.** Playbook 17.2 changes no
  vendored definition or sidecar and requires Cligent 0.29, whose Claude
  adapter serves the host-level subagent model, a setting the compiler's own
  agent does not use. SLC's own Cligent dependency moves to `^0.29.0` with
  it, so an install still resolves one Cligent and one engine instead of a
  nested second copy. The engine still declares ABI 1 and schema 3, so all
  three bundles and both demo references are retained and pins record the
  new dependency set
  ([DR-028](specs/decisions/028-contract-based-adoption-without-recompilation.md)).

- **The adapter factory admits Cligent 0.29's adapter typing.** Cligent 0.29
  types each adapter by its subagent-model support as a third `AgentAdapter`
  type argument, so the factory's widest adapter shape now names `string`
  there and every built-in adapter stays assignable. Nothing changes at run
  time.

- **The demo installs the coming releases.** Its consumer project declares
  `@sublang/playbook` `^17.2.0` and `@sublang/slc` `^0.14.0`, so it resolves
  one Cligent with the compiler.

## [0.13.0] - 2026-09-29

### Changed

- **Adopts Playbook 17.1.0 and Cligent 0.28.0.** The vendored `gears2fsm` definition's
  controller contract admits the Captain's payload-free `recover` action
  where a Source declares recovery preparation, which the compilation checks
  already accept, and `link.md` drops the `entryEvent.contextField`
  declaration, since the engine now retries a failed step from its saved
  checkpoint, and has every governed judge prompt state the
  `{ blocked: … }` answer for a result no declared outcome matches. Both
  reach compiled runs through the run-time definition relay. The engine
  still declares ABI 1 and schema 3 and no compiled-execution section
  changed, so all three bundles and both demo references are retained and
  pins record the new dependency set. Playbook 17.1 changes no definition
  and requires Cligent 0.28, whose runtime floors serve the latest models,
  so SLC's own Cligent dependency moves to `^0.28.0` as well and an install
  still resolves one Cligent and one engine instead of a nested second copy
  ([DR-028](specs/decisions/028-contract-based-adoption-without-recompilation.md)).

- **Tests against Claude Agent SDK 0.3.284 and Codex SDK 0.159.0.** The
  locked development SDKs move to the releases Cligent 0.28 tests, so a
  compile run from this repository drives the current agent CLIs (the Agent
  SDK bundles Claude Code 2.1.284). Both stay `devDependencies`; pins record
  the new lockfile.

- **The starter configuration names current models.** The commented
  examples in the first-run `config.yaml`, the README's configuration
  example, and the demo's role-setup example now name `claude-opus-5-5` for
  Claude Code and `gpt-6-sol` for Codex.

- **The demo installs current releases.** Its consumer project declared
  `@sublang/playbook` `^12.2.0` and `@sublang/slc` `^0.7.0`; it now declares
  `^17.1.0` and `^0.13.0`, the versions the demo's instructions run.

## [0.12.0] - 2026-09-27

### Added

- **Compilation-correctness checks accept a recovery-capable Captain.** The
  controller discriminator recognizes exactly two action domains — the seven
  Captain actions `respond`, `resume`, `start`, `switch`, `dismiss`, `deliver`,
  and `runtime`, or those seven plus a payload-free `recover` — so a Captain
  compiled with Playbook's recovery preparation is verified as a controller
  instead of being reported as an ordinary workflow missing its Boss-reply
  wait, and a near-miss diagnostic names the complete domain it was matched
  against ([DR-053](specs/decisions/053-recovery-controller-discrimination.md)).

### Changed

- **Ordered result acceptance exempts a controller's defensive fallback.** A
  decision's final unguarded arm into the parked failure leaf that its final
  unguarded error arm also targets rejects malformed output rather than
  selecting a second action, so coverage no longer reports it as two accepting
  action arms — provided that leaf cannot leave by itself: an unguarded arm
  into any action path, a guarded or nonfinal error arm, or a failure leaf
  carrying an invocation, child states, an `always` or `after` transition, or
  an entry or exit action that raises, sends, or enqueues an event still
  counts ([DR-053](specs/decisions/053-recovery-controller-discrimination.md)).

## [0.11.0] - 2026-09-26

### Changed

- **Adopts Playbook 16.0.0.** The vendored definition set gains the `prefix`
  pass and its `prefix-prompts.mjs` tool, so a default compile runs
  `text2gears`, `optimize`, `prefix`, then `gears2fsm`: each compiled prompt
  opens with its static instructions and ends with the values relayed for
  that run, giving a provider's prompt cache a shared prefix, and
  `--no-optimize` skips both passes. The SLC-owned sidecar declares the
  pass's closure, the definition gate verifies all five definitions, and
  pins record the new dependency set. The engine still declares ABI 1 and
  schema 3 and no compiled-execution section changed, so all three bundles
  are retained
  ([DR-028](specs/decisions/028-contract-based-adoption-without-recompilation.md)).

- **Compiler definitions match the recompiled Playbook workflows.** The
  definition set binds shared calls to the published workflow catalog,
  records accepted outcomes at the next visible state (including parallel
  joins), and links supported parallel groups through the shared engine.
  Definitions and their local tools move together, so newly compiled
  workflows follow the same contracts as the published reference bundles.

- **Tests against Claude Agent SDK 0.3.282.** The locked development SDK
  moves to the first release whose bundled Claude Code (2.1.282) serves
  Opus 5.5, so a compile that selects `claude-opus-5-5` is no longer refused
  by the provider as too old; pins record the new lockfile.

- **The Source-fidelity check reads a prefixed prompt from the prompt
  itself.** It no longer needs the prefix pass's `## Prefixed prompts` list,
  which Playbook drops because each compiled prompt already shows how it is
  composed. Any item other than a script item now passes in Source order or
  in the prefix-first layout the pass produces, with every authored fragment
  still conserved by text count across the package; a section a 15.1-era
  bundle carries is ignored, and the `text2gears` gate accepts a raw
  prefix-first output, which leaves the pass nothing to move. A dropped,
  invented, or reordered fragment is still named, including a relay moved
  before an instruction and a reordered script, while a duplicated fragment
  is named only where no layout carries it
  ([DR-052](specs/decisions/052-prefixed-prompt-acceptance.md)).

### Fixed

- **The link-fidelity gate drives a parallel machine's ordinary turn with its
  empty question records.** gears2fsm's keyed form types
  `pendingBossQuestions` and `bossReplies` as required records that a state's
  input indexes for its own entry; the ordinary-turn probe deleted them from
  the machine's initial context, so every player state of a freshly compiled
  DECIDE was reported as throwing and the link failed closed after three
  mechanical rounds. The probe now holds each Boss-reply field at its initial
  shape — the scalar fields absent, the keyed records empty
  ([DR-030](specs/decisions/030-link-fidelity-gate.md)).
- **The Source-fidelity gate no longer rejects a relayed value the Source
  compares inside a command.** `pr.md` relays the pull request in quotes to
  `code` and then compares it as a single-quoted shell word in the two
  commands it authors; the gate demanded a literal quote marker on those
  command lines too, so an exact compile of `pr.md` failed closed at
  `text2gears`, and the copy of the check also flagged the maintained PR
  bundle's script items, which Playbook's own checker exempts. A line the
  Source authored now keeps the Source's form and a script item is exempt,
  as in Playbook's checker
  ([DR-029](specs/decisions/029-source-fidelity-gate.md)).

## [0.10.0] - 2026-09-15

### Added

- **Compilation reports unresolved source questions.** Any phase can stop
  with structured questions explaining missing, contradictory, or ambiguous
  behavior. The CLI prints the original source to edit and a machine-readable
  report on stderr, exits `2`, and accepts no interactive answers or pending
  session state. Edit the source and repeat the same command; staged output
  remains unaccepted until compilation succeeds
  ([DR-032](specs/decisions/032-noninteractive-source-clarification.md)).

- **FSM conformance is checked before linking.** Existing GEARS-to-FSM
  checks reject prompt drift, malformed modules, and conflicting schema
  evidence before downstream compilation spends time on invalid input
  ([DR-033](specs/decisions/033-early-conformance-and-mechanical-repair.md)).

- **Malformed GEARS is checked at its producer.** Existing Results syntax
  findings reach the phase that can repair the output, including optimization
  and normalization. Invalid supplied GEARS fails before its consumer runs
  ([DR-035](specs/decisions/035-gears-contract-at-producer.md)).

- **FSM validation includes strict TypeScript and transition coverage before
  linking.** Invalid types, incompatible actor contracts, busy child-call
  states, and unsupported or unreachable transitions reach the producing
  phase's repair loop before downstream work begins. Coverage remains bounded;
  eventless-only entry paths are explicitly unsupported.

- **Reproducible compilation and workflow measurements.** Opt-in benchmark
  tools, clarification corpora, and CODE/REVIEW/DEV acceptance probes record
  exact inputs, runtime results, and the limits of each measured claim.

### Changed

- **Adopts Playbook 14.0.0, Cligent 0.27.0, and Spex 3.0.0.** Vendored
  definitions, their workflow catalog and link helper, and pins match the
  published dependency set. Supported links use Playbook's deterministic
  materializer with the existing semantic checks. Development builds
  use native TypeScript 7 while the public compiler API dependency stays on
  TypeScript 6.

- **Generated entries delegate option validation to the linked artifact.**
  The host preserves the artifact's configured options and live capabilities,
  and definitions resolve references relative to their original location.

- **The stall watchdog now waits 40 minutes by default.** A single
  `gears2fsm` or `link` call at high reasoning effort routinely runs far
  longer than ten minutes without emitting one adapter event, so the old
  600-second default was killing healthy compiles: four phases of one
  playbook delivery died at the bound, and two consecutive live compiles
  of a two-role playbook failed in `gears2fsm` before a third succeeded
  unchanged at a larger budget. The built-in default becomes 2400
  seconds. Nothing else moves — a hung call still fails loudly naming
  its phase, target, and inactivity duration — so set `stallTimeout` or
  `SLC_STALL_TIMEOUT` to tighten the bound, and `0` still disables it
  ([DR-043](specs/decisions/043-stall-watchdog-default-window.md)).

- **Mechanical findings can be repaired by the same Coder by default.**
  Source, FSM, and link checks allow at most two correction calls without
  requiring an independent Reviewer. Clean unreviewed work still uses one
  call. Optional independent review starts only after mechanical checks
  pass and shares the existing three-round bound; clarification and
  protected-input checks remain in effect.

### Fixed

- **Live release acceptance rejects incomplete workflows.** The gate checks
  the installed host's durable successful root terminal and unresolved effects,
  and establishes a tracked fixture baseline before governed agent work.
  A repaired file and a successful CLI exit alone no longer pass acceptance.

- **Coverage accepts reachable script fallbacks.** Ordered transitions are
  checked with the script runtime's actual guard and exit-status outputs;
  impossible outputs cannot make an unreachable transition pass
  ([DR-034](specs/decisions/034-faithful-transition-coverage.md)).

- **Coverage preserves reached context and event inputs.** Probes handle
  object-form initial transitions, parallel completion, bounded child chains,
  and static child entry while keeping unsupported paths visible.

- **Prompt checks preserve literal relays and repeated fragments.** Source
  attribution handles contained and overlapping fragments, child relays must
  substitute their payloads, and malformed nested output fields produce
  actionable diagnostics.

- **CRLF artifacts receive the same fidelity checks as LF artifacts.**
  Source, GEARS, and compiled-execution parsing no longer drop quoted prompts
  or reject preserved content because of line endings.

- **Failure recovery commands preserve their arguments and pass targets.**
  Resume lines quote shell operands, retain link options, and accept staged
  pass inputs with an explicit output path. Canonical format names such as
  `raw` and `opt1` keep their existing meaning.

## [0.9.0] - 2026-09-04

### Added

- **The verifier checks a schema-3 workflow's published terminal
  kinds.** A compiled final state now declares whether reaching it means
  the workflow succeeded or failed, so a caller learns the outcome from
  the machine it reached rather than from the callee's output fields.
  Once an artifact declares any root final's kind, every root final must
  declare exactly `success` or `failure`; a final inside a parallel
  region stages the join and declares none, and a bundle retained from
  before the kind was compiled declares none at all and stays exempt.

- **Transition coverage drives a failure terminal through `onError`.** A
  child that completes at its own authored failure terminal is delivered
  to the caller as a rejection carrying that exact `ok` result, so a
  recovering first `onError` arm written for that shape alone is now
  satisfiable under probing instead of being reported unreachable.

### Changed

- **Adopts `@sublang/playbook` 12.3.0.** The release brings typed
  terminal outcomes and accepts a canonical local role id in any script.
  Its `gears2fsm` and `link` definitions changed, but both preserve
  their compiled-execution contract verbatim, so all three meta-phase
  bundles and both demo reference sets are retained and re-verified
  rather than recompiled.

### Fixed

- **The Chinese demo check now proves the workflow binds.** Its host
  registry-validation stage asserted a refusal, pinning the host's
  former ASCII-only role-id gap. The host now accepts the Chinese role
  ids, so both languages assert the same outcome: the host validates the
  configuration and lists the entry under its own id.

## [0.8.0] - 2026-09-04

### Added

- **A deterministic Source-fidelity gate runs before the Reviewer.** The
  text2gears phase must conserve every prompt fragment the Source
  authors, yet a reviewed compile of a maintained playbook produced an
  item whose prompt lines the Source never authored and the Reviewer
  accepted it. Outside the reserved meta-pipeline, the host now checks
  each text2gears output mechanically against the invocation Source —
  fenced instruction blocks and blockquotes reach the GEARS verbatim and
  in Source order, and an unauthored prompt line is an invention — and
  relays the numbered findings to the Coder in place of that round's
  Reviewer call, counting them as one permitted call and failing an
  unreviewed phase closed. The same hook runs under compiled execution,
  so the compiled text→gears performing call gets the identical
  correction round. The check also requires a result description to name
  its output properties by the ASCII identifier pattern, since downstream
  artifacts and calling playbooks consume them by name; a quoted
  kebab-case property is a finding
  ([DR-029](specs/decisions/029-source-fidelity-gate.md)).

- **A deterministic link-fidelity gate runs before the Reviewer.** The
  emitted prompt-contract suite ran only after the link phase was
  accepted, so its checks arrived too late to correct the Coder — one
  reviewed compile accepted a linked module after three hours whose
  synthesis state composed its prompt under the wrong role identity. The
  host now runs those same checks on the live linked module beside its
  FSM before any Reviewer call: the module imports, its artifact schema
  reconciles, and every player-invoking state's prompt composer yields
  the authored prompt on an ordinary turn with each placeholder
  substituted per the link contract. Findings are relayed to the Coder
  under the same mechanical protocol
  ([DR-030](specs/decisions/030-link-fidelity-gate.md)).

- **A failed run names what it kept and how to continue.** A run that
  fails partway keeps its accepted live phase targets, but the
  diagnostics said nothing about them, so salvaging one meant guessing.
  The failure report now names the accepted phases and the single-phase
  invocation that resumes from the last one, so manual recovery needs no
  recovery state
  ([DR-021](specs/decisions/021-incremental-compilation.md)).

- **An output-less compiled terminal reports a recoverable reason.** A
  compiled phase that reaches an authored terminal producing no output —
  a rejected link, for instance — reported nothing to act on. It now
  names the reached state and carries the performing call's last text,
  the way a failure does.

### Changed

- **Playbook 12.2.2 is the adopted release.** `@sublang/playbook` moves
  to `^12.2.2` as a routine contract-based adoption — 12.2.2 also binds the
  governed worktree lazily, which the acceptance gate's scripted `git init`
  run stage requires: the four vendored
  definitions are byte-identical to that release — a nested-call item
  carries no `Results:` label, output property names are identifiers, and
  an empty relay composes no quoted line — and the pins were regenerated
  with the new provenance. Every definition's `## Compiled execution`
  section is preserved verbatim, so the three meta-phase bundles were
  retained and re-verified against the installed engine rather than
  rebuilt
  ([DR-028](specs/decisions/028-contract-based-adoption-without-recompilation.md)).

### Fixed

- **The acceptance gate's lineup can edit and commit.** The gate bound its
  scratch players with adapter, model, and effort only, so a Claude player
  fell to Claude Code's ask-everything default, could not apply its fix in
  the scratch repository, and parked the run on a Boss question; every bound
  agent now carries cligent's protected auto permission mode, the posture
  the Playbook host's seeded template gives every agent.

- **Control calls stay isolated on an agent CLI without tool lists.** A
  compiled phase's hidden judge call and routing-only Captain call ask for
  an empty tool allowlist to run tool-free, which Cligent's `codex`,
  `kimi`, and `opencode` adapters refuse outright — so every `SLC_AGENT=codex`
  compiled run died at its first judge call with "cannot enforce explicit
  allowedTools". The host now decides where that request can be honored:
  the empty allowlist still reaches an adapter with a provider-enforced
  tool-restriction surface and an unrecognized adapter alike, and is omitted
  for those three, whose isolation then rests on the artifact's authored
  hidden-control prompt envelope — a documented reduction in enforcement,
  not an equivalence. A non-empty restriction is never substituted and
  still fails closed
  ([DR-012](specs/decisions/012-playbook-routing-control-separation.md)).

- **A narrated correction survives review.** The private correction
  envelope is now the last complete top-level JSON object in the Coder
  reply — bare or inside one lone `json`/unlabeled fence — with any
  narration before it ignored, because an adapter may join an agent's
  progress commentary ahead of its final message and a commenting Coder
  then lost a whole reviewed compile to a fail-closed "not one JSON
  object". Every structural rule is unchanged, and a reply with no
  complete object, a second object adjacent to the last, or any
  non-whitespace text after the object still fails closed with a precise
  reason ([DR-022](specs/decisions/022-two-agent-reviewed-compilation.md)).

- **A reasoned Reviewer approval is still an approval.** A Reviewer that
  prefaced `NO_FINDINGS` with its rationale failed the approved call
  closed; the verdict is now read from the end of the reply, matching the
  correction-envelope rule. The Reviewer prompt also confines inspection
  to the request's workspace, so review cannot wander outside the
  material under review
  ([DR-022](specs/decisions/022-two-agent-reviewed-compilation.md)).

- **A transient Reviewer transport error no longer discards a finished
  phase.** One errored Reviewer call threw away a completed Coder phase.
  An errored call is now retried once after a short pause, and only a
  repeated error fails the performing call closed. A stall-watchdog abort
  is excluded: it is marked structurally on the result and still fails
  the performing call closed after a single run.

- **The prompt-contract check stops rejecting valid artifacts.** It
  refused any prompt identity lookup other than the acting role and
  synthesized array-typed context fields as strings, so three maintained
  playbooks that pass real runs failed it. The lookup now rejects only
  undeclared roles, and an ordinary turn's input starts from the
  machine's initial context, preserving each field's authored type
  ([DR-030](specs/decisions/030-link-fidelity-gate.md)).

- **The emitted entry names its roles the way the host binds them.** A
  current `Roles:` source compiles to a machine that delegates by the
  canonical lowercase local role id, but the generated registry entry
  declared `requiredRoleIds` by the source display name — so `playbook
  run` refused the entry outright ("must use a canonical lowercase local
  role id") and no compiled workflow could be bound. The entry now
  declares exactly the ids its machine delegates to and returns the
  linked factory's runtime unchanged, with no translation left at the
  `callPlayer` port; a historical `Players:` source keeps its verbatim
  names and role-binding boundary. Both demo reference entries are
  regenerated
  ([DR-024](specs/decisions/024-playbook-10-schema-3-adoption.md)).

- **The opt-in acceptance gate stops touching the maintainer's home.** It
  isolated only `XDG_CONFIG_HOME`, but the installed Playbook host reads
  its shared configuration under the Spex root and its session store
  under `XDG_STATE_HOME` — and relocates a configuration found at the
  former path into that Spex root, which is how a gate run moved its own
  scratch config into the maintainer's home. The gate now writes its
  configuration where the host reads it and points `SPEX_HOME`,
  `XDG_STATE_HOME`, and `XDG_CONFIG_HOME` into the scratch tree, so a run
  reads, writes, and relocates nothing personal but adapter
  authentication. The deterministic release audit checks it.

- **The emitted entry declares the runtime profile the host reads.** The
  generated registry entry advertised `composed-v3` — slc's own internal
  contract marker — where the Playbook host requires an implementation
  declaration, so it refused every generated entry ("runtimeProfile must
  be a plain object"). The entry now emits
  `{ kind: 'shared-factory', compat }` carrying the linked factory's own
  captured `{ artifactSchema, runtimeAbi }` record, and both demo
  reference entries are regenerated. The demo reference check gained a
  stage that offers each committed entry to the installed host's own
  registry validation under scratch Spex, state, and configuration homes
  — it lists the English entry and pins the Chinese one's known refusal
  by its non-ASCII role key — so a manifest field only the host reads can
  no longer pass `release:check`
  ([DR-024](specs/decisions/024-playbook-10-schema-3-adoption.md)).

## [0.7.0] - 2026-09-02

### Added

- **Adapter-scoped fast mode for the Coder and the Reviewer.** `fastMode`
  and `reviewerFastMode` — plain YAML booleans — with `SLC_FAST_MODE` and
  `SLC_REVIEWER_FAST_MODE` (exactly `true` or `false`; anything else refuses
  the run naming the variable) request an agent CLI's fast mode the way
  `effort` selects reasoning effort: a non-blank environment value wins over
  the file, `false` is a literal request, and omission keeps the agent CLI's
  default. Cligent's fast-mode capability contract decides support — a
  literal on an adapter it reports unsupported refuses the run naming the
  adapter before any agent call, and slc keeps no support list of its own.
  The accepted literal rides every interpreted, compiled-player, and Reviewer
  call's settings, and the seeded starter config, `--help`, and README show
  the new keys beside effort
  ([DR-006](specs/decisions/006-slc-configuration-sources.md)).

- **Compiled execution relays the definition at run time.** A `composed-v3`
  bundle whose options contract requires the single configured option
  `definition` receives the exact bytes of the phase or link definition the
  request names through its configured options: the host constructs the
  factory with `{ definition }` first — the single construction for every
  current bundle — and offers the exact empty options once only when a
  bundle declaring no option refuses it, so a bundle declaring a
  `<definition>` placeholder receives the definition instead of a
  build-time transcription while the seeded `Request:` line keeps carrying
  paths only and never routes the definition through a classifier judge;
  an unreadable definition fails the phase before the artifact loads
  ([DR-028](specs/decisions/028-contract-based-adoption-without-recompilation.md)).

- **Compiled-execution fidelity check.** The independent artifact review
  and the pin generator compare a definition's closing
  `## Compiled execution` section — its acting blockquote, with Markdown
  backslash escapes resolved so a Source-escaped `\<definition\>` matches
  the compiled `<definition>`, and its `Results:` bullets — with the
  bundle's GEARS and refuse a bundle whose control shell drifted; a
  definition without the section is reported not applicable
  ([DR-028](specs/decisions/028-contract-based-adoption-without-recompilation.md)).

### Changed

- **Playbook adoption keys on the engine's declared contract, not its
  release number.** A current pin selects `composed-v3` when its link
  target resolves inside an installed `@sublang/playbook` whose engine
  declares `RUNTIME_ABI` 1 and `SUPPORTED_ARTIFACT_SCHEMAS` containing 3,
  whatever the version, and fails closed naming the declaration
  otherwise; the exact historical maps for `legacy` and `composed-v2`
  stay as recorded. The verification-only schema decision accepts the
  same declaration as schema-3 evidence, and the definitions guard, pin
  generator, and CI audit take the accepted release from the dependency
  lock, so a routine adoption changes only the manifest, lock,
  definitions, and pins. `SlcDeps.compiled` may now return a promise
  ([DR-028](specs/decisions/028-contract-based-adoption-without-recompilation.md)).

- **Breaking: Playbook 12.1.0 and Cligent 0.24.0 are the adopted set.**
  `@sublang/playbook` moves to `^12.1.0` and `@sublang/cligent` to
  `^0.24.0`, the four vendored definitions are byte-identical to that
  release, and the three meta-phase bundles were rebuilt once — the last
  rebuild — through interpreted real-agent runs from definitions that
  now close with a `## Compiled execution` section: each bundle's GEARS is
  one direct-Captain item whose prompt relays the definition through the
  configured option `definition` with the results `compiled` and
  `rejected`, so the bundles are stable control shells and later
  definition edits reach compiled runs at the next adoption without a
  rebuild. Pins were regenerated with `@sublang/playbook@12.1.0`
  provenance, and both demo reference sets were retained unchanged and
  re-verified by their checkers against the installed engine. Cligent
  0.24.0 types each adapter by its own effort and fast-mode vocabulary, so
  the adapter factory is typed at the widest adapter shape
  ([DR-028](specs/decisions/028-contract-based-adoption-without-recompilation.md)).

- **Host capabilities come from the published facade.** The compiled
  executor constructs its roleless fail-closed capabilities with
  `createFailClosedHostCapabilities()` and the demo reference checker
  drives its governed smoke with `createWorktreeHostCapabilities()`, both
  from `@sublang/playbook/host-capabilities`, the same implementation
  `playbook run` uses; SLC's own `src/host-capabilities.ts` copy of the
  worktree classifier and its tests are deleted, so engine-contract changes
  to receipt classification now arrive with the dependency
  ([DR-028](specs/decisions/028-contract-based-adoption-without-recompilation.md)).

- **Playbook 12.2.0 is the adopted release.** Adopted Playbook 12.2.0 as a
  routine contract-based adoption: definitions re-synchronized, pins
  regenerated, no bundle rebuilt
  ([DR-028](specs/decisions/028-contract-based-adoption-without-recompilation.md)).

## [0.6.0] - 2026-09-01

### Changed

- **Breaking: the `playbook` pipeline compiles for Playbook 10's schema-3
  contract.** Exact `@sublang/playbook@10.0.0` provenance selects the
  `composed-v3` runtime profile; sources declare `Roles` instead of
  `Players`; compiled artifacts carry artifact schema 3 with the
  shared-factory compatibility record and separate
  `{ configuredOptions, hostCapabilities }` construction; emitted entries
  are enabled through Playbook configuration and invoked by their slash
  command rather than as a positional `playbook run` argument. All three
  meta-phase bundles were rebuilt through real interpreted runs, pins were
  regenerated over the synchronized byte-identical definitions with
  [DR-026](specs/decisions/026-slc-owned-pin-input-declarations.md)
  sidecar pin-input declarations, and Cligent 0.23 became the
  runtime-version authority
  ([DR-024](specs/decisions/024-playbook-10-schema-3-adoption.md),
  [DR-027](specs/decisions/027-complete-playbook-10-activation.md)).

- **The activation is complete rather than half-landed.** The package
  specs, the definitions guard, the CI audit, the installed-package
  smoke, the opt-in live acceptance script, and the demo manifest now all
  describe the one Playbook 10 set; no Playbook 4 authority or
  dormant-readiness framing remains
  ([DR-027](specs/decisions/027-complete-playbook-10-activation.md),
  [IR-024](specs/intents/024-complete-playbook-10-activation.md)).

### Fixed

- **Both demo reference sets are regenerated and checker-clean.** The
  previous rebuilds shipped a first player prompt that never received the
  Boss task (en) and a reviewer role renamed against source (zh). Fresh
  real-agent compiles — with the task relay carried as a typed
  `<inputTask>` placeholder and a deterministic textual Boss entry event —
  pass every stage of `demo/reference/check.mjs` in both languages,
  including the runtime smoke and the independent artifact review.

- **Governed worktree capabilities now match the engine contract.**
  `src/host-capabilities.ts` classifies by the boundary's declared
  dispositions with real `git status --porcelain` projections, attaches
  `commitOid` only to `one-descendant-commit`, distinguishes ancestry
  errors from non-ancestry, serializes exclusive operations, funds the
  engine's one corrective semantic re-ask, and binds deferred Boss
  questions instead of hard-erroring. An uncommitted rewrite under an
  `unchanged` disposition — previously green-lit by an empty projection —
  now stays unresolved; 18 new integration tests drive real Git
  worktrees through the installed engine's own validators.

## [0.5.0] - 2026-08-28

### Added

- **Opt-in two-agent reviewed compilation.** Setting `reviewerAgent` — with
  optional `reviewerModel` and `reviewerEffort`, each overridden by the
  matching `SLC_REVIEWER_*` variable — turns every transformation that runs
  into a Coder/Reviewer loop. The existing `agent`/`model`/`effort` selection
  remains the Coder; an independent Reviewer inspects each successful,
  non-`BLOCKED` result read-only and reports only material correctness or spec
  defects, which the Coder disposes of with evidence and minimal root-cause
  repair. A performing call permits at most three Reviewer calls: `NO_FINDINGS`
  succeeds, while findings on the third fail the phase closed and report them.
  The loop covers interpreted execution, compiled players, and
  transformation-performing Captain calls; explicit-`allowedTools` control
  calls bypass it, and incremental Reuse invokes neither agent. Review stays
  off by default and costs at least one extra agent call per transformation
  when enabled
  ([DR-022](specs/decisions/022-two-agent-reviewed-compilation.md)).

### Fixed

- **The demo consumer project requires the current compiler.**
  `demo/package.json` asked for `@sublang/slc` `^0.3.0`, which excludes 0.4.x
  and later, so a fresh `npm install` in `demo/` installed a compiler without
  incremental compilation.

## [0.4.0] - 2026-08-22

### Added

- **Incremental recompilation with complete snapshots.** Canonical full and
  full-link runs of ordinary pipelines now keep numbered, private builds under
  `<artifact-dir>/.slc/`, each with verbatim source and accepted phase-output
  copies. A re-run reuses a live output when its inputs are unchanged, gives a
  changed compile phase its recorded prior input plus a bounded best-effort diff
  as an update hint, or compiles ordinarily when no usable record exists; phase
  definitions need no update section and retain their normal acceptance rules.
  Any missing or corrupt member discards the whole build for selection. The
  active marker is removed before executor work and published only after the
  complete invocation succeeds, while `--rebuild` forces an ordinary fresh
  build. Runs using `-o`, the reserved `slc` meta-pipeline, a partial phase or
  pass, or direct link remain outside history selection and publication.

### Changed

- **A reused run no longer prints artifact paths.** A run that reuses every
  phase prints `up to date` instead of the artifact paths, and a partially
  reused run prints the artifact paths written during that run. Anything
  scripting `slc` and reading stdout for a path should treat `up to date` as
  "the previously reported paths are current", or pass `--rebuild` to force a
  full recompile.

### Fixed

- **Pass phases can be pinned by their legal names.** Pin indexes now accept
  portable pass names such as `optimize`, while non-portable pass names are
  rejected when the pipeline is loaded.

## [0.3.0] - 2026-08-06

### Added

- **In-run progress reporting.** A compile now reports each phase on
  stderr as it starts and as its artifact lands with the elapsed time,
  streams a compiled phase's runtime status lines live instead of
  buffering them until the run ends, and emits a heartbeat so the
  terminal is never silent for more than 30 seconds while work is in
  flight. `runSlc` takes an optional progress sink; hosts that supply
  none keep the previous quiet behavior.
- **An agent-stall watchdog.** An agent call that observes no activity
  for `stallTimeout` seconds — the new config-file key, overridden by
  `SLC_STALL_TIMEOUT`, defaulting to 600 with `0` disabling — is
  aborted and reported as a failed phase naming the inactivity
  duration, instead of hanging indefinitely on a stalled session. The
  aborted call is never retried and a pinned phase still fails closed
  ([DR-019](specs/decisions/019-compile-progress-stall-watchdog.md)).

### Changed

- **Playbook 4.0 adoption: the transitive Codex freeze ends structurally.**
  The dependency ranges move to `@sublang/playbook` `^4.0.0` and
  `@sublang/cligent` `^0.18.0`. Playbook 4.0.0 no longer depends on any
  agent SDK — which SDK versions work is now cligent's to publish and
  enforce at load — so no SLC install closure carries an SDK range any
  more, and the `^0.139.0` caret that froze Codex below current models
  disappears with it. Exact `@sublang/playbook@4.0.0` link-target
  provenance selects the six-port `composed-v2` profile: the release ships
  `runtime.ts`, the shared engine, and all four phase definitions
  byte-identical to 3.1.0's, so the three reviewed meta-phase bundles are
  retained and every pin regenerates with 4.0.0 provenance as one reviewed
  set. The repository supplies the Claude and Codex SDKs as
  `devDependencies` for the opt-in live acceptance; the published package
  declares none. The demo now names its lineup's SDKs as its own
  dependencies — a project-local tree has no other way to place them where
  its nested cligent resolves — and couples to `@sublang/slc` `^0.3.0`
  ([DR-020](specs/decisions/020-playbook-4-0-adoption.md),
  [IR-020](specs/intents/020-playbook-4-0-adoption.md)).

- Documented compile and run durations are now measured ranges stated
  as agent- and workload-dependent, replacing the "more than ten
  minutes" estimate.

## [0.2.0] - 2026-07-27

### Added

- An installed-package runtime smoke in the release checks — one Boss turn
  driven from a scratch consumer over fake host ports — and an opt-in
  `test:acceptance` gate that packs the candidate, compiles a minimal
  workflow with a real coding agent, runs the freshly compiled playbook
  with real agents, and verifies the repaired sample by compiling it.
- A self-contained `demo/` npm project with a contained, version-aligned
  install, and the Chinese demo reference set compiled through the pinned
  compiled pipeline — the same provenance as the English reference — with
  the demo checker now asserting the Boss task text reaches the first
  player prompt in both languages.

### Changed

- **Adopted Playbook 3.1.0 as one reviewed unit.** Exact
  `@sublang/playbook@3.1.0` link-target provenance selects the composed
  six-port profile (its `runtime.ts` is byte-identical to 2.0.0; 1.3.0 and
  3.0.0 stay fail-closed); the vendored `link.md` re-syncs the hardened
  judge-prompt envelope and `spec.compat` stamping; all three meta-phase
  bundles are rebuilt from the synced definitions, so artifacts compiled by
  the vendored pipeline now declare their runtime compatibility and fail
  fast on a mismatched engine; every pin regenerates with 3.1.0 provenance.
- **The documented consumption model is global-first.** Playbook 3.1
  provisions its own engine beside a filesystem artifact whose imports do
  not resolve, so the README leads with `npm install -g` and bare CLI
  invocations; a project's own install remains authoritative wherever it
  resolves, and the build now clears generated output before compiling so a
  superseded artifact cannot reach the tarball.

## [0.1.0] - 2026-07-21

### Added

- Agent-executed Markdown phase pipelines with deterministic chaining,
  configuration discovery, and Claude Code, Codex, Gemini, and OpenCode
  adapters.
- Self-hosted compiled phase execution with reviewed artifacts, exact-byte
  pins, dependency closure hashing, and fail-closed provenance selection.
- The `playbook` compiler pipeline from prose through normalization, GEARS,
  XState FSM, optimization, linked runtime, registry entry, and generated
  verification suites.
- Project-local configuration seeding and an English two-agent review-loop
  reference compile.
- CI-gated npm publication with provenance: an interactive first publication
  by a maintainer, then token-free OIDC for every later release.

### Fixed

- Bound runtime-resolved player IDs back to source-declared role IDs.
- Preserved nullish Playbook host-port rejections as control-plane failures.
- Made demo repository-root initialization safe inside a containing checkout.
- Rejected unrelated shared-engine imports as pinned runtime factories.

[Unreleased]: https://github.com/sublang-ai/slc/compare/v0.27.0...HEAD
[0.27.0]: https://github.com/sublang-ai/slc/compare/v0.26.0...v0.27.0
[0.26.0]: https://github.com/sublang-ai/slc/compare/v0.25.0...v0.26.0
[0.25.0]: https://github.com/sublang-ai/slc/compare/v0.24.0...v0.25.0
[0.24.0]: https://github.com/sublang-ai/slc/compare/v0.23.0...v0.24.0
[0.23.0]: https://github.com/sublang-ai/slc/compare/v0.23.0-rc.13...v0.23.0
[0.23.0-rc.13]: https://github.com/sublang-ai/slc/compare/v0.23.0-rc.11...v0.23.0-rc.13
[0.23.0-rc.11]: https://github.com/sublang-ai/slc/compare/v0.22.0...v0.23.0-rc.11
[0.22.0]: https://github.com/sublang-ai/slc/compare/v0.21.0...v0.22.0
[0.21.0]: https://github.com/sublang-ai/slc/compare/v0.20.2...v0.21.0
[0.20.2]: https://github.com/sublang-ai/slc/compare/v0.20.1...v0.20.2
[0.20.1]: https://github.com/sublang-ai/slc/compare/v0.20.0...v0.20.1
[0.20.0]: https://github.com/sublang-ai/slc/compare/v0.19.1...v0.20.0
[0.19.1]: https://github.com/sublang-ai/slc/compare/v0.19.0...v0.19.1
[0.19.0]: https://github.com/sublang-ai/slc/compare/v0.18.1...v0.19.0
[0.18.1]: https://github.com/sublang-ai/slc/compare/v0.18.0...v0.18.1
[0.18.0]: https://github.com/sublang-ai/slc/compare/v0.17.0...v0.18.0
[0.17.0]: https://github.com/sublang-ai/slc/compare/v0.16.9...v0.17.0
[0.16.9]: https://github.com/sublang-ai/slc/compare/v0.16.8...v0.16.9
[0.16.8]: https://github.com/sublang-ai/slc/compare/v0.16.7...v0.16.8
[0.16.7]: https://github.com/sublang-ai/slc/compare/v0.16.6...v0.16.7
[0.16.6]: https://github.com/sublang-ai/slc/compare/v0.16.5...v0.16.6
[0.16.5]: https://github.com/sublang-ai/slc/compare/v0.16.4...v0.16.5
[0.16.4]: https://github.com/sublang-ai/slc/compare/v0.16.3...v0.16.4
[0.16.3]: https://github.com/sublang-ai/slc/compare/v0.16.2...v0.16.3
[0.16.2]: https://github.com/sublang-ai/slc/compare/v0.16.1...v0.16.2
[0.16.1]: https://github.com/sublang-ai/slc/compare/v0.16.0...v0.16.1
[0.16.0]: https://github.com/sublang-ai/slc/compare/v0.15.1...v0.16.0
[0.15.1]: https://github.com/sublang-ai/slc/compare/v0.15.0...v0.15.1
[0.15.0]: https://github.com/sublang-ai/slc/compare/v0.14.0...v0.15.0
[0.14.0]: https://github.com/sublang-ai/slc/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/sublang-ai/slc/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/sublang-ai/slc/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/sublang-ai/slc/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/sublang-ai/slc/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/sublang-ai/slc/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/sublang-ai/slc/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/sublang-ai/slc/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/sublang-ai/slc/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/sublang-ai/slc/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/sublang-ai/slc/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/sublang-ai/slc/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/sublang-ai/slc/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/sublang-ai/slc/releases/tag/v0.1.0
