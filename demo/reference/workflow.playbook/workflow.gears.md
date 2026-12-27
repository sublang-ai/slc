# workflow-text: Coding and review

## Intent

Coder and Reviewer carry out the input task as two agents.
The workflow succeeds on a review without findings or fails after completing a second loop with findings.

Roles:

- Coder
- Reviewer

## External Behavior

### workflow-text-1

The caller shall supply the input task.

### workflow-text-2

When Reviewer raises no findings [[workflow-text-6](#workflow-text-6)], `workflow.text` shall finish successfully.

### workflow-text-3

While the second review has raised findings [[workflow-text-6](#workflow-text-6)], when Coder completes that loop's commit [[workflow-text-10](#workflow-text-10)], `workflow.text` shall stop with a failure reporting the second review's `findings` [[workflow-text-6](#workflow-text-6)].

## Internal Behavior

### workflow-text-4

When the workflow starts, Captain shall run:

> [ -e .git ] || git init

Results:
- `ready`: The command exited with status zero.
- `failed`: The command exited with a nonzero status.

### workflow-text-5

When repository setup [[workflow-text-4](#workflow-text-4)] exits with status zero for the supplied task [[workflow-text-1](#workflow-text-1)], Captain shall prompt Coder:

> Modify the code in the current directory as the input task requires.
> Commit it to Git.
>
> > <boss-intent>

### workflow-text-6

When Coder makes the initial commit [[workflow-text-5](#workflow-text-5)] or the first loop's follow-up commit [[workflow-text-10](#workflow-text-10)], Captain shall prompt Reviewer:

> Review the resulting commit.
> Raise reasonable findings for Coder to judge.

Results:
- `clean`: Reviewer raised no findings.
- `withFindings`: Reviewer raised findings. Output shall include `findings: <verbatim final text>`.

### workflow-text-7

When Reviewer raises findings [[workflow-text-6](#workflow-text-6)], Captain shall prompt Coder:

> Judge the following findings.
> You may accept or reject them, but explain why.
>
> > <findings>

Results:
- `agreed`: Coder's explained judgment agrees with Reviewer. Output shall include `judgment: <verbatim final text>`.
- `disputed`: Coder's explained judgment leaves disagreement with Reviewer. Output shall include `judgment: <verbatim final text>`.

### workflow-text-8

While fewer than three judgments have been made in this loop [[workflow-text-11](#workflow-text-11)], when Coder's initial judgment [[workflow-text-7](#workflow-text-7)] or revised judgment [[workflow-text-9](#workflow-text-9)] leaves disagreement, Captain shall prompt Reviewer:

> Consider Coder's judgment on your findings.
> State whether you agree and argue any remaining disagreement.
>
> > <judgment>

Results:
- `agreed`: Reviewer agreed with Coder's judgment.
- `disputed`: Reviewer argued against Coder's judgment. Output shall include `argument: <verbatim final text>`.

### workflow-text-9

When Reviewer disputes Coder's judgment [[workflow-text-8](#workflow-text-8)] on the findings [[workflow-text-6](#workflow-text-6)], Captain shall prompt Coder:

> Reconsider the findings in light of Reviewer's argument.
> Explain why you accept or reject the findings.
>
> > <findings>
>
> > <argument>

Results:
- `agreed`: Coder's explained judgment agrees with Reviewer. Output shall include `judgment: <verbatim final text>`.
- `disputed`: Coder's explained judgment leaves disagreement with Reviewer. Output shall include `judgment: <verbatim final text>`.

### workflow-text-10

While findings [[workflow-text-6](#workflow-text-6)] are under consideration, when Coder reaches agreement with Reviewer [[workflow-text-7](#workflow-text-7)] [[workflow-text-9](#workflow-text-9)], Reviewer agrees with Coder [[workflow-text-8](#workflow-text-8)], or Coder gives a third judgment [[workflow-text-9](#workflow-text-9)] without agreement [[workflow-text-11](#workflow-text-11)], Captain shall prompt Coder:

> Change the code according to the conclusion on the following findings.
> Commit again, with an empty commit if the conclusion changes nothing.
>
> > <findings>
>
> > <judgment>

### workflow-text-11

`workflow.text` shall limit argument in each review loop to two rounds of Reviewer's argument [[workflow-text-8](#workflow-text-8)] and Coder's reconsideration [[workflow-text-9](#workflow-text-9)], making the third judgment counting the initial judgment [[workflow-text-7](#workflow-text-7)] final.

### workflow-text-12

`workflow.text` shall limit the run to two review loops [[workflow-text-6](#workflow-text-6)] including the first review.

## Verification

### workflow-text-13

When the caller supplies a task [[workflow-text-1](#workflow-text-1)], the run shall show the following sequence for a clean first review:

1. Repository setup [[workflow-text-4](#workflow-text-4)] exits with status zero.
2. Coder receives the task prompt [[workflow-text-5](#workflow-text-5)], then Reviewer receives the review prompt [[workflow-text-6](#workflow-text-6)].
3. The run returns success immediately [[workflow-text-2](#workflow-text-2)].

### workflow-text-14

While the first review [[workflow-text-6](#workflow-text-6)] has raised findings, when Coder receives the judgment prompt [[workflow-text-7](#workflow-text-7)], the run shall show the following prompt sequences and outcomes:

| Case | Subsequent prompts and outcome |
| --- | --- |
| Initial agreement, clean second review | Coder [[workflow-text-10](#workflow-text-10)], then Reviewer [[workflow-text-6](#workflow-text-6)], then success [[workflow-text-2](#workflow-text-2)]. |
| Reviewer agrees after initial disagreement, clean second review | Reviewer [[workflow-text-8](#workflow-text-8)], Coder [[workflow-text-10](#workflow-text-10)], then Reviewer [[workflow-text-6](#workflow-text-6)], then success [[workflow-text-2](#workflow-text-2)]. |
| Persistent disagreement in both reviews | Two pairs of Reviewer [[workflow-text-8](#workflow-text-8)] and Coder [[workflow-text-9](#workflow-text-9)] prompts, then Coder [[workflow-text-10](#workflow-text-10)] immediately after the third judgment [[workflow-text-11](#workflow-text-11)]. The second review [[workflow-text-6](#workflow-text-6)] prompts Coder [[workflow-text-7](#workflow-text-7)] and repeats the same two pairs and follow-up prompt. The run ends without a third review [[workflow-text-12](#workflow-text-12)] and returns failure with the second review's findings [[workflow-text-3](#workflow-text-3)]. |
