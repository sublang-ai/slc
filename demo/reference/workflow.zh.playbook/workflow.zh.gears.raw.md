# workflow-zh: 编码者和审查者协作完成输入的任务

## 意图

编码者和审查者通过修改代码、提交和审查来完成输入的任务。
审查没有任何问题时成功结束，第二次审查仍有问题时完成该次循环后失败结束并报告问题。

Roles:

- `编码者`
- `审查者`

## 外部行为

### workflow-zh-1

调用方应向 `workflow.zh` 输入要完成的任务。

### workflow-zh-2

当审查者在 [[workflow-zh-7](#workflow-zh-7)] 中没有发现任何问题时，`workflow.zh` 应成功结束。

### workflow-zh-3

如果第二次审查 [[workflow-zh-7](#workflow-zh-7)] 仍有问题，当编码者完成该次循环的提交 [[workflow-zh-11](#workflow-zh-11)] 时，`workflow.zh` 应以失败结束。

### workflow-zh-4

当 `workflow.zh` 因第二次审查仍有问题而失败结束 [[workflow-zh-3](#workflow-zh-3)] 时，`workflow.zh` 应向调用方报告第二次审查 [[workflow-zh-7](#workflow-zh-7)] 提出的问题 `issues`。

## 内部行为

### workflow-zh-5

当工作流收到任务 [[workflow-zh-1](#workflow-zh-1)] 时，Captain shall run:

> [ -e .git ] || git init

Results:
- `ok`: 命令以零状态退出。
- `failed`: 命令以非零状态退出。

### workflow-zh-6

当确保当前目录本身是 Git 仓库根目录的命令 [[workflow-zh-5](#workflow-zh-5)] 以零状态退出时，Captain shall prompt 编码者:

> 按以下任务要求修改当前目录的代码并提交到 Git。
> > <boss-intent>

### workflow-zh-7

当编码者完成首次提交 [[workflow-zh-6](#workflow-zh-6)] 或完成第一次审查后的再次提交 [[workflow-zh-11](#workflow-zh-11)] 时，Captain shall prompt 审查者:

> 对刚提交的 commit 进行 review，提出合理问题，交回给编码者判断。
> 任务要求如下。
> > <boss-intent>

Results:
- `clean`: 审查没有发现任何问题。
- `hasIssues`: 审查提出了合理问题。Output shall include `issues: <verbatim final text>`.

### workflow-zh-8

当审查者在 [[workflow-zh-7](#workflow-zh-7)] 中提出问题时，Captain shall prompt 编码者:

> 判断接受还是拒绝以下审查问题，讲清楚原因。
> > <issues>

Results:
- `accepted`: 编码者接受全部问题并说明了原因。Output shall include `judgment: <verbatim final text>`.
- `disputed`: 编码者拒绝了部分或全部问题并说明了原因。Output shall include `judgment: <verbatim final text>`.

### workflow-zh-9

如果本次审查中编码者已判断不足三次，当编码者在 [[workflow-zh-8](#workflow-zh-8)] 或 [[workflow-zh-10](#workflow-zh-10)] 中作出仍有分歧的判断时，Captain shall prompt 审查者:

> 根据本次审查的问题和编码者的判断，说明是否同意该判断。
> 如仍有分歧，提出争论意见交回编码者判断。
> > <issues>
> > <judgment>

Results:
- `agreed`: 审查者同意编码者的判断。
- `countered`: 审查者仍有异议并提出争论意见。Output shall include `objection: <verbatim final text>`.

### workflow-zh-10

当审查者在 [[workflow-zh-9](#workflow-zh-9)] 中提出争论意见时，Captain shall prompt 编码者:

> 结合本次审查的问题、上次判断和审查者的争论意见，重新判断接受还是拒绝，讲清楚原因。
> > <issues>
> > <judgment>
> > <objection>

Results:
- `agreed`: 编码者与审查者达成一致并说明了原因。Output shall include `judgment: <verbatim final text>`.
- `disputed`: 编码者说明了判断原因，双方仍有分歧。Output shall include `judgment: <verbatim final text>`.

### workflow-zh-11

当编码者接受全部问题 [[workflow-zh-8](#workflow-zh-8)]、审查者同意判断 [[workflow-zh-9](#workflow-zh-9)]、编码者重新判断后达成一致 [[workflow-zh-10](#workflow-zh-10)] 或编码者作出第三次判断 [[workflow-zh-10](#workflow-zh-10)] 时，Captain shall prompt 编码者:

> 按以下审查问题的最终判断修改代码并再次提交到 Git。
> 若结论无需修改，则提交一个空 commit。
> > <issues>
> > <judgment>

### workflow-zh-12

`workflow.zh` 应将每次审查 [[workflow-zh-7](#workflow-zh-7)] 后的争论限制在两轮以内，每轮由审查者回应 [[workflow-zh-9](#workflow-zh-9)] 和编码者重新判断 [[workflow-zh-10](#workflow-zh-10)] 组成。

### workflow-zh-13

当编码者从首次判断 [[workflow-zh-8](#workflow-zh-8)] 起作出本次审查的第三次判断 [[workflow-zh-10](#workflow-zh-10)] 时，`workflow.zh` 应以该次判断为再次提交 [[workflow-zh-11](#workflow-zh-11)] 的结论，不再争论 [[workflow-zh-12](#workflow-zh-12)]。

### workflow-zh-14

`workflow.zh` 应将审查 [[workflow-zh-7](#workflow-zh-7)] 的循环次数限制在两次以内，包含首次审查。

## 验证

### workflow-zh-15

当调用方输入任务 [[workflow-zh-1](#workflow-zh-1)] 时，运行应在准备命令 [[workflow-zh-5](#workflow-zh-5)] 成功后依次向编码者 [[workflow-zh-6](#workflow-zh-6)] 和审查者 [[workflow-zh-7](#workflow-zh-7)] 发送提示，并按以下情况结束：

- 首次审查无问题：直接成功结束 [[workflow-zh-2](#workflow-zh-2)]。
- 首次审查有问题且编码者全部接受：依次向编码者 [[workflow-zh-8](#workflow-zh-8)]、编码者 [[workflow-zh-11](#workflow-zh-11)] 和审查者 [[workflow-zh-7](#workflow-zh-7)] 发送提示，第二次审查无问题时成功结束 [[workflow-zh-2](#workflow-zh-2)]。
- 首次审查有分歧且审查者同意编码者的判断：依次向编码者 [[workflow-zh-8](#workflow-zh-8)]、审查者 [[workflow-zh-9](#workflow-zh-9)]、编码者 [[workflow-zh-11](#workflow-zh-11)] 和审查者 [[workflow-zh-7](#workflow-zh-7)] 发送提示，第二次审查无问题时成功结束 [[workflow-zh-2](#workflow-zh-2)]。

### workflow-zh-16

当调用方输入任务 [[workflow-zh-1](#workflow-zh-1)] 时，运行应在首次审查连续两轮争论未达成一致、第二次审查仍有问题且编码者全部接受的情形下呈现以下调用顺序和结果：

- 准备命令 [[workflow-zh-5](#workflow-zh-5)] 成功后依次向编码者 [[workflow-zh-6](#workflow-zh-6)]、审查者 [[workflow-zh-7](#workflow-zh-7)] 和编码者 [[workflow-zh-8](#workflow-zh-8)] 发送提示。
- 两轮中每轮依次向审查者 [[workflow-zh-9](#workflow-zh-9)] 和编码者 [[workflow-zh-10](#workflow-zh-10)] 发送提示 [[workflow-zh-12](#workflow-zh-12)]。
- 第三次判断后直接向编码者 [[workflow-zh-11](#workflow-zh-11)] 发送以该次判断为结论的提示 [[workflow-zh-13](#workflow-zh-13)]，再向审查者 [[workflow-zh-7](#workflow-zh-7)] 发送提示。
- 第二次审查后依次向编码者 [[workflow-zh-8](#workflow-zh-8)] 和编码者 [[workflow-zh-11](#workflow-zh-11)] 发送提示，不再发起审查 [[workflow-zh-14](#workflow-zh-14)]，完成提交后失败结束 [[workflow-zh-3](#workflow-zh-3)] 并报告第二次审查提出的问题 [[workflow-zh-4](#workflow-zh-4)]。
