<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-072: Cligent adapters and host-installed SDKs

## Status

Accepted (2026-12-13).
Amends [DR-020](020-playbook-4-0-adoption.md), [DR-059](059-compiler-calls-turn-native-skills-off.md), [DR-062](062-independent-ultracode-configuration.md), [DR-063](063-adapter-model-defaults-and-subagent-selection.md), [DR-064](064-runtime-owned-model-defaults.md), [DR-068](068-standalone-compilation-environment.md).

## Context

Cligent 0.41.0 removes the Gemini and Kimi Code adapters and makes the Claude and Codex SDKs optional peers [[1]][[2]].
Importing a retired adapter prevents even a supported configuration from starting.
SLC promises a working compiler after one installation [[delivery-acceptance-1](../packages/delivery-acceptance.md#delivery-acceptance-1)].
Development dependencies and a consumer's choice of Playbook peer cannot guarantee SDK resolution from SLC's own Cligent.
Copying Cligent's SDK version floors into SLC would create a second compatibility policy that could drift.

## Decision

- Register only `claude-code`, `codex` and `opencode` [[cli-7](../packages/cli.md#cli-7)].
  Refuse retired names like any other unknown Coder or Reviewer selection [[cli-12](../packages/cli.md#cli-12)] [[cli-40](../packages/cli.md#cli-40)].
- Install the Claude Agent and Codex SDKs as direct production dependencies at `*` [[release-27](../packages/release.md#release-27)].
  OpenCode remains opt-in.
  Cligent owns compatibility floors, runtime readiness and repair guidance [[verification-83](../packages/verification.md#verification-83)].
  The repository lock records the tested versions while fresh consumer installs can resolve newer compatible versions.
- Advance SLC's direct Cligent requirement to `^0.41.0` and its adoption check together [[self-hosting-11](../packages/self-hosting.md#self-hosting-11)].
  First verify the change with the locked Playbook 20 release, allowing its separate Cligent resolution.
  If that combination fails SLC's suites, record the blocker and retain the existing floor only until the Playbook 21 adoption.
  Adapter removal and SDK installation apply in either case.

## Consequences

Removing Gemini breaks existing CLI configurations, so the next release after 0.24.0 is **1.0.0** under [[release-1](../packages/release.md#release-1)].
Release it after adopting the published Playbook 21.0.0 under [DR-028](028-contract-based-adoption-without-recompilation.md) and [DR-061](061-consumer-supplied-playbook.md).
The candidate preserves ABI 1, schema 3 and the three compiled-execution sections, and both controller definitions remain unmarked under [DR-069](069-controller-completion-coverage.md).
The new REVIEW result [[3]] affects scripted workflow replies [[workflow-acceptance-3](../packages/workflow-acceptance.md#workflow-acceptance-3)].
Playbook owns session leases [[3]] outside SLC's roleless phase host [[phase-execution-49](../packages/phase-execution.md#phase-execution-49)].
Local packed-candidate results establish only the functional evidence actually obtained [[delivery-acceptance-6](../packages/delivery-acceptance.md#delivery-acceptance-6)].

## References

[1]: https://github.com/sublang-ai/cligent/blob/v0.41.0/specs/decisions/053-maintained-adapter-set.md "Cligent's maintained adapters"
[2]: https://github.com/sublang-ai/cligent/blob/v0.41.0/specs/decisions/055-separately-installed-agent-sdks.md "Cligent's SDK installation and compatibility contract"
[3]: https://github.com/sublang-ai/playbook/blob/340b3d8b68f5d13b71bc4d5a65ee5ee29595f42c/docs/releases/21.0.0-preparation.md "Playbook 21.0.0 candidate contracts"
