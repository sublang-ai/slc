<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-053: Recovery-capable controller discrimination

## Status

Accepted, revised (2026-12-11).
Amends [DR-024](024-playbook-10-schema-3-adoption.md).
Amended by [DR-071](071-fsm-coverage-scope.md).

## Context

Playbook adds an optional payload-free `recover` selection for host-owned prerequisite preparation and continuation.
The exact seven-action controller discriminator would classify that Captain as an ordinary workflow and require inappropriate Boss-wait behavior.

## Decision

Recognize exactly two structural controller domains: the existing seven actions, and those same actions plus `recover`.
Use this shared discriminator for conformance, prompt and local transition checks, retaining near-miss diagnostics and rejection of arbitrary extensions.
Recognize the final unguarded result arm into the same parked leaf as the final unguarded error arm as defensive error routing only when no earlier result arm targets that leaf and the route is passive.
Check the exits, result arm and entries along that route, including newly entered ancestors, for activity that could continue the action [[verification-6](../packages/verification.md#verification-6)].
A valid result known to select that fallback has no accepting action continuation.
Prove duplicate action acceptance on valid results and arm impossibility on all deliverable events under [DR-071](071-fsm-coverage-scope.md).

## Consequences

Existing compiled Captains remain valid, and recovery-capable Captains receive the same controller-specific checks.
Other action domains remain ordinary or receive the existing precise near-miss finding.
