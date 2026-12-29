<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-044: Artifact-owned Entry Options

## Status

Accepted; revised (2026-12-24).
Amended by [DR-077](077-playbook-schema-4-adoption.md), [DR-078](078-public-compiler-playbooks.md).

## Context

The deterministic entry's fixed cwd-only allowlist cannot represent legitimate required catalogs or optional workflow inputs already validated by a linked artifact.
A generated CODE entry exposed this mismatch, alongside a separate source-inconsistent required Boss-task construction input.

## Decision

Delegate current entry option validation to a public pure linked validator reused by the artifact's option-snapshot boundary, with strict factory-derived return typing and no constructor call or inferred JSON schema.
Require the export on every link that a current entry imports.
The public link phase receives that output requirement and can repair violations before acceptance.
Agentless `--complete` checks a retained link without repair.
This entry-output prompt contract and validator are explicit exceptions to the generic execution boundary of [DR-003](003-slc-phase-execution.md), as bounded by [[phase-execution-1](../packages/phase-execution.md#phase-execution-1)].
Retain the old allowlist for historical `Players` entries alone, chosen by the source's role declaration and never by package version, date or arity.
Check every prepared entry's types against the actual linked factory before any post-link verification suite, verification support file or registry entry is written, so a factory that does not accept the retained allowlist's options is refused with the previous ones intact.
This boundary is specified by [[self-hosting-17](../packages/self-hosting.md#self-hosting-17)], [[self-hosting-18](../packages/self-hosting.md#self-hosting-18)] and [[self-hosting-25](../packages/self-hosting.md#self-hosting-25)].
Do not legitimize a source-inconsistent startup requirement by exposing it as configuration: the phase definitions still distinguish immutable startup input from Boss-entry text.

## Consequences

Required and structured options remain under one artifact-owned validator.
The engine ABI remains unchanged; new output-contract failures can be corrected before link acceptance.
A retained current link without the export fails completion until the user corrects it or explicitly requests a fresh link.
