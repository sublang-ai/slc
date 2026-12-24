<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-024: Adopt the Playbook 10 Schema-3 Contract

## Status

Accepted; revised (2026-12-24).
Amends [DR-005](005-slc-self-hosting-meta-pipeline.md), [DR-014](014-cwd-output-invocation-defaults-entry-emission.md), [DR-017](017-playbook-2-0-thin-runtime-adoption.md), [DR-020](020-playbook-4-0-adoption.md).
Amended by [DR-026](026-slc-owned-pin-input-declarations.md), [DR-027](027-complete-playbook-10-activation.md), [DR-028](028-contract-based-adoption-without-recompilation.md), [DR-053](053-recovery-controller-discrimination.md).

## Context

[DR-020](020-playbook-4-0-adoption.md) made exact `@sublang/playbook@4.0.0` provenance select `composed-v2`, retained the three reviewed meta-phase bundles because every pin-recorded input was byte-identical to 3.1.0, and made `@sublang/cligent@0.18.0` the runtime-version authority.
Playbook published 5.0.0 through 10.0.0 without an SLC review of any intermediate release, while [DR-010](010-playbook-runtime-contract-evolution.md) requires every unreviewed provenance to fail closed without contract inference or initialization retry [[8]].
Playbook 10.0.0 retains six runtime ports and runtime ABI 1, but its linked contract is not `composed-v2`: linked artifacts carry schema 3, the engine supports schema 3 rather than schema 1, and a Captain-hosted factory receives exactly separate configured options and live host capabilities instead of the empty options object SLC supplies today [[1]][[2]][[3]].
Captain-hosted schema-3 capabilities contain authority, repository, and effect-ledger seams, while the runtime engine itself requires the effect ledger on every construction and consults only the repository's exclusive and deferred operations for governed player states; the runtime also adds the `unresolved-effect` result, terminal state descriptions, role bindings, retained-generation metadata, adoption and control operations, and unresolved-effect inspection [[2]][[3]][[7]].
The source language also changes from concrete `Players` to playbook-local `Roles`, removes `=` and `|` aliases, rejects declarations that collide after canonical lowercase-id derivation, and changes delegated FSM input from `player` to canonical `role` while adding role metadata, concurrent-role sets, and a controller decision-state class [[4]][[5]].
Playbook 10 also removes the positional registry-module argument from `playbook run`: an external entry is enabled under `playbooks.<id>.from`, its local roles are bound under `playbooks.<id>.roles`, and Boss invokes its effective slash command [[10]][[11]].
Playbook 10 identifies its controller class through a source policy but exports no machine-level controller discriminator [[5]].
Playbook's configured Captain registry also defines an optional host-owned summary policy beside its required entry members [[12]].
Those changes invalidate [DR-020](020-playbook-4-0-adoption.md)'s byte-identity premise even though `optimize.md` remains unchanged, and the current schema-1 bundles cannot run against the Playbook 10 engine merely because both generations report runtime ABI 1 [[9]].
Playbook 10.0.0 also depends on `@sublang/cligent@^0.23.0`, whose optional peers define the supported agent-SDK floors, while SLC's direct `@sublang/spex@^0.3.0` remains the separately reviewed compiled-grammar semantic input under [DR-016](016-gears-grammar-provenance.md) [[1]][[6]].

## Decision

### Immutable profile boundary

Exact `@sublang/playbook@10.0.0` link-target provenance shall select a new `composed-v3` runtime contract profile, which [DR-028](028-contract-based-adoption-without-recompilation.md) extends to every link target whose engine declares runtime ABI 1 and artifact schema 3.
Absent provenance and exact 0.9.0 provenance shall continue to select `legacy`, and exact 0.10.0, 1.0.0, 2.0.0, 3.1.0, and 4.0.0 provenance shall continue to select `composed-v2`.
Exact 5.0.0, 6.0.0, 7.0.0, 8.0.0, and 9.0.0 provenance shall gain no exact mapping because reviewing 10.0.0 establishes no contract identity for an intermediate release; such a pin selects `composed-v3` only through its link target's declared contract ([DR-028](028-contract-based-adoption-without-recompilation.md)) and otherwise fails closed.
The `composed-v3` profile shall construct a schema-3 linked runtime with exact separate configured options and live current-host capabilities; SLC's phase host shall supply an effect-ledger capability and a repository capability exposing `runExclusive` and `runDeferred` on every construction even though the engine consults that repository only for governed player states; the phase host shall initialize the same six-port causal root session with canonical local-role semantics and shall never serialize the live capabilities into options, machine input, or snapshots [[2]][[3]].
A shared-factory `composed-v3` implementation shall carry the factory's own immutable `createPlaybookRuntime.compat` record equal to `{ artifactSchema: 3, runtimeAbi: 1 }`, while a bespoke implementation shall instead carry the exact registry declaration `{ kind: 'bespoke', artifactSchema: 3 }` with no runtime-ABI claim [[2]][[3]].
Playbook's roleless session-Captain options-only wrapper is not a compiled phase artifact, and the phase host shall reject that wrapper rather than retry its exceptional public signature or infer a different profile [[2]].
The full authority, repository-observation, acquisition, and cohort contract belongs to a Captain-hosted registry entry rather than to SLC's root phase host, so it shall not impose a Git-worktree or lease-owner precondition on compiled phase execution [[2]][[3]].
The profile shall treat the first `callPlayer` argument as a canonical local role id, validate the schema-3 structured-result union including optional terminal `stateDescription`, and map `unresolved-effect` to a phase error rather than to success or `BLOCKED`.
SLC's compiled `composed-v3` phase host shall support any roleless shared-factory artifact that carries the required compatibility record, accepts exact empty configured options, and completes against a host-owned snapshot returning the exact detached empty effect-ledger value plus fail-closed `runExclusive`, `runDeferred`, and ledger-write seams; the three rebuilt roleless meta-phase artifacts are the instances SLC ships, not an artifact-identity allowlist.
The phase host shall reject a bespoke implementation or an artifact that lacks the required shared-factory compatibility record or requires a delegated role, runtime option, repository operation, or effect-ledger write; emitted role-bearing or bespoke playbooks remain runnable through a Playbook schema-3 host rather than through SLC's non-interactive phase host.
SLC's non-interactive phase host shall not initiate adoption or controller actions, and the presence of `adopt`, retained-generation metadata, `describe`, `apply`, or `unresolvedEffectEnvelopes` shall neither select a profile nor relax exact provenance checks.
The phase host shall continue to reject nested playbook execution deterministically because it owns no child stack.
The dependency and provenance mapping activate only with the complete adopted set below, moved atomically ([DR-027](027-complete-playbook-10-activation.md)).

### Roles and schema-3 output

SLC shall synchronize all four Playbook definitions byte-identically from immutable 10.0.0, with SLC's pin-input declarations in its own sidecar ([DR-026](026-slc-owned-pin-input-declarations.md)).
Current compilation shall accept `Roles`, reject removed player-alias syntax and canonical-id collisions, require every canonical local role id to equal its own lowercasing, to carry no whitespace or identifier-ambiguous separator, and to differ from the host-reserved `captain` — a class that admits the non-English role names Playbook 10 sanctions, whose caseless scripts lowercase to themselves, rather than an ASCII-only class that would make the shipped Chinese demo uncompilable, preserve those ids through `meta.playbook.role` and `invoke.input.role`, and carry one role per simultaneously active parallel region into declared concurrent-role sets and deterministic verification [[4]][[5]][[11]][[12]].
SLC shall therefore narrow that class for deterministic verification through a verifier-owned emitted-shape witness: a Captain decision state whose domain result keys, after excluding compiler-owned `needsBossReply`, are exactly `respond`, `resume`, `start`, `switch`, `dismiss`, `deliver`, and `runtime`, optionally with `recover` ([DR-053](053-recovery-controller-discrimination.md)); GEARS prose and a proper subset or superset of those keys shall not independently select the controller contract.
The recognized controller class is Playbook 10's closed host-action session loop: its FSM keeps working playbooks outside the engagement stack and uses direct-Captain decision and reporting work, so a controller-classified artifact containing a delegated-player invocation, nested-playbook invocation, or parallel working surface is nonconformant rather than an ordinary workflow surface that acquires controller entry semantics [[5]].
Artifact verification shall reconcile the artifact's own reviewed full-link target provenance, generation-specific FSM actor bindings, and exact shared-factory compatibility rather than use a compiler phase's pin; mutually inconsistent or unsupported present signals shall fail closed, a compat-less linked factory with no schema-3 signal shall retain the historical schema-1 continuation, and a direct-Captain artifact with neither a linked factory nor another generation signal shall remain unclassified.
Current entry modules shall advertise artifact schema 3, the linked factory's exact runtime profile, canonical `requiredRoleIds`, declared `concurrentRoleSets`, validated configured options, and a two-argument runtime factory that composes `{ configuredOptions, hostCapabilities }` at the linked-artifact boundary.
SLC verification shall admit Playbook's optional host-owned summary policy without semantically comparing its formatter prose only when the policy has the host-supported shape, and shall fail closed on a malformed policy.
Entry emission shall retain the schema-1 entry for a historical `Players` source and select the schema-3 entry for every other source, whether it declares `Roles` or no roles, from the GEARS role declaration alone, without inspecting link-target provenance or factory compatibility.
A link destined for a schema-3 entry, newly executed or retained, shall be accepted only where its factory carries the exact schema-3 compatibility record, because the historical continuation above classifies an artifact and does not make its factory usable by that entry, and a retained link's recorded inputs do not include the role declaration that selects it ([[self-hosting-23](../packages/self-hosting.md#self-hosting-23)]).
This check is an explicit exception to the generic execution boundary of [DR-003](003-slc-phase-execution.md), as bounded by [[phase-execution-1](../packages/phase-execution.md#phase-execution-1)].
The schema-3 entry shall be enabled through Playbook configuration with every required local role bound to a configured top-level player, roles declared concurrent bound to distinct player ids, and shall be invoked through its effective slash command rather than as a positional `playbook run` module argument [[10]][[11]].
The schema-3 entry path shall remove [DR-017](017-playbook-2-0-thin-runtime-adoption.md)'s lowercase-to-verbatim player-binding shim because concrete player selection and prompt identity now enter through host-owned role bindings rather than emitted aliases.
Existing schema-1 artifacts shall retain their `Players`, `invoke.input.player`, and entry-binding semantics under their complete historical Playbook 4 or earlier dependency closure, and SLC shall neither relabel nor rehash them as schema-3 artifacts.

### Rebuild and pin closure

All three reviewed meta-phase bundles shall be rebuilt as shared-factory schema-3 artifacts through fresh interpreted real-agent `slc slc` runs from the synchronized definitions and shall pass every independently executed generated verification file before pin generation.
No bundle shall be retained under [DR-020](020-playbook-4-0-adoption.md)'s exception because the definitions, link emission, artifact schema, engine, and dependency lock are no longer one byte-identical input closure.
Regenerated pins shall close over the synchronized definitions, complete rebuilt bundle trees whose hashed artifact bytes contain the schema-3 construction contract and required shared-factory compatibility declaration, package lock, exact Playbook link-target identity, and Playbook and XState runtime-dependency identities, while retaining the direct Spex 0.3 grammar identities required by [DR-016](016-gears-grammar-provenance.md).

### Atomic authority and consumers

The adopted state shall be one reviewed set containing the root Playbook and Cligent manifest ranges with the lock resolving the exact adopted releases, `composed-v3` host and verification support, schema-3 entry emission, all four definitions, the version-coupled normalization prompt, all three rebuilt bundles, regenerated pins, the demo manifest, every version-coupled demo reference and entry artifact, the demo's version-bearing documentation, and the installed-host acceptance path updated for configured-registry slash-command invocation.
Cligent remains the runtime-version authority for the agent SDKs.
SLC's direct `@sublang/spex@^0.3.0`, its lock resolution, and its pin-recorded grammar paths shall not change; a transitive Spex 3 dependency inside Playbook's tooling closure shall not become SLC's compiled-grammar authority.
No mixed Playbook 4/10 dependency, definition, bundle, pin, entry, or demo set shall pass adoption review.

### Supersession

This decision supersedes [DR-020](020-playbook-4-0-adoption.md)'s exhaustive provenance map, Playbook 4.0 and Cligent 0.18 current-version authority, byte-identical bundle-retention decision, and exact-4 pin and demo adoption set.
For schema-3 output only, it also supersedes [DR-017](017-playbook-2-0-thin-runtime-adoption.md)'s verbatim source-name `requiredRoleIds`, lowercase-to-verbatim entry-binding shim, and positional demo invocation with `--player` role flags.
For schema-3 output only, it supersedes [DR-014](014-cwd-output-invocation-defaults-entry-emission.md)'s positional and default-agent `playbook run <entry> <task>` consequence while retaining deterministic entry emission and placement.
For `composed-v3` phase execution only, it supersedes [DR-005](005-slc-self-hosting-meta-pipeline.md)'s assumption that every compiled phase's player port is Cligent-backed; the full schema-3 Playbook host retains delegated-role execution.
[DR-010](010-playbook-runtime-contract-evolution.md)'s exact-provenance and fail-closed rules, [DR-011](011-playbook-1-0-captain-contract-adoption.md)'s atomic reviewed-set boundary, [DR-016](016-gears-grammar-provenance.md)'s direct Spex 0.3 grammar authority, and [DR-018](018-playbook-3-1-adoption.md)'s independent-verification rule remain in force; [DR-028](028-contract-based-adoption-without-recompilation.md) replaces the rebuild rule with retention by verified equivalence.

## Consequences

- A bare dependency bump fails closed: Playbook 10 becomes active only with the `composed-v3` host seam and the complete atomic asset set.
- Every current meta-phase and version-coupled demo bundle is rebuilt as schema 3 even though `optimize.md` itself is unchanged.
- Historical schema-1 artifacts remain meaningful evidence for their exact old closures but cannot execute through the Playbook 10 engine.
- The phase host acquires an explicit fail-closed repository and effect-ledger boundary and treats any unresolved effect as a failed compiler phase.
- A role-bearing phase that ran compiled under `composed-v2` does not migrate directly to compiled `composed-v3`: it must retain its complete historical dependency closure, remove its pin and run interpreted, refactor delegated work to direct Captain work, or run the emitted role-bearing artifact through a full Playbook schema-3 host until a later decision supplies SLC's governed repository and effect-ledger host.
- The automatic installed-package acceptance flow no longer executes a compiled Boss turn; it retains consumer-side engine resolution and schema-3 construction, initialization, and disposal coverage, while compiled-turn execution from an installed consumer moves to the opt-in real Playbook host so SLC does not substitute for Playbook's governed repository and effect-ledger protocol [[release-18](../packages/release.md#release-18)].
- A schema-3 entry is still emitted without hand-written runtime wiring, but it must be enabled and role-bound in Playbook configuration before Boss invokes its slash command.

## References

[1]: https://github.com/sublang-ai/playbook/blob/v10.0.0/package.json "Playbook 10.0.0 package manifest"
[2]: https://github.com/sublang-ai/playbook/blob/v10.0.0/slc/link.md "Playbook 10.0.0 link definition"
[3]: https://github.com/sublang-ai/playbook/blob/v10.0.0/src/xstate-playbook-runtime.ts "Playbook 10.0.0 XState runtime engine"
[4]: https://github.com/sublang-ai/playbook/blob/v10.0.0/slc/text2gears.md "Playbook 10.0.0 text-to-GEARS definition"
[5]: https://github.com/sublang-ai/playbook/blob/v10.0.0/slc/gears2fsm.md "Playbook 10.0.0 GEARS-to-FSM definition"
[6]: https://github.com/sublang-ai/cligent/blob/v0.23.0/package.json "Cligent 0.23.0 package manifest"
[7]: https://github.com/sublang-ai/playbook/blob/v10.0.0/src/runtime.ts "Playbook 10.0.0 public runtime contract"
[8]: https://github.com/sublang-ai/playbook/blob/v10.0.0/CHANGELOG.md "Playbook changelog through 10.0.0"
[9]: https://github.com/sublang-ai/playbook/compare/v4.0.0...v10.0.0 "Playbook 4.0.0 to 10.0.0 source comparison"
[10]: https://github.com/sublang-ai/playbook/blob/v10.0.0/docs/cli.md "Playbook 10.0.0 CLI"
[11]: https://github.com/sublang-ai/playbook/blob/v10.0.0/docs/configuration.md "Playbook 10.0.0 configuration"
[12]: https://github.com/sublang-ai/playbook/blob/v10.0.0/reference/sdlc/code.playbook/playbook-captain.ts "Playbook 10.0.0 configured Captain registry"
