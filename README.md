<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# slc

[![npm version](https://img.shields.io/npm/v/@sublang/slc)](https://www.npmjs.com/package/@sublang/slc)
[![Node.js](https://img.shields.io/node/v/@sublang/slc)](https://nodejs.org/)
[![CI](https://github.com/sublang-ai/slc/actions/workflows/ci.yml/badge.svg)](https://github.com/sublang-ai/slc/actions/workflows/ci.yml)

_The SubLang Compiler: describe a workflow in a paragraph of prose, get a
deterministic multi-agent program you can inspect, verify, and run._

You write what should happen — in English or Chinese, no DSL, no
orchestration framework. `slc` compiles that paragraph into a spec, a
state machine, and a runnable **playbook** that drives AI coding agents
through it. Why compile prose instead of prompting with it:

- **Deterministic where it matters.** Who acts, in what order, when to
  stop — the control flow becomes an inspectable
  [XState](https://xstate.js.org) machine, not prompt improvisation.
  LLM judgment is confined to the work *inside* each state.
- **Auditable at every stage.** Every intermediate is a file you can
  read and edit: the normalized text, one testable "shall" item per
  behavior, the state machine itself. The compiler also emits tests
  binding its output back to the spec.
- **Cheaper and safer where no judgment is needed.** A command your workflow
  states, in a blockquote its paragraph marks with (`$`), runs as a plain
  shell step — no LLM call, no hallucination.
  Playbook's guide gives the rules for
  [commands](https://github.com/sublang-ai/playbook/blob/v23.0.0/slc/text2gears.md#script-behaviors)
  and [milestones](https://github.com/sublang-ai/playbook/blob/v23.0.0/slc/text2gears.md#delivery-milestones).
- **Your agents, per role.** Compilation and execution run through the
  agent CLIs you already use — Claude Code, Codex, and OpenCode —
  selectable per role, with an optional
  [second agent reviewing](#reviewed-compilation-two-agents) every
  compile step.

The flagship pipeline is `playbook` (the name of both the pipeline and
the sibling [playbook](https://github.com/sublang-ai/playbook) project
that executes its output): prose → GEARS spec items → XState machine →
a registry entry the `playbook` CLI runs through Captain.

## See it run

The [demo](demo/README.md) compiles a short description into a
two-agent code-review loop, then lets it loose on a buggy C file: the
coder and reviewer commit, review, and debate inside a real Git
repository until the review comes back clean. Precompiled artifacts are
included, so you can watch a run — or read every compile stage —
without waiting on a compile.

## Install

```bash
npm install -g @sublang/slc
slc --version
```

For prerelease testing, name the exact published candidate version.
SLC installs Cligent, the Claude Agent SDK and the Codex SDK directly.
npm supplies the compatible Playbook runtime through SLC's required peer.
A separately installed `playbook` command is not upgraded with it: to run what
this version compiles, it must be Playbook 23
(`npm install -g @sublang/playbook@^23.0.1`).
Before compilation, Cligent checks each selected runtime and reports how
to repair missing or incompatible components in that installation.
An explicit incompatible Playbook dependency remains an npm peer conflict.

Compilation and safe library initialization support macOS, Linux and native
Windows with Node.js >= 25.5.0 and npm (Node 26 LTS is recommended).
Authenticate the selected agent before compiling. OpenCode requires its
own SDK and the `opencode` CLI. The interactive tmux host and
business workflows containing POSIX script steps have their own shell and
runtime requirements.

Each workflow owns a private ESM environment inside its artifact directory:
`package.json`, `node_modules/xstate`, and `node_modules/@sublang/playbook`.
SLC prepares the two runtime links from its selected installed pair, using
unprivileged directory junctions on Windows. It does not create a Node
project or install dependencies in the invocation directory, and does not
use enclosing project dependencies or TypeScript settings as authority.
The compiler uses its own TypeScript and Node typings.

The generated `build-manifest.json` records actual entry and runtime code
identities. The matching Playbook host validates these before import.
Runtime links are machine-local: after an installation moves or changes,
restore the recorded installation or revalidate/recompile with SLC.
Source snapshots, GEARS, logs and checker evidence are provenance; they are
not required to load unchanged accepted runtime code.
Genuinely historical entries retain the legacy loader behavior
([[release-11](specs/packages/release.md#release-11)]).

## Quick start

Write a prose workflow as a `.md` or `.txt` file —
[`demo/workflow.txt`](demo/workflow.txt) is a short
example — and compile it from any directory:

```bash
SLC_AGENT=codex SLC_MODEL=gpt-6.1-sol slc playbook my-workflow.md
```

In native PowerShell:

```powershell
$env:SLC_AGENT = 'codex'
$env:SLC_MODEL = 'gpt-6.1-sol'
slc playbook my-workflow.md
```

Use `SLC_AGENT=claude-code` for Claude Code. Provider and authentication
settings belong to the selected Agent, including its Anthropic-compatible
endpoint/model configuration when using a supported external provider.
No project manifest, tsconfig or child Git repository is required for compilation.

Artifacts land in your working directory: `my-workflow.playbook/` holds
the intermediates — `my-workflow.gears.md`, the XState machine
`my-workflow.fsm.ts`, the linked runtime module, and its verification
tests — and `my-workflow.mjs` is the JavaScript registry entry. Enable it in
`${SPEX_HOME:-$HOME/.spex}/config/playbook.config.yaml`, binding every role
listed in its `requiredRoleIds` to a stable player; for an empty list, write
`roles: {}`. The following example assumes the source declares one `worker`
role:

```yaml
captain:
  adapter: claude
  model: claude-opus-5-5
  effort: high
  permissions:
    mode: auto

players:
  my.worker:
    adapter: claude
    model: claude-opus-5-5
    effort: high
    permissions:
      mode: auto

playbooks:
  my-workflow:
    from: /absolute/path/to/my-workflow.mjs
    roles:
      worker: my.worker
```

Merge these entries into an existing config, or use the complete example
for a new one, then confirm the entry and run its command:

```bash
playbook --list
playbook run "/my-workflow <your task>"
```

An entry with different roles needs matching bindings. Relative `from` paths
resolve against the config file, so an absolute path is clearest. The
[English](demo/README.md) and [Chinese](demo/README.zh.md) demos include a ready
configuration for both precompiled entries. Playbook's
[configuration guide](https://github.com/sublang-ai/playbook/blob/main/docs/configuration.md#external-playbooks)
explains reusable players, role overrides, and project config fragments.

Compilation runs your configured coding agent at each phase. Elapsed time
depends on the workflow, model, effort and required corrections; the
[performance report](docs/compilation-performance.md) records measured
settings, failures and validation separately. The [reproduction guide](docs/compilation-reproduction.md)
recreates the locally measured 3:17 minimal compilation with explicit compiler,
definition and model versions. `slc` reports each phase,
each artifact with its elapsed time, and a heartbeat at least every 30
seconds on stderr. An agent call that goes silent for `stallTimeout`
seconds fails that phase. Success prints the artifact paths and exits 0;
a failure prints diagnostics naming the failing phase and exits non-zero.

If a phase discovers missing, contradictory, or materially ambiguous behavior,
`slc` stops with actionable questions and exits **2**. The report names the
original source to edit, the phase, and the artifact being compiled. Edit that
source and run the same command again. Questions can arise during normalization,
compilation, or linking; `slc` never reads interactive answers or saves a pending
session. Any draft from the stopped phase stays unaccepted and no successful
build history is published. Standard error also includes one
`SLC_CLARIFICATION: {…}` line containing schema
`sublang.slc.clarification.v1`, `phase`, `target`, `sources`, and `questions` for
tools consuming the diagnostics.

Intermediates are first-class: edit one, re-run a single phase
(`slc playbook.gears2fsm …`), and it lands in the same place.
After the necessary named phases and direct link have succeeded, finish a
retained canonical bundle without another model call:

```sh
# From the same working directory that contains plan.playbook/:
slc playbook.gears2fsm ./plan.playbook/plan.gears.md
slc playbook.link ./plan.playbook/plan.fsm.ts <runtime-target>
slc playbook ./plan.playbook/plan.text.md --complete --link <runtime-target>
```

`--complete` checks the explicitly selected entry-form Source and its current
GEARS, FSM, and linked module, then emits the verification files and `plan.mjs`.
It requires no agent credentials, seeds no config, leaves the authored files
and build history unchanged, and never falls back to compilation.
Omit `--link` when the retained bundle targets the installed Playbook runtime.
Raw input, `-o`, compile flags, and missing or inconsistent artifacts are refused.
The linked module must value-import the checked `.fsm.ts` object: a `.fsm.js`
object edge is refused even when that sibling exists, and a type-only import or
an import of another machine file does not count. Review and correct the
retained import before completing; an unused JavaScript sibling is allowed.
These are mechanical checks of the selected current bundle; they do not prove
its earlier compilation or semantic review, or detect every coherently stale
selection. Review manual Source/artifact amendments before using them.
Host registration and actual workflow acceptance remain separate steps.
`slc --help` shows all invocation forms and flags, including
`--no-optimize` to skip the pipeline's passes.

### Incremental recompiles

A successful full compile is snapshotted under `<artifact-dir>/.slc/`,
so a re-run only redoes what changed. Per phase, `slc` picks:

- **Reuse** — inputs are byte-identical: no agent call, and the artifact
  on disk is left exactly as it is, manual refinements included.
- **Update** — inputs changed: the phase runs ordinarily and also
  receives its prior input and a diff, as a hint to update the artifact
  rather than rewrite it from scratch.
- **Ordinary** — no usable record, a changed link phase, or `--rebuild`.

A run that reuses everything prints `up to date` instead of paths.
History is success-only, so an interrupted or failed run simply leaves
the next one to compile ordinarily. `.slc/` holds verbatim copies of
your source and outputs — treat it as no less private, gitignore it if
you commit the bundle, and delete it freely. Excluded invocation forms
and the full rules are in the
[incremental spec](specs/packages/incremental-compilation.md).

## Configuration

The first run seeds `~/.config/slc/config.yaml` with
`agent: claude-code` and `modelDefaults: true`, so a fresh machine needs no setup.
Cligent supplies the primary model: Claude Fable 5.2 or Codex GPT-6 Astra
for its direct-provider defaults. SLC passes the run environment and user
home to Cligent and uses only the primary model it returns. SLC sends a
subagent model only where you choose one; with none chosen, the agent CLI
delegates by its own defaults. This lookup does not resolve
per-project, working-directory or managed provider settings that the SDK may
apply during the run. For projects using those routes, set `modelDefaults: false`
in the working-directory `slc.config.yaml` to leave the omitted model to the SDK,
or explicitly select the model. Explicit model fields win. A
`slc.config.yaml` in the working directory wins over the user config,
and `SLC_AGENT`, `SLC_MODEL`, and the other `SLC_*` variables override
either, per key.

```yaml
# slc.config.yaml
agent: claude-code # claude-code | codex | opencode
modelDefaults: true # optional adapter-aware primary model default
model: claude-fable-5-2 # optional explicit override
subagentModel: claude-opus-5-5 # optional; omit or false sends none, inherit uses the agent's own model
effort: high # optional adapter-scoped reasoning effort
fastMode: true # optional adapter-scoped fast mode; false is a literal request
reviewerAgent: codex # optional; enables reviewed compilation
reviewerModel: gpt-6-astra # optional reviewer model
reviewerSubagentModel: gpt-6.1-sol # optional reviewer subagent model
reviewerEffort: xhigh # optional reviewer reasoning effort
reviewerFastMode: true # optional reviewer fast mode
stallTimeout: 2400 # seconds of agent silence before a stalled call fails
pipelinePath: # search roots for <pipeline> references; defaults to the cwd
  - ./pipelines
```

Effort and fast mode are adapter-scoped: Cligent's capability contract
decides which agent CLIs accept them, and a literal on one that does not
refuses the run before any agent call. Discovery order, `--config`, and
validation rules live in the [CLI spec](specs/packages/cli.md);
`slc --help` prints the summary.

Optional `ultracode: true` or `false` and `reviewerUltracode: true` or
`false` select Claude Ultracode independently of effort. `SLC_ULTRACODE`
and `SLC_REVIEWER_ULTRACODE` override these YAML settings with exactly
`true` or `false`. Omission preserves existing native defaults. Claude accepts either boolean.
Unsupported adapters ignore false and reject true. Reviewer settings require
`reviewerAgent`; account and workflow availability remain native policy.

`SLC_SUBAGENT_MODEL` and `SLC_REVIEWER_SUBAGENT_MODEL` override their YAML
fields per key. A named model or `inherit`, which requests the agent's own
model, also makes Cligent tell the agent when to delegate; either one requires
installed Cligent support. `false` is explicit Off: it sends none and, set in
the variable, clears a YAML value.

Mechanical checks run by default at GEARS-producing phases, the GEARS-to-FSM
boundary, and Playbook linking. A failing check returns its findings to the
same Coder for at most two repairs; a clean unreviewed transformation uses
one agent call. Malformed supplied GEARS stops before its consumer runs,
and an invalid FSM stops before linking. Uncorrected defects
fail the phase, and source questions still stop for clarification
([DR-033](specs/decisions/033-early-conformance-and-mechanical-repair.md),
[DR-035](specs/decisions/035-gears-contract-at-producer.md)).

A pass is checked as a producer of its format. In a full run, the output of
a `gears` pass that follows a text-to-GEARS phase is checked against the
Source that phase read. The output of an `fsm` pass is checked against the
GEARS its FSM was produced from: the producing step's GEARS in the same
run, or the `<basename>.gears.<ext>` sibling when the pass runs alone. If
that GEARS is missing or malformed, the pass is refused before any agent
runs. A full run with `--link` is refused before its first phase unless the
compile chain's exit format and extension are the ones `link.md` declares
as its object source
([DR-075](specs/decisions/075-format-checks-follow-the-format.md)).

A pass run alone takes the file to check its output against from
`--upstream <path>`. That is the file the pass's format was produced from,
however many passes ran in between: the Source for a `gears` pass, the GEARS
for an `fsm` pass, and never the output of an earlier pass in the same
format. When a run stops at a pass checked this way, its resume line
includes the option, so the resumed pass is checked against the same file.
A pass run alone has no link target, so a check that needs the target is not
made on resume; a full run with `--link` that executes the pass makes it.
Without the option, a `gears` pass run alone is not checked against any
Source. The option is refused when it names the pass's own source. Where
the run of a pass checked against another file fails, the report names that
file.

FSM coverage checks each declaration locally. A closed script result with no
accepting transition, for example, fails with the state and result name.
If a guard depends on an earlier actor or a child relay depends on context,
the checker reports the open obligation as information. Compilation can
succeed with those obligations, and producer repair receives only defects.
The standalone FSM check reports open obligations in its JSON
`information` array. Emitted tests use the same rules.

Legacy YAML settings `coverageMaxInvocations`, `coverageMaxAttempts` and
`coverageMaxDurationMs`, their `SLC_COVERAGE_MAX_INVOCATIONS`,
`SLC_COVERAGE_MAX_ATTEMPTS` and `SLC_COVERAGE_MAX_DURATION_MS` environment
variables, and the corresponding verification API options remain accepted.
They require positive safe integers up to 64, 1024 and 1800000 respectively.
Every valid setting produces the same check and emitted tests.

### Reviewed compilation (two agents)

Set `reviewerAgent` to compile with two independent agents. Your `agent`
selection is the Coder that writes each artifact; once mechanical checks
pass, the Reviewer inspects that work read-only and reports only material correctness or
spec defects, and the Coder answers every finding with evidence and a
minimal fix. Mechanical and independent review share three rounds — if the
third still reports
findings, the phase fails closed and names them rather than shipping a
questionable artifact.

An independent review adds an agent call for each mechanically valid
transformation it inspects.
Reuse performs no transformation and so makes no calls; Update,
Ordinary, and `--rebuild` use the loop automatically
([DR-022](specs/decisions/022-two-agent-reviewed-compilation.md)).

## How pipelines work

A pipeline is a directory of phase definitions named
`<source-format>2<target-format>.md`, each declaring its formats in a
`## Formats` table, plus an optional `link.md` for the terminal link
phase. `slc` infers phase order by chaining formats — no manifest — and
refuses incomplete, branching, or cyclic chains. Adding a phase means
writing a definition, never changing the compiler: `slc` itself performs
only the generic mechanics of chaining, validation, and artifact
placement. The bundled `playbook` pipeline chains `text2gears` and
`gears2fsm`, with `link` emitting the runnable runtime.

Every phase runs through a coding agent, one of two ways:

- **Interpreted** — the configured agent reads the definition and
  performs it. This is how an npm-installed `slc` runs the `playbook`
  pipeline, using the definitions shipped inside `@sublang/playbook`.
- **Compiled** — the phase's own compiled playbook artifact drives the
  agent through audited state-machine steps. This repository runs its
  bundled phases this way: `slc` is self-hosting, its phase definitions
  compiled, reviewed, and sha256-pinned under
  [`pipelines/playbook/`](pipelines/playbook), failing closed on drift
  ([self-hosting spec](specs/packages/self-hosting.md)).

Specs are the source of truth — start at the
[spec map](specs/map.md).

## Ecosystem

`slc` is part of the SubLang stack (all Apache-2.0,
[github.com/sublang-ai](https://github.com/sublang-ai)):

- [cligent](https://github.com/sublang-ai/cligent) — the unified
  coding-agent SDK `slc` executes phases through.
- [playbook](https://github.com/sublang-ai/playbook) — authors the
  `playbook` pipeline's phase specs and runs the compiled output.
- [spex](https://github.com/sublang-ai/spex) — the spec tool that owns
  the shared GEARS grammar and invokes `slc` for its in-app playbook
  compile flow.

## Develop

```bash
npm ci
npm run build
npm test
npm run lint
```

The repository build explicitly uses the native TypeScript 7 compiler.
SLC retains TypeScript 6 as a runtime dependency for its programmatic AST,
emission, and strict artifact checks; TypeScript 7 has no stable compiler
API yet. The explicit build path avoids relying on which `tsc` executable
npm links.

A checkout's own [`slc.config.yaml`](slc.config.yaml) routes the
`playbook` pipeline to the bundled copy under `pipelines/`, so repo
compiles exercise the pinned artifacts.

A pull request merges on the minimal checks in
[`ci.yml`](.github/workflows/ci.yml): the workflow audits, formatting, lint,
the build and the fast tests (`npm run test:fast`). The full checks
(`npm run release:check`) add the slow tests, the compiled meta-phase bundle
reviews, byte-identical pin regeneration, both demo references and the
installed-package smoke. To run them on GitHub without releasing, dispatch
**Full Checks** on any branch.

To release, merge the version, changelog and demo dependency changes into
`main`, then dispatch **Release** from `main` with the version in
`package.json`:

```bash
gh workflow run release.yml --ref main -f version=<version>
```

It runs the full checks on that commit, creates the tag only after they pass,
and publishes the package they checked. Pushing a tag releases nothing. If
publishing fails partway, re-run the failed jobs to finish. See the
[release spec](specs/packages/release.md) for the checklist and for release
candidates.

## Contributing

We welcome contributions of all kinds.

- 🌟 Star our repo if you find slc useful.
- [Open an issue](https://github.com/sublang-ai/slc/issues) for bugs or feature requests.
- [Open a PR](https://github.com/sublang-ai/slc/pulls) for fixes or improvements.
- Discuss on [Discord](https://discord.gg/XxTPjNqy9g) for support or new ideas.

## License

[Apache-2.0](LICENSE)
