import { assign, fromPromise, setup } from 'xstate'

export const concurrentRoleSets = [] as const
export type MachineInput = void
export type MachineOutput = { issues: string } | { issues?: never }

const leaves = {
  implement: { sourceItem: 'workflow-zh-6', role: '编码者' },
  review: { sourceItem: 'workflow-zh-7', role: '审查者' },
  judge: { sourceItem: 'workflow-zh-8', role: '编码者' },
  debate: { sourceItem: 'workflow-zh-9', role: '审查者' },
  reconsider: { sourceItem: 'workflow-zh-10', role: '编码者' },
  commit: { sourceItem: 'workflow-zh-11', role: '编码者' },
} as const
type Leaf = keyof typeof leaves
type Work = Leaf | 'prepare'
type Role = typeof leaves[Leaf]['role']
type PendingBossQuestion = {
  questionId: Leaf
  resumeStateId: Leaf
  sourceItem: string
  asker: { kind: 'role'; roleId: Role }
  question: string
}
type Continuation = {
  pendingBossQuestion?: PendingBossQuestion
  bossReply?: string
}
export type PlayerInput = Continuation & {
  stateId: Leaf
  role: Role
  sourceItem: string
  prompt: string
  result: Readonly<Record<string, string>>
  bossIntent?: string
  issues?: string
  judgment?: string
  objection?: string
}
export type PlayerOutput =
  | { guard: 'done' }
  | { guard: 'clean' }
  | { guard: 'hasIssues'; issues: string }
  | { guard: 'accepted'; judgment: string }
  | { guard: 'disputed'; judgment: string }
  | { guard: 'agreed'; judgment: string }
  | { guard: 'agreed' }
  | { guard: 'countered'; objection: string }
  | { guard: 'needsBossReply'; question: string }
export type ScriptInput = {
  stateId: 'prepare'
  sourceItem: string
  command: string
  values: Readonly<Record<string, string | undefined>>
  result: { ok: string; failed: string }
}
export type ScriptOutput =
  | { guard: 'ok'; exitStatus: number }
  | { guard: 'failed'; exitStatus: number }

type Context = Continuation & {
  bossIntent?: string
  work?: Work
  review: number
  judgments: number
  issues?: string
  judgment?: string
  objection?: string
  lastError?: { name: string; message: string }
}
type Events =
  | { type: 'BOSS_INTENT'; bossIntent: string }
  | { type: 'BOSS_INTERRUPT'; targetId: Work | 'ready' }
  | { type: 'BOSS_REPLY'; answer: string; questionId?: string }

const text = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0
function exact(v: unknown, keys: string[]): v is Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const proto = Object.getPrototypeOf(v)
  return (proto === null || proto === Object.prototype) &&
    Reflect.ownKeys(v).length === keys.length && keys.every(key => {
      const d = Object.getOwnPropertyDescriptor(v, key)
      return d?.enumerable && 'value' in d
    })
}
function output(event: unknown) {
  return event && typeof event === 'object' && 'output' in event ? event.output : undefined
}
function valid(event: unknown, guard: string, field?: string) {
  const v = output(event)
  return exact(v, field ? ['guard', field] : ['guard']) && v.guard === guard &&
    (!field || text(v[field]))
}
function payload(event: unknown, field: string) {
  const v = output(event)
  if (exact(v, ['guard', field]) && text(v[field])) return v[field]
  return undefined
}
function scriptResult(event: unknown, guard: 'ok' | 'failed') {
  const v = output(event)
  return exact(v, ['guard', 'exitStatus']) && v.guard === guard &&
    typeof v.exitStatus === 'number' && Number.isInteger(v.exitStatus) &&
    (guard === 'ok' ? v.exitStatus === 0 : v.exitStatus > 0)
}
function state(id: string, description: string, role?: Role, terminal?: 'success' | 'failure') {
  return { id, description, meta: { playbook: {
    stateId: id, description, ...(role ? { role } : {}), ...(terminal ? { terminal } : {})
  } } }
}
function available(c: Context, id: Work) {
  if (!text(c.bossIntent)) return false
  if (id === 'prepare') return true
  if (id !== c.work || ![1, 2].includes(c.review)) return false
  if (id === 'implement' || id === 'review') return true
  if (!text(c.issues)) return false
  if (id === 'judge') return c.judgments === 0
  if (!text(c.judgment)) return false
  if (id === 'commit') return [1, 2, 3].includes(c.judgments)
  return [1, 2].includes(c.judgments) && (id === 'debate' || text(c.objection))
}
function bossInterrupts(ids: readonly (Work | 'ready')[]) {
  return ids.map(id => ({
    target: '#' + id, reenter: true,
    guard: ({ context, event }: { context: Context; event: Events }) =>
      event.type === 'BOSS_INTERRUPT' && event.targetId === id &&
      (id === 'ready' || available(context, id)),
    actions: id === 'ready' || id === 'prepare' ? 'restart' as const : 'clearBossReplyContext' as const
  }))
}
function resumableStates(ids: readonly Leaf[]) {
  return ids.map(id => ({
    target: '#' + id,
    guard: ({ context, event }: { context: Context; event: Events }) => {
      const q = context.pendingBossQuestion
      return event.type === 'BOSS_REPLY' && text(event.answer) &&
        (event.questionId === undefined || event.questionId === id) &&
        q?.questionId === id && q.resumeStateId === id && text(q.question) &&
        q.sourceItem === leaves[id].sourceItem && q.asker?.kind === 'role' &&
        q.asker.roleId === leaves[id].role && available(context, id)
    },
    actions: 'answer' as const
  }))
}
function continuation(c: Context, id: Leaf): Continuation {
  return c.pendingBossQuestion?.resumeStateId === id && text(c.bossReply)
    ? { pendingBossQuestion: c.pendingBossQuestion, bossReply: c.bossReply } : {}
}
const clearBossReplyContext = { pendingBossQuestion: undefined, bossReply: undefined }
const fresh = (bossIntent?: string): Context => ({
  ...clearBossReplyContext, bossIntent, review: 1, judgments: 0,
  work: undefined, issues: undefined, judgment: undefined, objection: undefined, lastError: undefined
})
const start = {
  target: '#prepare',
  guard: ({ event }: { event: Events }) => event.type === 'BOSS_INTENT' && text(event.bossIntent),
  actions: 'start' as const
}
const invalid = { target: '#failed', actions: 'invalid' } as const
const onError = { target: '#failed', actions: 'rememberError' } as const
type Marker = { source: string; target: string; acceptedOutcome: string }
function accept(source: Leaf, acceptedOutcome: PlayerOutput['guard'], target: string,
                field?: string, condition?: (c: Context) => boolean) {
  return {
    target: '#' + target,
    guard: ({ event, context }: { event: unknown; context: Context }) =>
      valid(event, acceptedOutcome, field) && available(context, source) && (!condition || condition(context)),
    actions: [
      { type: 'playbook.acceptedOutcome' as const, params: { source, target, acceptedOutcome } },
      ...(acceptedOutcome === 'needsBossReply'
        ? [{ type: 'setPendingBossQuestion' as const, params: { source } }]
        : ['clearBossReplyContext' as const, { type: 'advance' as const, params: { source, target, acceptedOutcome } }])
    ]
  }
}
const ask = (source: Leaf) => accept(source, 'needsBossReply', 'awaitBossReply', 'question')
export const workflowMachine = setup({
  types: {} as { context: Context; events: Events; input: MachineInput; output: MachineOutput },
  actors: {
    player: fromPromise<PlayerOutput, PlayerInput>(async () => { throw new Error('player actor must be provided by the runner') }),
    script: fromPromise<ScriptOutput, ScriptInput>(async () => { throw new Error('script actor must be provided by the runner') })
  },
  actions: {
    'playbook.acceptedOutcome': (_args, _params: Marker) => undefined,
    start: assign(({ event }) => event.type === 'BOSS_INTENT' ? fresh(event.bossIntent) : {}),
    restart: assign(({ context, event }) => fresh(event.type === 'BOSS_INTERRUPT' && event.targetId === 'prepare' ? context.bossIntent : undefined)),
    clearBossReplyContext: assign({ ...clearBossReplyContext, lastError: undefined }),
    answer: assign(({ event }) => event.type === 'BOSS_REPLY' ? { bossReply: event.answer } : {}),
    setPendingBossQuestion: assign(({ event }, { source }: { source: Leaf }) => ({
      bossReply: undefined,
      pendingBossQuestion: {
        questionId: source, resumeStateId: source, sourceItem: leaves[source].sourceItem,
        asker: { kind: 'role' as const, roleId: leaves[source].role },
        question: payload(event, 'question')!
      }
    })),
    advance: assign(({ context, event }, { source, target }: Marker): Partial<Context> => {
      switch (source) {
        case 'review': return { issues: payload(event, 'issues') }
        case 'judge':
        case 'reconsider': return {
          judgment: payload(event, 'judgment'), judgments: context.judgments + 1, objection: undefined
        }
        case 'debate': return { objection: payload(event, 'objection') }
        case 'commit': return target === 'review'
          ? { review: 2, judgments: 0, issues: undefined, judgment: undefined, objection: undefined }
          : { judgment: undefined, objection: undefined }
        default: return {}
      }
    }),
    invalid: assign(() => ({
      ...clearBossReplyContext, lastError: { name: 'InvalidResult', message: 'Invalid result or reply' }
    })),
    rememberError: assign(({ event }) => {
      const e = 'error' in event ? event.error : undefined
      return { ...clearBossReplyContext, lastError: e instanceof Error
        ? { name: e.name, message: e.message }
        : { name: 'Error', message: typeof e === 'string' ? e : 'Invocation failed' } }
    })
  }
}).createMachine({
  id: 'workflow.zh',
  initial: 'ready',
  context: () => fresh(),
  output: ({ context }) => context.review === 2 && text(context.issues) ? { issues: context.issues } : {},
  on: { BOSS_INTERRUPT: bossInterrupts(['ready', 'prepare', 'implement', 'review', 'judge', 'debate', 'reconsider', 'commit']) },
  states: {
    ready: {
      ...state('ready', '等待输入任务。'), tags: 'playbook.parked',
      on: { BOSS_INTENT: start }
    },
    prepare: {
      ...state('prepare', '确保当前目录是 Git 仓库根目录。'), tags: 'playbook.busy',
      entry: assign({ work: 'prepare' as const }),
      invoke: {
        src: 'script',
        input: (): ScriptInput => ({
          stateId: 'prepare', sourceItem: 'workflow-zh-5',
          command: '[ -e .git ] || git init', values: {},
          result: { ok: '命令以零状态退出。', failed: '命令以非零状态退出。' }
        }),
        onDone: [
          { guard: ({ event }) => scriptResult(event, 'ok'), target: 'implement' },
          { guard: ({ event }) => scriptResult(event, 'failed'), target: 'failed',
            actions: assign(({ event }) => ({ lastError: { name: 'ScriptError', message: 'Exit ' + event.output.exitStatus } })) },
          invalid
        ],
        onError
      }
    },
    implement: {
      ...state('implement', '修改代码并提交。', '编码者'),
      tags: 'playbook.busy',
      entry: assign({ work: 'implement' as const }),
      invoke: {
        src: 'player',
        input: ({ context }): PlayerInput => ({
          stateId: 'implement', sourceItem: 'workflow-zh-6', role: '编码者',
          prompt: "按以下任务要求修改当前目录的代码并提交到 Git。\n> <boss-intent>",
          bossIntent: context.bossIntent,
          ...continuation(context, 'implement'),
          result: {
            done: "The acting agent completed the behavior.",
            needsBossReply: "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`."
          }
        }),
        onDone: [
          accept('implement', 'done', 'review'),
          ask('implement'), invalid
        ],
        onError
      }
    },
    review: {
      ...state('review', '审查提交。', '审查者'),
      tags: 'playbook.busy',
      entry: assign({ work: 'review' as const }),
      invoke: {
        src: 'player',
        input: ({ context }): PlayerInput => ({
          stateId: 'review', sourceItem: 'workflow-zh-7', role: '审查者',
          prompt: "对刚提交的 commit 进行 review，提出合理问题，交回给编码者判断。\n任务要求如下。\n> <boss-intent>",
          bossIntent: context.bossIntent,
          ...continuation(context, 'review'),
          result: {
            clean: "审查没有发现任何问题。",
            hasIssues: "审查提出了合理问题。Output shall include `issues: <verbatim final text>`.",
            needsBossReply: "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`."
          }
        }),
        onDone: [
          accept('review', 'clean', 'done'),
          accept('review', 'hasIssues', 'judge', 'issues'),
          ask('review'), invalid
        ],
        onError
      }
    },
    judge: {
      ...state('judge', '判断审查问题。', '编码者'),
      tags: 'playbook.busy',
      entry: assign({ work: 'judge' as const }),
      invoke: {
        src: 'player',
        input: ({ context }): PlayerInput => ({
          stateId: 'judge', sourceItem: 'workflow-zh-8', role: '编码者',
          prompt: "判断接受还是拒绝以下审查问题，讲清楚原因。\n> <issues>",
          issues: context.issues,
          ...continuation(context, 'judge'),
          result: {
            accepted: "编码者接受全部问题并说明了原因。Output shall include `judgment: <verbatim final text>`.",
            disputed: "编码者拒绝了部分或全部问题并说明了原因。Output shall include `judgment: <verbatim final text>`.",
            needsBossReply: "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`."
          }
        }),
        onDone: [
          accept('judge', 'accepted', 'commit', 'judgment'),
          accept('judge', 'disputed', 'debate', 'judgment'),
          ask('judge'), invalid
        ],
        onError
      }
    },
    debate: {
      ...state('debate', '回应编码者的判断。', '审查者'),
      tags: 'playbook.busy',
      entry: assign({ work: 'debate' as const }),
      invoke: {
        src: 'player',
        input: ({ context }): PlayerInput => ({
          stateId: 'debate', sourceItem: 'workflow-zh-9', role: '审查者',
          prompt: "根据本次审查的问题和编码者的判断，说明是否同意该判断。\n如仍有分歧，提出争论意见交回编码者判断。\n> <issues>\n> <judgment>",
          issues: context.issues, judgment: context.judgment,
          ...continuation(context, 'debate'),
          result: {
            agreed: "审查者同意编码者的判断。",
            countered: "审查者仍有异议并提出争论意见。Output shall include `objection: <verbatim final text>`.",
            needsBossReply: "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`."
          }
        }),
        onDone: [
          accept('debate', 'agreed', 'commit'),
          accept('debate', 'countered', 'reconsider', 'objection'),
          ask('debate'), invalid
        ],
        onError
      }
    },
    reconsider: {
      ...state('reconsider', '结合争论意见重新判断。', '编码者'),
      tags: 'playbook.busy',
      entry: assign({ work: 'reconsider' as const }),
      invoke: {
        src: 'player',
        input: ({ context }): PlayerInput => ({
          stateId: 'reconsider', sourceItem: 'workflow-zh-10', role: '编码者',
          prompt: "结合本次审查的问题、上次判断和审查者的争论意见，重新判断接受还是拒绝，讲清楚原因。\n> <issues>\n> <judgment>\n> <objection>",
          issues: context.issues, judgment: context.judgment, objection: context.objection,
          ...continuation(context, 'reconsider'),
          result: {
            agreed: "编码者与审查者达成一致并说明了原因。Output shall include `judgment: <verbatim final text>`.",
            disputed: "编码者说明了判断原因，双方仍有分歧。Output shall include `judgment: <verbatim final text>`.",
            needsBossReply: "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`."
          }
        }),
        onDone: [
          accept('reconsider', 'agreed', 'commit', 'judgment'),
          accept('reconsider', 'disputed', 'debate', 'judgment', c => c.judgments === 1),
          accept('reconsider', 'disputed', 'commit', 'judgment', c => c.judgments === 2),
          ask('reconsider'), invalid
        ],
        onError
      }
    },
    commit: {
      ...state('commit', '按结论再次提交。', '编码者'),
      tags: 'playbook.busy',
      entry: assign({ work: 'commit' as const }),
      invoke: {
        src: 'player',
        input: ({ context }): PlayerInput => ({
          stateId: 'commit', sourceItem: 'workflow-zh-11', role: '编码者',
          prompt: "按以下审查问题的最终判断修改代码并再次提交到 Git。\n若结论无需修改，则提交一个空 commit。\n> <issues>\n> <judgment>",
          issues: context.issues, judgment: context.judgment,
          ...continuation(context, 'commit'),
          result: {
            done: "The acting agent completed the behavior.",
            needsBossReply: "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`."
          }
        }),
        onDone: [
          accept('commit', 'done', 'review', undefined, c => c.review === 1),
          accept('commit', 'done', 'reportedFailure', undefined, c => c.review === 2),
          ask('commit'), invalid
        ],
        onError
      }
    },
    awaitBossReply: {
      ...state('awaitBossReply', "Waiting for Boss to answer the acting agent's question."),
      tags: 'playbook.parked',
      on: {
        BOSS_INTENT: start,
        BOSS_REPLY: [...resumableStates(['implement', 'review', 'judge', 'debate', 'reconsider', 'commit']), invalid]
      }
    },
    failed: {
      ...state('failed', '执行出错，等待恢复。'), tags: 'playbook.parked',
      on: { BOSS_INTENT: start }
    },
    done: {
      ...state('done', '审查没有发现任何问题，任务成功结束。', undefined, 'success'),
      type: 'final'
    },
    reportedFailure: {
      ...state('reportedFailure', '第二次审查仍有问题，完成该次提交后失败结束并报告问题。', undefined, 'failure'),
      type: 'final'
    }
  }
})
