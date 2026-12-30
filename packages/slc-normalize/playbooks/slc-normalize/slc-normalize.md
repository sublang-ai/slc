<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

Roles:

- Coder
- Reviewer

# Normalize a raw description

Write and check the requested target, with optional review and up to two corrections.

Only the scripts and player prompts below are actions. The machine itself parses the request and resolves paths, without asking Captain or another agent.
Read the request one line at a time, removing one outer quote layer if all nonblank lines are quoted.
Take the literal remainder after the first `Source: ` and `Target: ` at line start.
Refuse any missing or empty required path. Resolve all supplied paths from the session directory.

Start by keeping the session directory as `<directory>` (`$`):

> node -e 'process.stdout.write(process.cwd())'

Locate the rules and keep `<definition>` (`$`):

> slc check definition normalize

Locate the entry rules and keep `<entry>` (`$`):

> slc check definition text2gears

Protect the inputs and keep `<fingerprint>` (`$`):

> source='<source>'
> target='<target>'
> definition='<definition>'
> entry='<entry>'
> slc check input --target "$target" "$source" "$definition" "$entry"

Check the input and keep `<diagnostic>` (`$`):

> source='<source>'
> slc check source "$source"

Give Coder this prompt, with empty findings on the first round:

> Follow the definition and its adjacent references. Rewrite the raw Source as entry text using the entry definition as a read-only reference. Write only the target. On correction fix just the findings. Ask Boss about unresolved intent. Report completion or explain why you cannot proceed.
> Definition: <definition>
> Source: <source>
> Target: <target>
> Entry definition: <entry>
> Findings: <findings>

On Coder's `written`, check the product and keep `<report>` (`$`):

> source='<source>'
> target='<target>'
> slc check normalized "$source" "$target"

Before accepting or correcting, even on a failed check, confirm the inputs and keep `<comparison>` (`$`):

> source='<source>'
> definition='<definition>'
> fingerprint='<fingerprint>'
> entry='<entry>'
> slc check input --same "$fingerprint" "$source" "$definition" "$entry"

Only a failed product check with a nonempty JSON findings array allows correction. Send the report as findings.
On a clean check ignore coverage information. Accept unless the boolean startup option `review` is true (default false).

For review, keep `<snapshot>` (`$`):

> source='<source>'
> definition='<definition>'
> target='<target>'
> entry='<entry>'
> slc check input "$source" "$definition" "$entry" "$target"

Give Reviewer this prompt:

> Review the target against the Source and definition without editing anything. Ask Boss if needed. Report a clean verdict, concrete findings or why review is impossible.
> Definition: <definition>
> Source: <source>
> Target: <target>
> Entry definition: <entry>

After review confirm nothing changed and keep `<review-check>` (`$`):

> source='<source>'
> definition='<definition>'
> target='<target>'
> snapshot='<snapshot>'
> entry='<entry>'
> slc check input --same "$snapshot" "$source" "$definition" "$entry" "$target"

Accept `clean`. On `changes` send Reviewer's nonempty findings for correction.
The same Coder gets at most two corrections in total, repeating all product checks and any review each time.
Resume a questioning worker with Boss's answer.
If a failed script gives no diagnostic, name the failed step and its exit status instead.
Refuse other script failures with their kept diagnostic, worker `refused` outcomes with their reason, invalid verdicts and unresolved findings after round three.
Return `{status: 'refused', phase: 'slc-normalize', reason}` with the concrete cause or, on acceptance, `{status: 'compiled', target}` with the absolute path.
