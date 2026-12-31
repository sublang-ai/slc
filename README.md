<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# slc

[![npm version](https://img.shields.io/npm/v/@sublang/slc)](https://www.npmjs.com/package/@sublang/slc)
[![Node.js](https://img.shields.io/node/v/@sublang/slc)](https://nodejs.org/)
[![CI](https://github.com/sublang-ai/slc/actions/workflows/ci.yml/badge.svg)](https://github.com/sublang-ai/slc/actions/workflows/ci.yml)

_The SubLang Compiler: describe a workflow in a paragraph of prose, get a
deterministic multi-agent program you can inspect, verify, and run._

<p align="center">
  <img src="assets/social-preview.png" width="75%" alt="SubLang Compiler — describe the workflow, ship the state machine">
</p>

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
  [second agent reviewing](#reviewing-a-phase) selected
  compile steps.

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
An explicit incompatible Playbook dependency remains an npm peer conflict.

Compilation and safe library initialization support macOS, Linux and native
Windows with Node.js >= 25.5.0 and npm (Node 26 LTS is recommended).
Public compiler workflows run script steps, so install a POSIX `sh` on
`PATH` even on Windows. Authenticate your selected agents before compiling.
OpenCode requires its own SDK and the `opencode` CLI.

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

SLC and the `playbook` command normally read
`${SPEX_HOME:-$HOME/.spex}/config/playbook.config.yaml`.
If you use **Spex IDE**, you can skip creating that file. Pass the settings
from your **global** Spex repository with `--with`. Replace both occurrences
of `<own>` with your personal folder name under `workspace/`. For example,
if that folder is `alex`, use `alex/alex-spex`. A sibling repository such
as `alex/my-project-spex` holds project-specific settings.

```sh
ide_settings="${SPEX_HOME:-$HOME/.spex}/workspace/<own>/<own>-spex/config/playbook.config.yaml"
slc playbook my-workflow.md --with "$ide_settings"
```

If both files exist, the IDE settings override the shared settings for
this run. To set up the shared file instead, create it or merge in the
following settings. This example uses Codex. For Claude Code, change all
three `adapter` values to `claude`.

```yaml
captain:
  adapter: codex
  effort: medium
  permissions: { mode: auto }
players:
  dev.coder:
    adapter: codex
    effort: medium
    permissions: { mode: auto }
  dev.reviewer:
    adapter: codex
    effort: medium
    permissions: { mode: auto }
```

SLC supplies the compiler modules. You need a working Captain and both
players even when review is off. Playbook handles model defaults. To pin
a model or choose a subagent model, set `model` or `subagentModel` beside
`adapter` on the relevant player.

Write a procedure in `my-workflow.md` or use a raw text file like
[`demo/workflow.txt`](demo/workflow.txt). Run this from the directory where
you want the outputs, with no project manifest or Git repository required.

```sh
slc playbook my-workflow.md
```

Artifacts land in your working directory: `my-workflow.playbook/` holds
the intermediates — `my-workflow.gears.md`, the XState machine
`my-workflow.fsm.ts`, the linked runtime module, and its verification
tests — and `my-workflow.mjs` is the JavaScript registry entry. Enable it in
`${SPEX_HOME:-$HOME/.spex}/config/playbook.config.yaml`, binding every role
listed in its `requiredRoleIds` to a stable player. For an empty list, write
`roles: {}`. If the Source declares one `worker`, add the following to the
same file after compilation, adjusting the path to your entry.

```yaml
playbooks:
  my-workflow:
    from: /absolute/path/to/my-workflow.mjs
    roles:
      worker: dev.coder
```

Confirm the entry and run its command.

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
definition and model versions. SLC reports each phase, target and elapsed
time on stderr. Success prints artifact paths to stdout and exits 0.
Failure prints the reason to stderr and exits 1.

If a phase discovers missing, contradictory, or materially ambiguous behavior,
`slc` stops with actionable questions and exits **2**. The report names the
original source to edit, the phase, and the artifact being compiled. Edit that
source and run the same command again. Questions can arise during normalization,
compilation, or linking; `slc` never reads interactive answers or saves a pending
session. The CLI leaves stdout empty on clarification.
Standard error also includes one
`SLC_CLARIFICATION: {…}` line containing schema
`sublang.slc.clarification.v1`, `phase`, `target`, `sources`, and `questions` for
tools consuming the diagnostics.

### Migrating public compilation

`slc playbook` invokes `slc-compile`. A named call such as
`slc playbook.gears2fsm` invokes just `slc-gears2fsm`. Each CLI invocation
gets a fresh private Playbook session that SLC removes on exit, leaving
your other sessions alone.

| Previous setup | Public compiler |
| --- | --- |
| `slc.config.yaml`, `~/.config/slc/config.yaml`, `SLC_*` | Ignored. Set Captain and players in Playbook as above. SLC seeds no configuration. |
| `--config` | Replace with `--with <path>` for a Playbook YAML fragment. Repeat to merge maps in order. Later settings win. |
| `--rebuild` or automatic incremental reuse | Drop the flag. Every selected phase runs afresh. Use named calls to keep earlier products. |
| `reviewerAgent` | Bind a Reviewer and enable review on each desired phase. |
| Pipeline directory override | Compose the compiler workflows in a Playbook host or invoke your own directory pipeline by a different name. |

Phases write directly to their targets. Back up edits before rerunning.
A refusal, question or interruption can leave old and new files together.
Check the exit status before consuming outputs. Only successful completion
publishes a new managed manifest.

### Reviewing a phase

Save this example as `review.yaml` to review FSM generation and give its
Coder a separate conversation from other phases.

```yaml
players:
  machine.writer:
    adapter: codex
    effort: high
    permissions: { mode: auto }
playbooks:
  slc-gears2fsm:
    roles:
      coder: machine.writer
      reviewer: dev.reviewer
    review: true
```

```sh
slc playbook my-workflow.md --with review.yaml
```

The five phase IDs are `slc-normalize`, `slc-text2gears`, `slc-prefix`,
`slc-gears2fsm` and `slc-link`. Each defaults to `dev.coder` and
`dev.reviewer`. Within a session, shared player IDs share a conversation.
Review is off by default and requires distinct players when enabled.
The Reviewer inspects only mechanically clean work, read-only. Check
findings and review findings share a limit of two corrections by the same
Coder. Unresolved findings after the third check stop the phase.

### Rerun selected steps

A full run normalizes raw input automatically. Use `--normalize` to request
normalization for Markdown too. Use `--no-optimize` to skip prefixing.
An explicit `-o` on a full run writes intermediates and the requested link,
skipping completion even when the link has the usual name.

For example, after editing the raw GEARS from a default run on `plan.txt`,
run the affected steps from the same directory. Standalone prefix needs
the Source in `--upstream` and defaults to `plan.gears.opt.md`, so use `-o`
to update the canonical GEARS. Continue only if each command succeeds.

```sh
slc playbook.prefix plan.playbook/plan.gears.raw.md --upstream plan.playbook/plan.text.md -o plan.playbook/plan.gears.md
slc playbook.gears2fsm plan.playbook/plan.gears.md
slc playbook.link plan.playbook/plan.fsm.ts "$(slc check definition runtime)"
slc playbook plan.playbook/plan.text.md --complete --original plan.txt
```

`--complete` checks the explicitly selected entry-form Source and its current
GEARS, FSM, and linked module, then emits the verification files and `plan.mjs`.
It requires no agent credentials, seeds no config, leaves the authored files
and build history unchanged, and never falls back to compilation.
After normalization, `--original` protects the raw input from replacement.
For a custom runtime, pass its path to link and use `--link <path>` on completion.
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

### From your application

```js
import { runSlc } from '@sublang/slc'

const result = await runSlc(['playbook', 'my-workflow.md'], {
  cwd: process.cwd(),
  progress: event => console.error(event.kind, event.phase, event.target),
})
if (result.ok) console.log(result.outputs)
else console.error(result.diagnostics)
```

`runSlc` also accepts an abort `signal`. It returns the outcome without
printing or exiting. A pending question returns `ok: false` with a
clarification report. Injected `buildSlcDeps` executors are for directory
pipelines only.

To launch your own pipeline around `slc-compile`, supply its root and any
other roleless playbooks as registry module URLs. The same private launcher
provides the six compiler playbooks, phase bindings and `slc` on `PATH`.

```js
import { runCompilerPlaybook } from '@sublang/slc'

const result = await runCompilerPlaybook({
  id: 'build',
  text: 'Source: my-workflow.md',
  modules: {
    build: new URL('./build.registry.mjs', import.meta.url).href,
    package: new URL('./package.registry.mjs', import.meta.url).href,
  },
})
```

Pass the argument text without the slash command. Optional `withPaths`
applies the same files as repeated `--with` flags. `cwd`, `signal` and
`progress` work as in `runSlc`. Check `result.kind` for `terminal` (the
root’s `terminal` and `output`, including authored refusals), `pending`
(`questions`) or `failed` (`reason`).

For in-session Boss replies, use the exported
`compilerModules` map in your own Playbook host with Playbook `^23.0.1`,
matching `slc` and POSIX `sh` on `PATH`. Send `Source: my-workflow.md` to
`slc-compile`. Individual phases also need a separate `Target:` line,
and prefix needs `Upstream:`. Resolve paths from the session directory.
Answer a suspended question in that session. Continue only on a
`compiled` result, using the returned absolute paths. A `refused` result
names the phase and reason. See the [workflow contract](specs/packages/compiler-playbooks.md).

Once the matching Spex release is available, a host can also install
`sublang/slc-compile` from `https://spex.sublang.ai` with
`spex add sublang/slc-compile@<version>`. Use the exact SLC version.
This brings in all five phases. To use just one, request its own package,
for example `sublang/slc-prefix`. Each entry is at
`playbooks/<id>/<id>.registry.mjs` in its package.

## Directory pipelines

Directory pipelines, including `slc slc`, keep SLC configuration, pins,
incremental scheduling and the agent inactivity watchdog. The following
settings apply only to those pipelines. During a quiet phase, SLC prints
a heartbeat every 30 seconds. A call with no activity for `stallTimeout`
seconds fails the phase.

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

### Configuration

If discovery finds no configuration, the first directory run seeds
`~/.config/slc/config.yaml` with `agent: claude-code` and `modelDefaults: true`.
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

### How directory pipelines work

A pipeline is a directory of phase definitions named
`<source-format>2<target-format>.md`, each declaring its formats in a
`## Formats` table, plus an optional `link.md` for the terminal link
phase. `slc` infers phase order by chaining formats — no manifest — and
refuses incomplete, branching, or cyclic chains. Adding a phase means
writing a definition, never changing the compiler: `slc` itself performs
only the generic mechanics of chaining, validation, and artifact
placement.

Every phase runs through a coding agent, one of two ways:

- **Interpreted** — the configured agent reads the definition and
  performs it.
- **Compiled** — a pinned playbook artifact drives the agent through
  state-machine steps. See the [self-hosting spec](specs/packages/self-hosting.md).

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

The opt-in `npm run test:acceptance` release check spends real model calls.
Sign in to both Codex and Claude Code. It compiles a minimal workflow
twice, alternating Coder and Reviewer adapters across phases, then runs the
second result against the demo bug. Use `-- --compile-only` to omit execution
or `-- --run-only` to exercise the precompiled reference with Claude Code.
See the [gate](scripts/test-acceptance.mjs) for overrides and scratch files.

The repository build explicitly uses the native TypeScript 7 compiler.
SLC retains TypeScript 6 as a runtime dependency for its programmatic AST,
emission, and strict artifact checks; TypeScript 7 has no stable compiler
API yet. The explicit build path avoids relying on which `tsc` executable
npm links.

The checkout's [`slc.config.yaml`](slc.config.yaml) selects the vendored
definitions for `slc slc`. Public `slc playbook` calls use the same bundled
workflows in a checkout and an installed package.

A pull request merges on the minimal checks in
[`ci.yml`](.github/workflows/ci.yml): the workflow audits, formatting, lint,
the build and the fast tests (`npm run test:fast`). The full checks
(`npm run release:check`) add the slow tests, the compiled meta-phase bundle
reviews, byte-identical pin regeneration, both demo references and the
installed-package smoke. The full checks also reproduce the six compiler
entries, compare the packed and Spex trees, and exercise both installations
with scripted players. To run them on GitHub without releasing, dispatch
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

### Completing the Spex release

When preparing a version, set every `packages/<id>/meta.yaml` version and
the five dependencies of `slc-compile` to the exact npm version, including
any `-rc.N`. The build stages the reviewed files in `dist/packages` and
adds JavaScript companions for Node installations. CI uses a disposable
local registry with a test account.

After **Release** has succeeded on GitHub and npm, the designated maintainer
checks out its tag in a clean directory, signs in to GitHub with `gh` and
to `https://spex.sublang.ai` with Spex 10 as a publisher for `sublang`,
and runs the following commands.

```sh
npm ci
npm run build
node scripts/publish-compiler-playbooks.mjs <release-run-id>
```

The script checks the workflow run, commit, tag, GitHub release and
published npm package. It creates a temporary format 2 `spex.yaml` with
one path request per package. It uploads missing phases and verifies
each anonymous download before publishing the pipeline, then installs the
exact pipeline version anonymously in an empty project. All six packages
must match the checked files, including their executable bits.

On a transient failure, keep the published versions and rerun the same
command from the same tag. The script verifies existing versions before
reusing them. A content mismatch stops the release and requires a new
SLC version.

## Contributing

We welcome contributions of all kinds.

- 🌟 Star our repo if you find slc useful.
- [Open an issue](https://github.com/sublang-ai/slc/issues) for bugs or feature requests.
- [Open a PR](https://github.com/sublang-ai/slc/pulls) for fixes or improvements.
- Discuss on [Discord](https://discord.gg/XxTPjNqy9g) for support or new ideas.

## License

[Apache-2.0](LICENSE)
