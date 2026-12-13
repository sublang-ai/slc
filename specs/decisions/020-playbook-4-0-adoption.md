<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-020: Playbook 4.0 Adoption

## Status

Accepted (2026-08-05).
Amended by [DR-024](024-playbook-10-schema-3-adoption.md), [DR-072](072-cligent-host-dependencies.md).

## Context

`@sublang/playbook` 4.0.0 is published [[1]].
The four `slc/*.md` phase definitions, `src/runtime.ts`, `xstate-runtime` engine files, and registry and captain declarations are byte-identical between the published 3.1.0 and 4.0.0 releases [[2]].
The runtime retains ABI 1 and artifact schemas `[1]` [[2]].

## Decision

### Provenance mapping

Exact `@sublang/playbook@4.0.0` link-target provenance selects the six-port `composed-v2` profile, joining 0.10.0, 1.0.0, 2.0.0, and 3.1.0: 4.0.0 ships `runtime.ts` byte-identical to 3.1.0's, with the same ABI and artifact schemas, and its major version marks the SDK-topology break rather than any runtime-contract change [[2]].
`1.3.0`, `3.0.0`, and every other release that neither an exact mapping nor its link target's declared contract ([DR-028](028-contract-based-adoption-without-recompilation.md)) selects remain fail-closed ([[phase-execution-30](../packages/phase-execution.md#phase-execution-30)]).

## Consequences

Compiled artifacts pinned with 3.1.0 or 4.0.0 provenance run the same `composed-v2` profile.

## References

[1]: https://github.com/sublang-ai/playbook/blob/v4.0.0/CHANGELOG.md#400---2026-08-05 "Playbook 4.0.0 release"
[2]: https://github.com/sublang-ai/playbook/compare/88fa24810c2f7e1d5482240a39538b0d01ffadb4...29bf5d2a4725ebf16ecb149bc40a526aef612239 "Playbook 3.1.0 to 4.0.0 source comparison"
