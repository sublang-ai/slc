<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-074: Subagent Models Only by Choice

## Status

Accepted (2026-12-23).
Amends [DR-015](015-first-run-config-seeding.md), [DR-063](063-adapter-model-defaults-and-subagent-selection.md), [DR-064](064-runtime-owned-model-defaults.md).
Amended by [DR-078](078-public-compiler-playbooks.md).

## Context

`modelDefaults: true` filled an omitted subagent model with the child model that Cligent's `defaultAgentModels` returned, and the first-run starter sets `modelDefaults: true`.
A fresh installation therefore pinned a subagent model its user never chose.

- A named subagent model makes Cligent send a delegation directive that tells the agent "Your caller identifies this subagent model as cheaper per token than yours" [[1]].
  The user made no such statement.
- The child model was a version fixed in the installed Cligent, so it stayed behind a newer model until Cligent was upgraded.
- With nothing chosen, nothing extra needs to be sent: Cligent adds no model override, subagent definitions or delegation directive when the subagent model is omitted [[2]].

Published Cligent 0.41 still returns a child model from `defaultAgentModels` [[3]].

## Decision

These choices govern directory pipelines configured by SLC.

- `modelDefaults: true` fills only an omitted primary model [[cli-49](../packages/cli.md#cli-49)].
  SLC takes no subagent model from Cligent's `defaultAgentModels`, whether or not the installed Cligent returns one.
- Where neither the environment variable nor the YAML field selects a subagent model for a role, SLC sends none on any adapter [[cli-50](../packages/cli.md#cli-50)].
  The agent CLI then delegates by its own defaults.
- A chosen model, or a chosen `inherit` for the agent's own model, is passed unchanged to performing calls [[cli-50](../packages/cli.md#cli-50)].
- `false` is explicit Off: SLC sends no subagent model, and a nonblank `false` in the environment clears a value the YAML field holds [[cli-50](../packages/cli.md#cli-50)].
- SLC rewrites no existing configuration file.
  A subagent model already written in one stays in force as a choice.
- The primary-model defaults, the refusal of a chosen subagent model on an unsupported adapter and the omission on tool-free control calls are unchanged.

## Consequences

- An agent whose user chose no subagent model receives no delegation guidance.
- A fresh installation no longer delegates to a cheaper model until its user sets `subagentModel` or `reviewerSubagentModel`.
- An existing configuration that relied on `modelDefaults: true` for a subagent model sends none after upgrade.
  Setting the field to a model or to `inherit` chooses one.
- On Claude Code, Cligent registers its subagent definitions only with a subagent model [[2]].
  With none chosen, subagents run at the agent's own effort, unless their own definition sets one, until the user sets a subagent model.
- The rule holds on Cligent 0.41 and on any later release that returns only a primary model.
- This changes what existing configurations send and therefore increments MINOR while SLC is at major version zero [[release-1](../packages/release.md#release-1)].

## References

[1]: https://github.com/sublang-ai/cligent/blob/v0.41.0/specs/packages/adapters/claude-code.md#claude-code-61 "Cligent's delegation directive"
[2]: https://github.com/sublang-ai/cligent/blob/v0.41.0/specs/decisions/029-subagent-effort.md "Cligent's subagent model and effort contract"
[3]: https://github.com/sublang-ai/cligent/blob/v0.41.0/specs/packages/engine.md#engine-137 "Cligent's defaultAgentModels contract"
