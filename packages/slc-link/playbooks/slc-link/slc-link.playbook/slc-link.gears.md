# slc-link: Link a state machine

## Intent

This workflow links the Source FSM against the runtime with the given options. It ends on acceptance or refusal.

Roles:

- Coder
- Reviewer

## External Behavior

### slc-link-1

The caller shall supply a request with required `Source: ` and `Target: ` paths and optional `Runtime: `, `Original: ` and repeated `Link option: ` lines.

### slc-link-2

When a required path in [[slc-link-1](#slc-link-1)] is missing or empty, `slc-link` shall refuse the request with the concrete cause [[slc-link-3](#slc-link-3)].

### slc-link-3

When the run refuses, `slc-link` shall return `{status: 'refused', phase: 'slc-link', reason}` with the concrete cause as `reason`:

- Missing or empty required path [[slc-link-2](#slc-link-2)].
- Script failure with its kept diagnostic [[slc-link-27](#slc-link-27)] or failed product check without usable findings [[slc-link-28](#slc-link-28)]. Without a diagnostic, give the failed step and its exit status.
- A `refused` outcome with the worker's `reason` [[slc-link-10](#slc-link-10)] [[slc-link-14](#slc-link-14)].
- Invalid verdict [[slc-link-14](#slc-link-14)] [[slc-link-15](#slc-link-15)].
- Unresolved findings after round three [[slc-link-32](#slc-link-32)].

### slc-link-4

When the run accepts after the product checks [[slc-link-11](#slc-link-11)] [[slc-link-12](#slc-link-12)] [[slc-link-29](#slc-link-29)] or a clean review [[slc-link-14](#slc-link-14)] [[slc-link-15](#slc-link-15)] [[slc-link-30](#slc-link-30)], `slc-link` shall return `{status: 'compiled', target}` with the absolute `target` path resolved from the request [[slc-link-1](#slc-link-1)] using the session directory [[slc-link-5](#slc-link-5)] [[slc-link-22](#slc-link-22)].

## Internal Behavior

### slc-link-5

When the run starts, Captain shall run:

> node -e 'process.stdout.write(process.cwd())'

Results:
- `ok`: The command exited with status zero. Output shall include `directory: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `directory: <standard output>`.

### slc-link-6

While both paths are present [[slc-link-2](#slc-link-2)], when [[slc-link-5](#slc-link-5)] exits with status zero, Captain shall run:

> slc check definition link

Results:
- `ok`: The command exited with status zero. Output shall include `definition: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `definition: <standard output>`.

### slc-link-7

When [[slc-link-6](#slc-link-6)] exits with status zero, Captain shall run:

> slc check definition runtime

Results:
- `ok`: The command exited with status zero. Output shall include `defaultRuntime: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `defaultRuntime: <standard output>`.

### slc-link-8

When [[slc-link-7](#slc-link-7)] exits with status zero and the required paths are present [[slc-link-2](#slc-link-2)] and resolved [[slc-link-22](#slc-link-22)] [[slc-link-23](#slc-link-23)] [[slc-link-24](#slc-link-24)], Captain shall run:

> source='<source>'
> target='<target>'
> definition='<definition>'
> runtime='<runtime>'
> original='<original>'
> gears=$(printf %s "$source" | sed -E 's/\.fsm(\.(raw|opt[0-9]*))?\.ts$/.gears.md/')
> [ -f "$gears" ] && [ "$gears" != "$source" ] || gears=
> slc check input --target "$target" "$source" "$definition" "$runtime" ${original:+"$original"} ${gears:+"$gears"}

Results:
- `ok`: The command exited with status zero. Output shall include `fingerprint: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `fingerprint: <standard output>`.

### slc-link-9

When [[slc-link-8](#slc-link-8)] exits with status zero, Captain shall run:

> source='<source>'
> runtime='<runtime>'
> slc check fsm "$source" --runtime "$runtime"

Results:
- `ok`: The command exited with status zero. Output shall include `diagnostic: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `diagnostic: <standard output>`.

### slc-link-10

When [[slc-link-9](#slc-link-9)] exits with status zero, a failed product check [[slc-link-11](#slc-link-11)] permits correction after [[slc-link-12](#slc-link-12)] under [[slc-link-28](#slc-link-28)], or review [[slc-link-14](#slc-link-14)] permits correction after [[slc-link-15](#slc-link-15)] under [[slc-link-31](#slc-link-31)], subject to [[slc-link-32](#slc-link-32)], Captain shall prompt Coder:

> Follow the definition and its adjacent references. Link the Source FSM against the runtime with the given options in order. Import the exact TypeScript object by its relative path. Write only the target. On correction fix just the findings. Ask Boss about unresolved intent. Report completion or explain why you cannot proceed.
> Definition: <definition>
> Source: <source>
> Target: <target>
> Runtime: <runtime>
> Link options: <link-options>
> Findings: <findings>

Results:
- `written`: Coder reports completion.
- `refused`: Coder explains why work cannot proceed. Output shall include `reason: <verbatim final text>`.

### slc-link-11

When [[slc-link-10](#slc-link-10)] ends with `written`, Captain shall run:

> source='<source>'
> target='<target>'
> original='<original>'
> slc check link "$target" "$source" ${original:+--original "$original"}

Results:
- `ok`: The command exited with status zero. Output shall include `report: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `report: <standard output>`.

### slc-link-12

When [[slc-link-11](#slc-link-11)] finishes with either zero or nonzero status, Captain shall run:

> source='<source>'
> definition='<definition>'
> fingerprint='<fingerprint>'
> runtime='<runtime>'
> original='<original>'
> gears=$(printf %s "$source" | sed -E 's/\.fsm(\.(raw|opt[0-9]*))?\.ts$/.gears.md/')
> [ -f "$gears" ] && [ "$gears" != "$source" ] || gears=
> slc check input --same "$fingerprint" "$source" "$definition" "$runtime" ${original:+"$original"} ${gears:+"$gears"}

Results:
- `ok`: The command exited with status zero. Output shall include `comparison: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `comparison: <standard output>`.

### slc-link-13

Where the boolean startup option `review` is true, while [[slc-link-11](#slc-link-11)] is clean, when [[slc-link-12](#slc-link-12)] exits with status zero, Captain shall run:

> source='<source>'
> definition='<definition>'
> target='<target>'
> runtime='<runtime>'
> original='<original>'
> gears=$(printf %s "$source" | sed -E 's/\.fsm(\.(raw|opt[0-9]*))?\.ts$/.gears.md/')
> [ -f "$gears" ] && [ "$gears" != "$source" ] || gears=
> slc check input "$source" "$definition" "$runtime" ${original:+"$original"} ${gears:+"$gears"} "$target"

Results:
- `ok`: The command exited with status zero. Output shall include `snapshot: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `snapshot: <standard output>`.

### slc-link-14

When [[slc-link-13](#slc-link-13)] exits with status zero, Captain shall prompt Reviewer:

> Review the target against the Source and definition without editing anything. Ask Boss if needed. Report a clean verdict, concrete findings or why review is impossible.
> Definition: <definition>
> Source: <source>
> Target: <target>
> Runtime: <runtime>
> Link options: <link-options>

Results:
- `clean`: Reviewer reports a clean verdict.
- `changes`: Reviewer reports nonempty concrete findings. Output shall include `findings`.
- `refused`: Reviewer explains why review is impossible. Output shall include `reason: <verbatim final text>`.
- `invalid`: Reviewer gives an invalid verdict.

### slc-link-15

When [[slc-link-14](#slc-link-14)] returns any verdict or refusal, Captain shall run:

> source='<source>'
> definition='<definition>'
> target='<target>'
> snapshot='<snapshot>'
> runtime='<runtime>'
> original='<original>'
> gears=$(printf %s "$source" | sed -E 's/\.fsm(\.(raw|opt[0-9]*))?\.ts$/.gears.md/')
> [ -f "$gears" ] && [ "$gears" != "$source" ] || gears=
> slc check input --same "$snapshot" "$source" "$definition" "$runtime" ${original:+"$original"} ${gears:+"$gears"} "$target"

Results:
- `ok`: The command exited with status zero. Output shall include `reviewCheck: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `reviewCheck: <standard output>`.

### slc-link-16

The host shall parse the request [[slc-link-1](#slc-link-1)] and resolve paths without asking Captain or another agent, leaving only the scripts [[slc-link-5](#slc-link-5)] [[slc-link-6](#slc-link-6)] [[slc-link-7](#slc-link-7)] [[slc-link-8](#slc-link-8)] [[slc-link-9](#slc-link-9)] [[slc-link-11](#slc-link-11)] [[slc-link-12](#slc-link-12)] [[slc-link-13](#slc-link-13)] [[slc-link-15](#slc-link-15)] and player prompts [[slc-link-10](#slc-link-10)] [[slc-link-14](#slc-link-14)] as actions.

### slc-link-17

The host shall read the request [[slc-link-1](#slc-link-1)] one line at a time, removing one outer quote layer if all nonblank lines are quoted.

### slc-link-18

The host shall take the literal remainder after the first `Source: ` and `Target: ` at line start in [[slc-link-17](#slc-link-17)] as `<source>` and `<target>` respectively.

### slc-link-19

The host shall take optional `Runtime: ` in [[slc-link-17](#slc-link-17)] the same way as the paths in [[slc-link-18](#slc-link-18)].

### slc-link-20

The host shall keep the first optional `Original: ` path for checks only and take every nonempty `Link option: ` in [[slc-link-17](#slc-link-17)] in order, one name=value per line, as `<link-options>` for [[slc-link-10](#slc-link-10)] and [[slc-link-14](#slc-link-14)].

### slc-link-21

The host shall keep absent `<original>` from [[slc-link-20](#slc-link-20)] and absent GEARS [[slc-link-24](#slc-link-24)] as empty strings for [[slc-link-8](#slc-link-8)] [[slc-link-11](#slc-link-11)] [[slc-link-12](#slc-link-12)] [[slc-link-13](#slc-link-13)] [[slc-link-15](#slc-link-15)].

### slc-link-22

The host shall resolve all supplied paths [[slc-link-18](#slc-link-18)] [[slc-link-19](#slc-link-19)] [[slc-link-20](#slc-link-20)] from `<directory>` kept by [[slc-link-5](#slc-link-5)].

### slc-link-23

While the runtime [[slc-link-19](#slc-link-19)] is absent or empty, `slc-link` shall use `<default-runtime>` from [[slc-link-7](#slc-link-7)] as `<runtime>` for [[slc-link-8](#slc-link-8)] [[slc-link-9](#slc-link-9)] [[slc-link-10](#slc-link-10)] [[slc-link-12](#slc-link-12)] [[slc-link-13](#slc-link-13)] [[slc-link-14](#slc-link-14)] [[slc-link-15](#slc-link-15)].

### slc-link-24

`slc-link` shall use for the input checks [[slc-link-8](#slc-link-8)] [[slc-link-12](#slc-link-12)] [[slc-link-13](#slc-link-13)] [[slc-link-15](#slc-link-15)] the matching sibling GEARS when present, replacing `.fsm.ts`, `.fsm.raw.ts` or `.fsm.optN.ts` in the Source path [[slc-link-22](#slc-link-22)] with `.gears.md`, N optional.

### slc-link-25

While on the first round, `slc-link` shall give Coder [[slc-link-10](#slc-link-10)] empty `<findings>`.

### slc-link-26

When Boss answers a question from Coder [[slc-link-10](#slc-link-10)] or Reviewer [[slc-link-14](#slc-link-14)], `slc-link` shall resume the questioning worker with Boss's answer.

### slc-link-27

When a script other than the product check [[slc-link-11](#slc-link-11)] exits with nonzero status, `slc-link` shall refuse with that script's kept diagnostic as the reason [[slc-link-3](#slc-link-3)]:

- `directory` [[slc-link-5](#slc-link-5)], `definition` [[slc-link-6](#slc-link-6)], `defaultRuntime` [[slc-link-7](#slc-link-7)], `fingerprint` [[slc-link-8](#slc-link-8)] or `diagnostic` [[slc-link-9](#slc-link-9)].
- `comparison` [[slc-link-12](#slc-link-12)], `snapshot` [[slc-link-13](#slc-link-13)] or `reviewCheck` [[slc-link-15](#slc-link-15)].

### slc-link-28

While the product check [[slc-link-11](#slc-link-11)] has failed, when [[slc-link-12](#slc-link-12)] confirms the inputs, `slc-link` shall send the `report` from [[slc-link-11](#slc-link-11)] as `<findings>` to [[slc-link-10](#slc-link-10)] under [[slc-link-32](#slc-link-32)] only for a JSON object with a nonempty `findings` array, otherwise refusing with the kept `report` as the reason [[slc-link-3](#slc-link-3)].

### slc-link-29

Where the boolean startup option `review` is false (the default), while [[slc-link-11](#slc-link-11)] is clean, when [[slc-link-12](#slc-link-12)] confirms the inputs, `slc-link` shall accept [[slc-link-4](#slc-link-4)].

### slc-link-30

While [[slc-link-14](#slc-link-14)] has returned `clean`, when [[slc-link-15](#slc-link-15)] confirms nothing changed, `slc-link` shall accept [[slc-link-4](#slc-link-4)].

### slc-link-31

While [[slc-link-14](#slc-link-14)] has returned `changes`, when [[slc-link-15](#slc-link-15)] confirms nothing changed, `slc-link` shall send Reviewer's nonempty `findings` from [[slc-link-14](#slc-link-14)] to [[slc-link-10](#slc-link-10)] for correction under [[slc-link-32](#slc-link-32)].

### slc-link-32

`slc-link` shall give the same Coder [[slc-link-10](#slc-link-10)] at most two corrections in total across [[slc-link-28](#slc-link-28)] and [[slc-link-31](#slc-link-31)], refusing unresolved findings after round three [[slc-link-3](#slc-link-3)].

### slc-link-33

When Coder [[slc-link-10](#slc-link-10)] reports a correction written under [[slc-link-32](#slc-link-32)], `slc-link` shall repeat all product checks [[slc-link-11](#slc-link-11)] [[slc-link-12](#slc-link-12)] and any review [[slc-link-13](#slc-link-13)] [[slc-link-14](#slc-link-14)] [[slc-link-15](#slc-link-15)].

### slc-link-34

When the product check [[slc-link-11](#slc-link-11)] is clean, `slc-link` shall ignore coverage information.

## Verification

### slc-link-35

When a caller submits a request [[slc-link-1](#slc-link-1)], the run shall show the following path handling without a parsing or resolution prompt [[slc-link-16](#slc-link-16)]:

- Missing or empty required path — refusal [[slc-link-2](#slc-link-2)] with the concrete cause [[slc-link-3](#slc-link-3)].
- Valid plain or uniformly quoted request — session directory [[slc-link-5](#slc-link-5)], definition [[slc-link-6](#slc-link-6)] and installed default [[slc-link-7](#slc-link-7)] in order, then protection [[slc-link-8](#slc-link-8)] and validation [[slc-link-9](#slc-link-9)] using linewise extraction [[slc-link-17](#slc-link-17)], first literal paths [[slc-link-18](#slc-link-18)], session-relative resolution [[slc-link-22](#slc-link-22)] and the supplied runtime [[slc-link-19](#slc-link-19)] or default for absent or empty runtime [[slc-link-23](#slc-link-23)]. The checks use the sibling when present [[slc-link-24](#slc-link-24)] and empty strings for absent inputs [[slc-link-21](#slc-link-21)]. Coder receives [[slc-link-10](#slc-link-10)] with ordered options [[slc-link-20](#slc-link-20)] and empty initial findings [[slc-link-25](#slc-link-25)]. A written product passes [[slc-link-11](#slc-link-11)] and [[slc-link-12](#slc-link-12)] and, with review omitted, returns the absolute target [[slc-link-29](#slc-link-29)] [[slc-link-4](#slc-link-4)].

### slc-link-36

While Coder has reported `written` [[slc-link-10](#slc-link-10)], when the product check [[slc-link-11](#slc-link-11)] finishes, the run shall confirm the inputs [[slc-link-12](#slc-link-12)] before showing the corresponding outcome:

- Clean with review disabled — acceptance [[slc-link-29](#slc-link-29)] and compiled return [[slc-link-4](#slc-link-4)] regardless of coverage [[slc-link-34](#slc-link-34)].
- Failed with no nonempty JSON findings array and unchanged inputs — refusal with the report [[slc-link-28](#slc-link-28)] [[slc-link-3](#slc-link-3)].
- Failed with a nonempty JSON findings array and unchanged inputs on round one — Coder receives [[slc-link-10](#slc-link-10)] with the report [[slc-link-28](#slc-link-28)], followed on completion by [[slc-link-11](#slc-link-11)] and [[slc-link-12](#slc-link-12)] again [[slc-link-33](#slc-link-33)] and a compiled return for a clean result with review disabled [[slc-link-29](#slc-link-29)] [[slc-link-4](#slc-link-4)].

### slc-link-37

Where `review` is true, while the product check [[slc-link-11](#slc-link-11)] is clean, when the input comparison [[slc-link-12](#slc-link-12)] succeeds, the run shall take the snapshot [[slc-link-13](#slc-link-13)], prompt Reviewer [[slc-link-14](#slc-link-14)] with the ordered options [[slc-link-20](#slc-link-20)], check for changes [[slc-link-15](#slc-link-15)] and show the corresponding result for an unchanged snapshot:

- Clean — acceptance [[slc-link-30](#slc-link-30)] and compiled return [[slc-link-4](#slc-link-4)].
- Refusal or invalid verdict — refused return with the concrete cause [[slc-link-3](#slc-link-3)].
- Changes on rounds one and two — the same Coder receives [[slc-link-10](#slc-link-10)] with Reviewer's findings [[slc-link-31](#slc-link-31)] each time, followed for each cleanly checked rewrite by [[slc-link-11](#slc-link-11)] [[slc-link-12](#slc-link-12)] [[slc-link-13](#slc-link-13)] [[slc-link-14](#slc-link-14)] [[slc-link-15](#slc-link-15)] in order [[slc-link-33](#slc-link-33)]. Unresolved findings on round three from review [[slc-link-31](#slc-link-31)] or a failed product check [[slc-link-28](#slc-link-28)] end in refusal [[slc-link-32](#slc-link-32)] [[slc-link-3](#slc-link-3)].

### slc-link-38

While a worker has asked Boss about unresolved intent during [[slc-link-10](#slc-link-10)] or for needed information during [[slc-link-14](#slc-link-14)], when Boss answers, the run shall resume that worker with the answer [[slc-link-26](#slc-link-26)] and return the worker's reason in a refused result [[slc-link-3](#slc-link-3)] if the worker refuses, including the post-review check [[slc-link-15](#slc-link-15)] for Reviewer.

### slc-link-39

When a script fails, the run shall return a refusal [[slc-link-3](#slc-link-3)] with the corresponding kept diagnostic [[slc-link-27](#slc-link-27)] in these cases:

- Directory [[slc-link-5](#slc-link-5)], definition [[slc-link-6](#slc-link-6)], default runtime [[slc-link-7](#slc-link-7)], input protection [[slc-link-8](#slc-link-8)] or input validation [[slc-link-9](#slc-link-9)] fails.
- Input comparison [[slc-link-12](#slc-link-12)] fails after either outcome of [[slc-link-11](#slc-link-11)].
- A failed script with no diagnostic yields the failed step and its exit status.
- Snapshot [[slc-link-13](#slc-link-13)] fails or the comparison [[slc-link-15](#slc-link-15)] after Reviewer [[slc-link-14](#slc-link-14)] fails.
