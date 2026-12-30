# slc-compile: Compile a playbook

## Intent

This workflow compiles a playbook from a source file and completes its bundle unless the caller overrides the linked target. It ends on success, refusal, abort or host error.

## External Behavior

### slc-compile-1

The caller shall supply a nonempty `Source:` regardless of filename and may supply `Target:`, `Runtime:`, `Normalize:`, `Optimize:` and repeated `Link option:` lines.

### slc-compile-2

When linking [[slc-compile-14](#slc-compile-14)] succeeds under [[slc-compile-31](#slc-compile-31)] with a target override [[slc-compile-36](#slc-compile-36)] or completion [[slc-compile-15](#slc-compile-15)] exits with status zero, `slc-compile` shall return `{status: 'compiled', source, gears, fsm, linked, entry?, manifest?}` with the absolute effective `source` [[slc-compile-32](#slc-compile-32)] and final `gears` [[slc-compile-33](#slc-compile-33)] [[slc-compile-34](#slc-compile-34)], `fsm` [[slc-compile-35](#slc-compile-35)] and `linked` [[slc-compile-44](#slc-compile-44)] paths, including the .mjs `entry` and build-manifest.json `manifest` only when printed in `completion` [[slc-compile-15](#slc-compile-15)].

### slc-compile-3

When input [[slc-compile-1](#slc-compile-1)] is invalid under [[slc-compile-17](#slc-compile-17)] [[slc-compile-18](#slc-compile-18)] [[slc-compile-19](#slc-compile-19)] [[slc-compile-20](#slc-compile-20)] [[slc-compile-21](#slc-compile-21)] [[slc-compile-22](#slc-compile-22)] [[slc-compile-25](#slc-compile-25)] [[slc-compile-26](#slc-compile-26)], a script [[slc-compile-7](#slc-compile-7)] [[slc-compile-8](#slc-compile-8)] [[slc-compile-9](#slc-compile-9)] [[slc-compile-15](#slc-compile-15)] fails or a child [[slc-compile-10](#slc-compile-10)] [[slc-compile-11](#slc-compile-11)] [[slc-compile-12](#slc-compile-12)] [[slc-compile-13](#slc-compile-13)] [[slc-compile-14](#slc-compile-14)] returns an unexpected result under [[slc-compile-31](#slc-compile-31)] [[slc-compile-4](#slc-compile-4)], `slc-compile` shall return `{status: 'refused', phase, reason}` naming the failed step and concrete cause, including kept diagnostics from `directory` [[slc-compile-7](#slc-compile-7)], `defaultRuntime` [[slc-compile-8](#slc-compile-8)], `preflight` [[slc-compile-9](#slc-compile-9)] or `completion` [[slc-compile-15](#slc-compile-15)] as applicable.

### slc-compile-4

When a child [[slc-compile-10](#slc-compile-10)] [[slc-compile-11](#slc-compile-11)] [[slc-compile-12](#slc-compile-12)] [[slc-compile-13](#slc-compile-13)] [[slc-compile-14](#slc-compile-14)] returns `{status: 'refused', phase, reason}`, including from a failure terminal, `slc-compile` shall relay that result unchanged.

### slc-compile-5

When an abort or host error occurs, `slc-compile` shall stop without manufacturing a result.

### slc-compile-6

When the run ends, `slc-compile` shall leave files in place.

## Internal Behavior

### slc-compile-7

When a request [[slc-compile-1](#slc-compile-1)] arrives, Captain shall run:

> node -e 'process.stdout.write(process.cwd())'

Results:
- `ok`: The command exited with status zero. Output shall include `directory: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `directory: <standard output>`.

### slc-compile-8

While `Runtime:` is omitted [[slc-compile-19](#slc-compile-19)], when the request has been read [[slc-compile-17](#slc-compile-17)] [[slc-compile-18](#slc-compile-18)] after [[slc-compile-7](#slc-compile-7)] exits with status zero, Captain shall run:

> slc check definition runtime

Results:
- `ok`: The command exited with status zero. Output shall include `defaultRuntime: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `defaultRuntime: <standard output>`.

### slc-compile-9

When the selected destinations [[slc-compile-27](#slc-compile-27)] [[slc-compile-28](#slc-compile-28)] [[slc-compile-29](#slc-compile-29)] are ready after [[slc-compile-7](#slc-compile-7)] exits with status zero with a supplied runtime or [[slc-compile-8](#slc-compile-8)] exits with status zero with the default runtime [[slc-compile-24](#slc-compile-24)], Captain shall run:

> original='<original>'
> runtime='<runtime>'
> normalized='<normalized>'
> raw='<raw>'
> gears='<gears>'
> fsm='<fsm>'
> linked='<linked>'
> slc check input ${normalized:+--target "$normalized"} ${raw:+--target "$raw"} --target "$gears" --target "$fsm" --target "$linked" "$original" "$runtime"

Results:
- `ok`: The command exited with status zero. Output shall include `preflight: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `preflight: <standard output>`.

### slc-compile-10

While the input is raw or normalization is requested [[slc-compile-20](#slc-compile-20)] [[slc-compile-25](#slc-compile-25)], when [[slc-compile-9](#slc-compile-9)] exits with status zero, Captain shall call playbook `slc-normalize`:

> Source: <original>
> Target: <normalized>

### slc-compile-11

When [[slc-compile-9](#slc-compile-9)] exits with status zero without normalization [[slc-compile-20](#slc-compile-20)] [[slc-compile-25](#slc-compile-25)] or [[slc-compile-10](#slc-compile-10)] succeeds [[slc-compile-31](#slc-compile-31)], Captain shall call playbook `slc-text2gears`:

> Source: <source>
> Target: <gears-target>

### slc-compile-12

While optimizing [[slc-compile-21](#slc-compile-21)], when [[slc-compile-11](#slc-compile-11)] succeeds [[slc-compile-31](#slc-compile-31)], Captain shall call playbook `slc-prefix`:

> Source: <raw>
> Target: <gears>
> Upstream: <source>

### slc-compile-13

When [[slc-compile-11](#slc-compile-11)] succeeds [[slc-compile-31](#slc-compile-31)] without optimization [[slc-compile-21](#slc-compile-21)] or [[slc-compile-12](#slc-compile-12)] succeeds [[slc-compile-31](#slc-compile-31)], Captain shall call playbook `slc-gears2fsm`:

> Source: <gears>
> Target: <fsm>
> Runtime: <runtime>

### slc-compile-14

When [[slc-compile-13](#slc-compile-13)] succeeds [[slc-compile-31](#slc-compile-31)], Captain shall call playbook `slc-link`:

> Source: <fsm>
> Target: <linked>
> Runtime: <runtime>
> Original: <original>
> Link option: <link-option>

### slc-compile-15

While there is no target override [[slc-compile-36](#slc-compile-36)], when [[slc-compile-14](#slc-compile-14)] succeeds [[slc-compile-31](#slc-compile-31)], Captain shall run:

> source='<source>'
> runtime='<runtime>'
> rawInput='<raw-input>'
> exec 3>&1
> reason=$(slc playbook "$source" --complete --link "$runtime" ${rawInput:+--original "$rawInput"} 2>&1 >&3) || {
>   code=$?
>   printf %s "$reason" | node -e 'process.stdout.write(require("node:fs").readFileSync(0,"utf8").slice(0,4096))'
>   exit "$code"
> }

Results:
- `ok`: The command exited with status zero. Output shall include `completion: <standard output>`.
- `failed`: The command exited with a nonzero status. Output shall include `completion: <standard output>`.

### slc-compile-16

The host shall run the scripts and literal child calls [[slc-compile-7](#slc-compile-7)] [[slc-compile-8](#slc-compile-8)] [[slc-compile-9](#slc-compile-9)] [[slc-compile-10](#slc-compile-10)] [[slc-compile-11](#slc-compile-11)] [[slc-compile-12](#slc-compile-12)] [[slc-compile-13](#slc-compile-13)] [[slc-compile-14](#slc-compile-14)] [[slc-compile-15](#slc-compile-15)] in the specified order afresh on every request, handling paths, arguments and results without agent interpretation.

### slc-compile-17

When reading the request [[slc-compile-1](#slc-compile-1)] after [[slc-compile-7](#slc-compile-7)], `slc-compile` shall read it line by line, removing one leading `>` and its optional space per line if every nonblank line is quoted.

### slc-compile-18

`slc-compile` shall keep the literal remainder after each label [[slc-compile-1](#slc-compile-1)] and one space at line start in the lines read by [[slc-compile-17](#slc-compile-17)], taking the first match except for repeated link options.

### slc-compile-19

`slc-compile` shall treat empty optional values [[slc-compile-18](#slc-compile-18)] as omitted.

### slc-compile-20

`slc-compile` shall accept only yes or no for `Normalize:` [[slc-compile-18](#slc-compile-18)], defaulting to no when omitted [[slc-compile-19](#slc-compile-19)].

### slc-compile-21

`slc-compile` shall accept only yes or no for `Optimize:` [[slc-compile-18](#slc-compile-18)], defaulting to yes when omitted [[slc-compile-19](#slc-compile-19)].

### slc-compile-22

`slc-compile` shall retain each nonempty `Link option:` name=value line [[slc-compile-18](#slc-compile-18)] [[slc-compile-19](#slc-compile-19)] in order for [[slc-compile-14](#slc-compile-14)].

### slc-compile-23

`slc-compile` shall resolve paths from the session directory `directory` [[slc-compile-7](#slc-compile-7)], using the resolved `Source:` [[slc-compile-1](#slc-compile-1)] [[slc-compile-18](#slc-compile-18)] as `<original>` for [[slc-compile-9](#slc-compile-9)] [[slc-compile-10](#slc-compile-10)] [[slc-compile-14](#slc-compile-14)] and refusing line breaks in the directory or runtime path [[slc-compile-24](#slc-compile-24)] before any child call.

### slc-compile-24

`slc-compile` shall use the resolved `Runtime:` [[slc-compile-18](#slc-compile-18)] [[slc-compile-23](#slc-compile-23)] as `<runtime>` for [[slc-compile-9](#slc-compile-9)] [[slc-compile-13](#slc-compile-13)] [[slc-compile-14](#slc-compile-14)] [[slc-compile-15](#slc-compile-15)] or, when omitted [[slc-compile-19](#slc-compile-19)], the installed runtime kept as `defaultRuntime` by [[slc-compile-8](#slc-compile-8)].

### slc-compile-25

`slc-compile` shall derive the basename from the original filename [[slc-compile-23](#slc-compile-23)] as follows:
- For a filename ending in .md strip .text.md or .md from the filename.
- Otherwise strip only the last extension and always normalize the raw input [[slc-compile-10](#slc-compile-10)].

### slc-compile-26

When the basename [[slc-compile-25](#slc-compile-25)] is empty, `slc-compile` shall refuse the input [[slc-compile-3](#slc-compile-3)].

### slc-compile-27

`slc-compile` shall put products in basename.playbook under the session directory [[slc-compile-7](#slc-compile-7)], reusing the session directory itself when its name is basename.playbook and naming each file with the basename [[slc-compile-25](#slc-compile-25)] and its suffix [[slc-compile-28](#slc-compile-28)] subject to the override [[slc-compile-36](#slc-compile-36)].

### slc-compile-28

`slc-compile` shall select the following destinations for [[slc-compile-9](#slc-compile-9)] under [[slc-compile-27](#slc-compile-27)]:
- `<normalized>` for [[slc-compile-10](#slc-compile-10)] uses .text.md.
- `<raw>` for [[slc-compile-11](#slc-compile-11)] uses .gears.raw.md.
- `<gears>` for [[slc-compile-11](#slc-compile-11)] or [[slc-compile-12](#slc-compile-12)] uses .gears.md.
- `<fsm>` for [[slc-compile-13](#slc-compile-13)] uses .fsm.ts.
- `<linked>` for [[slc-compile-14](#slc-compile-14)] uses .playbook.ts unless overridden [[slc-compile-36](#slc-compile-36)].

### slc-compile-29

`slc-compile` shall check the selected destinations [[slc-compile-28](#slc-compile-28)] first in [[slc-compile-9](#slc-compile-9)] with `<normalized>` empty when normalization [[slc-compile-10](#slc-compile-10)] is skipped and `<raw>` empty when optimization [[slc-compile-21](#slc-compile-21)] is skipped.

### slc-compile-30

`slc-compile` shall send each child [[slc-compile-10](#slc-compile-10)] [[slc-compile-11](#slc-compile-11)] [[slc-compile-12](#slc-compile-12)] [[slc-compile-13](#slc-compile-13)] [[slc-compile-14](#slc-compile-14)] the labelled lines, one per value, using absolute paths [[slc-compile-23](#slc-compile-23)] [[slc-compile-24](#slc-compile-24)] [[slc-compile-27](#slc-compile-27)] [[slc-compile-28](#slc-compile-28)] [[slc-compile-36](#slc-compile-36)].

### slc-compile-31

`slc-compile` shall advance from each child [[slc-compile-10](#slc-compile-10)] [[slc-compile-11](#slc-compile-11)] [[slc-compile-12](#slc-compile-12)] [[slc-compile-13](#slc-compile-13)] [[slc-compile-14](#slc-compile-14)] only on a successful terminal returning `{status: 'compiled', target}` with exactly the requested target [[slc-compile-30](#slc-compile-30)], using the returned `target` path thereafter.

### slc-compile-32

`slc-compile` shall use the `target` returned by [[slc-compile-10](#slc-compile-10)] under [[slc-compile-31](#slc-compile-31)] as the effective Source `<source>` for [[slc-compile-11](#slc-compile-11)] [[slc-compile-12](#slc-compile-12)] [[slc-compile-15](#slc-compile-15)], otherwise the original [[slc-compile-23](#slc-compile-23)].

### slc-compile-33

`slc-compile` shall use the raw GEARS destination [[slc-compile-28](#slc-compile-28)] as `<gears-target>` in [[slc-compile-11](#slc-compile-11)] when optimizing [[slc-compile-21](#slc-compile-21)], passing the returned `target` [[slc-compile-31](#slc-compile-31)] as `<raw>` to [[slc-compile-12](#slc-compile-12)], and otherwise use the .gears.md destination and pass the returned `target` as final `<gears>` to [[slc-compile-13](#slc-compile-13)].

### slc-compile-34

When [[slc-compile-12](#slc-compile-12)] succeeds [[slc-compile-31](#slc-compile-31)], `slc-compile` shall use its returned `target` as final `<gears>` for [[slc-compile-13](#slc-compile-13)].

### slc-compile-35

When [[slc-compile-13](#slc-compile-13)] succeeds [[slc-compile-31](#slc-compile-31)], `slc-compile` shall use its returned `target` as `<fsm>` for [[slc-compile-14](#slc-compile-14)].

### slc-compile-36

When a `Target:` override [[slc-compile-18](#slc-compile-18)] [[slc-compile-19](#slc-compile-19)] is supplied, `slc-compile` shall use its resolved path [[slc-compile-23](#slc-compile-23)] for the linked file in [[slc-compile-9](#slc-compile-9)] [[slc-compile-14](#slc-compile-14)] and skip completion [[slc-compile-15](#slc-compile-15)] even at the usual path.

### slc-compile-37

`slc-compile` shall include the `Original:` line in [[slc-compile-14](#slc-compile-14)] only without an override [[slc-compile-36](#slc-compile-36)].

### slc-compile-38

`slc-compile` shall include the `Link option:` line in [[slc-compile-14](#slc-compile-14)] once per retained value [[slc-compile-22](#slc-compile-22)] in order, substituting that value for `<link-option>`.

### slc-compile-39

`slc-compile` shall supply the original input [[slc-compile-23](#slc-compile-23)] as `<raw-input>` to [[slc-compile-15](#slc-compile-15)] only after normalization [[slc-compile-10](#slc-compile-10)] [[slc-compile-31](#slc-compile-31)], leaving it empty otherwise.

### slc-compile-44

When [[slc-compile-14](#slc-compile-14)] succeeds [[slc-compile-31](#slc-compile-31)], `slc-compile` shall use its returned `target` as `linked`.

## Verification

### slc-compile-40

While the session already contains the product directory [[slc-compile-27](#slc-compile-27)], when the caller repeats a fully quoted request [[slc-compile-1](#slc-compile-1)] with a relative .text.md Source followed by another Source line and empty optional values [[slc-compile-19](#slc-compile-19)], the run shall show the following successful sequence:
- Start afresh without agent interpretation [[slc-compile-16](#slc-compile-16)], obtain the session directory [[slc-compile-7](#slc-compile-7)], remove one quote level [[slc-compile-17](#slc-compile-17)] and resolve the first Source [[slc-compile-18](#slc-compile-18)] [[slc-compile-23](#slc-compile-23)].
- Select the installed runtime [[slc-compile-8](#slc-compile-8)] [[slc-compile-24](#slc-compile-24)], strip .text.md [[slc-compile-25](#slc-compile-25)] and check the destinations [[slc-compile-9](#slc-compile-9)] [[slc-compile-28](#slc-compile-28)] [[slc-compile-29](#slc-compile-29)] in the reused directory [[slc-compile-27](#slc-compile-27)] with normalization off [[slc-compile-20](#slc-compile-20)] and optimization on [[slc-compile-21](#slc-compile-21)].
- Send absolute paths on separate labelled lines [[slc-compile-30](#slc-compile-30)] to `slc-text2gears` [[slc-compile-11](#slc-compile-11)] with the original as effective Source [[slc-compile-32](#slc-compile-32)], then `slc-prefix` [[slc-compile-12](#slc-compile-12)] with the returned raw path [[slc-compile-33](#slc-compile-33)], `slc-gears2fsm` [[slc-compile-13](#slc-compile-13)] with the returned final GEARS [[slc-compile-34](#slc-compile-34)] and `slc-link` [[slc-compile-14](#slc-compile-14)] with the returned FSM [[slc-compile-35](#slc-compile-35)] and Original [[slc-compile-37](#slc-compile-37)], using matching compiled results [[slc-compile-31](#slc-compile-31)].
- Complete [[slc-compile-15](#slc-compile-15)] without a raw input [[slc-compile-39](#slc-compile-39)] and return the compiled paths [[slc-compile-2](#slc-compile-2)] including both optional paths when both are printed.

### slc-compile-41

When the caller supplies a non-Markdown file with multiple extensions, Normalize set to no, Optimize set to no, an explicit runtime and repeated link options including an empty one, the run shall show these cases on matching child successes [[slc-compile-31](#slc-compile-31)]:
- Both cases — obtain the directory [[slc-compile-7](#slc-compile-7)], strip only the last extension [[slc-compile-25](#slc-compile-25)], check destinations [[slc-compile-9](#slc-compile-9)] [[slc-compile-29](#slc-compile-29)] with the supplied runtime [[slc-compile-24](#slc-compile-24)], call `slc-normalize` [[slc-compile-10](#slc-compile-10)], then `slc-text2gears` [[slc-compile-11](#slc-compile-11)] with the returned effective Source [[slc-compile-32](#slc-compile-32)] and final GEARS destination [[slc-compile-33](#slc-compile-33)], then `slc-gears2fsm` [[slc-compile-13](#slc-compile-13)] and `slc-link` [[slc-compile-14](#slc-compile-14)] with each nonempty option in order [[slc-compile-22](#slc-compile-22)] [[slc-compile-38](#slc-compile-38)].
- Override at the usual path — omit Original [[slc-compile-37](#slc-compile-37)], skip completion [[slc-compile-36](#slc-compile-36)] and return the compiled paths [[slc-compile-2](#slc-compile-2)] without entry or manifest.
- No override — include Original [[slc-compile-37](#slc-compile-37)], complete [[slc-compile-15](#slc-compile-15)] with the raw input [[slc-compile-39](#slc-compile-39)] and return the compiled paths [[slc-compile-2](#slc-compile-2)] without entry or manifest if neither is printed.

### slc-compile-42

When a request [[slc-compile-1](#slc-compile-1)] specifies normalization for a .md file and an alternate linked target, the run shall obtain the directory [[slc-compile-7](#slc-compile-7)] and default runtime [[slc-compile-8](#slc-compile-8)], check the overridden destination [[slc-compile-9](#slc-compile-9)] [[slc-compile-36](#slc-compile-36)], call `slc-normalize` [[slc-compile-10](#slc-compile-10)], `slc-text2gears` [[slc-compile-11](#slc-compile-11)], `slc-prefix` [[slc-compile-12](#slc-compile-12)] with the effective Source [[slc-compile-32](#slc-compile-32)], `slc-gears2fsm` [[slc-compile-13](#slc-compile-13)] and `slc-link` [[slc-compile-14](#slc-compile-14)] in order on matching successes [[slc-compile-31](#slc-compile-31)] and return the compiled paths with the alternate linked file [[slc-compile-44](#slc-compile-44)] [[slc-compile-2](#slc-compile-2)].

### slc-compile-43

While a request is being processed under [[slc-compile-1](#slc-compile-1)], when a failure, refusal or interruption occurs, the run shall leave files in place [[slc-compile-6](#slc-compile-6)] and show the applicable outcome:
- Missing or empty Source [[slc-compile-1](#slc-compile-1)], invalid Normalize [[slc-compile-20](#slc-compile-20)] or Optimize [[slc-compile-21](#slc-compile-21)], or empty basename [[slc-compile-26](#slc-compile-26)] — return the failed step and concrete reason [[slc-compile-3](#slc-compile-3)].
- Nonzero exit from [[slc-compile-7](#slc-compile-7)], [[slc-compile-8](#slc-compile-8)], [[slc-compile-9](#slc-compile-9)] or [[slc-compile-15](#slc-compile-15)] — return the failed step and concrete reason including kept diagnostics [[slc-compile-3](#slc-compile-3)].
- Unexpected child result, including a different target or a compiled result from a failure terminal [[slc-compile-31](#slc-compile-31)] — return the failed step and concrete reason [[slc-compile-3](#slc-compile-3)].
- Child refusal, including from a failure terminal — relay the refusal unchanged [[slc-compile-4](#slc-compile-4)].
- Abort or host error — stop without manufacturing a result [[slc-compile-5](#slc-compile-5)].
