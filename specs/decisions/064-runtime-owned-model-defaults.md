<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-064: Runtime-Owned Model Defaults

## Status

Accepted (2026-11-14).
Amends [DR-062](062-independent-ultracode-configuration.md), [DR-063](063-adapter-model-defaults-and-subagent-selection.md).
Amended by [DR-072](072-cligent-host-dependencies.md), [DR-074](074-subagent-models-only-by-choice.md), [DR-078](078-public-compiler-playbooks.md).

## Context

A compiler default must work with the runtime its installed Cligent admits.
Only the adapter knows the SDK floor and provider routing its default model requires.
Control turns that prohibit tools have no use for a delegation request.

## Decision

For directory pipelines, use Cligent’s independent Ultracode capability directly.
For each role opting into model defaults, call its `defaultAgentModels(adapter, env, homeDir)` with the effective adapter, run environment and local user home.
Use the first nonempty `HOME` or `USERPROFILE`, falling back to the OS user home.
Apply the returned primary model only where the role's model is omitted, and take no subagent model from the result ([DR-074](074-subagent-models-only-by-choice.md)).
This lookup covers run environment and user-level settings only, not effective per-project, working-directory or managed provider configuration.
The SDKs still resolve their own run settings; SLC does not replicate that policy or claim that a returned model proves the run uses a direct provider.
Projects using routing outside that lookup should set `modelDefaults: false` in their working-directory `slc.config.yaml` or explicitly select the model.
Preserve explicit per-field precedence and send a chosen subagent model only on calls that permit tools.

## Consequences

The compiler and its Playbook peer each use the model policy and adapter capabilities supplied by their resolved Cligent.
Both Coder and Reviewer use the same policy through the interpreted and compiled clients.
