Roles:

- Coder
- Reviewer

# Coding and review

Coder and Reviewer carry out the input task as two agents.

Before work begins, make sure the current directory is the root of its own Git repository (`$`):

> [ -e .git ] || git init

1. Coder modifies the code in the current directory as the task requires and commits it to Git.
2. Reviewer reviews the resulting commit and raises reasonable findings, handing them back to Coder to judge.
3. Coder may accept or reject the findings, but must explain why.
4. The two agents argue until they reach agreement (arguing no more than 2 rounds, i.e. after the 3rd judgment in total they stop arguing, and that judgment is final).
5. Coder is responsible for changing the code according to the conclusion and committing again, with an empty commit if the conclusion changes nothing.

Repeat from step 2 until Reviewer raises no findings, then finish successfully.
No more than 2 loops, the first review included: if the second review also raises findings, complete that loop, then stop with a failure that reports those findings.
