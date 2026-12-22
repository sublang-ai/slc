<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# release: Release Workflow

## Intent

This package defines the workflow for publishing `@sublang/slc` to npm, creating the corresponding GitHub release, and verifying the publishable package and release machinery.
It covers versioning and changelog policy, dispatched trusted publication, the package contract, pre-release preparation, deterministic package smoke, and the opt-in installed-package acceptance gate.
Essential project-specific references are `slc`, this project's compiler CLI; `release.yml`, the GitHub Actions workflow a maintainer dispatches to release; `full-checks.yml`, the workflow it calls to run the full checks; and `release:check`, the credential-free command holding those checks.

## External Behavior

### Versioning

#### release-1

The project shall follow Semantic Versioning 2.0.0 [[1]] using stable `MAJOR.MINOR.PATCH` and candidate `MAJOR.MINOR.PATCH-rc.N`, with PATCH for compatible bug fixes, MINOR for compatible new features, and breaking changes incrementing MINOR during initial development (`0.y.z`) and MAJOR from `1.0.0` onward.

#### release-2

When a release tag is created, the project shall keep the `version` in `package.json`, the version the `slc --version` command reports [[cli-1](cli.md#cli-1)], and the git tag without its `v` prefix identical.

### Changelog

#### release-3

The project shall document all notable changes in `CHANGELOG.md` following the Keep a Changelog format [[2]].

#### release-4

When preparing a stable release, the developer or agent shall review all commits since the previous release, move the relevant `[Unreleased]` entries into a section for the new version and release date, preserve an empty `[Unreleased]` section, and update the comparison links.

#### release-5

The changelog shall group entries under the headings `Added`, `Changed`, `Deprecated`, `Removed`, `Fixed`, and `Security`, in that order when present.

### Release process

#### release-6

A release shall start only when a maintainer dispatches the release workflow with the version to release, with no workflow started by a pushed tag ([DR-073](../decisions/073-release-what-was-checked.md)).

#### release-7

When a release is dispatched, the release workflow shall complete these stages in order on the dispatched commit, one release at a time, starting a stage only after every earlier one has succeeded ([DR-073](../decisions/073-release-what-was-checked.md)):

| Stage | Required outcome |
| --- | --- |
| Prepare | Refuse a version that is malformed, differs from `package.json`, has no changelog section directly below an empty `[Unreleased]`, or is already released on GitHub; a stable version not dispatched from `main`; a candidate version outside its lane [[release-30](#release-30)]; a tag at another commit; and a version on npm without its tag. Check the source and the notes taken from that section [[release-32](#release-32)]. |
| Check | Run the full checks [[continuous-integration-15](continuous-integration.md#continuous-integration-15)], and pass on the package they verified [[release-12](#release-12)] with its SHA-256. |
| Tag | Verify the package against that SHA-256, then create the tag `v<version>` at the commit, accepting an existing tag there and refusing one at another commit without moving it. |
| Publish to npm | Publish the verified package without rebuilding it and with lifecycle scripts disabled, accepting a version already published from the same bytes and refusing one published from others. |
| Release on GitHub | Create the release from the checked notes, leaving an existing release unchanged. |

- A stage that fails publishes nothing further, and a failure before the tag stage leaves no tag.
- Re-running the failed stage finishes a partial release.
- Only the job holding the tag and publication stages has write permission or can request an npm identity.

#### release-32

When preparing a release, the release workflow shall check the exact source commit and prepared notes before running the full checks:

- Require GitHub to verify the source signature, and check its commit message against the AI attribution rules [[git-4](git.md#git-4)] [[git-7](git.md#git-7)] [[git-8](git.md#git-8)].
- Check the prepared notes for AI credits, attribution footers and agent session metadata or links under the same rules.
- Refuse the release when verification evidence is unavailable or any check fails.

#### release-33

When a GitHub release is published, edited or explicitly audited by ID, the artifact policy shall check the current title and description for AI credits, attribution footers and agent session metadata or links [[git-7](git.md#git-7)] [[git-8](git.md#git-8)].

#### release-8

When npm publication is established for `@sublang/slc`, the project shall apply the applicable trusted-publication outcome:

| Publication case | Required outcome |
| --- | --- |
| The release workflow publishes. | Use OIDC trusted publishing with `--provenance`, with no static registry token in workflow configuration or repository Actions secrets. |
| The package does not yet exist, so npm cannot configure its trusted publisher [[3]]. | A maintainer performs the first publication from an interactive `npm login` session protected by the same `prepublishOnly` release gate. |
| The first publication has completed and the release workflow has not yet published. | Configure `sublang-ai/slc` with `release.yml` as the package's trusted GitHub Actions publisher, for example `npm trust github @sublang/slc --repo sublang-ai/slc --file release.yml`, using the bare workflow filename rather than its repository path. |

#### release-9

When the scoped package is published, npm shall use `--access public`.

### Package contract

#### release-10

When the package is packed for publication, the tarball shall include the built executable, public JavaScript and declaration surfaces, normalization definition, starter configuration, README, license, and package manifest, and shall exclude source, tests, specs, demo artifacts, repository scripts, and workflow files.

#### release-25

The published package shall require `@sublang/playbook` as a non-optional peer whose range is the stable caret range, or exact coordinated candidate version under [[release-30](#release-30)], of the development release verified with its definitions, bundles, and pins [[self-hosting-11](self-hosting.md#self-hosting-11)], with no ordinary or optional Playbook dependency ([DR-061](../decisions/061-consumer-supplied-playbook.md)).

#### release-11

Where a compiled thin artifact imports the shared Playbook runtime and XState, the documentation shall describe global-once standalone compilation with internal dependency preparation [[standalone-compilation-2](standalone-compilation.md#standalone-compilation-2)] and the manifest-declared entry [[standalone-compilation-4](standalone-compilation.md#standalone-compilation-4)], distinguish the compiler's toolchain from the artifact runtime, explain independence from surrounding project dependencies without modifying them [[standalone-compilation-1](standalone-compilation.md#standalone-compilation-1)], and explain machine-local links, compatible repair and rebuild requirements [[standalone-compilation-6](standalone-compilation.md#standalone-compilation-6)].

#### release-23

Where SLC emits a schema-3 registry entry, the README and English and Chinese demo instructions shall show its activation through an explicit Playbook registry configuration and role bindings, followed by its effective slash command [[self-hosting-14](self-hosting.md#self-hosting-14)], with a supplied demo configuration that enables both retained reference entries and pins its agent models and effort explicitly.

#### release-34

Where the SLC version is stable, the demo consumer manifest shall require SLC at the caret range of that version and Playbook at SLC's required peer range [[release-25](#release-25)] ([DR-018](../decisions/018-playbook-3-1-adoption.md), [DR-027](../decisions/027-complete-playbook-10-activation.md)).

#### release-12

When publication validation is configured, the project shall apply the corresponding release-gate outcome:

| Publication path | Release-gate outcome |
| --- | --- |
| Manual publication | Run `release:check` through the package's `prepublishOnly` lifecycle. |
| Release-workflow publication | Run the same `release:check` in the full checks, without registry credentials, then publish the package it verified with lifecycle scripts disabled. |
| `release:check` execution | Run CI-workflow verification, formatting, lint, build, the whole test suite, immutable Playbook-definition verification, release-workflow verification, reviewed-artifact verification, reproducible pin verification, the English and Chinese demo reference checks [[continuous-integration-5](continuous-integration.md#continuous-integration-5)], and the installed-tarball smoke, which hands over the tarball it verified where `CHECKED_PACKAGE` names a file. |

#### release-21

Where a role-bearing schema-3 registry fixture and deterministic live host capabilities are available, when automatic release checks probe the entry contract without a Boss turn, the gate shall exercise one quiescent consumer lifecycle ([DR-024](../decisions/024-playbook-10-schema-3-adoption.md)):

| Lifecycle area | Required outcome |
| --- | --- |
| Registry and construction | Load the source-relative linked factory, require the entry's exact canonical role and concurrency declarations, validate absent configured options to an exact empty plain record, and construct once with that same option identity plus exact live authority, repository, and effect-ledger capabilities [[verification-10](verification.md#verification-10)]. |
| Initialization and disposal | Initialize one causal-root six-port session, keep status and telemetry ports available so lifecycle trace emission such as `playbook.trace` `session.started` is not mistaken for a work call, drive no Boss turn, and dispose. |
| Quiescence | Invoke no player, Captain, judge, or nested-playbook port, no repository operation, and no effect-ledger writer; allow every ledger snapshot read while requiring each value and nested array to be a fresh detached exact empty ledger; and leave the scratch Git baseline history and clean status unchanged after disposal. |

### Pre-release checklist

#### release-19

When the package build runs, it shall remove any previously generated output before compiling, so a rename or deletion in the sources cannot leave a superseded artifact in the publishable tarball [[release-10](#release-10)].

#### release-13

When preparing a stable release, the developer or agent shall complete the checklist for every applicable case:

| Preparation case | Required checklist |
| --- | --- |
| Every release | Before dispatching it, verify that the changelog and package version name the release, all changes are merged into `main`, and the publishable tarball contains only intended production files. |
| The release changes compiler execution behavior | Run the opt-in local acceptance gate [[release-17](#release-17)] before dispatching the release. |
| The first release | Perform the interactive first publication and configure the trusted publisher required by [[release-8](#release-8)]. |

### Local acceptance

#### release-17

Where a maintainer prepares a release [[release-13](#release-13)], when the opt-in local acceptance gate runs, the gate shall execute every selected stage and applicable outcome while remaining outside the merge checks and the full checks [[continuous-integration-15](continuous-integration.md#continuous-integration-15)] because it spends real model calls:

| Gate case | Required outcome |
| --- | --- |
| Stage and lineup selection | Refuse an invocation that selects no stage; bind every entry-declared player and the Captain explicitly, each in cligent's protected auto permission mode as the Playbook host's seeded template does so the run stage's edit-and-commit work needs no interactive grant, so the maintainer's host defaults cannot change the test; and require exactly the agent CLIs that the bound lineup invokes. |
| Missing prerequisite | State the missing prerequisite in an actionable message rather than failing inside a downstream tool. |
| Candidate preparation | Build the candidate from the working tree before packing it, because generated output is untracked and an unbuilt checkout would pack no executable while a stale build would test superseded output; install the package into a scratch consumer project. |
| Any selected stage fails | Report a non-zero exit and retain the scratch tree so the compiled artifacts and agent commits remain inspectable. |
| Cold compile | Compile a minimal workflow through the installed executable [[compiler-1](compiler.md#compiler-1)] with the maintainer's configured coding agent [[compiler-5](compiler.md#compiler-5)], then require the freshly emitted entry to load. |
| Unchanged repeat after the cold compile has published active build history [[incremental-compilation-1](incremental-compilation.md#incremental-compilation-1)] | Repeat the installed compile, require the exact `up to date` outcome [[cli-3](cli.md#cli-3)] with an unchanged active marker and recorded phase targets, and thereby verify Reuse without another agent call [[incremental-compilation-2](incremental-compilation.md#incremental-compilation-2)]. |
| Update is not skipped | Refine the canonical GEARS intermediate, repeat the compile, require Update [[incremental-compilation-5](incremental-compilation.md#incremental-compilation-5)] and Reuse that preserves the manual refinement as the accepted snapshot baseline [[incremental-compilation-4](incremental-compilation.md#incremental-compilation-4)], and load the updated entry. |
| The gate invokes the installed Playbook host | Isolate every home that host resolves inside the scratch tree — its shared configuration root, its session state home, and the superseded configuration path it still relocates a configuration from — and write the gate's own configuration where that host reads it, so the gate reads, writes, and relocates no maintainer configuration or session state and only adapter authentication stays outside. |
| Run portion is selected | Select the updated entry when Compile and Update ran, the freshly compiled entry when Compile ran but Update was skipped, or the committed reference when Compile was skipped; copy that schema-3 entry, its bundle, and the buggy sample into a scratch run directory; require at least one entry-declared role; enable the entry in the installed Playbook host's configuration with every declared role and the Captain bound explicitly to real agents, so the maintainer's personal run defaults cannot change the test; drive the entry to a successful terminal result by invoking its effective slash command with the task [[self-hosting-14](self-hosting.md#self-hosting-14)]; require the installed host’s durable session to be settled successfully with no engaged workflow or unresolved effects and its final root settlement trace to carry a successful terminal; require an initial Git commit preserving the original sample followed by at least one agent commit; and require the repaired sample to pass the compiled median driver ([DR-024](../decisions/024-playbook-10-schema-3-adoption.md), [DR-027](../decisions/027-complete-playbook-10-activation.md)). |
| Compile and Run are selected | Include repository initialization and an initial baseline commit in the compiled fixture’s scripted setup before delegation, so the governed player changes tracked code without consuming pre-existing worktree content. |
| Run is selected without Compile | Prepare a clean initial Git baseline before invoking the committed reference workflow, whose authored setup only initializes Git. |

#### release-27

The published compiler shall declare `@anthropic-ai/claude-agent-sdk` and `@openai/codex-sdk` at `*` as direct production dependencies alongside `@sublang/cligent`, so installing SLC supplies both SDKs without a separate install or a second compatibility floor, preserving the required Playbook peer [[release-25](#release-25)] and Cligent's selected-runtime checks [[verification-83](verification.md#verification-83)] ([DR-072](../decisions/072-cligent-host-dependencies.md)).

#### release-28

When compiler-changing release acceptance runs against a freshly packed candidate installed alone into an isolated global prefix, the gate shall verify the actual global-install and backend matrix rather than substitute SDK import or cached success for generation:

- Both SDKs resolve from SLC's production installation [[release-27](#release-27)] and load through the Cligent instance the installed compiler uses, without a checkout, development dependency, unrelated global SDK or manual SDK installation.
- credential-free installed-CLI checks cover automatic internal environment preparation, the entry's actual import, initialization and disposal, and actionable prerequisite failures [[standalone-compilation-2](standalone-compilation.md#standalone-compilation-2)], [[verification-79](verification.md#verification-79)];
- credentialed cold compilation exercises Codex and Claude Code separately as Coder backends, using the same complete natural-language fixture, equivalent compiler/check settings and fresh directories without prior artifacts or history; for this standalone-environment delivery, Claude/GLM may use a separate simplest self-contained fixture for its workability smoke [[delivery-acceptance-4](delivery-acceptance.md#delivery-acceptance-4)];
- at least two independent cold runs per backend are recorded, with at least one accepted complete generation and entry initialization/disposal per backend required to establish backend support; for this standalone-environment delivery, the explicitly scoped single Claude/GLM workability smoke [[delivery-acceptance-4](delivery-acceptance.md#delivery-acceptance-4)] replaces repeated Claude samples, while Codex retains the native-platform and parent-directory matrix; retain failures and scoped cancellations separately rather than requiring or claiming universal generation success;
- repeated samples and their fixed sample count are declared before the run, generation outcomes are reported separately from deterministic environment acceptance, and a later retry uses another fresh directory with its own record;
- only after a successful cold run, execute a separate unchanged-repeat reuse check and record it as reuse, never as another generation success [[release-13](#release-13)];
- record every phase's inputs, outputs, corrections, checks, elapsed time, exit status, backend/SDK identity and final outcome, with absent authentication reported as an unmet prerequisite [[standalone-compilation-8](standalone-compilation.md#standalone-compilation-8)].

### release-30

When a same-repository branch candidate is published for pre-merge delivery acceptance, the publisher shall use a distinct candidate lane under [DR-068](../decisions/068-standalone-compilation-environment.md):

- a unique SemVer `MAJOR.MINOR.PATCH-rc.N` package version, a matching immutable candidate source/tag identity, dispatch at the current head of an open same-repository pull request into `main`, the full checks passed on that head [[release-7](#release-7)], and no requirement that the candidate already be merged into `main`;
- an explicit non-`latest` npm dist-tag, provenance, public scoped-package access and the existing trusted OIDC publication authority, with no stable-tag publication or stable GitHub release as a side effect;
- ordinary build, package, dependency-audit and credential-free gates retained, with the stable-only `main` and final stable preparation-record requirements confined to stable publication;
- coordinated candidate dependencies naming the exact intended Cligent/Playbook candidate versions where needed, recorded separately from stable caret-range policy, with no checkout path, workspace link or manual SDK installation in the registry consumer;
- a durable record of source head, PR, version, dependency candidate set, tarball integrity and actual registry installation results; runtime-source or packed-file changes require a new candidate and affected verification, while unpacked documentation-only changes retain the immutable published source/tag identity and require current-head CI plus recorded packed-file equivalence;
- formal stable publication remains a later, separately gated operation, and acceptance does not require moving `latest` before merge.

## Verification

### Package smoke

#### release-14

Where the project is built, when the release package smoke creates and installs the npm tarball in an empty consumer project, the smoke shall verify that the tarball carries the package identity and required production files and excludes development-only trees [[release-10](#release-10)], and that the installed package exposes both public module exports plus an `slc --version` value matching `package.json` [[release-2](#release-2)].

#### release-15

Where the publishable tarball is installed into an empty project, when the committed English demo bundle is copied outside the repository and its freshly completed entry is imported from that project, the entry shall resolve the shared Playbook engine and XState FSM dependency from the consumer install without relying on this checkout or a global module path [[release-11](#release-11)].

#### release-26

Where the built tarball is installed with npm's normal peer resolution into isolated consumer projects, when package acceptance runs, the suite shall verify the required Playbook peer contract [[release-25](#release-25)] through these cases:

| Consumer | Required outcome |
| --- | --- |
| No explicit Playbook dependency | npm installs the required peer and the installed compiler launches. |
| An explicit Playbook dependency at the adopted development release | The consumer, compiler definitions and default link target, and emitted artifact resolve the same real Playbook package; the retained bundle completes and its runtime initializes and disposes through that engine. |
| An explicit incompatible Playbook dependency | Installation fails with npm's peer-resolution conflict rather than adding a private compiler engine. |

### Release-workflow acceptance

#### release-16

Where the release workflow can publish a package version, when deterministic publication acceptance runs, the check shall require one trusted-OIDC publish step in the only job that can request an identity token [[release-7](#release-7)], with public access [[release-9](#release-9)] and no static registry credential [[release-8](#release-8)], reject every static-secret or additional publication path, and require lifecycle scripts to remain disabled for the publication command in CI while the prepublish release gate remains configured [[release-12](#release-12)].

#### release-20

Where the repository contains its release manifest, changelog, release and full-check workflows, and acceptance entry point, when the deterministic repository release audit runs, the audit shall verify every release-contract area against the committed files:

| Contract area | Required assertion |
| --- | --- |
| Version policy | The manifest version is strict `MAJOR.MINOR.PATCH` and the changelog declares Semantic Versioning [[release-1](#release-1)]. |
| Stable demo dependencies | The demo requires the current SLC caret range and the same Playbook range as the compiler's peer [[release-34](#release-34)]. |
| Changelog format | The changelog declares Keep a Changelog [[release-3](#release-3)], keeps `[Unreleased]` first before the manifest's dated release section with a complete comparison-link chain [[release-4](#release-4)], and uses only the allowed change-group headings in required order [[release-5](#release-5)]. |
| Trigger and source | Only a dispatch naming a version starts the release workflow, no workflow runs on a pushed tag [[release-6](#release-6)], and every release checkout takes the dispatched commit [[release-7](#release-7)]. |
| Release stages | Preparation, the full checks and publication depend on each other in that order with no condition or tolerated failure, and only publication can write [[release-7](#release-7)]. The source and notes are checked before the full checks [[release-32](#release-32)]. The prepared tag and channel and the package digest reach the job that creates the tag, publishes to npm and creates the release, in that order and without a rebuild [[release-7](#release-7)]. Release publication and edits invoke the release text audit [[release-33](#release-33)]. |
| Preparation outcomes | Preparation accepts a new stable version, an authorized candidate [[release-30](#release-30)] and a release resuming at its tagged commit, and refuses every case its stage lists [[release-7](#release-7)]. |
| Release gates | `prepublishOnly` invokes `release:check`; the explicit release-check closure contains every required check; the full checks run that gate before lifecycle-disabled publication [[release-12](#release-12)]; and the opt-in live acceptance entry remains separately invocable for compiler-changing release preparation [[release-13](#release-13)]. |
| Clean build | The build command removes generated output before invoking the compiler [[release-19](#release-19)]. |
| Acceptance isolation | The opt-in acceptance entry binds the installed Playbook host's shared configuration root, session state home, and superseded configuration path to its own scratch tree, writes its configuration under that configuration root, and passes those homes to the host invocation [[release-17](#release-17)]. |

#### release-35

Where the publishing job's own steps run over a temporary Git repository with substitute GitHub and npm commands, when release publication acceptance runs, the suite shall verify each case of the tag and publication stages [[release-7](#release-7)]:

| Case | Required outcome |
| --- | --- |
| A stable or candidate version, run twice | The tag at the checked commit, one npm publication in its channel and one GitHub release, in that order and none repeated. |
| A package whose digest differs, or no recorded digest | A refusal before the tag. |
| The tag at another commit | A refusal that leaves the tag in place and publishes nothing. |
| An npm publication that failed after the tag | The same steps run again finish the release. |
| The version on npm from other bytes, or an unreadable registry | A refusal before the GitHub release. |

### Installed-package acceptance

#### release-18

Where the publishable tarball is installed into an empty consumer project, when installed-package acceptance runs, it shall produce the outcome for each selected flow:

| Acceptance flow | Required outcome |
| --- | --- |
| Automatic release checks | Inside the installed consumer, complete the committed canonical English reference bundle through the installed executable without credentials or seeded config [[completion-6](completion.md#completion-6)], import its freshly emitted schema-3 entry through its artifact-local dependencies [[release-11](#release-11)], and — without driving a compiled Boss turn, because SLC does not substitute for Playbook's governed repository and effect-ledger protocol — construct its runtime once with validated configured options and exact live host capabilities, initialize one causal-root session, and dispose it, retaining consumer-side engine resolution and schema-3 construction, initialization, and disposal coverage as part of the publication gate [[release-12](#release-12)]. |
| Opt-in local gate | Compile a minimal workflow through the installed executable and require a loadable entry; require an unchanged repeat to report exactly `up to date`, preserve the active marker, and leave every recorded phase target equal to its snapshot; unless Update is skipped, require a repeat after a manual GEARS refinement to report both Update and Reuse, preserve and record the refinement in a new build, and leave the updated entry loadable; run the selected schema-3 entry through the installed Playbook host — enabled and role-bound in Playbook configuration with explicit player and Captain bindings and invoked through its effective slash command — to a durably verified successful root terminal with no unresolved effects, whose initial commit preserves the original sample and whose subsequent agent commit passes a compiled median check; and use the committed reference set when Compile is skipped [[release-17](#release-17)], thereby exercising the compiler-change gate required by [[release-13](#release-13)]. |

### Schema-3 consumer acceptance

#### release-22

Where the source suite places the role-bearing schema-3 registry fixture and its linked factory in a scratch Git repository with one clean baseline, when schema-3 consumer acceptance runs, the acceptance shall require the exact roles, concurrency, option validation, and one exact live-capability construction, initialize and dispose one causal-root runtime without a Boss turn, observe no call-port, repository-operation, or ledger-write use, require detached empty-ledger snapshots, and leave repository history and status unchanged [[release-21](#release-21)].

### Demo onboarding acceptance

#### release-24

Where the supplied demo configuration is copied into an isolated demo home with a clean sample baseline, when demo onboarding acceptance invokes the installed Playbook host's list command, the host shall load and list both English and Chinese reference entries with their exact declared role bindings and explicit model and effort selections, without any agent call or baseline change [[release-23](#release-23)].

#### release-29

Where a packed candidate is ready, when its isolated production and global consumer installation matrix runs, the suite shall verify both SDKs at `*` in the packed compiler's own `dependencies` [[release-27](#release-27)], automatic internal-environment instructions and preservation of surrounding projects [[release-11](#release-11)], and loading of both SDKs through the installed compiler's Cligent with distinct deterministic, credentialed cold-generation and reuse outcomes [[release-28](#release-28)].

### release-31

When candidate publication and exact-version clean-prefix installation are exercised through the actual configured publisher, the system suite shall verify source/PR identity, candidate version and tag, trusted publication, intended transitive candidate acquisition, retained stable-lane restrictions and no mutation of `latest`, retaining failed and skipped publication evidence rather than claiming an unperformed install [[release-30](#release-30)].

## References

[1]: https://semver.org/spec/v2.0.0.html "Semantic Versioning 2.0.0"
[2]: https://keepachangelog.com/en/1.1.0/ "Keep a Changelog 1.1.0"
[3]: https://docs.npmjs.com/cli/v11/commands/npm-trust/ "npm trust"
