<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# completion: Retained Bundle Completion

## Intent

This package specifies deterministic verification and derived-output emission for an explicitly selected retained Playbook bundle under [DR-054](../decisions/054-deterministic-bundle-completion.md).
It owns neither phase execution nor proof of the retained bundle's compilation or semantic review.

## External Behavior

### completion-1

When invoked as `slc playbook <source> --complete`, SLC shall select the supplied entry-form Source and its canonical GEARS, FSM and link in the workflow environment [[standalone-compilation-1](standalone-compilation.md#standalone-compilation-1)]:

- Use the invocation directory rules [[pipeline-6](pipeline.md#pipeline-6)] [[pipeline-7](pipeline.md#pipeline-7)] [[pipeline-15](pipeline.md#pipeline-15)] and require the declared text `.md` → GEARS `.md` → FSM `.ts` → Playbook `.ts` formats.
- Require a regular-file runtime target from `--link <target>` or the installed default [[self-hosting-13](self-hosting.md#self-hosting-13)].
- With `--original <path>`, include that original input in output alias protection [[phase-execution-42](phase-execution.md#phase-execution-42)], including entry omission if it aliases that input [[self-hosting-15](self-hosting.md#self-hosting-15)]. The entry-form Source remains the operand.
- Refuse other pipelines, named phases, a raw operand, `--config`, `-o`, normalization, optimization, rebuilding and link options.

### completion-2

When resolving completion, the slc executable shall use only the public compiler’s deterministic tools and installed definitions [[standalone-compilation-3](standalone-compilation.md#standalone-compilation-3)], without consulting or seeding SLC configuration, reading `SLC_*` settings, consulting pins or incremental history, requiring role bindings, selecting or constructing an agent, executing a phase or falling back to compilation ([DR-078](../decisions/078-public-compiler-playbooks.md)).

### completion-3

Where all selected artifacts are readable regular files, when completion checks them, the slc command shall require the current-bundle checks to succeed before writing a derived output:

| Check | Required boundary |
| --- | --- |
| Source and GEARS | Authored prompt conservation [[verification-25](verification.md#verification-25)] and GEARS actor/result/role validity [[verification-1](verification.md#verification-1)]. |
| FSM | Compiler-owned strict TypeScript and fresh-revision checks [[verification-33](verification.md#verification-33)], [[verification-72](verification.md#verification-72)], GEARS conformance [[verification-1](verification.md#verification-1)], schema/continuation [[verification-21](verification.md#verification-21)], [[verification-35](verification.md#verification-35)], child suspension [[verification-45](verification.md#verification-45)], transition coverage within its local scope [[verification-6](verification.md#verification-6)] and declared child relay fidelity [[verification-39](verification.md#verification-39)], with informational coverage obligations reported without blocking completion [[verification-73](verification.md#verification-73)]. |
| Emitted registry entry | Successful compiler-owned initialization and disposal with Source-permitted fixture options and no business execution before completion succeeds [[verification-79](verification.md#verification-79)]. |
| Linked module | Compiler-owned strict linked-module checking [[verification-33](verification.md#verification-33)] and reconciled artifact schema and prompt composition [[verification-27](verification.md#verification-27)], factory compatibility with a current entry [[self-hosting-23](self-hosting.md#self-hosting-23)], resolved imports [[verification-18](verification.md#verification-18)], a declared FSM object edge value-importing the selected TypeScript artifact rather than its JavaScript sibling, and the option boundary of its generation [[self-hosting-17](self-hosting.md#self-hosting-17)] over a factory that accepts the prepared entry [[self-hosting-25](self-hosting.md#self-hosting-25)]. |

### completion-4

When completion loads or probes a selected module during validation or content preparation, the slc command shall detect changes to its selected Source, artifacts, definitions, link target, and discovered local semantic inputs through before/after path identities [[phase-execution-3](phase-execution.md#phase-execution-3)], fail before completion output on mutation even after a probe error, and make no guarantee of reversing arbitrary module side effects.

### completion-5

Where current-bundle checks and preparation of every promised file succeed and every derived target passes physical alias protection [[phase-execution-42](phase-execution.md#phase-execution-42)], when completion emits outputs, the slc command shall preserve authored artifacts and build history and apply the following output rules:

- Emit artifact-local verification support and tests [[verification-2](verification.md#verification-2)], [[verification-4](verification.md#verification-4)], [[verification-5](verification.md#verification-5)], [[verification-90](verification.md#verification-90)] and a registry entry derived from the explicit Source and GEARS through the retained entry boundary [[self-hosting-15](self-hosting.md#self-hosting-15)], [[self-hosting-17](self-hosting.md#self-hosting-17)].
- Where an entry is emitted, write the managed manifest last [[standalone-compilation-5](standalone-compilation.md#standalone-compilation-5)].
- On success, report the output paths, current-bundle checks, absence of phase execution and any informational coverage obligations [[compiler-13](compiler.md#compiler-13)] without asserting prior compilation, semantic review, host registration or business execution.
- On a write failure, leave files in place and report the failure and paths already written.

## Verification

### completion-6

Where real English and Chinese retained bundles, validator-free historical `Players` bundles, bundles whose Source and GEARS declare no roles or an explicitly empty `Roles:`, and absent or existing history are supplied with and without an invalid `slc.config.yaml`, conflicting `SLC_*` settings and stale directory pins, when the public executable completes them without credentials, the integration suite shall verify the following outcomes:

- The executable emits loadable entries with source-language metadata, byte-identical for the two roleless declarations, and the normal verification files followed by the managed manifest [[completion-1](#completion-1)], [[completion-3](#completion-3)], [[completion-5](#completion-5)].
- With `--original` naming a raw file at the entry location, the file survives and the entry and manifest are omitted with a diagnostic [[completion-1](#completion-1)] [[completion-5](#completion-5)].
- The emitted verification files and the actual factory contract checks pass when the suite runs them [[completion-3](#completion-3)], [[completion-5](#completion-5)].
- A host of the exact six ports runs each roleless entry to its successful end on the installed engine [[completion-5](#completion-5)].
- The executable ignores those settings and pins, requires no role bindings, seeds no configuration and runs no agent or phase [[completion-2](#completion-2)] and preserves the selected input and history bytes [[completion-4](#completion-4)], [[completion-5](#completion-5)].

### completion-7

Where real retained bundles are altered by missing files, malformed Source/GEARS, invalid FSM typing or continuation, a demonstrated FSM coverage or relay defect, incompatible linked composition/schema/options, a factory or link without the compatibility record or option validator its current entry needs, a factory whose options type does not accept its historical entry's options, unresolved imports, a declared FSM JavaScript edge including a valid stale sibling, a declared FSM edge naming any file other than the selected TypeScript artifact or no value edge to it, physical target aliases, or probe input mutation including before an exception, when completion runs, it shall fail before writing derived outputs with an actionable reason [[completion-3](#completion-3)], [[completion-4](#completion-4)], [[completion-5](#completion-5)], while a bundle with only informational coverage obligations completes with diagnostics and passing emitted verification tests [[completion-3](#completion-3)] [[completion-5](#completion-5)], an unused JavaScript sibling remains admissible [[completion-3](#completion-3)], and incompatible flags and invocation forms are refused [[completion-1](#completion-1)].
