<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# compiler: Compiler Usage

## Intent

This package specifies the user-facing contract of the `slc` compiler: how a user compiles content through a named pipeline of phases and what artifacts and outcomes result.
It owns invocation-level compile outcomes and guarantees; generic pipeline mechanics, phase execution, pin validation, and incremental selection belong to peer packages.
Essential project-specific reference: `slc`, this project's compiler CLI.

## External Behavior

### compiler-1

When a pipeline run on a source succeeds, the slc command shall transform the source through the public workflow for `playbook` [[compiler-playbooks-2](compiler-playbooks.md#compiler-playbooks-2)] or the inferred phase order for a directory pipeline [[pipeline-4](pipeline.md#pipeline-4)] and produce the pipeline output, leaving each non-final phase's result as an inspectable intermediate [[pipeline-8](pipeline.md#pipeline-8)] in the invocation working directory's artifact directory [[pipeline-7](pipeline.md#pipeline-7)], so compiling from another directory never rewrites artifacts committed beside the source ([DR-001](../decisions/001-slc-pipeline-layout-naming-invocation.md), [DR-014](../decisions/014-cwd-output-invocation-defaults-entry-emission.md)).

### compiler-2

The slc command shall let the user run the whole pipeline or a single named phase through the public launcher [[compiler-playbooks-5](compiler-playbooks.md#compiler-playbooks-5)] or a directory pipeline [[pipeline-9](pipeline.md#pipeline-9)], or the direct or full link step [[pipeline-12](pipeline.md#pipeline-12)], [[pipeline-13](pipeline.md#pipeline-13)], and shall place each artifact at the location it would occupy in a full run [[pipeline-8](pipeline.md#pipeline-8)], [[pipeline-15](pipeline.md#pipeline-15)], [[pipeline-18](pipeline.md#pipeline-18)], so an artifact's role does not depend on the invocation form ([DR-001](../decisions/001-slc-pipeline-layout-naming-invocation.md), [DR-002](../decisions/002-slc-link-phases.md)).

### compiler-3

Where the user supplies an output-path override, when the pipeline succeeds, the slc command shall write the final pipeline output [[pipeline-8](pipeline.md#pipeline-8)] or linked output [[pipeline-15](pipeline.md#pipeline-15)], [[pipeline-18](pipeline.md#pipeline-18)] to that path while leaving intermediates at their default locations ([DR-001](../decisions/001-slc-pipeline-layout-naming-invocation.md)).

### compiler-4

Where the run has not requested source clarification [[clarification-4](clarification.md#clarification-4)], when a run cannot complete because the invocation or pipeline is rejected or a phase fails, the slc command shall stop and report the original reason, naming the failing phase and its target artifact when a phase is at fault [[phase-execution-9](phase-execution.md#phase-execution-9)], and shall leave the inputs it read and the pipeline definitions unchanged [[phase-execution-3](phase-execution.md#phase-execution-3)], [[phase-execution-5](phase-execution.md#phase-execution-5)] ([DR-001](../decisions/001-slc-pipeline-layout-naming-invocation.md), [DR-003](../decisions/003-slc-phase-execution.md)).

### compiler-5

When a directory phase is selected for execution rather than incremental reuse [[incremental-compilation-2](incremental-compilation.md#incremental-compilation-2)], the slc command shall carry it out with a coding agent [[phase-execution-11](phase-execution.md#phase-execution-11)], [[phase-execution-25](phase-execution.md#phase-execution-25)] that follows the phase's definition [[phase-execution-2](phase-execution.md#phase-execution-2)], so the user supplies only the source and the phase definitions and writes no transformation code ([DR-004](../decisions/004-slc-interpreted-phase-execution.md), [DR-021](../decisions/021-incremental-compilation.md)).

### compiler-6

Where a directory pipeline pins a phase to a reviewed compiled artifact, when the user runs the pipeline, the slc command shall require the pin to be current before reuse or execution [[pinning-2](pinning.md#pinning-2)], shall run that artifact when execution is selected, and shall stop with a diagnostic rather than silently interpreting [[phase-execution-27](phase-execution.md#phase-execution-27)] when the pin is stale [[pinning-3](pinning.md#pinning-3)] or malformed [[pinning-5](pinning.md#pinning-5)] or the pin file is unreadable ([DR-005](../decisions/005-slc-self-hosting-meta-pipeline.md), [DR-007](../decisions/007-slc-phase-artifact-pinning.md), [DR-021](../decisions/021-incremental-compilation.md)).

### compiler-7

When the user runs a full pipeline with `--normalize` or on a raw source whose extension is not the entry phase's [[pipeline-6](pipeline.md#pipeline-6)], [[pipeline-34](pipeline.md#pipeline-34)], the slc command shall first rewrite the raw source into a document satisfying the entry phase's stated source requirements [[phase-execution-2](phase-execution.md#phase-execution-2)], [[phase-execution-33](phase-execution.md#phase-execution-33)] — preserving the input's meaning, order, and language, surfacing only implicit structure and implicit executability preconditions — and compile from that normalized source, leaving the user's raw input unchanged ([DR-013](../decisions/013-normalize-and-pass-phases.md), [DR-014](../decisions/014-cwd-output-invocation-defaults-entry-emission.md)).

### compiler-8

When the user runs a full pipeline, the slc command shall run the pipeline's optimization pass phases between the ordinary phases by default — producing the same canonical artifact names as an unoptimized run plus the inspectable pre-pass intermediates — and shall run the chain without passes when the user gives `--no-optimize` [[pipeline-32](pipeline.md#pipeline-32)] ([DR-013](../decisions/013-normalize-and-pass-phases.md), [DR-014](../decisions/014-cwd-output-invocation-defaults-entry-emission.md)).

### compiler-9

Where a directory pipeline has an independent Reviewer configured, when a phase is selected for Update [[incremental-compilation-5](incremental-compilation.md#incremental-compilation-5)], Ordinary [[incremental-compilation-3](incremental-compilation.md#incremental-compilation-3)], or `--rebuild` execution [[incremental-compilation-7](incremental-compilation.md#incremental-compilation-7)], the slc command shall have the Coder perform each transformation, obtain independent read-only review of successful non-`BLOCKED` work without a clarification marker [[clarification-6](clarification.md#clarification-6)], return material findings to the Coder for evidenced disposition and minimal root-cause repair, complete when no unsettled finding remains, and fail the phase if the third Reviewer call still reports findings [[phase-execution-46](phase-execution.md#phase-execution-46)]; whereas incremental Reuse shall invoke neither agent [[incremental-compilation-2](incremental-compilation.md#incremental-compilation-2)] ([DR-022](../decisions/022-two-agent-reviewed-compilation.md), [DR-021](../decisions/021-incremental-compilation.md)).

### compiler-11

Where the run has not requested source clarification [[clarification-4](clarification.md#clarification-4)], when reporting a failure in a public compiler playbook’s finalized report [[compiler-playbooks-7](compiler-playbooks.md#compiler-playbooks-7)] or a `runSlc` result, SLC shall determine the optional `cause` from the following evidence, preserving the established cause across child, parent and launcher results [[compiler-playbooks-15](compiler-playbooks.md#compiler-playbooks-15)]:

| Evidence | Public `cause` |
| --- | --- |
| Established compiler-owned check failure [[verification-73](verification.md#verification-73)] | Preserve the check's refusal and category. If the subsequent protected-input audit cannot finish, append its error to the original diagnostic. If a required check would otherwise pass, an incomplete audit gives `checker-failed`, or `canceled` when the caller aborted. A post-execution target contract violation in a directory phase [[phase-execution-4](phase-execution.md#phase-execution-4)] or a public candidate [[compiler-playbooks-9](compiler-playbooks.md#compiler-playbooks-9)] or protected-input violation [[phase-execution-6](phase-execution.md#phase-execution-6)] gives `artifact`, with an observed protected-input change taking precedence even when another protected path cannot be inspected. |
| Actual cancellation through the caller's signal | `canceled`. A directory agent-call stall watchdog [[phase-execution-36](phase-execution.md#phase-execution-36)] and cancellation-like prose alone do not establish caller cancellation. |
| An adapter reports an authentication or access rejection (including 401 or 403), rate or quota refusal (including 429), proxy refusal or workspace-routing failure on the failed call, or the compiler receives a `CompilerEnvironmentError`, including one thrown by the executor or by preflight of the compiler-owned TypeScript/Node tools or selected SDK/native runtime [[verification-83](verification.md#verification-83)] | `environment`. The first matching adapter refusal supplies the evidence even if a later error on that call is generic. Agent output, Reviewer verdicts, runtime telemetry and executor diagnostics alone cannot establish a transport refusal. |
| Ordinary invocation, pipeline, or executor failure, an agent's `BLOCKED` report [[phase-execution-7](phase-execution.md#phase-execution-7)], or I/O that prevents inspection of an output, protected input or definition directory after execution [[phase-execution-39](phase-execution.md#phase-execution-39)] | Absent without independent evidence for a cause, subject to the managed Playbook exception below. |
| A public pipeline or phase called by any host, or retained completion, fails without an established cause after its workflow environment has been prepared [[standalone-compilation-1](standalone-compilation.md#standalone-compilation-1)], [[standalone-compilation-2](standalone-compilation.md#standalone-compilation-2)] | `canceled` if the caller aborted and otherwise `artifact`. |
| An exception reaches the managed Playbook invocation’s failure handler without an established cause | Report caller cancellation as `canceled`. Otherwise report `environment` for an exception before workflow environment preparation completes, an identified environment dependency failure, or a filesystem error with code `EACCES`, `EPERM`, `EROFS`, `ENOSPC` or `EIO`. Report any other exception after preparation as `checker-failed`. |

### compiler-12

When a prepared managed Playbook attempt fails, SLC shall finalize its invocation record [[standalone-compilation-8](standalone-compilation.md#standalone-compilation-8)] by appending any restoration errors to the returned diagnostics, preserving the failure cause [[compiler-11](#compiler-11)], and writing that same result to `result.json` when the file is writable.

### compiler-13

When an FSM check reports informational coverage obligations [[verification-73](verification.md#verification-73)], SLC shall retain each distinct obligation per FSM in both diagnostics and a `coverageInformation` array of `fsm` and `finding` records without changing the outcome, in each applicable result:

- The phase’s finalized report and the enclosing pipeline’s report [[compiler-playbooks-7](compiler-playbooks.md#compiler-playbooks-7)], including obligations from child calls.
- The `runSlc` result for a public invocation [[compiler-playbooks-15](compiler-playbooks.md#compiler-playbooks-15)], retained completion or a directory pipeline.

### compiler-14

When compiling a workflow with `slc playbook` or a named public phase, SLC shall use the public compiler playbooks [[compiler-playbooks-5](compiler-playbooks.md#compiler-playbooks-5)] with their configured workers [[compiler-playbooks-4](compiler-playbooks.md#compiler-playbooks-4)] and checked results [[compiler-playbooks-7](compiler-playbooks.md#compiler-playbooks-7)], preserving normalization [[compiler-7](#compiler-7)], optimization [[compiler-8](#compiler-8)] and output placement [[compiler-3](#compiler-3)] on applicable invocations ([DR-078](../decisions/078-public-compiler-playbooks.md)).

## Verification

### compiler-15

When the integration suite compiles a raw workflow through the CLI and a named phase through `runSlc`, it shall verify a public workflow launch for each [[compiler-14](#compiler-14)], the declared artifact locations [[compiler-1](#compiler-1)] [[compiler-2](#compiler-2)] and the original error and intact inputs on a failing child [[compiler-4](#compiler-4)].

### compiler-10

When exercising directory pipelines, public compiler playbooks and agentless `--complete` through the CLI and `runSlc`, and public entries through another host, the integration and system suite shall verify the following cases:

| Case | Required outcome |
| --- | --- |
| Successful full run | Ordered phases produce the final output and inspectable intermediates in the invocation working directory without rewriting artifacts committed beside the source [[compiler-1](#compiler-1)]. |
| Invocation forms | Whole-pipeline, single-phase, direct-link, and full-link runs retain the same canonical artifact roles and locations [[compiler-2](#compiler-2)]. |
| Successful output override | `-o` relocates only the final pipeline or linked output and leaves intermediates at their canonical locations [[compiler-3](#compiler-3)]. |
| Failure | Rejected invocations and pipelines and failed phases stop with the original diagnostic, name the phase and target when applicable, and preserve inputs and definitions [[compiler-4](#compiler-4)]. Public `runSlc` returns no outputs or cause for an unresolved custom pipeline, conflicting phase extensions, or an ordinary first-phase executor error [[compiler-11](#compiler-11)]. The two invalid pipelines make zero executor calls [[compiler-4](#compiler-4)]. |
| Failure evidence | On a custom pipeline, stall or interruption text, a `BLOCKED` report, and a malformed review verdict whose Reviewer or Coder text quotes a provider refusal leave the cause absent. A post-execution permission error on the target or definitions directory also leaves the cause absent. A missing output or an observed source edit, including an edit while the definitions directory is unreadable, gives `artifact` [[compiler-11](#compiler-11)]. |
| Environment evidence | An adapter reporting a provider refusal and a one-sided controller definition pair detected after the Coder each give `environment`. Running the checked-in `text2gears` pin through `slc slc.text2gears` with a refusing adapter returns `environment` [[compiler-11](#compiler-11)] and preserves the provider message in the compiled-runtime diagnostic [[compiler-4](#compiler-4)]. An adapter refusal followed by a generic error and a generic terminal summary on the same failed call retains `environment` and the refusal message [[compiler-11](#compiler-11)]. On an interpreted custom pipeline and a pinned directory phase, an unavailable selected SDK/native runtime gives `environment`, identifies the dependency and remedy, and makes zero provider calls [[compiler-11](#compiler-11)]. |
| Managed public compilation attempt | Stall, interruption and category-like Agent text alone fall back to `artifact`. Adapter authentication, quota, proxy and workspace-routing refusals give `environment`, as does a `CompilerEnvironmentError` from the host or managed TypeScript/Node preflight. A managed exception retains the category for the observed cancellation, environment failure or unexpected exception [[compiler-11](#compiler-11)]. For both established and fallback causes, the writable attempt record equals the public result, including the diagnostic for any failed restoration [[compiler-12](#compiler-12)]. |
| Incomplete protected-input audit | Introduce a protected-path permission error after post-link checking and retained completion checking. An established refusal keeps its original findings and category alongside the audit error. A check that would pass fails closed on the audit error. A separate observed mutation gives `artifact` [[compiler-11](#compiler-11)]. |
| Interrupted verification | A custom producer acceptance check interrupted by the caller reports `canceled`. A checker exit before a complete report produces `checker-failed`, one execution call and no accepted output on both the reviewed Coder and custom producer paths [[compiler-11](#compiler-11)], with the worker exit diagnostic [[compiler-4](#compiler-4)]. A checker exception in post-link verification or agentless `--complete` revalidation produces `checker-failed` [[compiler-11](#compiler-11)] with the phase, target and original error [[compiler-4](#compiler-4)]. A concurrent protected-input change takes precedence as `artifact` [[compiler-11](#compiler-11)]. |
| Informational FSM coverage | A path-dependent obligation appears in invocation diagnostics and in the structured result while an otherwise valid invocation succeeds and emits outputs [[compiler-13](#compiler-13)]. Combining it with a demonstrated artifact defect preserves both forms of the information and the `artifact` cause [[compiler-13](#compiler-13)] [[compiler-11](#compiler-11)]. |
| Direct and nested host calls | Repeat the same informational obligation in FSM production and link checks. Verify one record per FSM and finding and a diagnostic in each applicable phase report, pipeline report and equivalent `runSlc` result on success and refusal [[compiler-13](#compiler-13)]. Verify that a child check refusal preserves its `artifact` cause and a provider refusal its `environment` cause through each level [[compiler-11](#compiler-11)]. |
| Directory agent execution | Each selected transformation is performed by a coding agent from the authoritative phase definition without user-supplied transformation code [[compiler-5](#compiler-5)]. |
| Directory pin currency | A pin is current before Reuse or execution, a selected current artifact executes without interpretation, and a stale, malformed, or unreadable pin fails closed with a diagnostic [[compiler-6](#compiler-6)]. |
| Normalization | Explicit and raw-source normalization runs first, preserves meaning, order, and language within the stated limits, supplies the normalized entry source, and leaves the raw input unchanged [[compiler-7](#compiler-7)]. |
| Optimization | Passes run by default with inspectable pre-pass output, while `--no-optimize` skips them without changing canonical artifact names [[compiler-8](#compiler-8)]. |
| Directory independent review | Update, Ordinary, and `--rebuild` performing calls receive independent review, correction, and re-review and fail on third-call findings, while Reuse invokes neither agent [[compiler-9](#compiler-9)]. |
