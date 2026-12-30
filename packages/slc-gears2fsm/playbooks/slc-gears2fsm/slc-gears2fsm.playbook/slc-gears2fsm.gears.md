# slc-gears2fsm: Compile GEARS to a state machine

## Intent

This workflow compiles a GEARS source into a TypeScript state machine for the selected runtime. It ends with acceptance of the target or refusal with a concrete cause.

Roles:

- Coder
- Reviewer

## External Behavior

### slc-gears2fsm-1

The caller shall supply a request with required `Source: ` and `Target: ` paths and an optional `Runtime: ` path.

### slc-gears2fsm-2

When a required path in the request [[slc-gears2fsm-1](#slc-gears2fsm-1)] is missing or empty after extraction [[slc-gears2fsm-22](#slc-gears2fsm-22)], `slc-gears2fsm` shall refuse.

### slc-gears2fsm-3

When a script fails, `slc-gears2fsm` shall refuse with its kept diagnostic except for a failed product check [[slc-gears2fsm-15](#slc-gears2fsm-15)] with a nonempty JSON findings array [[slc-gears2fsm-26](#slc-gears2fsm-26)]:

- Session directory [[slc-gears2fsm-9](#slc-gears2fsm-9)], definition [[slc-gears2fsm-10](#slc-gears2fsm-10)] and default runtime [[slc-gears2fsm-11](#slc-gears2fsm-11)].
- Input protection [[slc-gears2fsm-12](#slc-gears2fsm-12)] and input check [[slc-gears2fsm-13](#slc-gears2fsm-13)].
- Product check [[slc-gears2fsm-15](#slc-gears2fsm-15)] after input confirmation [[slc-gears2fsm-16](#slc-gears2fsm-16)].
- Input confirmation [[slc-gears2fsm-16](#slc-gears2fsm-16)] after either product check outcome [[slc-gears2fsm-15](#slc-gears2fsm-15)].
- Review snapshot [[slc-gears2fsm-17](#slc-gears2fsm-17)] and post-review confirmation [[slc-gears2fsm-19](#slc-gears2fsm-19)].

### slc-gears2fsm-4

When Coder [[slc-gears2fsm-14](#slc-gears2fsm-14)] or Reviewer [[slc-gears2fsm-18](#slc-gears2fsm-18)] reports `refused`, `slc-gears2fsm` shall refuse with the worker’s `reason`.

### slc-gears2fsm-5

When Reviewer [[slc-gears2fsm-18](#slc-gears2fsm-18)] gives an invalid verdict, `slc-gears2fsm` shall refuse.

### slc-gears2fsm-6

When findings from the product check [[slc-gears2fsm-26](#slc-gears2fsm-26)] or review [[slc-gears2fsm-31](#slc-gears2fsm-31)] remain unresolved after round three [[slc-gears2fsm-32](#slc-gears2fsm-32)], `slc-gears2fsm` shall refuse.

### slc-gears2fsm-7

When the target is accepted after the product check [[slc-gears2fsm-28](#slc-gears2fsm-28)] or review [[slc-gears2fsm-30](#slc-gears2fsm-30)], `slc-gears2fsm` shall return `{status: 'compiled', target}` with `target` set to the absolute target path [[slc-gears2fsm-23](#slc-gears2fsm-23)] used by Coder [[slc-gears2fsm-14](#slc-gears2fsm-14)].

### slc-gears2fsm-8

When refusal occurs for a path [[slc-gears2fsm-2](#slc-gears2fsm-2)], script failure [[slc-gears2fsm-3](#slc-gears2fsm-3)], worker refusal [[slc-gears2fsm-4](#slc-gears2fsm-4)], invalid verdict [[slc-gears2fsm-5](#slc-gears2fsm-5)] or unresolved findings [[slc-gears2fsm-6](#slc-gears2fsm-6)], `slc-gears2fsm` shall return `{status: 'refused', phase: 'slc-gears2fsm', reason}` with the concrete cause as `reason`.

## Internal Behavior

### slc-gears2fsm-9

When the workflow starts with the request [[slc-gears2fsm-1](#slc-gears2fsm-1)], Captain shall run:

> node -e 'process.stdout.write(process.cwd())'

Results:
- `ok`: The command exited with status zero. Output shall include `directory: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `directory: <standard output>`.

### slc-gears2fsm-10

While both required paths are present and nonempty [[slc-gears2fsm-22](#slc-gears2fsm-22)], When the session directory is obtained [[slc-gears2fsm-9](#slc-gears2fsm-9)], Captain shall run:

> slc check definition gears2fsm

Results:
- `ok`: The command exited with status zero. Output shall include `definition: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `definition: <standard output>`.

### slc-gears2fsm-11

When the definition is located [[slc-gears2fsm-10](#slc-gears2fsm-10)], Captain shall run:

> slc check definition runtime

Results:
- `ok`: The command exited with status zero. Output shall include `defaultRuntime: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `defaultRuntime: <standard output>`.

### slc-gears2fsm-12

While the installed default is available [[slc-gears2fsm-11](#slc-gears2fsm-11)], When the paths are resolved [[slc-gears2fsm-23](#slc-gears2fsm-23)] [[slc-gears2fsm-24](#slc-gears2fsm-24)], Captain shall run:

> source='<source>'
> target='<target>'
> definition='<definition>'
> runtime='<runtime>'
> slc check input --target "$target" "$source" "$definition" "$runtime"

Results:
- `ok`: The command exited with status zero. Output shall include `fingerprint: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `fingerprint: <standard output>`.

### slc-gears2fsm-13

When input protection succeeds [[slc-gears2fsm-12](#slc-gears2fsm-12)], Captain shall run:

> source='<source>'
> slc check gears "$source"

Results:
- `ok`: The command exited with status zero. Output shall include `diagnostic: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `diagnostic: <standard output>`.

### slc-gears2fsm-14

When the input check passes [[slc-gears2fsm-13](#slc-gears2fsm-13)] or a correction remains available [[slc-gears2fsm-32](#slc-gears2fsm-32)] following confirmed product findings [[slc-gears2fsm-15](#slc-gears2fsm-15)] [[slc-gears2fsm-16](#slc-gears2fsm-16)] [[slc-gears2fsm-26](#slc-gears2fsm-26)] or confirmed review findings [[slc-gears2fsm-18](#slc-gears2fsm-18)] [[slc-gears2fsm-19](#slc-gears2fsm-19)] [[slc-gears2fsm-31](#slc-gears2fsm-31)], Captain shall prompt Coder:

> Follow the definition and its adjacent references. Compile the Source GEARS to a TypeScript FSM for the runtime. Write only the target. On correction fix just the findings. Ask Boss about unresolved intent. Report completion or explain why you cannot proceed.
> Definition: <definition>
> Source: <source>
> Target: <target>
> Runtime: <runtime>
> Findings: <findings>

Results:
- `written`: Coder reported completion of the target.
- `refused`: The worker explained why it cannot proceed. Output shall include `reason`.

### slc-gears2fsm-15

When Coder reports `written` [[slc-gears2fsm-14](#slc-gears2fsm-14)], Captain shall run:

> source='<source>'
> target='<target>'
> runtime='<runtime>'
> slc check fsm "$source" "$target" "$runtime"

Results:
- `ok`: The command exited with status zero. Output shall include `report: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `report: <standard output>`.

### slc-gears2fsm-16

When the product check [[slc-gears2fsm-15](#slc-gears2fsm-15)] finishes with either exit status, Captain shall run:

> source='<source>'
> definition='<definition>'
> fingerprint='<fingerprint>'
> runtime='<runtime>'
> slc check input --same "$fingerprint" "$source" "$definition" "$runtime"

Results:
- `ok`: The command exited with status zero. Output shall include `comparison: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `comparison: <standard output>`.

### slc-gears2fsm-17

While `review` is true [[slc-gears2fsm-29](#slc-gears2fsm-29)], When input confirmation [[slc-gears2fsm-16](#slc-gears2fsm-16)] succeeds after a clean product check [[slc-gears2fsm-15](#slc-gears2fsm-15)], Captain shall run:

> source='<source>'
> definition='<definition>'
> target='<target>'
> runtime='<runtime>'
> slc check input "$source" "$definition" "$runtime" "$target"

Results:
- `ok`: The command exited with status zero. Output shall include `snapshot: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `snapshot: <standard output>`.

### slc-gears2fsm-18

When the review snapshot is obtained [[slc-gears2fsm-17](#slc-gears2fsm-17)], Captain shall prompt Reviewer:

> Review the target against the Source and definition without editing anything. Ask Boss if needed. Report a clean verdict, concrete findings or why review is impossible.
> Definition: <definition>
> Source: <source>
> Target: <target>
> Runtime: <runtime>

Results:
- `clean`: Reviewer reported a clean verdict.
- `changes`: Reviewer reported nonempty concrete findings. Output shall include `findings`.
- `refused`: The worker explained why it cannot proceed. Output shall include `reason`.
- `invalid`: Reviewer gave an invalid verdict, including a request for changes without nonempty findings.

### slc-gears2fsm-19

When review [[slc-gears2fsm-18](#slc-gears2fsm-18)] finishes with any verdict or refusal, Captain shall run:

> source='<source>'
> definition='<definition>'
> target='<target>'
> snapshot='<snapshot>'
> runtime='<runtime>'
> slc check input --same "$snapshot" "$source" "$definition" "$runtime" "$target"

Results:
- `ok`: The command exited with status zero. Output shall include `reviewCheck: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `reviewCheck: <standard output>`.

### slc-gears2fsm-20

The host shall parse the request [[slc-gears2fsm-1](#slc-gears2fsm-1)] and resolve its paths [[slc-gears2fsm-23](#slc-gears2fsm-23)] without asking Captain or another agent.

### slc-gears2fsm-21

When reading the request [[slc-gears2fsm-1](#slc-gears2fsm-1)] line by line, the host shall remove one outer quote layer if all nonblank lines are quoted.

### slc-gears2fsm-22

The host shall take the literal remainder after the first occurrence at line start of each of `Source: `, `Target: ` and optional `Runtime: ` in the request [[slc-gears2fsm-21](#slc-gears2fsm-21)].

### slc-gears2fsm-23

The host shall resolve all supplied paths [[slc-gears2fsm-22](#slc-gears2fsm-22)] from the session directory `directory` [[slc-gears2fsm-9](#slc-gears2fsm-9)] to obtain absolute paths for `source`, `target` and any supplied nonempty `runtime` used in [[slc-gears2fsm-12](#slc-gears2fsm-12)], [[slc-gears2fsm-13](#slc-gears2fsm-13)], [[slc-gears2fsm-14](#slc-gears2fsm-14)], [[slc-gears2fsm-15](#slc-gears2fsm-15)], [[slc-gears2fsm-16](#slc-gears2fsm-16)], [[slc-gears2fsm-17](#slc-gears2fsm-17)], [[slc-gears2fsm-18](#slc-gears2fsm-18)] and [[slc-gears2fsm-19](#slc-gears2fsm-19)].

### slc-gears2fsm-24

When the runtime path [[slc-gears2fsm-22](#slc-gears2fsm-22)] is absent or empty, `slc-gears2fsm` shall use `defaultRuntime` [[slc-gears2fsm-11](#slc-gears2fsm-11)] as `runtime` for [[slc-gears2fsm-12](#slc-gears2fsm-12)], [[slc-gears2fsm-14](#slc-gears2fsm-14)], [[slc-gears2fsm-15](#slc-gears2fsm-15)], [[slc-gears2fsm-16](#slc-gears2fsm-16)], [[slc-gears2fsm-17](#slc-gears2fsm-17)], [[slc-gears2fsm-18](#slc-gears2fsm-18)] and [[slc-gears2fsm-19](#slc-gears2fsm-19)].

### slc-gears2fsm-25

While on the first round, `slc-gears2fsm` shall give Coder [[slc-gears2fsm-14](#slc-gears2fsm-14)] empty `findings`.

### slc-gears2fsm-26

When input confirmation [[slc-gears2fsm-16](#slc-gears2fsm-16)] succeeds after a failed product check [[slc-gears2fsm-15](#slc-gears2fsm-15)], `slc-gears2fsm` shall allow correction [[slc-gears2fsm-14](#slc-gears2fsm-14)] only for a nonempty JSON findings array, sending the full `report` [[slc-gears2fsm-15](#slc-gears2fsm-15)] as `findings` within the limit [[slc-gears2fsm-32](#slc-gears2fsm-32)].

### slc-gears2fsm-27

When the product check [[slc-gears2fsm-15](#slc-gears2fsm-15)] is clean, `slc-gears2fsm` shall ignore coverage information.

### slc-gears2fsm-28

While `review` is false [[slc-gears2fsm-29](#slc-gears2fsm-29)], When input confirmation [[slc-gears2fsm-16](#slc-gears2fsm-16)] succeeds after a clean product check [[slc-gears2fsm-15](#slc-gears2fsm-15)], `slc-gears2fsm` shall accept the target.

### slc-gears2fsm-29

`slc-gears2fsm` shall use the boolean startup option `review` with default false to determine whether to start review [[slc-gears2fsm-17](#slc-gears2fsm-17)] or accept [[slc-gears2fsm-28](#slc-gears2fsm-28)].

### slc-gears2fsm-30

When post-review confirmation [[slc-gears2fsm-19](#slc-gears2fsm-19)] succeeds following a `clean` verdict [[slc-gears2fsm-18](#slc-gears2fsm-18)], `slc-gears2fsm` shall accept the target.

### slc-gears2fsm-31

When post-review confirmation [[slc-gears2fsm-19](#slc-gears2fsm-19)] succeeds following `changes` [[slc-gears2fsm-18](#slc-gears2fsm-18)], `slc-gears2fsm` shall send Reviewer’s nonempty `findings` to Coder [[slc-gears2fsm-14](#slc-gears2fsm-14)] for correction within the limit [[slc-gears2fsm-32](#slc-gears2fsm-32)].

### slc-gears2fsm-32

`slc-gears2fsm` shall give the same Coder [[slc-gears2fsm-14](#slc-gears2fsm-14)] at most two corrections in total across product findings [[slc-gears2fsm-26](#slc-gears2fsm-26)] and review findings [[slc-gears2fsm-31](#slc-gears2fsm-31)], repeating all product checks [[slc-gears2fsm-15](#slc-gears2fsm-15)] [[slc-gears2fsm-16](#slc-gears2fsm-16)] and any review [[slc-gears2fsm-17](#slc-gears2fsm-17)] [[slc-gears2fsm-18](#slc-gears2fsm-18)] [[slc-gears2fsm-19](#slc-gears2fsm-19)] each time.

### slc-gears2fsm-33

When Boss answers a questioning worker, `slc-gears2fsm` shall resume that same worker [[slc-gears2fsm-14](#slc-gears2fsm-14)] [[slc-gears2fsm-18](#slc-gears2fsm-18)] with Boss’s answer.

### slc-gears2fsm-34

`slc-gears2fsm` shall require nonempty concrete findings for a changes verdict from Reviewer [[slc-gears2fsm-18](#slc-gears2fsm-18)].

## Verification

### slc-gears2fsm-35

While the startup option is omitted, When the caller supplies a request [[slc-gears2fsm-1](#slc-gears2fsm-1)], the run shall show these cases:

- Fully quoted lines with repeated path labels and a relative runtime path — one outer layer removed [[slc-gears2fsm-21](#slc-gears2fsm-21)], first literal remainders used [[slc-gears2fsm-22](#slc-gears2fsm-22)] and paths resolved from the session directory [[slc-gears2fsm-23](#slc-gears2fsm-23)] without an agent request [[slc-gears2fsm-20](#slc-gears2fsm-20)]. The directory [[slc-gears2fsm-9](#slc-gears2fsm-9)], definition [[slc-gears2fsm-10](#slc-gears2fsm-10)], installed default [[slc-gears2fsm-11](#slc-gears2fsm-11)], protection [[slc-gears2fsm-12](#slc-gears2fsm-12)] and input check [[slc-gears2fsm-13](#slc-gears2fsm-13)] precede the Coder prompt [[slc-gears2fsm-14](#slc-gears2fsm-14)] with empty findings [[slc-gears2fsm-25](#slc-gears2fsm-25)].
- Absent or empty runtime — the same sequence uses the installed default [[slc-gears2fsm-24](#slc-gears2fsm-24)].
- In each successful case completion leads to the product check [[slc-gears2fsm-15](#slc-gears2fsm-15)] and input confirmation [[slc-gears2fsm-16](#slc-gears2fsm-16)], ignores coverage [[slc-gears2fsm-27](#slc-gears2fsm-27)] and accepts by default [[slc-gears2fsm-29](#slc-gears2fsm-29)] [[slc-gears2fsm-28](#slc-gears2fsm-28)] without review, returning the absolute target [[slc-gears2fsm-7](#slc-gears2fsm-7)].

### slc-gears2fsm-36

While review is enabled [[slc-gears2fsm-29](#slc-gears2fsm-29)], When the caller starts a run with valid inputs [[slc-gears2fsm-1](#slc-gears2fsm-1)], the run shall show this sequence through acceptance:

- After setup [[slc-gears2fsm-9](#slc-gears2fsm-9)] [[slc-gears2fsm-10](#slc-gears2fsm-10)] [[slc-gears2fsm-11](#slc-gears2fsm-11)] [[slc-gears2fsm-12](#slc-gears2fsm-12)] [[slc-gears2fsm-13](#slc-gears2fsm-13)], Coder receives the prompt [[slc-gears2fsm-14](#slc-gears2fsm-14)] and resumes with Boss’s answer if Coder asks a question [[slc-gears2fsm-33](#slc-gears2fsm-33)].
- A failed product check [[slc-gears2fsm-15](#slc-gears2fsm-15)] with a nonempty JSON findings array is followed by input confirmation [[slc-gears2fsm-16](#slc-gears2fsm-16)] and the same Coder prompt [[slc-gears2fsm-14](#slc-gears2fsm-14)] with the full report [[slc-gears2fsm-26](#slc-gears2fsm-26)].
- A clean recheck [[slc-gears2fsm-15](#slc-gears2fsm-15)] and successful confirmation [[slc-gears2fsm-16](#slc-gears2fsm-16)] lead to a snapshot [[slc-gears2fsm-17](#slc-gears2fsm-17)] and Reviewer prompt [[slc-gears2fsm-18](#slc-gears2fsm-18)]. A question to Boss resumes Reviewer with the answer [[slc-gears2fsm-33](#slc-gears2fsm-33)].
- Concrete nonempty findings [[slc-gears2fsm-34](#slc-gears2fsm-34)] followed by successful confirmation [[slc-gears2fsm-19](#slc-gears2fsm-19)] reach the same Coder [[slc-gears2fsm-14](#slc-gears2fsm-14)] [[slc-gears2fsm-31](#slc-gears2fsm-31)] for the second correction [[slc-gears2fsm-32](#slc-gears2fsm-32)].
- Successful checks [[slc-gears2fsm-15](#slc-gears2fsm-15)] [[slc-gears2fsm-16](#slc-gears2fsm-16)], a fresh snapshot [[slc-gears2fsm-17](#slc-gears2fsm-17)], Reviewer prompt [[slc-gears2fsm-18](#slc-gears2fsm-18)], clean verdict and successful confirmation [[slc-gears2fsm-19](#slc-gears2fsm-19)] yield acceptance [[slc-gears2fsm-30](#slc-gears2fsm-30)] and the compiled return [[slc-gears2fsm-7](#slc-gears2fsm-7)].

### slc-gears2fsm-37

While a request is being processed [[slc-gears2fsm-1](#slc-gears2fsm-1)], When a refusal condition occurs, the run shall return the refusal with its concrete cause [[slc-gears2fsm-8](#slc-gears2fsm-8)] in each case:

- Missing or empty required path [[slc-gears2fsm-2](#slc-gears2fsm-2)] after extraction [[slc-gears2fsm-22](#slc-gears2fsm-22)].
- Failed setup [[slc-gears2fsm-9](#slc-gears2fsm-9)] [[slc-gears2fsm-10](#slc-gears2fsm-10)] [[slc-gears2fsm-11](#slc-gears2fsm-11)] [[slc-gears2fsm-12](#slc-gears2fsm-12)] [[slc-gears2fsm-13](#slc-gears2fsm-13)], input comparison [[slc-gears2fsm-16](#slc-gears2fsm-16)], snapshot [[slc-gears2fsm-17](#slc-gears2fsm-17)] or post-review comparison [[slc-gears2fsm-19](#slc-gears2fsm-19)] with the kept diagnostic [[slc-gears2fsm-3](#slc-gears2fsm-3)].
- Failed product check [[slc-gears2fsm-15](#slc-gears2fsm-15)] without a nonempty JSON findings array [[slc-gears2fsm-26](#slc-gears2fsm-26)] followed by input confirmation [[slc-gears2fsm-16](#slc-gears2fsm-16)], with the kept diagnostic [[slc-gears2fsm-3](#slc-gears2fsm-3)].
- Coder [[slc-gears2fsm-14](#slc-gears2fsm-14)] or Reviewer [[slc-gears2fsm-18](#slc-gears2fsm-18)] refusal with the worker’s reason [[slc-gears2fsm-4](#slc-gears2fsm-4)], including the post-review check [[slc-gears2fsm-19](#slc-gears2fsm-19)] for Reviewer.
- Invalid review verdict [[slc-gears2fsm-18](#slc-gears2fsm-18)] [[slc-gears2fsm-5](#slc-gears2fsm-5)], including empty findings for requested changes [[slc-gears2fsm-34](#slc-gears2fsm-34)], followed by confirmation [[slc-gears2fsm-19](#slc-gears2fsm-19)].
- Outstanding product [[slc-gears2fsm-26](#slc-gears2fsm-26)] or review [[slc-gears2fsm-31](#slc-gears2fsm-31)] findings after the third round [[slc-gears2fsm-6](#slc-gears2fsm-6)] with no further Coder prompt [[slc-gears2fsm-32](#slc-gears2fsm-32)].
