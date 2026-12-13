#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

# The pre-push check (continuous-integration-10, DR-060): conflict
# markers, outgoing commit messages, spec lint and TypeScript type check.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"
pattern='^(<<<<<<< |=======$|>>>>>>> )'
if git grep -nE "$pattern" > /dev/null 2>&1; then
  echo "prepush: conflict markers left in the tree:" >&2
  git grep -nE "$pattern" >&2
  exit 1
fi

if [ "$#" -gt 1 ]; then
  echo "usage: npm run prepush -- [<base>]" >&2
  exit 2
fi
if [ "$#" -eq 1 ]; then
  base="$1"
else
  branch="$(git symbolic-ref --quiet --short HEAD)" || branch=''
  base='refs/remotes/origin/main'
  if [ -n "$branch" ] && git show-ref --verify --quiet "refs/remotes/origin/$branch"; then
    base="refs/remotes/origin/$branch"
  fi
fi
echo "prepush: checking commit messages in $base..HEAD"
node scripts/artifact-policy.mjs commit-range "$base" HEAD

npx @sublang/spex lint
npm run -s typecheck
echo "prepush: clean"
