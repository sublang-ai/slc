<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# standalone-compilation: Managed Workflow Compilation Environment

## Intent

This package refines the cross-platform global CLI delivery goal [[delivery-acceptance-1](delivery-acceptance.md#delivery-acceptance-1)] and specifies one workflow-owned environment, isolated artifact preparation, target-runtime identity, entry format, and the managed build manifest for globally installed SLC compiling Playbook workflows under [DR-068](../decisions/068-standalone-compilation-environment.md).
Essential project-specific references are the `slc` CLI, the `playbook` pipeline, and the installed `@sublang/playbook` environment service and runtime.
The managed entry and build manifest belong to user output, independently of the compiler’s own native registry modules under [DR-078](../decisions/078-public-compiler-playbooks.md).

## External Behavior

### standalone-compilation-1

When planning a full, direct-phase, link, or completion-only invocation of the `playbook` pipeline, SLC shall use one workflow-owned internal environment under its canonical artifact directory [[pipeline-7](pipeline.md#pipeline-7)], without an environment-mode flag or selecting dependencies from the invocation directory's ancestor manifests, whether the surrounding directory is empty or belongs to an existing project.

### standalone-compilation-11

Where `-o` explicitly names a linked output, SLC shall retain the generic output-location and entry-omission contract [[pipeline-15](pipeline.md#pipeline-15)], [[self-hosting-15](self-hosting.md#self-hosting-15)] without refusing solely because the destination lies outside the internal artifact directory, while checking that output's actual module format and imports against the same workflow environment [[standalone-compilation-3](#standalone-compilation-3)] and reporting an actual unsupported format or unresolved dependency rather than adding a directory-based prohibition.

### standalone-compilation-2

When preparing a workflow's output environment [[standalone-compilation-1](#standalone-compilation-1)], SLC shall use the installed Playbook environment service to create a private `type: module` package and platform-appropriate direct directory links at `node_modules/xstate` and `node_modules/@sublang/playbook` inside the canonical artifact directory [[pipeline-7](pipeline.md#pipeline-7)], without creating or changing a project-root manifest, lockfile, tsconfig, dependency tree, or ancestor settings and without registry installation or `npm link`.

### standalone-compilation-3

When resolving a build's target environment, SLC shall bind all runtime-dependent operations to one compatible resolved Playbook/XState pair, selected from the compiler installation for the workflow-owned environment [[standalone-compilation-1](#standalone-compilation-1)], with XState resolved through the selected Playbook package and artifact resolution required to agree:

- Resolve and validate physical package roots, versions, runtime ABI, artifact schema support, and required compiler assets before Agent work, requiring Node.js 25.5.0 or later with native network permissions so the initialization probe cannot perform network writes through an unpatched transport.
- Select the authoritative text2gears, prefix, gears2fsm and link definitions, their helper files and the default runtime link target from that Playbook root, with normalization supplied by SLC.
- Require generated imports, dependency declarations and runtime loading to resolve against that same pair, including files checked outside the artifact directory. Use SLC’s own TypeScript and Node typings for compiler-owned checking [[verification-33](verification.md#verification-33)].
- Refuse a custom link target with an unprovable or incompatible runtime identity instead of mixing it with a different installed engine.

### standalone-compilation-4

Where entry emission is eligible [[self-hosting-15](self-hosting.md#self-hosting-15)], when emitting a new workflow entry, SLC shall produce `<cwd>/<basename>.mjs` as real JavaScript with the same registry-entry contract:

- derive the linked-module import and manifest reference from the actual entry/artifact locations, including the case where the invocation directory is already the artifact directory, rather than hard-code a nested `<basename>.playbook` path;
- emit exactly one compiler-owned header comment `// @sublang/slc-build-manifest <JSON string>` containing the relative path to that bundle's `build-manifest.json` before executable code;
- reference the linked module inside its private ESM scope through a relative import, without TypeScript-only syntax, a renamed TypeScript payload, installation-specific absolute imports or environment-mode selection;
- retain historical `.ts` artifact consumption while coordinating new entry emission only with the Playbook loader in this change.

### standalone-compilation-5

Where a canonical user workflow registry entry is produced, when accepting its managed bundle, SLC shall publish `<art-dir>/build-manifest.json` with schema `sublang.slc.build.v1` as the declared entry and environment record using the exact public schema accepted by the selected Playbook environment service:

- entry path and format, with the manifest location identifying the artifact directory, plus definition and semantic-input digests and compiler package version/build identity;
- Playbook and XState package names, versions, canonical physical roots and runtime-content digests, runtime ABI and artifact schema;
- relative paths, module formats and content digests, distinguishing runtime-required FSM/linked/entry/support files from Source, GEARS and checker provenance, excluding a manifest self-digest;
- compiler-owned gate results, including entry initialization and disposal before success [[verification-79](verification.md#verification-79)];
- use the manifest itself as the accepted build record for Playbook 23’s `verification.attemptRecord` and check evidence references [[1]]. Reference inputs in place for `snapshot`. No separate archive is required.
- Write the manifest atomically as the last output after all required gates pass. Failure or cancellation leaves any previous manifest in place without restoring other files. The previous manifest cannot establish that the current files still match it.

### standalone-compilation-6

Where a workflow already has an artifact directory, when preparing its environment, SLC shall validate the live environment against the selected runtime pair [[standalone-compilation-3](#standalone-compilation-3)] without treating a prior manifest [[standalone-compilation-5](#standalone-compilation-5)] as authority to skip phases or checks:

| Case | Outcome |
| --- | --- |
| Same package roots, versions, compatibility, dependency content identity, and checked artifacts | Keep the compatible environment. |
| Changed runtime, changed accepted artifact bytes, or missing identity record | Revalidate against the selected environment before recording a new identity. Refuse incompatible retained inputs with guidance to recompile. |
| Dangling managed link | Repair only to an installed compatible target with provisioning authority, followed by revalidation; otherwise diagnose the missing target and require restoration or recompilation. |
| Occupied foreign path in the workflow-owned environment | Fail with the path and remedy without replacing it; surrounding project dependency declarations do not select or block this environment. |

- After successful preparation execute the requested pipeline or phase afresh [[compiler-playbooks-2](compiler-playbooks.md#compiler-playbooks-2)] [[compiler-playbooks-3](compiler-playbooks.md#compiler-playbooks-3)]. Only `--complete` checks a retained bundle without phase execution [[completion-2](completion.md#completion-2)] [[completion-3](completion.md#completion-3)].

### standalone-compilation-7

When environment preparation or validation fails, SLC shall report the workflow environment directory, failing dependency or path, detected and required compatibility where known, and an actionable repair as an environment failure, preserving protected sources and dependencies [[phase-execution-42](phase-execution.md#phase-execution-42)] rather than requesting an Agent to rewrite workflow semantics.

## Verification

### standalone-compilation-9

Where the packed candidate is installed alone in an isolated global prefix on a supported Node runtime, when the integration suite compiles a fresh workflow through the installed CLI, library and public host with deterministic agents, the suite shall verify the standalone compilation matrix:

| Fixture | Assertions |
| --- | --- |
| Empty output directory, also below an unrelated CommonJS ancestor and with spaces or Chinese characters | Automatic workflow-owned environment preparation [[standalone-compilation-1](#standalone-compilation-1)], only internal environment preparation [[standalone-compilation-2](#standalone-compilation-2)], target identity agreement [[standalone-compilation-3](#standalone-compilation-3)], importable true-JavaScript `.mjs` entry [[standalone-compilation-4](#standalone-compilation-4)], and a manifest accepted by the installed Playbook loader without a separate archive [[standalone-compilation-5](#standalone-compilation-5)]. |
| Surrounding project declares compatible, incompatible or missing Playbook/XState dependencies, or no runtime dependency; a separate fixture occupies an internal managed path | The same workflow-owned environment in every surrounding project, without using or changing its dependencies [[standalone-compilation-1](#standalone-compilation-1)], and an occupied-path refusal preserving user content [[standalone-compilation-7](#standalone-compilation-7)]. |
| Full and named repeats, `--complete`, changed package content/version/root, edited artifacts, removed global target, or legacy record without environment identity | Revalidate, repair compatible links or report an actionable environment refusal. After preparation verify fresh execution even on unchanged input and agentless retained checks only for `--complete` [[standalone-compilation-6](#standalone-compilation-6)]. |
| Informational FSM coverage during an otherwise successful build | Publish the manifest after the required entry gate passes [[standalone-compilation-5](#standalone-compilation-5)]. |
| Failure or cancellation after a phase overwrites its target, with and without a previous manifest | The changed file remains and the manifest stays unchanged or absent [[standalone-compilation-5](#standalone-compilation-5)]. |

### standalone-compilation-12

Under [[standalone-compilation-9](#standalone-compilation-9)]'s installed-candidate precondition, when CLI integration compiles from a directory already named as its artifact bundle and exercises supported relocated linked outputs under `-o`, the suite shall verify actual-path entry imports and manifest markers [[standalone-compilation-4](#standalone-compilation-4)], successful supported relocation with no new directory ban and no automatic entry, and honest actual-format/import failures without project mutation [[standalone-compilation-11](#standalone-compilation-11)].

## References

[1]: https://github.com/sublang-ai/playbook/blob/v23.0.0/specs/packages/artifact-environment.md#artifact-environment-5 "Playbook managed build manifest"
