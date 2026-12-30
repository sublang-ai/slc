# slc-prefix: Prefix the prompts in GEARS

## Intent

Apply the prefix pass to Source GEARS while preserving prompt fidelity to Upstream. The run ends in acceptance or refusal.

Roles:

- Coder
- Reviewer

## External Behavior

### slc-prefix-1

The caller shall supply a request with `Source: `, `Target: ` and `Upstream: ` paths, where Upstream is the entry Source.

### slc-prefix-2

When a required path [[slc-prefix-1](#slc-prefix-1)] is missing or empty after parsing [[slc-prefix-20](#slc-prefix-20)], `slc-prefix` shall refuse the request.

### slc-prefix-3

When a script [[slc-prefix-10](#slc-prefix-10)] [[slc-prefix-11](#slc-prefix-11)] [[slc-prefix-12](#slc-prefix-12)] [[slc-prefix-13](#slc-prefix-13)] [[slc-prefix-15](#slc-prefix-15)] [[slc-prefix-16](#slc-prefix-16)] [[slc-prefix-17](#slc-prefix-17)] [[slc-prefix-19](#slc-prefix-19)] fails outside the correctable product check case [[slc-prefix-23](#slc-prefix-23)], `slc-prefix` shall refuse with its kept diagnostic.

### slc-prefix-4

When Coder [[slc-prefix-14](#slc-prefix-14)] or Reviewer [[slc-prefix-18](#slc-prefix-18)] refuses, `slc-prefix` shall refuse with the worker's `reason`.

### slc-prefix-5

When a verdict from [[slc-prefix-14](#slc-prefix-14)] or [[slc-prefix-18](#slc-prefix-18)] is invalid, `slc-prefix` shall refuse.

### slc-prefix-6

When findings from [[slc-prefix-15](#slc-prefix-15)] or [[slc-prefix-18](#slc-prefix-18)] remain unresolved after round three [[slc-prefix-26](#slc-prefix-26)], `slc-prefix` shall refuse.

### slc-prefix-7

When the run ends in refusal [[slc-prefix-2](#slc-prefix-2)] [[slc-prefix-3](#slc-prefix-3)] [[slc-prefix-4](#slc-prefix-4)] [[slc-prefix-5](#slc-prefix-5)] [[slc-prefix-6](#slc-prefix-6)], `slc-prefix` shall return `{status: 'refused', phase: 'slc-prefix', reason}` with the concrete cause as `reason`.

### slc-prefix-8

When the product is accepted [[slc-prefix-24](#slc-prefix-24)] [[slc-prefix-25](#slc-prefix-25)], `slc-prefix` shall return `{status: 'compiled', target}` with the absolute `target` path [[slc-prefix-21](#slc-prefix-21)].

### slc-prefix-9

When Boss answers a question from Coder [[slc-prefix-14](#slc-prefix-14)] or Reviewer [[slc-prefix-18](#slc-prefix-18)], `slc-prefix` shall resume the questioning worker with Boss's answer.

## Internal Behavior

### slc-prefix-10

When the run starts, Captain shall run:

> node -e 'process.stdout.write(process.cwd())'

Results:
- `ok`: The command exited with zero status. Output shall include `directory: <standard output>`.
- `failed`: The command exited with nonzero status. Output shall include `directory: <standard output>`.

### slc-prefix-11

When the session directory [[slc-prefix-10](#slc-prefix-10)] is available and the required paths [[slc-prefix-1](#slc-prefix-1)] have been resolved [[slc-prefix-21](#slc-prefix-21)], Captain shall run:

> slc check definition prefix

Results:
- `ok`: The command exited with zero status. Output shall include `definition: <standard output>`.
- `failed`: The command exited with nonzero status. Output shall include `definition: <standard output>`.

### slc-prefix-12

When the definition is located [[slc-prefix-11](#slc-prefix-11)], Captain shall run:

> source='<source>'
> target='<target>'
> definition='<definition>'
> upstream='<upstream>'
> slc check input --target "$target" "$source" "$definition" "$upstream"

Results:
- `ok`: The command exited with zero status. Output shall include `fingerprint: <standard output>`.
- `failed`: The command exited with nonzero status. Output shall include `fingerprint: <standard output>`.

### slc-prefix-13

When the inputs are protected [[slc-prefix-12](#slc-prefix-12)], Captain shall run:

> source='<source>'
> slc check gears "$source"

Results:
- `ok`: The command exited with zero status. Output shall include `diagnostic: <standard output>`.
- `failed`: The command exited with nonzero status. Output shall include `diagnostic: <standard output>`.

### slc-prefix-14

While within the round limit [[slc-prefix-26](#slc-prefix-26)], when the input check passes [[slc-prefix-13](#slc-prefix-13)], a failed product check [[slc-prefix-15](#slc-prefix-15)] qualifies for correction [[slc-prefix-23](#slc-prefix-23)] after input confirmation [[slc-prefix-16](#slc-prefix-16)], or Reviewer requests changes [[slc-prefix-18](#slc-prefix-18)] after which the review check passes [[slc-prefix-19](#slc-prefix-19)], Captain shall prompt Coder:

> Follow the definition and its adjacent references. Apply the prefix pass to the Source GEARS, preserving prompt fidelity to Upstream. Write only the target. On correction fix just the findings. Ask Boss about unresolved intent. Report completion or explain why you cannot proceed.
> Definition: <definition>
> Source: <source>
> Target: <target>
> Upstream: <upstream>
> Findings: <findings>

Results:
- `written`: Coder reports completion.
- `refused`: Coder explains why the work cannot proceed. Output shall include `reason`.
- `invalid`: Coder gives an invalid verdict.

### slc-prefix-15

When Coder reports `written` [[slc-prefix-14](#slc-prefix-14)], Captain shall run:

> source='<source>'
> target='<target>'
> upstream='<upstream>'
> slc check gears "$target" "$upstream"

Results:
- `ok`: The command exited with zero status. Output shall include `report: <standard output>`.
- `failed`: The command exited with nonzero status. Output shall include `report: <standard output>`.

### slc-prefix-16

When the product check [[slc-prefix-15](#slc-prefix-15)] ends with either a zero or a nonzero exit, Captain shall run:

> source='<source>'
> definition='<definition>'
> fingerprint='<fingerprint>'
> upstream='<upstream>'
> slc check input --same "$fingerprint" "$source" "$definition" "$upstream"

Results:
- `ok`: The command exited with zero status. Output shall include `comparison: <standard output>`.
- `failed`: The command exited with nonzero status. Output shall include `comparison: <standard output>`.

### slc-prefix-17

Where the boolean startup option `review` is true, when input confirmation [[slc-prefix-16](#slc-prefix-16)] passes following a clean product check [[slc-prefix-15](#slc-prefix-15)], Captain shall run:

> source='<source>'
> definition='<definition>'
> target='<target>'
> upstream='<upstream>'
> slc check input "$source" "$definition" "$upstream" "$target"

Results:
- `ok`: The command exited with zero status. Output shall include `snapshot: <standard output>`.
- `failed`: The command exited with nonzero status. Output shall include `snapshot: <standard output>`.

### slc-prefix-18

When the review snapshot is taken [[slc-prefix-17](#slc-prefix-17)], Captain shall prompt Reviewer:

> Review the target against the Source and definition without editing anything. Ask Boss if needed. Report a clean verdict, concrete findings or why review is impossible.
> Definition: <definition>
> Source: <source>
> Target: <target>
> Upstream: <upstream>

Results:
- `clean`: Reviewer reports a clean verdict.
- `changes`: Reviewer reports nonempty concrete findings. Output shall include `findings`.
- `refused`: Reviewer explains why review is impossible. Output shall include `reason`.
- `invalid`: Reviewer gives an invalid verdict, including a request for changes without nonempty findings.

### slc-prefix-19

When review [[slc-prefix-18](#slc-prefix-18)] ends with any verdict, Captain shall run:

> source='<source>'
> definition='<definition>'
> target='<target>'
> snapshot='<snapshot>'
> upstream='<upstream>'
> slc check input --same "$snapshot" "$source" "$definition" "$upstream" "$target"

Results:
- `ok`: The command exited with zero status. Output shall include `reviewCheck: <standard output>`.
- `failed`: The command exited with nonzero status. Output shall include `reviewCheck: <standard output>`.

### slc-prefix-20

When the request [[slc-prefix-1](#slc-prefix-1)] arrives, `slc-prefix` shall parse it without asking Captain or another agent:

- Read the request one line at a time, removing one outer quote layer if all nonblank lines are quoted.
- Take the literal remainder after the first `Source: ` and `Target: ` at line start.
- Also require `Upstream: `, the entry Source.

### slc-prefix-21

When the session directory `directory` [[slc-prefix-10](#slc-prefix-10)] is available, `slc-prefix` shall resolve all supplied paths [[slc-prefix-20](#slc-prefix-20)] from that directory without asking Captain or another agent.

### slc-prefix-22

While on the first round, `slc-prefix` shall give Coder [[slc-prefix-14](#slc-prefix-14)] empty findings.

### slc-prefix-23

When input confirmation [[slc-prefix-16](#slc-prefix-16)] passes after a failed product check [[slc-prefix-15](#slc-prefix-15)], `slc-prefix` shall allow product-check correction by Coder [[slc-prefix-14](#slc-prefix-14)] only for a nonempty JSON findings array, sending `report` as `findings`.

### slc-prefix-24

Where the boolean startup option `review` is false (the default), when input confirmation [[slc-prefix-16](#slc-prefix-16)] passes after a clean product check [[slc-prefix-15](#slc-prefix-15)], `slc-prefix` shall accept the product.

### slc-prefix-25

When the review check [[slc-prefix-19](#slc-prefix-19)] passes after Reviewer [[slc-prefix-18](#slc-prefix-18)] reports `clean`, `slc-prefix` shall accept the product.

### slc-prefix-26

`slc-prefix` shall give the same Coder [[slc-prefix-14](#slc-prefix-14)] at most two corrections in total, repeating all product checks [[slc-prefix-15](#slc-prefix-15)] [[slc-prefix-16](#slc-prefix-16)] and any review [[slc-prefix-17](#slc-prefix-17)] [[slc-prefix-18](#slc-prefix-18)] [[slc-prefix-19](#slc-prefix-19)] each time.

### slc-prefix-27

When the product check [[slc-prefix-15](#slc-prefix-15)] is clean, `slc-prefix` shall ignore coverage information.

### slc-prefix-28

When the review check [[slc-prefix-19](#slc-prefix-19)] passes after Reviewer [[slc-prefix-18](#slc-prefix-18)] reports `changes`, `slc-prefix` shall send Reviewer's nonempty `findings` to Coder [[slc-prefix-14](#slc-prefix-14)] for correction within the limit [[slc-prefix-26](#slc-prefix-26)].

## Verification

### slc-prefix-29

When the caller submits a request [[slc-prefix-1](#slc-prefix-1)], the run shall show the corresponding path handling:

- All nonblank lines quoted or unquoted input — parse as specified [[slc-prefix-20](#slc-prefix-20)], obtain the session directory [[slc-prefix-10](#slc-prefix-10)] and resolve supplied paths from it [[slc-prefix-21](#slc-prefix-21)] without an agent prompt.
- Missing or empty required path — refuse [[slc-prefix-2](#slc-prefix-2)] and return the concrete cause [[slc-prefix-7](#slc-prefix-7)].

### slc-prefix-30

While the request is valid [[slc-prefix-1](#slc-prefix-1)], when the run starts, the run shall show the following successful flow for each review setting:

- Common sequence — obtain the directory [[slc-prefix-10](#slc-prefix-10)], resolve paths [[slc-prefix-21](#slc-prefix-21)], locate the definition [[slc-prefix-11](#slc-prefix-11)], protect the inputs [[slc-prefix-12](#slc-prefix-12)], check the input [[slc-prefix-13](#slc-prefix-13)] and prompt Coder [[slc-prefix-14](#slc-prefix-14)] with empty findings [[slc-prefix-22](#slc-prefix-22)]. After completion, check the product [[slc-prefix-15](#slc-prefix-15)] and confirm the inputs [[slc-prefix-16](#slc-prefix-16)], ignoring coverage information on a clean check [[slc-prefix-27](#slc-prefix-27)].
- Review omitted or false — accept [[slc-prefix-24](#slc-prefix-24)] and return compiled status with the absolute target [[slc-prefix-8](#slc-prefix-8)].
- Review true — take the snapshot [[slc-prefix-17](#slc-prefix-17)], prompt Reviewer [[slc-prefix-18](#slc-prefix-18)], confirm nothing changed [[slc-prefix-19](#slc-prefix-19)] after a clean verdict, accept [[slc-prefix-25](#slc-prefix-25)] and return compiled status with the absolute target [[slc-prefix-8](#slc-prefix-8)].

### slc-prefix-31

While review is enabled and Coder [[slc-prefix-14](#slc-prefix-14)] has reported completion, when the product check [[slc-prefix-15](#slc-prefix-15)] fails with a nonempty JSON findings array, the run shall demonstrate the shared correction limit [[slc-prefix-26](#slc-prefix-26)] in this sequence:

- Confirm the inputs [[slc-prefix-16](#slc-prefix-16)] and prompt the same Coder [[slc-prefix-14](#slc-prefix-14)] with the report as findings [[slc-prefix-23](#slc-prefix-23)].
- After completion and clean checks [[slc-prefix-15](#slc-prefix-15)] [[slc-prefix-16](#slc-prefix-16)], take a snapshot [[slc-prefix-17](#slc-prefix-17)], prompt Reviewer [[slc-prefix-18](#slc-prefix-18)] and verify unchanged inputs and target [[slc-prefix-19](#slc-prefix-19)] after a request for changes.
- Prompt the same Coder [[slc-prefix-14](#slc-prefix-14)] with Reviewer's findings [[slc-prefix-28](#slc-prefix-28)] and repeat the checks [[slc-prefix-15](#slc-prefix-15)] [[slc-prefix-16](#slc-prefix-16)] and review [[slc-prefix-17](#slc-prefix-17)] [[slc-prefix-18](#slc-prefix-18)] [[slc-prefix-19](#slc-prefix-19)] after completion and a clean product check.
- With further findings after round three, refuse [[slc-prefix-6](#slc-prefix-6)] and return the concrete cause [[slc-prefix-7](#slc-prefix-7)].

### slc-prefix-32

While a worker is awaiting a reply, when Boss answers, the run shall resume that worker with the answer [[slc-prefix-9](#slc-prefix-9)] in each case:

- Coder prompted [[slc-prefix-14](#slc-prefix-14)] and asking Boss about unresolved intent.
- Reviewer prompted [[slc-prefix-18](#slc-prefix-18)] and asking Boss for needed clarification.

### slc-prefix-33

When a script fails, the run shall show refusal with the kept diagnostic [[slc-prefix-3](#slc-prefix-3)] and the refusal return [[slc-prefix-7](#slc-prefix-7)] in these cases:

- Failure obtaining the directory [[slc-prefix-10](#slc-prefix-10)], locating the definition [[slc-prefix-11](#slc-prefix-11)], protecting the inputs [[slc-prefix-12](#slc-prefix-12)] or checking the input [[slc-prefix-13](#slc-prefix-13)].
- Failed product check [[slc-prefix-15](#slc-prefix-15)] without a nonempty JSON findings array [[slc-prefix-23](#slc-prefix-23)] followed by input confirmation [[slc-prefix-16](#slc-prefix-16)].
- Failed input confirmation [[slc-prefix-16](#slc-prefix-16)] after either product check outcome [[slc-prefix-15](#slc-prefix-15)].
- Failed snapshot [[slc-prefix-17](#slc-prefix-17)] or failed comparison [[slc-prefix-19](#slc-prefix-19)] after review [[slc-prefix-18](#slc-prefix-18)].

### slc-prefix-34

When a worker gives a refusal or an invalid verdict, the run shall show the corresponding refusal return [[slc-prefix-7](#slc-prefix-7)]:

- Coder prompted [[slc-prefix-14](#slc-prefix-14)] — refuse with the worker's reason [[slc-prefix-4](#slc-prefix-4)] or for the invalid verdict [[slc-prefix-5](#slc-prefix-5)].
- Reviewer prompted [[slc-prefix-18](#slc-prefix-18)] — after confirming nothing changed [[slc-prefix-19](#slc-prefix-19)], refuse with the worker's reason [[slc-prefix-4](#slc-prefix-4)] or for the invalid verdict [[slc-prefix-5](#slc-prefix-5)].
