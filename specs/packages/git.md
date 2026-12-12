<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# git: Git Workflow

## Intent

This package lets contributors and maintainers create auditable project commits with consistent messages and AI attribution.
It covers commit preparation, message conventions and the check for malformed credits, other trailers and agent session links.
Branching, review and release policy are outside its scope.
It is project-local.

## External Behavior

### git-1

When a contributor or maintainer asks the commit workflow to prepare a commit, the commit preparation shall report the configured `user.name` and `user.email` or identify each missing value and create no commit until both are configured.

### git-2

When writing a commit message subject, the commit message shall use `<type>(<scope>)<!>: <subject>` format, where `<scope>` is optional, `!` is included for breaking changes, `<type>` is one of `feat|fix|docs|style|refactor|test|ci|build|perf|chore`, and `<subject>` is imperative, <=50 chars, with no trailing period.

### git-3

Where a commit message includes a body, when writing the body, the commit body shall explain what and why rather than how, wrap at 72 chars, and use bullets if clearer.

### git-4

When AI assists in coding or authoring, the commit message shall credit each AI contributor by role (`coder`, `reviewer` or `maintainer`) with a single-line trailer:

- Known versioned model — `Co-authored-by: <model> (<role>) <cligent@sublang.ai>` with the actual model name.
- Otherwise — `Co-authored-by: <role> <cligent@sublang.ai>`.
- The model name starts with an ASCII letter, contains a digit and uses only ASCII letters, digits, dots, hyphens, underscores and single spaces between words.
  An optional bracketed ASCII alphanumeric suffix such as `[1m]` does not supply the required digit.
- Settings, aliases, adapter names, guesses and placeholders such as `default`, `inherit`, `fable`, `opus`, `sonnet`, `codex`, `claude` and `unknown` are invalid in any letter case.

### git-5

Where a commit realizes a recorded intent, the commit message shall reference the intent record by its bare ID in the `IR-<N>` form, in the subject or body.

### git-7

Every co-author line and every nonempty line in a commit message's trailer block shall match one of the single-line credit forms [[git-4](#git-4)] exactly:

- Any line beginning with `Co-authored-by` anywhere in the message counts as a co-author line, ignoring case and leading whitespace only to find candidates.
- Git identifies the trailer block with `:` as the sole separator regardless of local separator settings.
  The check includes continuation lines, `Signed-off-by`, `(cherry picked from commit …)` and a closing paragraph consisting solely of `Note: text`.
- On a two-parent merge with subject `Merge pull request #<number> from <source>` (decimal number, single non-whitespace source token), exclude the pull-request title from trailer parsing only when it follows one blank line, is the sole body line and begins with a commit type [[git-2](#git-2)] immediately followed by `:`.

### git-8

A commit message shall contain no agent session link anywhere in its subject, body or trailers, using these recognition rules:

- Match only these prefixes, case-insensitively even within prose:
  - HTTP(S) on `claude.ai` or its subdomains with path prefix `/code/`, `/chat/` or `/share/`.
  - HTTP(S) on `chatgpt.com`, `chat.openai.com` or their subdomains with path prefix `/codex/`, `/c/` or `/share/`.
  - `codex://threads/`.
- Both HTTP(S) forms allow user information and a numeric port.
- Each prefix requires an immediately following character other than whitespace, `/`, `?`, `#`, `<`, `>`, `(`, `)`, `[`, `]`, `"` or a backtick.

### git-9

When invoked as `scripts/check-commit-messages.sh <base> <head>`, the check shall use only Bash 3.2 or later and Git to examine every commit reachable from the head but unreachable from the base, including merges:

- Check only credit syntax [[git-4](#git-4)], co-author lines and trailers [[git-7](#git-7)] and agent session links [[git-8](#git-8)].
- Exit 0 for a clean or empty range.
- Report each offending line with its commit hash on standard error and exit 1 for violations.
- Report an error on standard error and exit 2 for a wrong argument count, an empty argument, an unresolved revision, shallow history or a Git failure.

## Verification

### git-6

When a prepared commit is audited, the audit shall assert the commit follows this package's conventions:

- The commit records the configured `user.name` and `user.email` [[git-1](#git-1)].
- The subject line follows the `<type>(<scope>)<!>: <subject>` format [[git-2](#git-2)].
- Any body explains what and why, wrapped at 72 chars [[git-3](#git-3)].
- Each AI contributor is credited with the actual versioned model and role or the role alone [[git-4](#git-4)].
- Only exact single-line credits appear as co-author lines or trailers [[git-7](#git-7)].
- No part of the message links to an agent session [[git-8](#git-8)].
- A commit realizing a recorded intent references the intent record's ID [[git-5](#git-5)].

### git-10

When the integration suite runs the commit-message check against a temporary Git repository, it shall assert these outcomes:

- Messages with no credits pass [[git-9](#git-9)], as do multiple exact credits with versioned names such as `gpt-6.3-astra`, `Claude Fable 5.2` and `Claude-Opus-4.8[1m]` or a role alone [[git-4](#git-4)].
- The listed aliases and placeholders, `opus[1m]`, invalid roles and wrong addresses fail [[git-4](#git-4)].
- Human co-author credits and malformed credits fail even outside the trailer block, including otherwise valid credits with `Co-Authored-By:` or leading whitespace [[git-7](#git-7)].
- Prose such as `This is prose: it explains why.` passes, while a final `Note: text` paragraph, `Signed-off-by`, `Claude-Session`, `(cherry picked from commit …)` and continued credits fail even with a different configured trailer separator [[git-7](#git-7)].
- A lone `feat:` title on a two-parent GitHub pull-request merge passes, while the same message on a single-parent commit or a merge with an added `Signed-off-by` trailer fails [[git-7](#git-7)].
- Every recognized session route fails, covering subjects, prose, trailers and merge titles, including mixed-case links, subdomains and URLs with user information and a numeric port [[git-8](#git-8)].
- Route prefixes at the end of a line or immediately followed by an excluded character such as `)` pass, as do repository paths containing `/session/` or `/sessions/` and documentation links with session query parameters [[git-8](#git-8)].
- Two bad commits, one reachable only through a second parent, produce every offending hash and line on standard error and exit 1 [[git-9](#git-9)].
- Clean and empty ranges exit 0 despite violations in the base history, while invalid arguments, missing revisions, shallow history and Git failures produce diagnostics and exit 2 [[git-9](#git-9)].
