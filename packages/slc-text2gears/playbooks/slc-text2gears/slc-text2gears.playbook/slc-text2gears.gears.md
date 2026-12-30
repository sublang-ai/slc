# slc-text2gears: Translate a Source to GEARS

## Intent

This workflow translates a Source into a GEARS target and checks the result, with optional review. It ends with acceptance or refusal.

Roles:

- Coder
- Reviewer

## External Behavior

### slc-text2gears-1

The caller shall supply a request with nonempty paths on lines beginning with `Source: ` and `Target: `.

### slc-text2gears-2

When either path in [[slc-text2gears-1](#slc-text2gears-1)] is missing or empty under [[slc-text2gears-20](#slc-text2gears-20)] and [[slc-text2gears-21](#slc-text2gears-21)], `slc-text2gears` shall return `{status: 'refused', phase: 'slc-text2gears', reason}` with the concrete path error as `reason`.

### slc-text2gears-3

When a script fails outside the correction case of [[slc-text2gears-24](#slc-text2gears-24)] and the round limit case of [[slc-text2gears-6](#slc-text2gears-6)], `slc-text2gears` shall return `{status: 'refused', phase: 'slc-text2gears', reason}` with the failed script's kept diagnostic as `reason`:

- [[slc-text2gears-9](#slc-text2gears-9)] supplies `directory`.
- [[slc-text2gears-10](#slc-text2gears-10)] supplies `definition`.
- [[slc-text2gears-11](#slc-text2gears-11)] supplies `fingerprint`.
- [[slc-text2gears-12](#slc-text2gears-12)] supplies `diagnostic`.
- [[slc-text2gears-14](#slc-text2gears-14)] supplies `report`.
- [[slc-text2gears-15](#slc-text2gears-15)] supplies `comparison`.
- [[slc-text2gears-16](#slc-text2gears-16)] supplies `snapshot`.
- [[slc-text2gears-18](#slc-text2gears-18)] supplies `reviewCheck`.

If the diagnostic is blank, give the failed step and its exit status instead.

### slc-text2gears-4

When Coder [[slc-text2gears-13](#slc-text2gears-13)] or Reviewer [[slc-text2gears-17](#slc-text2gears-17)] returns `refused`, `slc-text2gears` shall return `{status: 'refused', phase: 'slc-text2gears', reason}` with the worker's `reason` as the concrete cause.

### slc-text2gears-5

When a verdict from [[slc-text2gears-13](#slc-text2gears-13)] or [[slc-text2gears-17](#slc-text2gears-17)] is invalid under [[slc-text2gears-31](#slc-text2gears-31)], `slc-text2gears` shall return `{status: 'refused', phase: 'slc-text2gears', reason}` with the concrete verdict error as `reason`.

### slc-text2gears-6

When findings from [[slc-text2gears-14](#slc-text2gears-14)] or [[slc-text2gears-17](#slc-text2gears-17)] remain unresolved after round three [[slc-text2gears-29](#slc-text2gears-29)], `slc-text2gears` shall return `{status: 'refused', phase: 'slc-text2gears', reason}` with the concrete cause from `report` or `findings` as `reason`.

### slc-text2gears-7

When the product is accepted under [[slc-text2gears-26](#slc-text2gears-26)] or [[slc-text2gears-27](#slc-text2gears-27)], `slc-text2gears` shall return `{status: 'compiled', target}` with the absolute `target` path from [[slc-text2gears-22](#slc-text2gears-22)].

### slc-text2gears-8

When Boss answers a question from Coder [[slc-text2gears-13](#slc-text2gears-13)] or Reviewer [[slc-text2gears-17](#slc-text2gears-17)], `slc-text2gears` shall resume the questioning worker with Boss's answer.

## Internal Behavior

### slc-text2gears-9

When the workflow starts, Captain shall run:

> node -e 'process.stdout.write(process.cwd())'

Results:
- `ok`: The command exited with zero status. Output shall include `directory: <standard output>`.
- `failed`: The command exited with nonzero status. Output shall include `directory: <standard output>`.

### slc-text2gears-10

When [[slc-text2gears-9](#slc-text2gears-9)] exits with status zero, Captain shall run:

> slc check definition text2gears

Results:
- `ok`: The command exited with zero status. Output shall include `definition: <standard output>`.
- `failed`: The command exited with nonzero status. Output shall include `definition: <standard output>`.

### slc-text2gears-11

When [[slc-text2gears-10](#slc-text2gears-10)] exits with status zero and the paths are resolved under [[slc-text2gears-22](#slc-text2gears-22)], Captain shall run:

> source='<source>'
> target='<target>'
> definition='<definition>'
> slc check input --target "$target" "$source" "$definition"

Results:
- `ok`: The command exited with zero status. Output shall include `fingerprint: <standard output>`.
- `failed`: The command exited with nonzero status. Output shall include `fingerprint: <standard output>`.

### slc-text2gears-12

When [[slc-text2gears-11](#slc-text2gears-11)] exits with status zero, Captain shall run:

> source='<source>'
> slc check source "$source"

Results:
- `ok`: The command exited with zero status. Output shall include `diagnostic: <standard output>`.
- `failed`: The command exited with nonzero status. Output shall include `diagnostic: <standard output>`.

### slc-text2gears-13

While within the round limit [[slc-text2gears-29](#slc-text2gears-29)], when [[slc-text2gears-12](#slc-text2gears-12)] succeeds, [[slc-text2gears-15](#slc-text2gears-15)] confirms the inputs after a failed [[slc-text2gears-14](#slc-text2gears-14)] with a nonempty JSON findings array [[slc-text2gears-24](#slc-text2gears-24)], or [[slc-text2gears-18](#slc-text2gears-18)] confirms no change after [[slc-text2gears-17](#slc-text2gears-17)] reports changes with nonempty findings [[slc-text2gears-28](#slc-text2gears-28)], Captain shall prompt Coder:

> Follow the definition and its adjacent references. Translate the Source to GEARS. Write only the target. On correction fix just the findings. Ask Boss about unresolved intent. Report completion or explain why you cannot proceed.
> Definition: <definition>
> Source: <source>
> Target: <target>
> Findings: <findings>

Results:
- `written`: Coder reports completion of the target.
- `refused`: Coder explains why translation cannot proceed. Output shall include `reason: <verbatim final text>`.

### slc-text2gears-14

When [[slc-text2gears-13](#slc-text2gears-13)] ends with `written`, Captain shall run:

> source='<source>'
> target='<target>'
> slc check gears "$target" "$source"

Results:
- `ok`: The command exited with zero status. Output shall include `report: <standard output>`.
- `failed`: The command exited with nonzero status. Output shall include `report: <standard output>`.

### slc-text2gears-15

When [[slc-text2gears-14](#slc-text2gears-14)] exits with either zero or nonzero status, Captain shall run:

> source='<source>'
> definition='<definition>'
> fingerprint='<fingerprint>'
> slc check input --same "$fingerprint" "$source" "$definition"

Results:
- `ok`: The command exited with zero status. Output shall include `comparison: <standard output>`.
- `failed`: The command exited with nonzero status. Output shall include `comparison: <standard output>`.

### slc-text2gears-16

Where the startup option `review` is true [[slc-text2gears-32](#slc-text2gears-32)], while [[slc-text2gears-14](#slc-text2gears-14)] has passed, when [[slc-text2gears-15](#slc-text2gears-15)] confirms the inputs, Captain shall run:

> source='<source>'
> definition='<definition>'
> target='<target>'
> slc check input "$source" "$definition" "$target"

Results:
- `ok`: The command exited with zero status. Output shall include `snapshot: <standard output>`.
- `failed`: The command exited with nonzero status. Output shall include `snapshot: <standard output>`.

### slc-text2gears-17

When [[slc-text2gears-16](#slc-text2gears-16)] exits with status zero, Captain shall prompt Reviewer:

> Review the target against the Source and definition without editing anything. Ask Boss if needed. Report a clean verdict, concrete findings or why review is impossible.
> Definition: <definition>
> Source: <source>
> Target: <target>

Results:
- `clean`: Reviewer reports a clean verdict.
- `changes`: Reviewer reports nonempty concrete findings [[slc-text2gears-31](#slc-text2gears-31)]. Output shall include `findings: <nonempty reviewer findings>`.
- `refused`: Reviewer explains why review is impossible. Output shall include `reason: <verbatim final text>`.

### slc-text2gears-18

When review [[slc-text2gears-17](#slc-text2gears-17)] ends, Captain shall run:

> source='<source>'
> definition='<definition>'
> target='<target>'
> snapshot='<snapshot>'
> slc check input --same "$snapshot" "$source" "$definition" "$target"

Results:
- `ok`: The command exited with zero status. Output shall include `reviewCheck: <standard output>`.
- `failed`: The command exited with nonzero status. Output shall include `reviewCheck: <standard output>`.

### slc-text2gears-19

`slc-text2gears` shall parse the request [[slc-text2gears-1](#slc-text2gears-1)] and resolve paths [[slc-text2gears-22](#slc-text2gears-22)] without asking Captain or another agent.

### slc-text2gears-20

While all nonblank lines of the request [[slc-text2gears-1](#slc-text2gears-1)] are quoted, `slc-text2gears` shall remove one outer quote layer before extracting the paths [[slc-text2gears-21](#slc-text2gears-21)].

### slc-text2gears-21

`slc-text2gears` shall read the request [[slc-text2gears-1](#slc-text2gears-1)] one line at a time, taking the literal remainder after the first `Source: ` and the first `Target: ` at line start after any unquoting [[slc-text2gears-20](#slc-text2gears-20)].

### slc-text2gears-22

When both paths from [[slc-text2gears-21](#slc-text2gears-21)] are present and nonempty, `slc-text2gears` shall resolve `<source>` and `<target>` from the session directory `<directory>` kept by [[slc-text2gears-9](#slc-text2gears-9)].

### slc-text2gears-23

While on the first round, `slc-text2gears` shall supply empty `<findings>` to [[slc-text2gears-13](#slc-text2gears-13)].

### slc-text2gears-24

While the inputs are confirmed by [[slc-text2gears-15](#slc-text2gears-15)] and a correction remains under [[slc-text2gears-29](#slc-text2gears-29)], when the product check [[slc-text2gears-14](#slc-text2gears-14)] fails, `slc-text2gears` shall send `report` as `<findings>` to [[slc-text2gears-13](#slc-text2gears-13)] only if it contains a nonempty JSON findings array.

### slc-text2gears-25

When [[slc-text2gears-14](#slc-text2gears-14)] passes, `slc-text2gears` shall ignore coverage information.

### slc-text2gears-26

Where `review` is false [[slc-text2gears-32](#slc-text2gears-32)], while the product check [[slc-text2gears-14](#slc-text2gears-14)] is clean, when [[slc-text2gears-15](#slc-text2gears-15)] confirms the inputs, `slc-text2gears` shall accept the product.

### slc-text2gears-27

While Reviewer [[slc-text2gears-17](#slc-text2gears-17)] has returned `clean`, when [[slc-text2gears-18](#slc-text2gears-18)] confirms nothing changed, `slc-text2gears` shall accept the product.

### slc-text2gears-28

While [[slc-text2gears-17](#slc-text2gears-17)] has returned `changes` with nonempty findings [[slc-text2gears-31](#slc-text2gears-31)] and a correction remains under [[slc-text2gears-29](#slc-text2gears-29)], when [[slc-text2gears-18](#slc-text2gears-18)] confirms nothing changed, `slc-text2gears` shall send Reviewer's `findings` as `<findings>` to [[slc-text2gears-13](#slc-text2gears-13)].

### slc-text2gears-29

`slc-text2gears` shall give the same Coder [[slc-text2gears-13](#slc-text2gears-13)] at most two corrections in total across [[slc-text2gears-24](#slc-text2gears-24)] and [[slc-text2gears-28](#slc-text2gears-28)].

### slc-text2gears-30

When Coder [[slc-text2gears-13](#slc-text2gears-13)] reports a written correction, `slc-text2gears` shall repeat all product checks [[slc-text2gears-14](#slc-text2gears-14)] and [[slc-text2gears-15](#slc-text2gears-15)] and any applicable review [[slc-text2gears-16](#slc-text2gears-16)], [[slc-text2gears-17](#slc-text2gears-17)] and [[slc-text2gears-18](#slc-text2gears-18)].

### slc-text2gears-31

`slc-text2gears` shall recognize only the verdicts declared by [[slc-text2gears-13](#slc-text2gears-13)] and [[slc-text2gears-17](#slc-text2gears-17)] for the respective workers, requiring nonempty concrete findings for Reviewer's `changes`.

### slc-text2gears-32

`slc-text2gears` shall use the boolean startup option `review` for [[slc-text2gears-16](#slc-text2gears-16)] and [[slc-text2gears-26](#slc-text2gears-26)], defaulting to false.

## Verification

### slc-text2gears-33

Where `review` is omitted or false [[slc-text2gears-32](#slc-text2gears-32)], while the request [[slc-text2gears-1](#slc-text2gears-1)] has two valid paths, when the run starts, the run shall show the following successful flow:

- With either plain lines or all nonblank lines quoted [[slc-text2gears-20](#slc-text2gears-20)], the directory command [[slc-text2gears-9](#slc-text2gears-9)] and rule lookup [[slc-text2gears-10](#slc-text2gears-10)] lead to input protection [[slc-text2gears-11](#slc-text2gears-11)] using the first literal path remainders [[slc-text2gears-21](#slc-text2gears-21)] resolved from the session directory [[slc-text2gears-22](#slc-text2gears-22)] without agent intervention [[slc-text2gears-19](#slc-text2gears-19)].
- The source check [[slc-text2gears-12](#slc-text2gears-12)] precedes the Coder prompt [[slc-text2gears-13](#slc-text2gears-13)] with empty findings [[slc-text2gears-23](#slc-text2gears-23)].
- A written product passes [[slc-text2gears-14](#slc-text2gears-14)] and [[slc-text2gears-15](#slc-text2gears-15)], and acceptance [[slc-text2gears-26](#slc-text2gears-26)] yields the absolute target [[slc-text2gears-7](#slc-text2gears-7)] regardless of coverage information [[slc-text2gears-25](#slc-text2gears-25)].

### slc-text2gears-34

Where `review` is true [[slc-text2gears-32](#slc-text2gears-32)], while the first Coder prompt [[slc-text2gears-13](#slc-text2gears-13)] has been delivered, when Coder reports completion, the run shall show this correction and acceptance flow:

- A failed product check [[slc-text2gears-14](#slc-text2gears-14)] with a nonempty JSON findings array followed by successful input confirmation [[slc-text2gears-15](#slc-text2gears-15)] sends the report [[slc-text2gears-24](#slc-text2gears-24)] to the same Coder [[slc-text2gears-13](#slc-text2gears-13)].
- Successful repeated checks [[slc-text2gears-30](#slc-text2gears-30)] lead to the snapshot [[slc-text2gears-16](#slc-text2gears-16)], the Reviewer prompt [[slc-text2gears-17](#slc-text2gears-17)] and the comparison [[slc-text2gears-18](#slc-text2gears-18)].
- A valid verdict with changes [[slc-text2gears-31](#slc-text2gears-31)] and an unchanged comparison send the nonempty findings [[slc-text2gears-28](#slc-text2gears-28)] to the same Coder [[slc-text2gears-13](#slc-text2gears-13)] for the second correction [[slc-text2gears-29](#slc-text2gears-29)].
- Repeated checks [[slc-text2gears-14](#slc-text2gears-14)] and [[slc-text2gears-15](#slc-text2gears-15)] and review [[slc-text2gears-16](#slc-text2gears-16)], [[slc-text2gears-17](#slc-text2gears-17)] and [[slc-text2gears-18](#slc-text2gears-18)] ending clean and unchanged yield acceptance [[slc-text2gears-27](#slc-text2gears-27)] and the compiled return [[slc-text2gears-7](#slc-text2gears-7)].

### slc-text2gears-35

While a worker has asked Boss a question, when Boss answers, the run shall show continuation [[slc-text2gears-8](#slc-text2gears-8)] in each case:

- Unresolved intent during [[slc-text2gears-13](#slc-text2gears-13)] resumes Coder with the answer, followed on completion by [[slc-text2gears-14](#slc-text2gears-14)] and [[slc-text2gears-15](#slc-text2gears-15)] and, with clean checks and review disabled [[slc-text2gears-26](#slc-text2gears-26)], the compiled return [[slc-text2gears-7](#slc-text2gears-7)].
- A question during [[slc-text2gears-17](#slc-text2gears-17)] resumes Reviewer with the answer, followed on a clean verdict by [[slc-text2gears-18](#slc-text2gears-18)] and, with no changes [[slc-text2gears-27](#slc-text2gears-27)], the compiled return [[slc-text2gears-7](#slc-text2gears-7)].

### slc-text2gears-36

While processing a request [[slc-text2gears-1](#slc-text2gears-1)], when a failure occurs, the run shall show the applicable refusal:

- Either missing or empty path after [[slc-text2gears-20](#slc-text2gears-20)] and [[slc-text2gears-21](#slc-text2gears-21)] yields the path error [[slc-text2gears-2](#slc-text2gears-2)].
- Failure of [[slc-text2gears-9](#slc-text2gears-9)], [[slc-text2gears-10](#slc-text2gears-10)], [[slc-text2gears-11](#slc-text2gears-11)] or [[slc-text2gears-12](#slc-text2gears-12)] yields the corresponding kept diagnostic [[slc-text2gears-3](#slc-text2gears-3)].
- A failed [[slc-text2gears-14](#slc-text2gears-14)] without a nonempty JSON findings array followed by successful [[slc-text2gears-15](#slc-text2gears-15)] yields the report [[slc-text2gears-3](#slc-text2gears-3)].
- A failed script with no diagnostic yields the failed step and its exit status [[slc-text2gears-3](#slc-text2gears-3)].
- Failure of [[slc-text2gears-15](#slc-text2gears-15)] after either product outcome, of [[slc-text2gears-16](#slc-text2gears-16)] before review or of [[slc-text2gears-18](#slc-text2gears-18)] after review yields that comparison or snapshot diagnostic [[slc-text2gears-3](#slc-text2gears-3)].
- A refusal by Coder [[slc-text2gears-13](#slc-text2gears-13)] or Reviewer [[slc-text2gears-17](#slc-text2gears-17)] yields the worker's reason [[slc-text2gears-4](#slc-text2gears-4)].
- An invalid verdict [[slc-text2gears-31](#slc-text2gears-31)], including changes without findings from [[slc-text2gears-17](#slc-text2gears-17)], yields the verdict error [[slc-text2gears-5](#slc-text2gears-5)].
- Unresolved product findings [[slc-text2gears-24](#slc-text2gears-24)] or review findings [[slc-text2gears-28](#slc-text2gears-28)] on round three yield the concrete refusal [[slc-text2gears-6](#slc-text2gears-6)] without a third correction [[slc-text2gears-29](#slc-text2gears-29)].
