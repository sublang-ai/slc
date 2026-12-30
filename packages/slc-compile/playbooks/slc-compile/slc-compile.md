<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# Compile a playbook

Turn a Source into a runnable workflow or just the requested linked module.

Run the scripts and literal child calls below in order, afresh on every request.
The machine itself handles paths, arguments and results. No agent interprets them.

Start by keeping the session directory as `<directory>` (`$`):

> node -e 'process.stdout.write(process.cwd())'

Read the request line by line. If every nonblank line is quoted, remove one leading > and its optional space per line.
Keep the literal remainder after each label and one space at line start. First match wins except for repeated link options.
Resolve paths from the session directory. Refuse line breaks in the directory or runtime path before sending child requests.

- Require a nonempty `Source:` regardless of filename. An optional `Target:` overrides the linked file and skips completion, even at the usual path.
- `Normalize:` defaults to no and `Optimize:` to yes. Accept only yes or no.
- Pass each nonempty `Link option:` name=value line in order. Treat empty optional values as omitted.

For an omitted `Runtime:` use the installed runtime, kept as `<default-runtime>` (`$`):

> slc check definition runtime

For a filename ending in .md strip .text.md or .md from the filename. Otherwise strip only the last extension and always normalize.
Refuse an empty basename. Put products in basename.playbook under the session directory. If the session directory itself is named basename.playbook, use it directly. Name each file with that basename and its suffix below.

Check the selected destinations first. Keep `<preflight>` (`$`). The normalized and raw GEARS paths are empty when those steps are skipped.

> original='<original>'
> runtime='<runtime>'
> normalized='<normalized>'
> raw='<raw>'
> gears='<gears>'
> fsm='<fsm>'
> linked='<linked>'
> slc check input ${normalized:+--target "$normalized"} ${raw:+--target "$raw"} --target "$gears" --target "$fsm" --target "$linked" "$original" "$runtime"

Send each child the following labelled lines, one per value. Use absolute paths.
Advance only on a successful terminal returning `{status: 'compiled', target}` with exactly the requested target. Use the returned path thereafter.
Relay a child's `{status: 'refused', phase, reason}` unchanged, including from a failure terminal. Stop on abort or host error without manufacturing a result.

1. For raw input or requested normalization call `slc-normalize` with Source: the original and Target: .text.md. The effective Source is this result, otherwise the original.
2. Call `slc-text2gears` with Source: the effective Source and Target: .gears.raw.md when optimizing, otherwise .gears.md.
3. When optimizing call `slc-prefix` with Source: the raw GEARS, Target: .gears.md and Upstream: the effective Source.
4. Call `slc-gears2fsm` with Source: the final GEARS, Target: .fsm.ts and Runtime: the selected runtime.
5. Call `slc-link` with Source: the FSM, Target: the override or .playbook.ts, Runtime: the selected runtime, Original: the original input only without an override, and the Link option: lines.

Without an override complete the bundle, keeping `<completion>` (`$`). Supply the raw input only after normalization.

> source='<source>'
> runtime='<runtime>'
> rawInput='<raw-input>'
> exec 3>&1
> reason=$(slc playbook "$source" --complete --link "$runtime" ${rawInput:+--original "$rawInput"} 2>&1 >&3) || {
>   code=$?
>   printf %s "$reason" | node -e 'process.stdout.write(require("node:fs").readFileSync(0,"utf8").slice(0,4096))'
>   exit "$code"
> }

On success return `{status: 'compiled', source, gears, fsm, linked, entry?, manifest?}` with the absolute effective Source and final files. Include the .mjs entry and build-manifest.json only when printed by completion.
On invalid input, failed script or unexpected child result return `{status: 'refused', phase, reason}` naming the failed step and concrete cause, including kept diagnostics. Leave files in place.
