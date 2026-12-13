<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# Maintained workflow acceptance harness

This directory contains the opt-in CODE and DEV parent-runtime acceptance harness copied from reviewed private controls.
It is provider-free and is not part of `npm test`.
It validates maintained Playbook workflow artifacts only; it does not accept a freshly generated artifact or complete compiler acceptance.

The harness drives public registry entries from a selected maintained Playbook fixture root, constructs the real host/reconciler path, scripts child playbook returns, checks only advertised Judge reply fields, verifies protected before/after hashes, and requires every runtime scenario to use its own nested Git repository.
The child results are scoped fixtures for parent routing and receipt behavior; they do not test remote pull requests or child implementation internals.

The maintained profiles select the reviewed source hashes and child results from the installed REVIEW contract.
CODE reviews the whole intent once after its final phase.
A phase can advance HEAD by two commits. The receipt must list both in order and the review must cover the resulting state at HEAD.
When REVIEW declares `verdict`, nested variants within the 18 CODE and 24 DEV cases cover clean, ready-with-findings, blocked and failed reviews.
Each variant runs separately and contributes its protected hashes and result to the case.
On the earlier contract, assessment coverage is inapplicable.

Use the installed package root from this repository by default:

```sh
PLAYBOOK_ROOT="$PWD/node_modules/@sublang/playbook"
```

Run the probe controls:

```sh
PLAYBOOK_ACCEPTANCE_FIXTURE_ROOT="$PLAYBOOK_ROOT" node --test scripts/workflow-acceptance/probe.test.mjs
```

Choose portable output directories from Node's temporary directory:

```sh
CODE_OUT="$(node -e 'const os=require("node:os"), path=require("node:path"); process.stdout.write(path.join(os.tmpdir(), "slc-workflow-acceptance-code"))')"
DEV_OUT="$(node -e 'const os=require("node:os"), path=require("node:path"); process.stdout.write(path.join(os.tmpdir(), "slc-workflow-acceptance-dev"))')"
```

Run the maintained CODE cases:

```sh
node scripts/workflow-acceptance/maintained.mjs "$PLAYBOOK_ROOT" "$CODE_OUT"
```

Run the maintained DEV cases:

```sh
node scripts/workflow-acceptance/maintained-dev.mjs "$PLAYBOOK_ROOT" "$DEV_OUT"
```

The optional fourth argument filters cases by substring, for example:

```sh
CODE_ONE_OUT="$(node -e 'const os=require("node:os"), path=require("node:path"); process.stdout.write(path.join(os.tmpdir(), "slc-workflow-acceptance-code-one"))')"
node scripts/workflow-acceptance/maintained.mjs "$PLAYBOOK_ROOT" "$CODE_ONE_OUT" code-direct
```

A generated artifact can reuse the core runners only through an explicitly reviewed profile and config object.
The caller must supply `{ registry, createHost, assertSnapshot, construct, profile, source, output, protectedPaths }` matching the actual generated public entry and fixture scope.
Do not reuse `maintainedCodeProfile` or `maintainedDevProfile` as defaults for generated artifacts; they encode reviewed maintained-only guard names and result fields.
If a generated artifact advertises different guards, role ids, entry options, child contracts, or question/result ownership, provide a matching profile or report the artifact unsupported.
For DEV planning outcomes, the runner calls `profile.select(semantic, { finalText })` with the exact Analyst text just returned by the fixture actor.
Generated DEV profiles may project that value into actually advertised semantic fields such as `planningResult` or `question`; the governed reply check still rejects fields the runtime did not advertise.
CODE question-continuation profiles must also declare `questionRepositoryDisposition`.
Use `deferred` for the maintained canonical `needsBossReply` profile, where the checkpoint carries a pending-question logical operation and the final ledger records a one-descendant logical receipt.
Use `unchanged` for reviewed generated profiles whose source advertises an authored unchanged `question` outcome; those checkpoints and final ledgers must carry no logical operations while the public pending Boss question, snapshot/restore behavior, prompt relays, Git checks, final commit, and review assertions still run.
