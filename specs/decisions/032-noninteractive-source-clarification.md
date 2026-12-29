<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-032: Noninteractive source clarification

## Status

Accepted, revised (2026-12-29).
Amended by [DR-078](078-public-compiler-playbooks.md).

## Context

Missing or contradictory source behavior can become apparent during normalization or any later transformation.
Freeform `BLOCKED` diagnostics do not distinguish an actionable source question from an execution failure.
SLC commands must remain noninteractive, while a caller of a public compiler playbook can answer Boss questions.

## Decision

- In direct and nested compiler playbooks, use ordinary Boss questions to suspend work and resume it with the answer.
- Only the SLC launcher converts pending questions from the active frame of its one-turn session into a clarification report before discarding the private session.
- In directory pipelines, keep the structured performing-agent protocol for interpreted and compiled phases, leaving routing and judge calls unchanged.
- For either SLC path, distinguish clarification from success and failure, preserve the original inputs and leave any artifact written by the clarifying phase unaccepted.
- Report the original invocation inputs, stopped phase, target and questions through the API and standard error, with CLI exit code `2`.
- After editing the source the user repeats the original command, starting fresh for `slc playbook` and retaining ordinary incremental rules and success-only history publication for directory pipelines.

## Consequences

The launcher reads the public session snapshot without requiring a terminal result or another turn.
SLC keeps no pending session or answer store.
Existing `BLOCKED` reports remain hard failures.
Later-phase questions point back to the original source.
