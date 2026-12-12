<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-118: Check commit messages before merge

## Status

Planned on `feat/commit-message-check` against the design in `dc9031e`, revised in `854a4f0`.
Implementation, independent REVIEW, owner acceptance and manual publication are pending.

## Intent

Catch malformed credits, other trailers and agent session links before they force another rewrite of `main`.
Adopt Playbook's check under [DR-060](../decisions/060-merge-on-green.md).

## Deliverables

- [ ] Playbook's standalone checker reporting each offending commit and line [[git-9](../packages/git.md#git-9)].
- [ ] Enforcement before push [[continuous-integration-10](../packages/continuous-integration.md#continuous-integration-10)] and in the existing `quality` job on pull requests [[continuous-integration-13](../packages/continuous-integration.md#continuous-integration-13)].
- [ ] Integration coverage of message rules and ranges [[git-10](../packages/git.md#git-10)], the workflow audit [[continuous-integration-6](../packages/continuous-integration.md#continuous-integration-6)] and both enforcement paths [[continuous-integration-14](../packages/continuous-integration.md#continuous-integration-14)].

## Tasks

1. [ ] Copy `scripts/check-commit-messages.sh` unchanged from Playbook `7373d500`. Wire it into `scripts/prepush.sh` and `.github/workflows/ci.yml`, updating `scripts/verify-ci-workflow.mjs` to audit the full-history checkout and PR-only step while preserving the other gates. Adapt Playbook's tests to `test/commit-message-check.test.ts` and `test/merge-gate.test.mjs`, cover the additional cases in the local specs and reconcile any necessary spec or map corrections in the same commit.

## Verification

Use the intended staged files and full Git history, excluding the unrelated working-tree edit to `.gitattributes`.

- Compare the mode and blob ID from `git ls-files -s scripts/check-commit-messages.sh` with `git -C ../playbook ls-tree 7373d500 scripts/check-commit-messages.sh`. Both must match.
- Run `node_modules/.bin/eslint` on the changed JavaScript and TypeScript files and `node_modules/.bin/prettier --check` on those files and `.github/workflows/ci.yml`.
- Run `npm test -- test/commit-message-check.test.ts test/merge-gate.test.mjs` and `node scripts/verify-ci-workflow.mjs`.
- Run `npm run prepush -- origin/main` and confirm that the outgoing messages pass before spec lint and type checking.
- Run global Spex 3.0.0 `spex lint` after spec edits and `git diff --cached --check` before committing.
- Run `npm run build` and then the full suite once at the end with `npm test`.
