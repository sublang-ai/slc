<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-031: Measured Compilation Performance

## Status

Accepted, revised (2026-12-29).
Amended by [DR-078](078-public-compiler-playbooks.md).

## Context

[DR-019](019-compile-progress-stall-watchdog.md) made long compilations observable without reducing their transformation cost.
Historical measurements do not distinguish current agent settings, cold compilation, incremental reuse, control calls, or generated-artifact validation.
A five-minute target for a simple workflow needs reproducible successful measurements and bounded failed experiments.

## Decision

- An opt-in local benchmark executes the ordinary compiler without changing production execution.
  For `playbook`, measure phase timings and outcomes through public progress events and the launcher result [[compiler-playbooks-15](../packages/compiler-playbooks.md#compiler-playbooks-15)].
  Only directory pipelines expose adapter injection for measuring individual calls, prompt byte counts and hashes, event counts and provider-reported usage.
- The default workload is the minimal three-line acceptance workflow, compiled in a fresh directory with independent review disabled.
  Explicit sources, search roots for directory pipelines, reviewer selection, and optimization settings permit attributable comparisons.
- An explicit link-only experiment copies a supplied `.fsm.ts` into a fresh workspace and invokes the ordinary pipeline link phase against the specified link target; its summary declares `scope: link`, records both input identities, and rejects optimization and minimal-runtime selections that do not apply to that scope.
- Link-only validation requires an unchanged, importable copied FSM, one linked output, and the measured compiler's existing linked-module contract check; it neither emits a full-build success claim nor counts toward the cold full-compilation target, whose entry, generated suites, and applicable runtime acceptance remain mandatory.
- Every run records its explicit requested model, effective agent settings by phase and role, dependency versions, source and definition identities including executed compiler playbooks and companions where applicable, phase durations, completion, and separately timed generated-artifact validation.
- The default experiment deadline is twenty minutes, configurable only on the benchmark; expiry cooperatively aborts the ordinary compiler and records failure, preserving evidence.
- Machine-readable summaries omit prompts, responses, and diagnostics text; raw diagnostics remain in the local evidence directory.
- Candidate techniques are experiments until equivalent-input comparisons demonstrate improved successful compilation with the required fidelity and generated verification preserved; unfinished or failed runs are evidence of failure, never successful speed measurements.
- For directory pipelines only, an optional benchmark-only fresh-phase-session experiment omits an inherited adapter continuation on the first call of each phase while preserving continuations within that phase; it does not change production defaults.

## Consequences

- Measurements separate cold success, timeouts, compilation, validation and, for directory pipelines, agent-call overhead instead of crediting cached or incomplete work toward the target.
- Benchmark instrumentation adds no production trace API and changes no phase semantics.
- A retained production optimization requires its own applicable behavior changes and comparative evidence; this decision alone authorizes no semantic shortcut.
