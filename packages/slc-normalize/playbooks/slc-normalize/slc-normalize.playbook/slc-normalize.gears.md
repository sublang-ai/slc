# slc-normalize: Normalize a raw description

## Intent

This workflow rewrites a raw description as entry text and ends with acceptance of the target or refusal with a concrete cause.

Roles:

- Coder
- Reviewer

## External Behavior

### slc-normalize-1

The caller shall supply the required `Source: ` and `Target: ` paths in the request.

### slc-normalize-2

When a required path [[slc-normalize-1](#slc-normalize-1)] is missing or empty after extraction [[slc-normalize-21](#slc-normalize-21)], `slc-normalize` shall return `{status: 'refused', phase: 'slc-normalize', reason}` with the concrete cause as `reason`.

### slc-normalize-3

When a script fails in [[slc-normalize-9](#slc-normalize-9)] (`directory`), [[slc-normalize-10](#slc-normalize-10)] (`definition`), [[slc-normalize-11](#slc-normalize-11)] (`entry`), [[slc-normalize-12](#slc-normalize-12)] (`fingerprint`), [[slc-normalize-13](#slc-normalize-13)] (`diagnostic`), [[slc-normalize-15](#slc-normalize-15)] (`report` without a nonempty JSON findings array), [[slc-normalize-16](#slc-normalize-16)] (`comparison`), [[slc-normalize-17](#slc-normalize-17)] (`snapshot`) or [[slc-normalize-19](#slc-normalize-19)] (`reviewCheck`), `slc-normalize` shall return `{status: 'refused', phase: 'slc-normalize', reason}` with that script’s kept diagnostic as `reason` after any required input confirmation [[slc-normalize-16](#slc-normalize-16)].
If the diagnostic is blank, give the failed step and its exit status instead.

### slc-normalize-4

When either Coder [[slc-normalize-14](#slc-normalize-14)] returns `refused` or Reviewer [[slc-normalize-18](#slc-normalize-18)] returns `refused` followed by a successful review check [[slc-normalize-19](#slc-normalize-19)], `slc-normalize` shall return `{status: 'refused', phase: 'slc-normalize', reason}` with the worker’s `reason`.

### slc-normalize-5

When [[slc-normalize-19](#slc-normalize-19)] succeeds after an invalid verdict from [[slc-normalize-18](#slc-normalize-18)], `slc-normalize` shall return `{status: 'refused', phase: 'slc-normalize', reason}` with the concrete cause as `reason`.

### slc-normalize-6

When findings from [[slc-normalize-15](#slc-normalize-15)] confirmed by [[slc-normalize-16](#slc-normalize-16)] or from [[slc-normalize-18](#slc-normalize-18)] confirmed by [[slc-normalize-19](#slc-normalize-19)] remain unresolved after round three [[slc-normalize-27](#slc-normalize-27)], `slc-normalize` shall return `{status: 'refused', phase: 'slc-normalize', reason}` with the concrete cause as `reason`.

### slc-normalize-7

When the target is accepted after input confirmation [[slc-normalize-16](#slc-normalize-16)] under [[slc-normalize-25](#slc-normalize-25)] or after review confirmation [[slc-normalize-19](#slc-normalize-19)] under [[slc-normalize-26](#slc-normalize-26)], `slc-normalize` shall return `{status: 'compiled', target}` with the absolute `target` path [[slc-normalize-22](#slc-normalize-22)].

### slc-normalize-8

When Boss answers a question from Coder [[slc-normalize-14](#slc-normalize-14)] or Reviewer [[slc-normalize-18](#slc-normalize-18)], `slc-normalize` shall resume the questioning worker with Boss’s answer.

## Internal Behavior

### slc-normalize-9

When the run starts with the required paths [[slc-normalize-1](#slc-normalize-1)] extracted by [[slc-normalize-21](#slc-normalize-21)], Captain shall run:

> node -e 'process.stdout.write(process.cwd())'

Results:
- `ok`: The command exited with status zero. Output shall include `directory: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `directory: <standard output>`.

### slc-normalize-10

When [[slc-normalize-9](#slc-normalize-9)] succeeds, Captain shall run:

> slc check definition normalize

Results:
- `ok`: The command exited with status zero. Output shall include `definition: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `definition: <standard output>`.

### slc-normalize-11

When [[slc-normalize-10](#slc-normalize-10)] succeeds, Captain shall run:

> slc check definition text2gears

Results:
- `ok`: The command exited with status zero. Output shall include `entry: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `entry: <standard output>`.

### slc-normalize-12

When [[slc-normalize-11](#slc-normalize-11)] succeeds with the entry rules for protecting the paths [[slc-normalize-22](#slc-normalize-22)] and the definition [[slc-normalize-10](#slc-normalize-10)], Captain shall run:

> source='<source>'
> target='<target>'
> definition='<definition>'
> entry='<entry>'
> slc check input --target "$target" "$source" "$definition" "$entry"

Results:
- `ok`: The command exited with status zero. Output shall include `fingerprint: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `fingerprint: <standard output>`.

### slc-normalize-13

When [[slc-normalize-12](#slc-normalize-12)] succeeds for the source [[slc-normalize-22](#slc-normalize-22)], Captain shall run:

> source='<source>'
> slc check source "$source"

Results:
- `ok`: The command exited with status zero. Output shall include `diagnostic: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `diagnostic: <standard output>`.

### slc-normalize-14

While using the resolved paths [[slc-normalize-22](#slc-normalize-22)] and rules [[slc-normalize-10](#slc-normalize-10)] [[slc-normalize-11](#slc-normalize-11)] within the correction limit [[slc-normalize-27](#slc-normalize-27)], when [[slc-normalize-13](#slc-normalize-13)] succeeds with initial findings [[slc-normalize-23](#slc-normalize-23)], [[slc-normalize-16](#slc-normalize-16)] succeeds after a correctable failure of [[slc-normalize-15](#slc-normalize-15)] under [[slc-normalize-24](#slc-normalize-24)], or [[slc-normalize-19](#slc-normalize-19)] succeeds after `changes` from [[slc-normalize-18](#slc-normalize-18)] under [[slc-normalize-28](#slc-normalize-28)], Captain shall prompt Coder:

> Follow the definition and its adjacent references. Rewrite the raw Source as entry text using the entry definition as a read-only reference. Write only the target. On correction fix just the findings. Ask Boss about unresolved intent. Report completion or explain why you cannot proceed.
> Definition: <definition>
> Source: <source>
> Target: <target>
> Entry definition: <entry>
> Findings: <findings>

Results:
- `written`: Coder reports completion.
- `refused`: Coder explains why work cannot proceed. Output shall include `reason`.

### slc-normalize-15

When Coder [[slc-normalize-14](#slc-normalize-14)] returns `written`, Captain shall run:

> source='<source>'
> target='<target>'
> slc check normalized "$source" "$target"

Results:
- `ok`: The command exited with status zero. Output shall include `report: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `report: <standard output>`.

### slc-normalize-16

When [[slc-normalize-15](#slc-normalize-15)] succeeds or fails following input protection [[slc-normalize-12](#slc-normalize-12)], Captain shall run:

> source='<source>'
> definition='<definition>'
> fingerprint='<fingerprint>'
> entry='<entry>'
> slc check input --same "$fingerprint" "$source" "$definition" "$entry"

Results:
- `ok`: The command exited with status zero. Output shall include `comparison: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `comparison: <standard output>`.

### slc-normalize-17

Where the boolean startup option `review` is true [[slc-normalize-29](#slc-normalize-29)], when [[slc-normalize-16](#slc-normalize-16)] succeeds after a clean product check [[slc-normalize-15](#slc-normalize-15)], Captain shall run:

> source='<source>'
> definition='<definition>'
> target='<target>'
> entry='<entry>'
> slc check input "$source" "$definition" "$entry" "$target"

Results:
- `ok`: The command exited with status zero. Output shall include `snapshot: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `snapshot: <standard output>`.

### slc-normalize-18

While using the resolved paths [[slc-normalize-22](#slc-normalize-22)] and rules [[slc-normalize-10](#slc-normalize-10)] [[slc-normalize-11](#slc-normalize-11)], when [[slc-normalize-17](#slc-normalize-17)] succeeds, Captain shall prompt Reviewer:

> Review the target against the Source and definition without editing anything. Ask Boss if needed. Report a clean verdict, concrete findings or why review is impossible.
> Definition: <definition>
> Source: <source>
> Target: <target>
> Entry definition: <entry>

Results:
- `clean`: Reviewer reports a clean verdict.
- `changes`: Reviewer reports nonempty concrete findings. Output shall include `findings`.
- `refused`: Reviewer explains why review is impossible. Output shall include `reason`.
- `invalid`: Reviewer gives an invalid verdict.

### slc-normalize-19

When Reviewer [[slc-normalize-18](#slc-normalize-18)] returns any verdict or refusal following the snapshot [[slc-normalize-17](#slc-normalize-17)], Captain shall run:

> source='<source>'
> definition='<definition>'
> target='<target>'
> snapshot='<snapshot>'
> entry='<entry>'
> slc check input --same "$snapshot" "$source" "$definition" "$entry" "$target"

Results:
- `ok`: The command exited with status zero. Output shall include `reviewCheck: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `reviewCheck: <standard output>`.

### slc-normalize-20

When the request [[slc-normalize-1](#slc-normalize-1)] arrives, `slc-normalize` shall read it one line at a time, removing one outer quote layer if all nonblank lines are quoted.

### slc-normalize-21

When parsing the lines [[slc-normalize-20](#slc-normalize-20)], `slc-normalize` shall take the literal remainder after the first `Source: ` and `Target: ` at line start as `<source>` and `<target>` respectively.

### slc-normalize-22

When the session directory `<directory>` is available from [[slc-normalize-9](#slc-normalize-9)], `slc-normalize` shall resolve all supplied paths [[slc-normalize-21](#slc-normalize-21)] from that directory.

### slc-normalize-23

While on the first round, `slc-normalize` shall give Coder [[slc-normalize-14](#slc-normalize-14)] empty `<findings>`.

### slc-normalize-24

When the product check [[slc-normalize-15](#slc-normalize-15)] fails and [[slc-normalize-16](#slc-normalize-16)] succeeds, `slc-normalize` shall allow correction [[slc-normalize-14](#slc-normalize-14)] only for a nonempty JSON findings array in `report`, sending the report as `<findings>`.

### slc-normalize-25

Where `review` is false [[slc-normalize-29](#slc-normalize-29)], when [[slc-normalize-16](#slc-normalize-16)] succeeds after a clean product check [[slc-normalize-15](#slc-normalize-15)], `slc-normalize` shall accept the target.

### slc-normalize-26

When [[slc-normalize-19](#slc-normalize-19)] succeeds after Reviewer [[slc-normalize-18](#slc-normalize-18)] returns `clean`, `slc-normalize` shall accept the target.

### slc-normalize-27

`slc-normalize` shall give the same Coder [[slc-normalize-14](#slc-normalize-14)] at most two corrections in total across [[slc-normalize-24](#slc-normalize-24)] and [[slc-normalize-28](#slc-normalize-28)], repeating all product checks [[slc-normalize-15](#slc-normalize-15)] [[slc-normalize-16](#slc-normalize-16)] and any applicable review [[slc-normalize-17](#slc-normalize-17)] [[slc-normalize-18](#slc-normalize-18)] [[slc-normalize-19](#slc-normalize-19)] each time.

### slc-normalize-28

When [[slc-normalize-19](#slc-normalize-19)] succeeds after Reviewer [[slc-normalize-18](#slc-normalize-18)] returns `changes`, `slc-normalize` shall send Reviewer’s nonempty `findings` to Coder [[slc-normalize-14](#slc-normalize-14)] as `<findings>` for correction.

### slc-normalize-29

`slc-normalize` shall default the boolean startup option `review` governing [[slc-normalize-17](#slc-normalize-17)] and [[slc-normalize-25](#slc-normalize-25)] to false.

### slc-normalize-30

When the product check [[slc-normalize-15](#slc-normalize-15)] is clean, `slc-normalize` shall ignore coverage information.

### slc-normalize-31

`slc-normalize` shall parse the request [[slc-normalize-20](#slc-normalize-20)] [[slc-normalize-21](#slc-normalize-21)] and resolve paths [[slc-normalize-22](#slc-normalize-22)] itself without asking Captain or another agent.

## Verification

### slc-normalize-32

When the caller submits a request [[slc-normalize-1](#slc-normalize-1)], the run shall show the following path handling without a parsing or resolution prompt [[slc-normalize-31](#slc-normalize-31)]:

- All nonblank lines quoted, relative paths and repeated labels — one layer removed [[slc-normalize-20](#slc-normalize-20)], first literal remainders used [[slc-normalize-21](#slc-normalize-21)], paths resolved from [[slc-normalize-9](#slc-normalize-9)] under [[slc-normalize-22](#slc-normalize-22)] and the absolute target returned on acceptance [[slc-normalize-7](#slc-normalize-7)].
- Missing or empty required path — refusal with the concrete cause [[slc-normalize-2](#slc-normalize-2)].

### slc-normalize-33

While the supplied paths are valid and Coder can complete the work, when the workflow starts, the run shall show the following successful sequences:

- Default option [[slc-normalize-29](#slc-normalize-29)] or explicit false — session directory [[slc-normalize-9](#slc-normalize-9)], rules [[slc-normalize-10](#slc-normalize-10)], entry rules [[slc-normalize-11](#slc-normalize-11)], protection [[slc-normalize-12](#slc-normalize-12)], input check [[slc-normalize-13](#slc-normalize-13)], Coder prompt [[slc-normalize-14](#slc-normalize-14)] with empty findings [[slc-normalize-23](#slc-normalize-23)], clean product check [[slc-normalize-15](#slc-normalize-15)] and input confirmation [[slc-normalize-16](#slc-normalize-16)], then acceptance [[slc-normalize-25](#slc-normalize-25)] regardless of coverage [[slc-normalize-30](#slc-normalize-30)] and return [[slc-normalize-7](#slc-normalize-7)].
- Review enabled — the same sequence through [[slc-normalize-16](#slc-normalize-16)] after a clean check [[slc-normalize-15](#slc-normalize-15)] regardless of coverage [[slc-normalize-30](#slc-normalize-30)], then snapshot [[slc-normalize-17](#slc-normalize-17)], Reviewer prompt [[slc-normalize-18](#slc-normalize-18)], clean verdict, confirmation [[slc-normalize-19](#slc-normalize-19)], acceptance [[slc-normalize-26](#slc-normalize-26)] and return [[slc-normalize-7](#slc-normalize-7)].

### slc-normalize-34

While review is enabled, when a run reaches Coder [[slc-normalize-14](#slc-normalize-14)], the run shall show the following correction cases:

- Failed product check [[slc-normalize-15](#slc-normalize-15)] with a nonempty JSON findings array, successful confirmation [[slc-normalize-16](#slc-normalize-16)], same Coder prompted [[slc-normalize-14](#slc-normalize-14)] with the report [[slc-normalize-24](#slc-normalize-24)], clean recheck [[slc-normalize-15](#slc-normalize-15)] and confirmation [[slc-normalize-16](#slc-normalize-16)], snapshot [[slc-normalize-17](#slc-normalize-17)], Reviewer prompted [[slc-normalize-18](#slc-normalize-18)] with a changes verdict and successful confirmation [[slc-normalize-19](#slc-normalize-19)], same Coder prompted [[slc-normalize-14](#slc-normalize-14)] with Reviewer’s findings [[slc-normalize-28](#slc-normalize-28)] for the second correction [[slc-normalize-27](#slc-normalize-27)], clean checks [[slc-normalize-15](#slc-normalize-15)] [[slc-normalize-16](#slc-normalize-16)], snapshot [[slc-normalize-17](#slc-normalize-17)], Reviewer prompted [[slc-normalize-18](#slc-normalize-18)] with a clean verdict, confirmation [[slc-normalize-19](#slc-normalize-19)] and success [[slc-normalize-26](#slc-normalize-26)] [[slc-normalize-7](#slc-normalize-7)].
- Findings still present on round three from the product check [[slc-normalize-15](#slc-normalize-15)] after confirmation [[slc-normalize-16](#slc-normalize-16)] or from Reviewer [[slc-normalize-18](#slc-normalize-18)] after confirmation [[slc-normalize-19](#slc-normalize-19)] — no further correction [[slc-normalize-27](#slc-normalize-27)] and refusal [[slc-normalize-6](#slc-normalize-6)].

### slc-normalize-35

When a script fails, the run shall show the following refusal cases with the corresponding kept diagnostic [[slc-normalize-3](#slc-normalize-3)]:

- Failure at directory capture [[slc-normalize-9](#slc-normalize-9)], rules lookup [[slc-normalize-10](#slc-normalize-10)], entry lookup [[slc-normalize-11](#slc-normalize-11)], input protection [[slc-normalize-12](#slc-normalize-12)] or input check [[slc-normalize-13](#slc-normalize-13)].
- Product failure [[slc-normalize-15](#slc-normalize-15)] without a nonempty JSON findings array followed by successful confirmation [[slc-normalize-16](#slc-normalize-16)].
- A failed script with no diagnostic yields the failed step and its exit status.
- Failed confirmation [[slc-normalize-16](#slc-normalize-16)] after either product outcome [[slc-normalize-15](#slc-normalize-15)], failed snapshot [[slc-normalize-17](#slc-normalize-17)] or failed comparison [[slc-normalize-19](#slc-normalize-19)] after the Reviewer prompt [[slc-normalize-18](#slc-normalize-18)].

### slc-normalize-36

While a worker is handling a prompt, when the worker asks Boss a question, the run shall show the following continuations:

- Coder [[slc-normalize-14](#slc-normalize-14)] resumed with Boss’s answer [[slc-normalize-8](#slc-normalize-8)], then refusal with Coder’s reason [[slc-normalize-4](#slc-normalize-4)].
- Reviewer [[slc-normalize-18](#slc-normalize-18)] resumed with Boss’s answer [[slc-normalize-8](#slc-normalize-8)], then successful confirmation [[slc-normalize-19](#slc-normalize-19)] and refusal with Reviewer’s reason [[slc-normalize-4](#slc-normalize-4)] or refusal for an invalid verdict [[slc-normalize-5](#slc-normalize-5)] according to the response.
