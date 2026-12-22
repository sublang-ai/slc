<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-073: Release What Was Checked

## Status

Accepted (2026-12-22).
Amends [DR-060](060-merge-on-green.md).

## Context

A pull request ran every deterministic check, most of its time in long compiler and verifier integration tests, before it could merge.
Pushing a tag started the release, so a failed check left a tag that named an unreleased commit.
The release checked one package and packed another for npm.

## Decision

- Merging requires a minimal set of checks: the workflow audits, formatting, lint, the build and the fast tests.
  The slow test files are named in one list, so a new test runs before merging unless it is added there.
- The full checks run the whole test suite, everything else the merge checks run and every check they leave out.
  An audit derives both sets from the workflows and package scripts and fails unless the full set contains the merge set.
- A release starts only when a maintainer dispatches it with its version.
  A pushed tag starts nothing.
- A release first refuses a version, source or notes that cannot be released, then runs the full checks on the dispatched commit.
- The full checks pack the package once and verify that package.
  Its recorded digest binds the published bytes to the checked ones.
- The release tag is created only after the full checks pass, before npm and GitHub publication, and is never moved.
  A refused tag therefore publishes nothing.
- Every publishing step completes or confirms its own effect, so re-running a failed publication finishes it.
- Only the publishing job can write to the repository or request an npm identity.

## Consequences

- A change can merge while a slow test, a demo, an artifact review, a pin or the package is broken.
  The full checks find it, at the latest at the next release, and a maintainer can dispatch them on any branch earlier.
- The release no longer depends on an earlier CI run.
- npm trusted publishing stays bound to `release.yml`, which still performs the publication.
- The required status checks on `main` keep their names.
