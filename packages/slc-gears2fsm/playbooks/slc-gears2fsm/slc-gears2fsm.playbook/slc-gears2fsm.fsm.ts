import { resolve } from 'node:path'
import { assign, fromPromise, setup } from 'xstate'

export const concurrentRoleSets = [] as const
export type MachineInput = { review?: boolean }
export type MachineOutput =
  | { status: 'compiled'; target: string }
  | { status: 'refused'; phase: 'slc-gears2fsm'; reason: string }

const working = ['directory', 'locateDefinition', 'locateRuntime', 'protectInputs', 'checkSource', 'code', 'checkProduct', 'confirmInputs', 'snapshotReview', 'review', 'confirmReview'] as const
type Work = typeof working[number]
type Worker = 'code' | 'review'
type Jump = Work | 'ready'
type Events =
  | { type: 'BOSS_TASK'; bossIntent: string }
  | { type: 'BOSS_INTERRUPT'; targetId: Jump; bossIntent?: string }
  | { type: 'BOSS_REPLY'; questionId?: string; answer: string }

type PendingBossQuestion = {
  questionId: Worker
  resumeStateId: Worker
  sourceItem: string
  asker: { kind: 'role'; roleId: 'coder' | 'reviewer' }
  question: string
}
type Continuation = { pendingBossQuestion?: PendingBossQuestion; bossReply?: string }
type Paths = { source: string; target: string; runtime: string; definition: string }
export type PlayerInput = Paths & Continuation & {
  stateId: Worker
  sourceItem: string
  role: 'coder' | 'reviewer'
  prompt: string
  findings?: string
  result: Readonly<Record<string, string>>
}
export type PlayerOutput =
  | { guard: 'written' }
  | { guard: 'clean' }
  | { guard: 'changes'; findings: string }
  | { guard: 'invalid' }
  | { guard: 'refused'; reason: string }
  | { guard: 'needsBossReply'; question: string }
export type ScriptInput = {
  stateId: Work
  sourceItem: string
  command: string
  values: Readonly<Record<string, string | undefined>>
  result: Readonly<Record<string, string>>
  keepStdout: true
}
export type ScriptOutput =
  | { guard: 'ok'; exitStatus: number; stdout: string }
  | { guard: 'failed'; exitStatus: number; stdout: string }

type Context = Continuation & Partial<Paths> & {
  review: boolean
  bossIntent?: string
  directory?: string
  defaultRuntime?: string
  fingerprint?: string
  diagnostic?: string
  report?: string
  comparison?: string
  snapshot?: string
  reviewCheck?: string
  written?: boolean
  productPassed?: boolean
  verdict?: 'clean' | 'changes' | 'invalid' | 'refused'
  reviewFindings?: string
  workerReason?: string
  findings?: string
  round: number
  reason?: string
  lastError?: { name: string; message: string; stack?: string }
}

function parse(text: string) {
  const lines = text.split(/\r\n?|\n/)
  const read = lines.every(line => !line.trim() || line.startsWith('>'))
    ? lines.map(line => line.replace(/^> ?/, '')) : lines
  const path = (label: string) => read.find(line => line.startsWith(label))?.slice(label.length)
  return { source: path('Source: '), target: path('Target: '), runtime: path('Runtime: ') }
}

function resolvedPaths(request: string, directory: string) {
  const { source, target, runtime } = parse(request)
  return {
    source: resolve(directory, source!),
    target: resolve(directory, target!),
    runtime: runtime ? resolve(directory, runtime) : undefined,
  }
}

function actionable(report: string) {
  try {
    const parsed: unknown = JSON.parse(report)
    return !!parsed && typeof parsed === 'object' && 'findings' in parsed &&
      Array.isArray(parsed.findings) && parsed.findings.length > 0
  } catch { return false }
}

function text(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function record(value: unknown, keys: string[]): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false
  const proto = Object.getPrototypeOf(value)
  return (proto === Object.prototype || proto === null) &&
    Reflect.ownKeys(value).length === keys.length && keys.every(key => {
      const d = Object.getOwnPropertyDescriptor(value, key)
      return d?.enumerable && 'value' in d
    })
}

function output(event: unknown): unknown {
  return event && typeof event === 'object' && 'output' in event ? event.output : undefined
}

function script(event: unknown): ScriptOutput | undefined {
  const v = output(event)
  if (!record(v, ['guard', 'stdout', 'exitStatus']) || typeof v.stdout !== 'string' ||
      typeof v.exitStatus !== 'number' || !Number.isInteger(v.exitStatus)) return
  if ((v.guard === 'ok' && v.exitStatus === 0) || (v.guard === 'failed' && v.exitStatus > 0))
    return { guard: v.guard, stdout: v.stdout, exitStatus: v.exitStatus }
}

function player(event: unknown): PlayerOutput | undefined {
  const v = output(event)
  if (record(v, ['guard']) && (v.guard === 'written' || v.guard === 'clean' || v.guard === 'invalid'))
    return { guard: v.guard }
  if (record(v, ['guard', 'reason']) && v.guard === 'refused' && text(v.reason))
    return { guard: v.guard, reason: v.reason }
  if (record(v, ['guard', 'question']) && v.guard === 'needsBossReply' && text(v.question))
    return { guard: v.guard, question: v.question }
  if (record(v, ['guard', 'findings']) && v.guard === 'changes' && text(v.findings))
    return { guard: v.guard, findings: v.findings }
}

function errorInfo(event: unknown) {
  const e = event && typeof event === 'object' && 'error' in event ? event.error : 'Invalid actor result or context'
  return e instanceof Error
    ? { name: e.name, message: e.message, ...(typeof e.stack === 'string' ? { stack: e.stack } : {}) }
    : { name: 'Error', message: typeof e === 'string' ? e : 'Invocation failed' }
}

const workers = {
  code: { role: 'coder', sourceItem: 'slc-gears2fsm-14' },
  review: { role: 'reviewer', sourceItem: 'slc-gears2fsm-18' },
} as const

function clearBossReplyContext() {
  return { pendingBossQuestion: undefined, bossReply: undefined }
}
function setPendingBossQuestion(id: Worker, event: unknown): Continuation {
  const result = player(event)
  if (result?.guard !== 'needsBossReply') return clearBossReplyContext()
  return {
    pendingBossQuestion: {
      questionId: id, resumeStateId: id, sourceItem: workers[id].sourceItem,
      asker: { kind: 'role', roleId: workers[id].role }, question: result.question,
    },
    bossReply: undefined,
  }
}
function continuation(c: Context): Continuation {
  return c.pendingBossQuestion && c.bossReply !== undefined
    ? { pendingBossQuestion: c.pendingBossQuestion, bossReply: c.bossReply } : {}
}

function paths(c: Context) {
  return typeof c.source === 'string' && c.source.length > 0 &&
    typeof c.target === 'string' && c.target.length > 0 &&
    typeof c.definition === 'string' && typeof c.runtime === 'string'
}
function available(c: Context, id: Jump): boolean {
  if (id === 'ready') return true
  if (typeof c.bossIntent !== 'string') return false
  if (id === 'directory') return true
  if (typeof c.directory !== 'string' || typeof c.source !== 'string' || !c.source || typeof c.target !== 'string' || !c.target) return false
  if (id === 'locateDefinition') return true
  if (typeof c.definition !== 'string') return false
  if (id === 'locateRuntime') return true
  if (typeof c.review !== 'boolean' || !paths(c) || typeof c.defaultRuntime !== 'string') return false
  if (id === 'protectInputs') return true
  if (typeof c.fingerprint !== 'string') return false
  if (id === 'checkSource') return true
  if (typeof c.diagnostic !== 'string' || typeof c.findings !== 'string' ||
      !Number.isInteger(c.round) || c.round < 1 || c.round > 3) return false
  if (id === 'code') return c.round === 1 ? c.findings === '' : text(c.findings)
  if (id === 'checkProduct') return c.written === true
  if (typeof c.report !== 'string' || typeof c.productPassed !== 'boolean') return false
  if (id === 'confirmInputs') return true
  if (!c.review || !c.productPassed || typeof c.comparison !== 'string') return false
  if (id === 'snapshotReview') return true
  if (typeof c.snapshot !== 'string') return false
  if (id === 'review') return true
  return c.verdict === 'clean' || c.verdict === 'invalid' ||
    (c.verdict === 'changes' && text(c.reviewFindings)) ||
    (c.verdict === 'refused' && text(c.workerReason))
}

const resetReview = { verdict: undefined, reviewFindings: undefined, workerReason: undefined, reviewCheck: undefined }
const resetProduct = {
  ...resetReview, written: undefined, report: undefined, productPassed: undefined,
  comparison: undefined, snapshot: undefined,
}
const fresh = {
  ...resetProduct, ...clearBossReplyContext(), round: 1, findings: undefined,
  source: undefined, target: undefined, runtime: undefined, directory: undefined,
  definition: undefined, defaultRuntime: undefined, fingerprint: undefined,
  diagnostic: undefined, lastError: undefined, reason: undefined, bossIntent: undefined,
}

function bossInterrupts(ids: readonly Jump[]) {
  return ids.map(id => ({
    target: '#' + id, reenter: true,
    guard: ({ context, event }: { context: Context; event: Events }) =>
      event.type === 'BOSS_INTERRUPT' && event.targetId === id &&
      (event.bossIntent === undefined || typeof event.bossIntent === 'string') && available(context, id),
    actions: 'interrupt' as const,
  }))
}

function resumableStates(ids: readonly Worker[]) {
  return ids.map(id => ({
    target: '#' + id,
    guard: ({ context, event }: { context: Context; event: Events }) => {
      const q = context.pendingBossQuestion
      return event.type === 'BOSS_REPLY' && text(event.answer) &&
        (event.questionId === undefined || event.questionId === id) &&
        q?.questionId === id && q.resumeStateId === id && text(q.question) &&
        q.sourceItem === workers[id].sourceItem && q.asker?.kind === 'role' &&
        q.asker.roleId === workers[id].role && available(context, id)
    },
    actions: 'answer' as const,
  }))
}

function state(id: string, description: string, extra: {
  role?: 'coder' | 'reviewer'; terminal?: 'success' | 'failure'
} = {}) {
  return { id, description, meta: { playbook: { stateId: id, description, ...extra } } }
}

const failure = { target: '#failed', actions: 'captureError' } as const
const start = {
  target: '#directory',
  guard: ({ event }: { event: Events }) => event.type === 'BOSS_TASK' && typeof event.bossIntent === 'string',
  actions: 'start',
} as const

export const slcGears2fsmMachine = setup({
  types: {} as { context: Context; events: Events; input: MachineInput; output: MachineOutput },
  actors: {
    script: fromPromise<ScriptOutput, ScriptInput>(async () => { throw new Error('script actor must be provided by the runner') }),
    player: fromPromise<PlayerOutput, PlayerInput>(async () => { throw new Error('player actor must be provided by the runner') }),
  },
  actions: {
    'playbook.acceptedOutcome': (_args, _params: { source: string; target: string; acceptedOutcome: string }) => undefined,
    start: assign(({ event }) => event.type === 'BOSS_TASK' ? { ...fresh, bossIntent: event.bossIntent } : {}),
    interrupt: assign(({ event }) => event.type === 'BOSS_INTERRUPT' && event.targetId === 'ready'
      ? fresh : { ...clearBossReplyContext(), lastError: undefined }),
    answer: assign(({ event }) => event.type === 'BOSS_REPLY' ? { bossReply: event.answer } : {}),
    captureError: assign(({ event }) => ({ ...clearBossReplyContext(), lastError: errorInfo(event) })),
  },
}).createMachine({
  id: 'slc-gears2fsm',
  context: ({ input }) => ({ review: input?.review === true, round: 1 }),
  initial: 'ready',
  output: ({ context }): MachineOutput => context.reason !== undefined
    ? { status: 'refused', phase: 'slc-gears2fsm', reason: context.reason }
    : { status: 'compiled', target: context.target! },
  on: { BOSS_INTERRUPT: bossInterrupts(['ready', ...working]) },
  states: {
    ready: {
      ...state('ready', 'Waiting for a GEARS compilation request.'),
      tags: 'playbook.parked', on: { BOSS_TASK: start },
    },
    failed: {
      ...state('failed', 'Compilation paused after an invocation or contract error.'),
      tags: 'playbook.parked', on: { BOSS_TASK: start },
    },
    awaitBossReply: {
      ...state('awaitBossReply', "Waiting for Boss to answer the acting agent's question."),
      tags: 'playbook.parked',
      on: {
        BOSS_TASK: start,
        BOSS_REPLY: [...resumableStates(['code', 'review']), failure],
      },
    },
    compiled: {
      ...state('compiled', 'The compiled state machine was accepted.', { terminal: 'success' }),
      type: 'final',
    },
    refused: {
      ...state('refused', 'Compilation was refused.', { terminal: 'failure' }),
      type: 'final',
    },
    directory: {
      ...state('directory', 'Read the session directory.'),
      tags: 'playbook.busy',
      entry: assign(({ context }) => ({ ...fresh, bossIntent: context.bossIntent })),
      invoke: {
        src: 'script',
        input: (): ScriptInput => ({
          stateId: 'directory', sourceItem: 'slc-gears2fsm-9',
          command: "node -e 'process.stdout.write(process.cwd())'",
          values: {}, keepStdout: true,
          result: {
            ok: "The command exited with status zero. Output shall include `directory: <standard output>`.",
            failed: "The command exited with a nonzero status. Output shall include `directory: <standard output>`.",
          },
        }),
        onDone: [
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' && !!parse(context.bossIntent!).source && !!parse(context.bossIntent!).target,
            target: 'locateDefinition',
            actions: assign(({ context, event }) => ({ directory: event.output.stdout, ...resolvedPaths(context.bossIntent!, event.output.stdout) })),
          },
          {
            guard: ({ event }) => script(event)?.guard === 'ok',
            target: 'refused',
            actions: assign(({ context, event }) => ({ directory: event.output.stdout, reason: !parse(context.bossIntent!).source ? 'Missing or empty Source path' : 'Missing or empty Target path' })),
          },
          {
            guard: ({ event }) => script(event)?.guard === 'failed',
            target: 'refused',
            actions: assign(({ event }) => ({ directory: event.output.stdout, reason: event.output.stdout || 'directory exited with status ' + event.output.exitStatus })),
          },
          failure,
        ],
        onError: failure,
      },
    },
    locateDefinition: {
      ...state('locateDefinition', 'Locate the transformation definition.'),
      tags: 'playbook.busy',
      entry: assign(() => ({ definition: undefined, defaultRuntime: undefined, fingerprint: undefined, diagnostic: undefined })),
      invoke: {
        src: 'script',
        input: (): ScriptInput => ({
          stateId: 'locateDefinition', sourceItem: 'slc-gears2fsm-10',
          command: "slc check definition gears2fsm",
          values: {}, keepStdout: true,
          result: {
            ok: "The command exited with status zero. Output shall include `definition: <standard output>`.",
            failed: "The command exited with a nonzero status. Output shall include `definition: <standard output>`.",
          },
        }),
        onDone: [
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' && available(context, 'locateDefinition'),
            target: 'locateRuntime',
            actions: assign(({ event }) => ({ definition: event.output.stdout })),
          },
          {
            guard: ({ event }) => script(event)?.guard === 'failed',
            target: 'refused',
            actions: assign(({ event }) => ({ definition: event.output.stdout, reason: event.output.stdout || 'locateDefinition exited with status ' + event.output.exitStatus })),
          },
          failure,
        ],
        onError: failure,
      },
    },
    locateRuntime: {
      ...state('locateRuntime', 'Locate the default runtime.'),
      tags: 'playbook.busy',
      entry: assign(() => ({ defaultRuntime: undefined, fingerprint: undefined, diagnostic: undefined })),
      invoke: {
        src: 'script',
        input: (): ScriptInput => ({
          stateId: 'locateRuntime', sourceItem: 'slc-gears2fsm-11',
          command: "slc check definition runtime",
          values: {}, keepStdout: true,
          result: {
            ok: "The command exited with status zero. Output shall include `defaultRuntime: <standard output>`.",
            failed: "The command exited with a nonzero status. Output shall include `defaultRuntime: <standard output>`.",
          },
        }),
        onDone: [
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' && available(context, 'locateRuntime'),
            target: 'protectInputs',
            actions: assign(({ context, event }) => ({ defaultRuntime: event.output.stdout, runtime: context.runtime || event.output.stdout })),
          },
          {
            guard: ({ event }) => script(event)?.guard === 'failed',
            target: 'refused',
            actions: assign(({ event }) => ({ defaultRuntime: event.output.stdout, reason: event.output.stdout || 'locateRuntime exited with status ' + event.output.exitStatus })),
          },
          failure,
        ],
        onError: failure,
      },
    },
    protectInputs: {
      ...state('protectInputs', 'Protect the compilation inputs.'),
      tags: 'playbook.busy',
      entry: assign(() => ({ fingerprint: undefined, diagnostic: undefined })),
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'protectInputs', sourceItem: 'slc-gears2fsm-12',
          command: "source='<source>'\ntarget='<target>'\ndefinition='<definition>'\nruntime='<runtime>'\nslc check input --target \"$target\" \"$source\" \"$definition\" \"$runtime\"",
          values: { source: context.source, target: context.target, definition: context.definition, runtime: context.runtime }, keepStdout: true,
          result: {
            ok: "The command exited with status zero. Output shall include `fingerprint: <standard output>`.",
            failed: "The command exited with a nonzero status. Output shall include `fingerprint: <standard output>`.",
          },
        }),
        onDone: [
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' && available(context, 'protectInputs'),
            target: 'checkSource',
            actions: assign(({ event }) => ({ fingerprint: event.output.stdout })),
          },
          {
            guard: ({ event }) => script(event)?.guard === 'failed',
            target: 'refused',
            actions: assign(({ event }) => ({ fingerprint: event.output.stdout, reason: event.output.stdout || 'protectInputs exited with status ' + event.output.exitStatus })),
          },
          failure,
        ],
        onError: failure,
      },
    },
    checkSource: {
      ...state('checkSource', 'Validate the GEARS source.'),
      tags: 'playbook.busy',
      entry: assign(() => ({ diagnostic: undefined })),
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'checkSource', sourceItem: 'slc-gears2fsm-13',
          command: "source='<source>'\nslc check gears \"$source\"",
          values: { source: context.source }, keepStdout: true,
          result: {
            ok: "The command exited with status zero. Output shall include `diagnostic: <standard output>`.",
            failed: "The command exited with a nonzero status. Output shall include `diagnostic: <standard output>`.",
          },
        }),
        onDone: [
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' && available(context, 'checkSource'),
            target: 'code',
            actions: assign(({ context, event }) => ({ diagnostic: event.output.stdout, findings: context.round === 1 ? '' : context.findings })),
          },
          {
            guard: ({ event }) => script(event)?.guard === 'failed',
            target: 'refused',
            actions: assign(({ event }) => ({ diagnostic: event.output.stdout, reason: event.output.stdout || 'checkSource exited with status ' + event.output.exitStatus })),
          },
          failure,
        ],
        onError: failure,
      },
    },
    code: {
      ...state('code', 'Ask Coder to compile or correct the target.', { role: 'coder' }),
      tags: 'playbook.busy',
      entry: assign(() => ({ ...resetProduct })),
      invoke: {
        src: 'player',
        input: ({ context }): PlayerInput => ({
          stateId: 'code', sourceItem: 'slc-gears2fsm-14',
          role: 'coder',
          prompt: "Follow the definition and its adjacent references. Compile the Source GEARS to a TypeScript FSM for the runtime. Write only the target. On correction fix just the findings. Ask Boss about unresolved intent. Report completion or explain why you cannot proceed.\nDefinition: <definition>\nSource: <source>\nTarget: <target>\nRuntime: <runtime>\nFindings: <findings>",
          definition: context.definition!, source: context.source!, target: context.target!, runtime: context.runtime!, findings: context.findings!, ...continuation(context),
          result: {
            written: "Coder reported completion of the target.",
            refused: "The worker explained why it cannot proceed. Output shall include `reason`.",
            needsBossReply: "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.",
          },
        }),
        onDone: [
          {
            guard: ({ context, event }) => player(event)?.guard === 'written' && available(context, 'code'),
            target: 'checkProduct',
            actions: [
              { type: 'playbook.acceptedOutcome', params: { source: 'code', target: 'checkProduct', acceptedOutcome: 'written' } },
              assign(() => ({ ...clearBossReplyContext(), written: true })),
            ],
          },
          {
            guard: ({ context, event }) => player(event)?.guard === 'refused' && available(context, 'code'),
            target: 'refused',
            actions: [
              { type: 'playbook.acceptedOutcome', params: { source: 'code', target: 'refused', acceptedOutcome: 'refused' } },
              assign(({ event }) => ({ ...clearBossReplyContext(), reason: event.output.guard === 'refused' ? event.output.reason : undefined })),
            ],
          },
          {
            guard: ({ context, event }) => player(event)?.guard === 'needsBossReply' && available(context, 'code'),
            target: 'awaitBossReply',
            actions: [
              { type: 'playbook.acceptedOutcome', params: { source: 'code', target: 'awaitBossReply', acceptedOutcome: 'needsBossReply' } },
              assign(({ event }) => ({ ...clearBossReplyContext(), ...setPendingBossQuestion('code', event) })),
            ],
          },
          failure,
        ],
        onError: failure,
      },
    },
    checkProduct: {
      ...state('checkProduct', 'Check the compiled product.'),
      tags: 'playbook.busy',
      entry: assign(() => ({ ...resetProduct, written: true })),
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'checkProduct', sourceItem: 'slc-gears2fsm-15',
          command: "source='<source>'\ntarget='<target>'\nruntime='<runtime>'\nslc check fsm \"$source\" \"$target\" \"$runtime\"",
          values: { source: context.source, target: context.target, runtime: context.runtime }, keepStdout: true,
          result: {
            ok: "The command exited with status zero. Output shall include `report: <standard output>`.",
            failed: "The command exited with a nonzero status. Output shall include `report: <standard output>`.",
          },
        }),
        onDone: [
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' && available(context, 'checkProduct'),
            target: 'confirmInputs',
            actions: assign(({ event }) => ({ report: event.output.stdout, productPassed: true })),
          },
          {
            guard: ({ context, event }) => script(event)?.guard === 'failed' && available(context, 'checkProduct'),
            target: 'confirmInputs',
            actions: assign(({ event }) => ({ report: event.output.stdout, productPassed: false })),
          },
          failure,
        ],
        onError: failure,
      },
    },
    confirmInputs: {
      ...state('confirmInputs', 'Confirm that compilation inputs are unchanged.'),
      tags: 'playbook.busy',
      entry: assign(() => ({ ...resetReview, comparison: undefined, snapshot: undefined })),
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'confirmInputs', sourceItem: 'slc-gears2fsm-16',
          command: "source='<source>'\ndefinition='<definition>'\nfingerprint='<fingerprint>'\nruntime='<runtime>'\nslc check input --same \"$fingerprint\" \"$source\" \"$definition\" \"$runtime\"",
          values: { source: context.source, definition: context.definition, fingerprint: context.fingerprint, runtime: context.runtime }, keepStdout: true,
          result: {
            ok: "The command exited with status zero. Output shall include `comparison: <standard output>`.",
            failed: "The command exited with a nonzero status. Output shall include `comparison: <standard output>`.",
          },
        }),
        onDone: [
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' && available(context, 'confirmInputs') && context.productPassed === true && !context.review,
            target: 'compiled',
            actions: assign(({ event }) => ({ comparison: event.output.stdout })),
          },
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' && available(context, 'confirmInputs') && context.productPassed === true && context.review,
            target: 'snapshotReview',
            actions: assign(({ event }) => ({ comparison: event.output.stdout })),
          },
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' && available(context, 'confirmInputs') && context.productPassed === false && actionable(context.report!) && context.round < 3,
            target: 'code',
            actions: assign(({ context, event }) => ({ comparison: event.output.stdout, round: context.round + 1, findings: context.report! })),
          },
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' && available(context, 'confirmInputs') && context.productPassed === false && actionable(context.report!) && context.round === 3,
            target: 'refused',
            actions: assign(({ context, event }) => ({ comparison: event.output.stdout, reason: 'Unresolved findings after round three: ' + context.report })),
          },
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' && available(context, 'confirmInputs') && context.productPassed === false && !actionable(context.report!),
            target: 'refused',
            actions: assign(({ context, event }) => ({ comparison: event.output.stdout, reason: context.report || 'Product check failed without findings' })),
          },
          {
            guard: ({ event }) => script(event)?.guard === 'failed',
            target: 'refused',
            actions: assign(({ event }) => ({ comparison: event.output.stdout, reason: event.output.stdout || 'confirmInputs exited with status ' + event.output.exitStatus })),
          },
          failure,
        ],
        onError: failure,
      },
    },
    snapshotReview: {
      ...state('snapshotReview', 'Snapshot the review inputs and target.'),
      tags: 'playbook.busy',
      entry: assign(() => ({ ...resetReview, snapshot: undefined })),
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'snapshotReview', sourceItem: 'slc-gears2fsm-17',
          command: "source='<source>'\ndefinition='<definition>'\ntarget='<target>'\nruntime='<runtime>'\nslc check input \"$source\" \"$definition\" \"$runtime\" \"$target\"",
          values: { source: context.source, definition: context.definition, target: context.target, runtime: context.runtime }, keepStdout: true,
          result: {
            ok: "The command exited with status zero. Output shall include `snapshot: <standard output>`.",
            failed: "The command exited with a nonzero status. Output shall include `snapshot: <standard output>`.",
          },
        }),
        onDone: [
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' && available(context, 'snapshotReview'),
            target: 'review',
            actions: assign(({ event }) => ({ snapshot: event.output.stdout })),
          },
          {
            guard: ({ event }) => script(event)?.guard === 'failed',
            target: 'refused',
            actions: assign(({ event }) => ({ snapshot: event.output.stdout, reason: event.output.stdout || 'snapshotReview exited with status ' + event.output.exitStatus })),
          },
          failure,
        ],
        onError: failure,
      },
    },
    review: {
      ...state('review', 'Ask Reviewer for a verdict.', { role: 'reviewer' }),
      tags: 'playbook.busy',
      entry: assign(() => ({ ...resetReview })),
      invoke: {
        src: 'player',
        input: ({ context }): PlayerInput => ({
          stateId: 'review', sourceItem: 'slc-gears2fsm-18',
          role: 'reviewer',
          prompt: "Review the target against the Source and definition without editing anything. Ask Boss if needed. Report a clean verdict, concrete findings or why review is impossible.\nDefinition: <definition>\nSource: <source>\nTarget: <target>\nRuntime: <runtime>",
          definition: context.definition!, source: context.source!, target: context.target!, runtime: context.runtime!, ...continuation(context),
          result: {
            clean: "Reviewer reported a clean verdict.",
            changes: "Reviewer reported nonempty concrete findings. Output shall include `findings`.",
            refused: "The worker explained why it cannot proceed. Output shall include `reason`.",
            invalid: "Reviewer gave an invalid verdict, including a request for changes without nonempty findings.",
            needsBossReply: "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.",
          },
        }),
        onDone: [
          {
            guard: ({ context, event }) => player(event)?.guard === 'clean' && available(context, 'review'),
            target: 'confirmReview',
            actions: [
              { type: 'playbook.acceptedOutcome', params: { source: 'review', target: 'confirmReview', acceptedOutcome: 'clean' } },
              assign(() => ({ ...clearBossReplyContext(), verdict: 'clean' as const })),
            ],
          },
          {
            guard: ({ context, event }) => player(event)?.guard === 'changes' && available(context, 'review'),
            target: 'confirmReview',
            actions: [
              { type: 'playbook.acceptedOutcome', params: { source: 'review', target: 'confirmReview', acceptedOutcome: 'changes' } },
              assign(({ event }) => ({ ...clearBossReplyContext(), verdict: 'changes' as const, reviewFindings: event.output.guard === 'changes' ? event.output.findings : undefined })),
            ],
          },
          {
            guard: ({ context, event }) => player(event)?.guard === 'refused' && available(context, 'review'),
            target: 'confirmReview',
            actions: [
              { type: 'playbook.acceptedOutcome', params: { source: 'review', target: 'confirmReview', acceptedOutcome: 'refused' } },
              assign(({ event }) => ({ ...clearBossReplyContext(), verdict: 'refused' as const, workerReason: event.output.guard === 'refused' ? event.output.reason : undefined })),
            ],
          },
          {
            guard: ({ context, event }) => player(event)?.guard === 'invalid' && available(context, 'review'),
            target: 'confirmReview',
            actions: [
              { type: 'playbook.acceptedOutcome', params: { source: 'review', target: 'confirmReview', acceptedOutcome: 'invalid' } },
              assign(() => ({ ...clearBossReplyContext(), verdict: 'invalid' as const })),
            ],
          },
          {
            guard: ({ context, event }) => player(event)?.guard === 'needsBossReply' && available(context, 'review'),
            target: 'awaitBossReply',
            actions: [
              { type: 'playbook.acceptedOutcome', params: { source: 'review', target: 'awaitBossReply', acceptedOutcome: 'needsBossReply' } },
              assign(({ event }) => ({ ...clearBossReplyContext(), ...setPendingBossQuestion('review', event) })),
            ],
          },
          {
            guard: ({ context, event }) => {
              const v = output(event)
              return available(context, 'review') && record(v, ['guard', 'findings']) &&
                v.guard === 'changes' && typeof v.findings === 'string' && !text(v.findings)
            },
            target: 'confirmReview',
            actions: assign(() => ({ ...clearBossReplyContext(), verdict: 'invalid' as const })),
          },
          failure,
        ],
        onError: failure,
      },
    },
    confirmReview: {
      ...state('confirmReview', 'Confirm that review changed nothing.'),
      tags: 'playbook.busy',
      entry: assign(() => ({ reviewCheck: undefined })),
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'confirmReview', sourceItem: 'slc-gears2fsm-19',
          command: "source='<source>'\ndefinition='<definition>'\ntarget='<target>'\nsnapshot='<snapshot>'\nruntime='<runtime>'\nslc check input --same \"$snapshot\" \"$source\" \"$definition\" \"$runtime\" \"$target\"",
          values: { source: context.source, definition: context.definition, target: context.target, snapshot: context.snapshot, runtime: context.runtime }, keepStdout: true,
          result: {
            ok: "The command exited with status zero. Output shall include `reviewCheck: <standard output>`.",
            failed: "The command exited with a nonzero status. Output shall include `reviewCheck: <standard output>`.",
          },
        }),
        onDone: [
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' && available(context, 'confirmReview') && context.verdict === 'clean',
            target: 'compiled',
            actions: assign(({ event }) => ({ reviewCheck: event.output.stdout })),
          },
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' && available(context, 'confirmReview') && context.verdict === 'changes' && context.round < 3,
            target: 'code',
            actions: assign(({ context, event }) => ({ reviewCheck: event.output.stdout, round: context.round + 1, findings: context.reviewFindings! })),
          },
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' && available(context, 'confirmReview') && context.verdict === 'changes' && context.round === 3,
            target: 'refused',
            actions: assign(({ context, event }) => ({ reviewCheck: event.output.stdout, reason: 'Unresolved findings after round three: ' + context.reviewFindings })),
          },
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' && available(context, 'confirmReview') && context.verdict === 'invalid',
            target: 'refused',
            actions: assign(({ event }) => ({ reviewCheck: event.output.stdout, reason: 'Invalid review verdict' })),
          },
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' && available(context, 'confirmReview') && context.verdict === 'refused',
            target: 'refused',
            actions: assign(({ context, event }) => ({ reviewCheck: event.output.stdout, reason: context.workerReason! })),
          },
          {
            guard: ({ event }) => script(event)?.guard === 'failed',
            target: 'refused',
            actions: assign(({ event }) => ({ reviewCheck: event.output.stdout, reason: event.output.stdout || 'confirmReview exited with status ' + event.output.exitStatus })),
          },
          failure,
        ],
        onError: failure,
      },
    },
  },
})
