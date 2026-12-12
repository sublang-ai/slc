<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-060: Merge on Green

## Status

Accepted (2026-10-23); revised (2026-12-12).

## Context

The owner directed making merging timely while several branches land on `main` in one day.
As many as four pull requests have merged into `main` in one day.
`main` required the `quality` check with the branch up to date, so every merge made each open pull request merge `main` and run its whole quality job again, and a pull request that turned green still waited for a person to merge it while `main` moved on.
The CI workflow ran on every push and every pull request, grouping runs by ref and cancelling the run in progress for any event:

- every push to a branch with an open pull request ran the job twice, once per event;
- a second merge into `main` could cancel the first merge's run, the run the release workflow requires before it publishes a tagged commit [[release-7](../packages/release.md#release-7)].

Nothing ran before a push: CI runs no spec lint, so a duplicate item ID or a broken citation could reach a pull request unless its author ran the linter, and a type error showed only after a CI install.
The suites held assumptions a loaded runner did not share: a cancellation case bounded by a 250 ms wall-clock deadline failed a pull request's run after passing locally and on its branch, and each such hazard cost a full CI round to find.

Twice in one week, removing unlawful commit-message lines from `main` required rewriting history.
Seventeen commits credited `default (reviewer)`.
Commits made on GitHub bypass the local pre-push check.

## Decision

- `main` is protected: a merge into it requires every job of the CI workflow — its one `quality` job — to have passed on the pull request's head, with no requirement that the branch be up to date with `main`, so a green run stands until the branch itself changes.
- A pull request merges with a merge commit by GitHub's auto-merge once its checks pass, the maintainer having asked for the merge when the pull request was ready, so no interval stands between green and merged for `main` to move in.
- The CI workflow runs for a push to `main` and for every pull request, one run per pull-request head: a push to the branch cancels the run of the head it supersedes, while a push to `main` cancels nothing, so every commit on `main` keeps the run the release workflow reads.
  A branch push no longer starts a run of its own beside its pull request's.
- The matrix is left alone: the workflow has no macOS matrix, its one `quality` job running on Linux for every event, so a pull request already runs the whole matrix and no reduced pull-request matrix or nightly run is needed.
- A base branch is never deleted while a pull request still targets it: deleting a base that has not merged closes the pull requests stacked on it.
- Before pushing, the contributor or maintainer runs the pre-push check for conflict markers, outgoing commit messages, spec lint and TypeScript type checking, in that order.
- The pre-push check and the `quality` job on every pull request run the same standalone check on the commits the push or pull request adds.
  It rejects malformed co-author credits, other trailers and agent session links, naming each commit and offending line.
  Contributors credit an AI by role alone when its versioned model is unknown.
  The check validates the model's spelling without a catalog or any claim to identify which model ran.
  Requiring only Bash and Git lets us share the check unchanged with Playbook.
- A suite is deterministic by construction: it takes no order from Git's listings or a directory listing but sorts both sides or reads the order its subject promises, bounds no step by wall-clock time but by the event the behavior names, counts no tool's calls exactly but asserts where they went, and scripts a fault to outlast every call that may consume it before the call under test.

## Consequences

- A red test on `main` blocks every merge until `main` is fixed, which is what keeps `main` green: a fix for `main` is a pull request like any other, and it merges once its own checks pass.
- A bad message fails the existing `quality` job, so the required check and branch protection stay unchanged.
  The job needs full history to distinguish the commits a pull request adds from those already in its base.
  Contributors must correct offending commits on their branch, including any with human co-author trailers or sign-offs.
  Earlier violations in the base history stay outside the check.
- `git` defines the credit, trailer and session-link rules and the shared check over a commit range.
- `continuous-integration` scopes CI to pushes to `main` and pull requests, with one run per pull-request head.
  It defines the merge rule, the pre-push check, the pull-request commit-message gate and the suites' determinism.
  Its merge-gate audit covers the triggers, cancellation, the one required job, conflict markers and both paths through the commit-message check.
- A branch pushed without a pull request, and a tag, no longer run CI; the release workflow still finds the run of the push to `main` that carried the tagged commit.
- The repository's branch protection — the up-to-date requirement turned off — and its auto-merge setting are the operator's to set; the record names them so a person can check them against the specs.
