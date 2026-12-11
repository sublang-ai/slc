<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-053: Recovery-capable controller discrimination

## Status

Accepted.
Amends [DR-024](024-playbook-10-schema-3-adoption.md).
Amended by [DR-071](071-fsm-coverage-scope.md).

## Context

Playbook adds an optional payload-free `recover` selection for host-owned prerequisite preparation and continuation.
The exact seven-action controller discriminator would classify that Captain as an ordinary workflow and require inappropriate Boss-wait behavior.

## Decision

Recognize exactly two structural controller domains: the existing seven actions, and those same actions plus `recover`.
Use this shared discriminator for conformance, prompt and local transition checks, retaining near-miss diagnostics and rejection of arbitrary extensions.
When checking declared-result acceptance and distinct controller action arms, exclude a final unguarded fallback into the parked leaf used by the final unguarded error arm when no earlier result arm targets that leaf and it has no invocation, child states, `always` or `after` transition, or actions on entry or exit that raise, send or enqueue an event.
An unguarded arm entering another action path receives the ordinary local ordered-result checks under [DR-071](071-fsm-coverage-scope.md).
Establish duplicate acceptance or shadowing before reporting a finding.

## Consequences

Existing compiled Captains remain valid, and recovery-capable Captains receive the same controller-specific checks.
Other action domains remain ordinary or receive the existing precise near-miss finding.
