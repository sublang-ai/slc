<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# compiler-playbooks: Public compiler workflows

## Intent

Under [DR-078](../decisions/078-public-compiler-playbooks.md) a host can run the public compiler, call one phase or add a step around either.
The same workflow runs as a root or a child.

## External Behavior

### Calling a workflow

#### compiler-playbooks-6

When called, each workflow shall scan the incoming text line by line, resolving paths from the session working directory:

| Label | Meaning |
| --- | --- |
| `Source:` | Required input file. |
| `Target:` | Required phase output. On the pipeline, an optional linked output override [[pipeline-15](pipeline.md#pipeline-15)]. |
| `Upstream:` | Required entry Source for prefix fidelity [[verification-25](verification.md#verification-25)]. |
| `Normalize:`, `Optimize:` | Pipeline choices, `yes` or `no`, defaulting to `no` and `yes` respectively. Raw input always needs normalization [[compiler-7](compiler.md#compiler-7)]. |
| `Runtime:` | Optional pipeline, FSM or link target, defaulting to the installed runtime [[self-hosting-13](self-hosting.md#self-hosting-13)]. |
| `Link option:` | One `name=value` per occurrence, passed in order to linking [[pipeline-14](pipeline.md#pipeline-14)]. |
| `Original:` | For a link followed by canonical completion, the pipeline’s original input path for the entry check [[cli-54](cli.md#cli-54)]. |

- Remove one outer quote layer if the whole request is quoted [[3]]. Match each label and one space at line start, as in `Source: brief.md`. Keep the remainder literally, using the first match except for repeated link options.
- For an absent or empty optional value use its stated default or omit the argument. Refuse a missing or empty required path before work.
- Relay values as data in child text [[3]] and bound script variables [[6]]. Reject line breaks in individual values at the caller.

#### compiler-playbooks-7

When a workflow reaches a terminal, it shall return the corresponding typed record, using absolute file paths:

| Terminal | Result |
| --- | --- |
| Phase success | `{status: 'compiled', target}` naming the checked product [[compiler-playbooks-9](#compiler-playbooks-9)]. |
| Pipeline success | `{status: 'compiled', source, gears, fsm, linked, entry?, manifest?}` naming the effective Source and checked outputs [[compiler-playbooks-2](#compiler-playbooks-2)], including entry and manifest only where emitted. |
| Refusal | `{status: 'refused', phase, reason}` on an authored failure terminal [[3]]. Name the failed step and concrete reason. Relay a child refusal unchanged. |

- On a script failure, preserve the diagnostic. If it is blank, identify the failed step.
- Stop on a failed call or unexpected result, including a target other than the one requested. A host error or abort remains a failed call without a fabricated result.
- Leave files where written on every outcome. A file’s presence alone conveys no success.

### Composition

#### compiler-playbooks-2

When invoked, the roleless `slc-compile` Source shall run this sequence afresh through literal calls, advancing only on the expected successful result [[compiler-playbooks-7](#compiler-playbooks-7)] and using each returned target as the next input:

| Step | Files |
| --- | --- |
| Prepare | Treat the named input as the entry regardless of its filename [[pipeline-6](pipeline.md#pipeline-6)]. Use canonical paths in the invocation directory [[pipeline-7](pipeline.md#pipeline-7)] [[pipeline-8](pipeline.md#pipeline-8)]. Check the selected phase destinations against the original input, selected runtime and each other [[cli-56](cli.md#cli-56)]. |
| `slc-normalize` for raw input or requested normalization | Use the resulting `.text.md` as the effective Source. |
| `slc-text2gears` | Write `.gears.raw.md` with optimization, otherwise `.gears.md`. |
| `slc-prefix` unless optimization is disabled [[compiler-8](compiler.md#compiler-8)] | Keep the raw GEARS and write `.gears.md` with the effective Source as `Upstream`. |
| `slc-gears2fsm` | Write `.fsm.ts`. |
| `slc-link` | Write `.playbook.ts` or the requested linked target. Without a `Target` override pass `Original` to the link phase for the entry check [[cli-54](cli.md#cli-54)]. |
| Completion unless `Target` was supplied | Run `slc playbook <effective-source> --complete` as a script with the selected runtime and, after normalization, `--original <input>` to protect the raw file [[completion-1](completion.md#completion-1)]. Require the bundle and entry checks [[completion-3](completion.md#completion-3)] and derived outputs [[completion-5](completion.md#completion-5)]. |

- An explicit target skips completion even at the canonical path [[verification-2](verification.md#verification-2)].
- The completion script keeps the emitted paths on success. On failure it sends the concrete reason from stderr [[cli-4](cli.md#cli-4)] to its retained stdout within the script limit [[6]], preserving the failure status.

#### compiler-playbooks-3

When called alone or by another workflow, each phase shall perform the same transformation from its selected definition and adjacent references [[self-hosting-6](self-hosting.md#self-hosting-6)], with the Coder writing only the named target [[phase-execution-3](phase-execution.md#phase-execution-3)]:

| Phase | Input → target |
| --- | --- |
| `slc-normalize` | Raw text → entry Source, using the text-to-GEARS definition as a reference |
| `slc-text2gears` | Source → GEARS |
| `slc-prefix` | GEARS → GEARS |
| `slc-gears2fsm` | GEARS → FSM |
| `slc-link` | FSM → linked module |

#### compiler-playbooks-9

When performing a transformation [[compiler-playbooks-3](#compiler-playbooks-3)], the phase shall run the applicable `slc check` operations as script steps [[cli-54](cli.md#cli-54)] [[cli-56](cli.md#cli-56)]:

- Before work, locate the definition, reject an unsafe or aliased target, retain the input fingerprint and check the incoming format. Include the definition, original, upstream and runtime files used by the phase and, for link input, the matching sibling GEARS when available.
- Check the live target as a single-link regular file in its declared format [[phase-execution-4](phase-execution.md#phase-execution-4)]. Compare inputs with their initial values before repair or acceptance. Include the checked target among the read-only inputs to review. A changed or unreadable input stops work.

| Phase | Before Coder | On product |
| --- | --- | --- |
| Normalize | `source` on raw input | `normalized` against the raw input |
| Text to GEARS | `source` | `gears` against the Source |
| Prefix | `gears` on its input | `gears` on its output against `Upstream` |
| GEARS to FSM | `gears` | `fsm` against those GEARS and the selected runtime |
| Link | `fsm` with the selected runtime | `link` against the input FSM, forwarding `Original` as `--original` if present |

#### compiler-playbooks-10

When the Coder produces a target, the phase shall decide acceptance in at most three rounds:

1. Run the product checks [[compiler-playbooks-9](#compiler-playbooks-9)]. Ignore informational coverage for acceptance [[verification-73](verification.md#verification-73)].
2. Only on a clean check and with review enabled [[compiler-playbooks-4](#compiler-playbooks-4)], obtain a read-only Reviewer verdict of clean or concrete findings.
3. Accept clean work. Return product or review findings to the same Coder for minimal correction and repeat the checks. Refuse unresolved findings on round three [[compiler-playbooks-7](#compiler-playbooks-7)].

- Keep the script’s bounded stdout [[6]]. On a nonzero check, only a product report with nonempty `findings` [[cli-57](cli.md#cli-57)] permits repair. Use the operational reason in the refusal [[compiler-playbooks-7](#compiler-playbooks-7)].
- Input errors, checker failures, worker refusals and invalid verdicts stop the phase without repair.
- An ordinary Boss question suspends the work until answered [[clarification-13](clarification.md#clarification-13)] [[clarification-14](clarification.md#clarification-14)].

### Distribution and launch

#### compiler-playbooks-1

When releasing the compiler, SLC shall deliver the same six ordinary runnable entries in npm and as public `sublang/<id>` packages on https://spex.sublang.ai:

- Keep each Source at `packages/<id>/playbooks/<id>/<id>.md` beside its generated modules and companions. Each format 3 `meta.yaml` names `playbooks/<id>` as `main` and includes description, license and exact npm version. Pin the five phases [[compiler-playbooks-3](#compiler-playbooks-3)] as exact dependencies of `slc-compile` and publish them first [[release-36](release.md#release-36)].
- Lock the first clean build to `@sublang/slc@0.26.0` and `@sublang/playbook@23.0.1` with invoking-step reentry [[1]] and classified-interrupt text [[2]]. Use the installed definitions. Build later sets with the preceding compatible SLC release.
- Stage both distributions from `dist/packages/<id>`. Retain the reviewed TypeScript, emit its JavaScript companions and point the staged entry at the JavaScript so Node can load it under `node_modules`.
- Require Playbook `^23.0.1`, the matching `slc` on `PATH` and a POSIX `sh` on the host. Load each `<id>.registry.mjs` beside its Source without a checkout, compiler build history or registry hooks.

#### compiler-playbooks-4

When preparing a public invocation, the launcher shall use Playbook configuration and role binding [[4]]:

- Load `${SPEX_HOME:-$HOME/.spex}/config/playbook.config.yaml` followed by repeated `--with <path>` files in order, with later settings taking precedence. If the shared file is absent, accept the supplied files alone without creating it. Require every explicit file. Require a working Captain and use Playbook’s player settings and defaults, including adapter, model, effort and subagent choices.
- Bind each phase’s Coder and Reviewer through `playbooks.<id>.roles.coder` and `playbooks.<id>.roles.reviewer`, defaulting to `dev.coder` and `dev.reviewer`. Require both bindings. Shared player ids share a conversation. Require distinct players when `playbooks.<id>.review` is true, off by default.
- Refuse missing configuration or unusable bindings before work with setup guidance. Ignore SLC configuration files and `SLC_*` settings, seed nothing and reject `--config` and `--rebuild` with migration guidance.

#### compiler-playbooks-8

When called through `@sublang/slc`, `runCompilerPlaybook({ id, text, modules, withPaths, cwd, signal, progress })` shall run the requested root for one explicit command turn in a fresh private Playbook session:

- Send `text` as the argument to the command for `id`. Accept an optional `modules` map from extra playbook ids to registry module locations. Require roleless extras with ids distinct from the six bundled workflows [[compiler-playbooks-1](#compiler-playbooks-1)]. Supply all six for an extra root or the pipeline, and just the requested phase for a bundled phase root.
- Apply the compiler configuration and phase bindings [[compiler-playbooks-4](#compiler-playbooks-4)] with optional ordered `withPaths` as the `--with` files. Use the same working directory, cancellation and compiler phase progress as `runSlc` [[compiler-playbooks-15](#compiler-playbooks-15)]. Put SLC’s own executable first on the script search path.
- Return the following outcome without printing or exiting. Dispose and remove the private session on every exit without adopting or disturbing user sessions.

| Outcome | Result |
| --- | --- |
| Questions pending on the active frame | `{kind: 'pending', questions}` with all original Playbook questions. |
| Root terminal, including after resuming a child call [[5]] | `{kind: 'terminal', terminal, output}` with the root’s terminal descriptor and JSON result unchanged. Require a successful turn settled in chat mode for a success terminal. Preserve an authored failure terminal even if the closing Captain reply fails. |
| Other outcomes, including cancellation, setup failure or missing root result | `{kind: 'failed', reason}` with the failure diagnostic. |

#### compiler-playbooks-5

When launching a public compilation other than agentless `--complete` [[completion-2](completion.md#completion-2)], SLC shall use the same single-turn launcher [[compiler-playbooks-8](#compiler-playbooks-8)] for the requested bundled workflow:

- Map `slc playbook` to `/slc-compile` and `slc playbook.<phase>` to `/slc-<phase>`. Leave scheduling to the workflow.
- Translate operands and flags to labelled text [[compiler-playbooks-6](#compiler-playbooks-6)]. Preserve `-o`, named outputs [[pipeline-8](pipeline.md#pipeline-8)], single-object link syntax [[pipeline-18](pipeline.md#pipeline-18)] and pass naming [[pipeline-33](pipeline.md#pipeline-33)]. Default normalization to `<basename>.text.md` and require `--upstream` for prefix [[pipeline-45](pipeline.md#pipeline-45)]. Refuse raw input [[pipeline-6](pipeline.md#pipeline-6)] to `playbook.text2gears` before work and direct the caller to the full pipeline for normalization [[compiler-7](compiler.md#compiler-7)]. Reject full-only options on named calls [[pipeline-37](pipeline.md#pipeline-37)].
- Relay progress [[cli-32](cli.md#cli-32)] and cancellation [[cli-5](cli.md#cli-5)].

| CLI outcome | Action |
| --- | --- |
| The requested root reaches its success terminal in the turn, including on resume after a child returns [[5]], with no pending question | Print the outputs selected by the request and canonical names [[compiler-playbooks-2](#compiler-playbooks-2)] [[pipeline-8](pipeline.md#pipeline-8)], excluding omitted outputs [[self-hosting-15](self-hosting.md#self-hosting-15)], and exit 0 [[cli-3](cli.md#cli-3)]. |
| Pending Boss question on the active frame | Report clarification [[clarification-11](clarification.md#clarification-11)] to stderr and exit 2 [[clarification-8](clarification.md#clarification-8)]. |
| Authored root refusal [[compiler-playbooks-7](#compiler-playbooks-7)] | Report the original phase, reason and known target [[compiler-4](compiler.md#compiler-4)] on stderr and exit 1. A later Captain reply failure cannot change the refusal or establish its cause [[compiler-11](compiler.md#compiler-11)]. |
| Other outcomes including abort or unconfirmed root completion | Report the reason on stderr and exit 1 [[cli-4](cli.md#cli-4)]. |

#### compiler-playbooks-15

When imported, `@sublang/slc` shall expose the public workflows through these interfaces:

- The read-only `compilerModules` map binds the six ids [[compiler-playbooks-1](#compiler-playbooks-1)] to absolute registry module URLs for a host’s own session.
- `runSlc(argv, options)` uses the same launcher [[compiler-playbooks-5](#compiler-playbooks-5)] with optional `cwd` (default process directory), abort `signal` and `progress` callback for `phase-start`, `phase-finish` and `phase-fail` events with `kind`, `phase` and `target` plus `elapsedMs` on finish or failure.
- Return `SlcResult` without printing or exiting, with `ok`, ordered absolute `outputs` (empty on failure), diagnostics and a cause only where independently established [[compiler-11](compiler.md#compiler-11)]. On a question return `ok: false` with the clarification outcome and report [[clarification-4](clarification.md#clarification-4)].
- Keep `runSlc(argv, deps)` with `buildSlcDeps` for directory pipelines only. Reject injected directory executors on public calls.

## Verification

### compiler-playbooks-12

When a Playbook host runs the installed Spex and packed npm entries, integration tests shall verify the following cases:

| Case | Assertion |
| --- | --- |
| Distribution | Compare contents and dependencies, verify the locked build pair and exercise invoking-step reentry and classified interrupts in both distributions on Playbook 23 [[compiler-playbooks-1](#compiler-playbooks-1)]. |
| Individual phases | Run each directly [[compiler-playbooks-3](#compiler-playbooks-3)]. Relay spaces, quotes, Unicode, shell metacharacters and ordered link options literally. Verify omitted labels in plain and quoted calls select defaults and missing required paths stop work [[compiler-playbooks-6](#compiler-playbooks-6)]. |
| Wrapper using `compilerModules` [[compiler-playbooks-15](#compiler-playbooks-15)] | Call the pipeline twice on raw text and once on an entry with optimization disabled. Verify fresh ordered calls, intermediate names, default bundle, refusal before overwriting a custom runtime and explicit link-only output [[compiler-playbooks-2](#compiler-playbooks-2)]. Package the returned files only on typed success [[compiler-playbooks-7](#compiler-playbooks-7)]. |

### compiler-playbooks-13

When the installed CLI and library launch workflows with scripted agents, the system suite shall verify these cases:

| Case | Assertion |
| --- | --- |
| Player configuration | Verify fragment precedence, two adapters, model and subagent settings, shared-player continuity, distinct review bindings, missing setup guidance and rejection of obsolete flags [[compiler-playbooks-4](#compiler-playbooks-4)]. |
| IDE settings alone | Run `slc playbook` with the IDE file as the only `--with` layer. Verify success without creating the absent shared file and failure for a missing explicit layer [[compiler-playbooks-4](#compiler-playbooks-4)]. |
| Caller-supplied modules | Verify rejection of extras that declare roles or reuse a bundled id before any agent call [[compiler-playbooks-8](#compiler-playbooks-8)]. For a roleless root calling `slc-compile` then a separate roleless phase, verify compiler phase progress, the root’s result from the extra phase, a refusal preserved across a closing Captain error, pending child questions, cancellation with a reason and private session cleanup [[compiler-playbooks-8](#compiler-playbooks-8)]. |
| Raw input to `playbook.text2gears` | Verify refusal with normalization guidance before any worker call or output [[compiler-playbooks-5](#compiler-playbooks-5)]. |
| Settlement | Verify paths and exit 0 on direct root success and after Captain answers a child from the original task and the root resumes in the same turn. Require exit 2 for a still-pending question and exit 1 on failure, including a resumed root refusal after child success. Preserve the authored refusal when the Captain’s closing reply fails authentication. Check named outputs, upstream rules, cancellation and private storage removal without changing a user session [[compiler-playbooks-5](#compiler-playbooks-5)]. |
| Library | Compare results, progress, working directory and abort handling without process output or injected directory executors [[compiler-playbooks-15](#compiler-playbooks-15)]. |

### compiler-playbooks-14

When real script steps run directly and through the pipeline, integration tests shall verify the following outcomes:

| Case | Assertion |
| --- | --- |
| Invalid input, aliased target, input mutation, lost command, changed prefix prompt, bad FSM or JavaScript shadowing the selected FSM | Reject invalid inputs before work and detect the defective product before consumption [[compiler-playbooks-9](#compiler-playbooks-9)]. |
| Check finding then review finding | Only mechanically clean work reaches review. The same Coder corrects twice, then succeeds or refuses remaining findings. A checker fault or a Reviewer changing the target stops the run with the specific reason [[compiler-playbooks-9](#compiler-playbooks-9)] [[compiler-playbooks-10](#compiler-playbooks-10)]. |
| Findings exceed 16,384 bytes | The same Coder receives the bounded findings for correction [[compiler-playbooks-10](#compiler-playbooks-10)]. |
| Nested refusal, wrong returned path, failed completion or abort | Stop subsequent steps, preserve files in place and propagate refusal reasons including the completion diagnostic [[compiler-playbooks-2](#compiler-playbooks-2)] without inventing success on abort [[compiler-playbooks-7](#compiler-playbooks-7)]. |
| A phase script fails with empty stdout | Verify that the refusal identifies the script and the pipeline relays the same phase and reason [[compiler-playbooks-7](#compiler-playbooks-7)]. |

## References

[1]: https://github.com/sublang-ai/playbook/commit/6d05d9f32096da47d5a19d9864d8bfc62ddfbf8d "Playbook invoking-state reentry"
[2]: https://github.com/sublang-ai/playbook/commit/a24eb54e33b06fce241b5a6cdbb1d703fa6d42a1 "Classified interrupt payload"
[3]: https://github.com/sublang-ai/playbook/blob/v23.0.0/slc/gears2fsm.md#nested-playbook-calls "Playbook child results"
[4]: https://github.com/sublang-ai/playbook/blob/v23.0.0/docs/configuration.md "Playbook configuration"
[5]: https://github.com/sublang-ai/playbook/blob/v23.0.0/slc/link.md#L1812-L1833 "Playbook resume outcomes"
[6]: https://github.com/sublang-ai/playbook/blob/v23.0.0/slc/link.md#script-execution "Bound script values and retained output"
