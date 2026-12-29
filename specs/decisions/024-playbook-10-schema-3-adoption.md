<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-024: The Current Playbook Contract: Directory Phase Host, Local Roles and Registry Entries

## Status

Accepted; revised (2026-12-26).
Amends [DR-005](005-slc-self-hosting-meta-pipeline.md), [DR-014](014-cwd-output-invocation-defaults-entry-emission.md), [DR-017](017-playbook-2-0-thin-runtime-adoption.md), [DR-020](020-playbook-4-0-adoption.md).
Amended by [DR-026](026-slc-owned-pin-input-declarations.md), [DR-027](027-complete-playbook-10-activation.md), [DR-028](028-contract-based-adoption-without-recompilation.md), [DR-053](053-recovery-controller-discrimination.md), [DR-077](077-playbook-schema-4-adoption.md), [DR-078](078-public-compiler-playbooks.md).

## Context

A Source declares the workers of its playbook as local `Roles`, and the machine compiled from it names a role, never a concrete player [[1]][[2]].
A Playbook host binds each role to one of its players through its configuration and starts a playbook by its slash command [[3]].
SLC has to do three things under this contract:

- run pinned directory phases through a restricted host and public compiler workflows through a Playbook host;
- emit entries that such a host accepts;
- keep the meaning of artifacts compiled under the contracts before it.

## Decision

### Runtime profiles

- `current` is a profile of its own, selected by the contract the installed engine declares ([DR-028](028-contract-based-adoption-without-recompilation.md), [DR-077](077-playbook-schema-4-adoption.md)).
- The historical provenances keep their exact mapping: absent or exact 0.9.0 provenance selects `legacy`, and exact 0.10.0, 1.0.0, 2.0.0, 3.1.0 or 4.0.0 provenance selects `composed-v2`.
- No other release has a mapping of its own: its engine's declared contract selects `current`, or the pin fails closed.
- `current` starts the same six-port causal root session as `composed-v2` ([DR-011](011-playbook-1-0-captain-contract-adoption.md)).
- A linked factory carries its compatibility as an immutable own `compat` record of the current artifact schema and runtime ABI 1.
  The phase host refuses a factory without that record before constructing it.

### The directory phase host

- SLC runs a pinned `current` directory phase as a non-interactive root without roles.
- It runs any artifact with the required `compat` record that completes with the options the host offers ([DR-028](028-contract-based-adoption-without-recompilation.md)), and keeps no list of permitted artifacts.
- An artifact that needs a delegated role or another option fails the phase.
  A playbook with roles runs through a Playbook host.
- The phase host refuses every nested playbook call, because it owns no child stack.
- It starts no adoption or control operation, and an artifact that offers one is neither selected nor excused by it.

### Roles

- Current compilation accepts `Roles`, and refuses an alias and two names that are equal once lowercased.
- A role's canonical id is its name lowercased.
  It holds no whitespace or separator and is not the reserved `captain`.
  It is not limited to ASCII, because a name in a script without case is its own lowercase form.
- That id stays the same in `meta.playbook.role`, in `invoke.input.role` and in the call to the player.
- The machine declares one concurrent-role set for each parallel group, with one role for each region.

### Controllers

- A machine is a controller only by its structure: it holds a Captain decision state whose result keys, `needsBossReply` aside, are exactly `respond`, `resume`, `start`, `switch`, `dismiss`, `deliver` and `runtime`, optionally with `recover` ([DR-053](053-recovery-controller-discrimination.md)).
  Neither GEARS prose nor any other set of keys makes one.
- A controller works outside the playbooks it operates, so one that delegates to a player, calls a nested playbook or runs work in parallel is refused.

### Artifact generations

- Verification decides an artifact's schema from the artifact itself: the provenance of its own link target, the actor bindings of its machine and the `compat` record of its factory.
  The pin of a compiler phase is no evidence.
- Signals that disagree, or one that is unsupported, fail closed.
- A linked factory without a `compat` record or any other signal is read as historical schema 1.
  A direct-Captain machine with neither a linked factory nor another signal stays unclassified.
- A schema-1 artifact keeps its `Players`, its `invoke.input.player` and its entry binding under its own Playbook 4 or earlier dependencies.
  SLC never relabels or rehashes it as current.

### Registry entries

- The GEARS role declaration alone selects the entry: a historical `Players` source keeps the schema-1 entry, and every other source gets the current entry, whether it declares roles or none.
- A current entry advertises the artifact schema, the factory's exact runtime profile, the canonical `requiredRoleIds` and the `concurrentRoleSets`, and constructs the runtime as [DR-077](077-playbook-schema-4-adoption.md) states.
  It needs none of [DR-017](017-playbook-2-0-thin-runtime-adoption.md)'s mapping from player ids to declared names.
- A link that a current entry imports, new or retained, is accepted only with the exact `compat` record [[self-hosting-23](../packages/self-hosting.md#self-hosting-23)].
  Reading a factory as historical classifies it and does not make it usable by that entry.
  This check is an exception to the generic execution boundary of [DR-003](003-slc-phase-execution.md), bounded by [[phase-execution-1](../packages/phase-execution.md#phase-execution-1)].
- A current entry runs once Playbook's configuration enables it and binds every role to a player, with distinct players for concurrent roles, and is started by its slash command [[3]].

### Adoption

- The Playbook dependency, its definitions, the phase bundles, their pins, the emitted entry and the demo references form one reviewed set, and no mixed set passes review [[self-hosting-11](../packages/self-hosting.md#self-hosting-11)].

## Consequences

- Public compiler playbooks run through the ordinary Playbook host with role bindings and nested calls ([DR-078](078-public-compiler-playbooks.md)).
  The roleless restriction applies only to the directory phase host.
- A current entry needs no hand-written wiring, but nothing runs before it is enabled and its roles are bound.
- A schema-1 artifact stays evidence of its own dependencies and does not run on the current engine.

## References

[1]: https://github.com/sublang-ai/playbook/blob/v23.0.0/slc/text2gears.md#roles "Playbook: roles"
[2]: https://github.com/sublang-ai/playbook/blob/v23.0.0/slc/gears2fsm.md "Playbook: GEARS-to-FSM definition"
[3]: https://github.com/sublang-ai/playbook/blob/v23.0.0/docs/configuration.md "Playbook: configuration"
