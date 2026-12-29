<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-063: Adapter Model Defaults and Subagent Selection

## Status

Accepted (2026-11-14).
Amends [DR-006](006-slc-configuration-sources.md), [DR-015](015-first-run-config-seeding.md).
Amended by [DR-064](064-runtime-owned-model-defaults.md), [DR-072](072-cligent-host-dependencies.md), [DR-074](074-subagent-models-only-by-choice.md), [DR-078](078-public-compiler-playbooks.md).

## Context

Directory pipeline calls need the same default primary models as consuming applications, and independent Coder and Reviewer subagent selection.
Existing hand-authored configurations must retain provider defaults when they omit models.

## Decision

- For directory pipelines, seed `modelDefaults: true` in [DR-015](015-first-run-config-seeding.md)'s starter, without pinning vendor-specific model fields, and add it to [DR-006](006-slc-configuration-sources.md)'s schema.
- Resolve opted-in defaults by the effective adapter, so a Claude adapter receives Claude's default primary model and a Codex adapter Codex's, as Cligent supplies them ([DR-064](064-runtime-owned-model-defaults.md)).
- Fill only the primary default returned by required Cligent, taking a subagent model only from the user's selection ([DR-074](074-subagent-models-only-by-choice.md)); explicit unsupported child requests refuse before execution.
- Preserve explicit model fields and independent Reviewer opt-in; omitted or false `modelDefaults` leaves an omitted model to the provider.
- Suppress the implicit model pin when Cligent detects a custom provider in the run environment or user-level settings, preserving explicit selections.
- Add `subagentModel` and `reviewerSubagentModel`, independently overridden by their matching `SLC_*` environment variables; omission and `false` send no subagent model, `inherit` requests the agent's own model, and other nonblank strings name a model ([DR-074](074-subagent-models-only-by-choice.md)).
- Apply selections through the common client construction shared by interpreted and compiled execution.

## Consequences

A directory pipeline using the starter receives the intended primary model without leaking Claude defaults into an environment-selected Codex adapter.
Existing configs without opt-in retain their prior omitted-model behavior.
Project and managed provider settings are outside the default resolver’s scope; projects using them can set `modelDefaults: false`.
