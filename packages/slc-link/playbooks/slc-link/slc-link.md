<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

Roles:

- Coder
- Reviewer

# Link a state machine

Write and check the requested target, with optional review and up to two corrections.

Only the scripts and player prompts below are actions. The machine itself parses the request and resolves paths, without asking Captain or another agent.
Read the request one line at a time, removing one outer quote layer if all nonblank lines are quoted.
Take the literal remainder after the first `Source: ` and `Target: ` at line start.
Take optional `Runtime: ` and `Original: ` the same way. Use Original only for the checks.
Take every nonempty `Link option: ` in order, one name=value per line, as link options.
For the input checks use the matching sibling GEARS when present (replace .fsm.ts, .fsm.raw.ts or .fsm.optN.ts with .gears.md, N optional). Keep absent Original and GEARS as empty strings.
Refuse any missing or empty required path before looking up the definition. Resolve all supplied paths from the session directory.

Start by keeping the session directory as `<directory>` (`$`):

> node -e 'process.stdout.write(process.cwd())'

Locate the rules and keep `<definition>` (`$`):

> slc check definition link

Keep the installed default as `<default-runtime>` (`$`), using it for an absent or empty runtime:

> slc check definition runtime

Protect the inputs and keep `<fingerprint>` (`$`):

> source='<source>'
> target='<target>'
> definition='<definition>'
> runtime='<runtime>'
> original='<original>'
> gears=$(printf %s "$source" | sed -E 's/\.fsm(\.(raw|opt[0-9]*))?\.ts$/.gears.md/')
> [ -f "$gears" ] && [ "$gears" != "$source" ] || gears=
> slc check input --target "$target" "$source" "$definition" "$runtime" ${original:+"$original"} ${gears:+"$gears"}

Check the input and keep `<diagnostic>` (`$`):

> source='<source>'
> runtime='<runtime>'
> slc check fsm "$source" --runtime "$runtime"

Give Coder this prompt, with empty findings on the first round:

> Follow the definition and its adjacent references. Link the Source FSM against the runtime with the given options in order. Import the exact TypeScript object by its relative path. Write only the target. On correction fix just the findings. Ask Boss about unresolved intent. Report completion or explain why you cannot proceed.
> Definition: <definition>
> Source: <source>
> Target: <target>
> Runtime: <runtime>
> Link options: <link-options>
> Findings: <findings>

On Coder's `written`, check the product and keep `<report>` (`$`):

> source='<source>'
> target='<target>'
> original='<original>'
> slc check link "$target" "$source" ${original:+--original "$original"}

Before accepting or correcting, even on a failed check, confirm the inputs and keep `<comparison>` (`$`):

> source='<source>'
> definition='<definition>'
> fingerprint='<fingerprint>'
> runtime='<runtime>'
> original='<original>'
> gears=$(printf %s "$source" | sed -E 's/\.fsm(\.(raw|opt[0-9]*))?\.ts$/.gears.md/')
> [ -f "$gears" ] && [ "$gears" != "$source" ] || gears=
> slc check input --same "$fingerprint" "$source" "$definition" "$runtime" ${original:+"$original"} ${gears:+"$gears"}

Only a failed product check returning a JSON object with a nonempty `findings` array allows correction. Send the report as findings.
On a clean check ignore coverage information. Accept unless the boolean startup option `review` is true (default false).

For review, keep `<snapshot>` (`$`):

> source='<source>'
> definition='<definition>'
> target='<target>'
> runtime='<runtime>'
> original='<original>'
> gears=$(printf %s "$source" | sed -E 's/\.fsm(\.(raw|opt[0-9]*))?\.ts$/.gears.md/')
> [ -f "$gears" ] && [ "$gears" != "$source" ] || gears=
> slc check input "$source" "$definition" "$runtime" ${original:+"$original"} ${gears:+"$gears"} "$target"

Give Reviewer this prompt:

> Review the target against the Source and definition without editing anything. Ask Boss if needed. Report a clean verdict, concrete findings or why review is impossible.
> Definition: <definition>
> Source: <source>
> Target: <target>
> Runtime: <runtime>
> Link options: <link-options>

After review confirm nothing changed and keep `<review-check>` (`$`):

> source='<source>'
> definition='<definition>'
> target='<target>'
> snapshot='<snapshot>'
> runtime='<runtime>'
> original='<original>'
> gears=$(printf %s "$source" | sed -E 's/\.fsm(\.(raw|opt[0-9]*))?\.ts$/.gears.md/')
> [ -f "$gears" ] && [ "$gears" != "$source" ] || gears=
> slc check input --same "$snapshot" "$source" "$definition" "$runtime" ${original:+"$original"} ${gears:+"$gears"} "$target"

Accept `clean`. On `changes` send Reviewer's nonempty findings for correction.
The same Coder gets at most two corrections in total, repeating all product checks and any review each time.
Resume a questioning worker with Boss's answer.
If a failed script gives no diagnostic, name the failed step and its exit status instead.
Refuse other script failures with their kept diagnostic, worker `refused` outcomes with their reason, invalid verdicts and unresolved findings after round three.
Return `{status: 'refused', phase: 'slc-link', reason}` with the concrete cause or, on acceptance, `{status: 'compiled', target}` with the absolute path.
