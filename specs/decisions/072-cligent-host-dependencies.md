<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-072: Cligent adapters and host-installed SDKs

## Status

Accepted (2026-12-13), revised (2026-12-13).
Amends [DR-020](020-playbook-4-0-adoption.md), [DR-059](059-compiler-calls-turn-native-skills-off.md), [DR-062](062-independent-ultracode-configuration.md), [DR-063](063-adapter-model-defaults-and-subagent-selection.md), [DR-064](064-runtime-owned-model-defaults.md), [DR-068](068-standalone-compilation-environment.md).
Amended by [DR-078](078-public-compiler-playbooks.md).

## Context

Cligent 0.41.0 removes the Gemini and Kimi Code adapters and makes the Claude and Codex SDKs optional peers [[1]][[2]].
Importing a retired adapter prevents even a supported configuration from starting.
SLC promises a working compiler after one installation [[delivery-acceptance-1](../packages/delivery-acceptance.md#delivery-acceptance-1)].
Development dependencies and a consumer's choice of Playbook peer cannot guarantee SDK resolution from SLC's own Cligent.
Copying Cligent's SDK version floors into SLC would create a second compatibility policy that could drift.

## Decision

- For directory pipelines, register only `claude-code`, `codex` and `opencode` [[cli-7](../packages/cli.md#cli-7)].
  Refuse retired names like any other unknown Coder or Reviewer selection [[cli-12](../packages/cli.md#cli-12)] [[cli-40](../packages/cli.md#cli-40)].
- Install the Claude Agent and Codex SDKs as direct production dependencies at `*` [[release-27](../packages/release.md#release-27)].
  OpenCode remains opt-in.
  Cligent owns compatibility floors, runtime readiness and repair guidance [[verification-83](../packages/verification.md#verification-83)].
  The repository lock records the tested versions while fresh consumer installs can resolve newer compatible versions.
- Require `@sublang/cligent` at `^0.41.0` directly in SLC, with the same minimum in the adoption check [[self-hosting-11](../packages/self-hosting.md#self-hosting-11)].

## Consequences

Removing Gemini breaks existing directory pipeline configurations and therefore increments MINOR while SLC is at major version zero [[release-1](../packages/release.md#release-1)].

## References

[1]: https://github.com/sublang-ai/cligent/blob/v0.41.0/specs/decisions/053-maintained-adapter-set.md "Cligent's maintained adapters"
[2]: https://github.com/sublang-ai/cligent/blob/v0.41.0/specs/decisions/055-separately-installed-agent-sdks.md "Cligent's SDK installation and compatibility contract"
