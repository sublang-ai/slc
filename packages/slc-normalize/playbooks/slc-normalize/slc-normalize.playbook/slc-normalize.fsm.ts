import { assign, fromPromise, setup } from 'xstate'
import { resolve } from 'node:path'

export const concurrentRoleSets = [] as const
export type MachineInput = { review?: boolean }
export type MachineOutput =
  | { status: 'compiled'; target: string }
  | { status: 'refused'; phase: 'slc-normalize'; reason: string }

const workers = ['code', 'review'] as const
type Worker = typeof workers[number]
const steps = ['directory', 'definition', 'entryRules', 'protect', 'checkSource', 'code',
  'checkProduct', 'confirmInputs', 'snapshot', 'review', 'confirmReview'] as const
type Step = typeof steps[number]
export type MachineEvent =
  | { type: 'START'; bossIntent: string }
  | { type: 'BOSS_INTERRUPT'; targetId: Step | 'ready'; bossIntent?: string }
  | { type: 'BOSS_REPLY'; answer: string; questionId?: string }

export type PendingBossQuestion = {
  questionId: Worker
  resumeStateId: Worker
  sourceItem: string
  asker: { kind: 'role'; roleId: 'coder' | 'reviewer' }
  question: string
}
export type PlayerInput = {
  stateId: Worker
  role: 'coder' | 'reviewer'
  sourceItem: string
  prompt: string
  result: Readonly<Record<string, string>>
  source: string
  target: string
  definition: string
  entry: string
  findings?: string
  pendingBossQuestion?: PendingBossQuestion
  bossReply?: string
}
type Verdict =
  | { guard: 'clean' }
  | { guard: 'changes'; findings: string }
  | { guard: 'invalid' }
  | { guard: 'refused'; reason: string }
export type PlayerOutput = Verdict | { guard: 'written' } | { guard: 'needsBossReply'; question: string }
export type ScriptInput = {
  stateId: Step
  sourceItem: string
  command: string
  values: Readonly<Record<string, string | undefined>>
  result: { ok: string; failed: string }
  keepStdout: true
}
export type ScriptOutput =
  | { guard: 'ok'; exitStatus: number; stdout: string }
  | { guard: 'failed'; exitStatus: number; stdout: string }

type Context = {
  review: boolean
  step?: Step
  source?: string
  target?: string
  directory?: string
  definition?: string
  entry?: string
  fingerprint?: string
  diagnostic?: string
  report?: string
  comparison?: string
  snapshot?: string
  reviewCheck?: string
  productOK?: boolean
  verdict?: Verdict
  findings: string
  round: number
  pendingBossQuestion?: PendingBossQuestion
  bossReply?: string
  lastError?: { name: string; message: string; stack?: string }
  reason?: string
}

function fresh(review: boolean): Context {
  return {
    review, round: 1, findings: '', step: undefined, source: undefined, target: undefined,
    directory: undefined, definition: undefined, entry: undefined, fingerprint: undefined,
    diagnostic: undefined, report: undefined, comparison: undefined, snapshot: undefined,
    reviewCheck: undefined, productOK: undefined, verdict: undefined, reason: undefined,
    pendingBossQuestion: undefined, bossReply: undefined, lastError: undefined,
  }
}

function paths(text: string) {
  const lines = text.split(/\r\n?|\n/)
  const input = lines.every(line => !line.trim() || line.startsWith('>'))
    ? lines.map(line => line.replace(/^> ?/, '')) : lines
  const first = (label: string) => input.find(line => line.startsWith(label))?.slice(label.length)
  return { source: first('Source: '), target: first('Target: ') }
}

function correctable(report: string | undefined) {
  if (typeof report !== 'string') return false
  try {
    const data: unknown = JSON.parse(report)
    return !!data && typeof data === 'object' && 'findings' in data &&
      Array.isArray(data.findings) && data.findings.length > 0
  } catch { return false }
}

function nonblank(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function payload(event: unknown): Record<string, unknown> | undefined {
  if (!event || typeof event !== 'object' || !('output' in event)) return
  const value = event.output
  if (!value || typeof value !== 'object') return
  const proto = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) return
  for (const key of Reflect.ownKeys(value)) {
    const d = Object.getOwnPropertyDescriptor(value, key)
    if (typeof key !== 'string' || !d?.enumerable || !('value' in d)) return
  }
  return value as Record<string, unknown>
}

function diagnostic(step: string, result: ScriptOutput) {
  return result.stdout.trim() ? result.stdout : step + ' exited with status ' + result.exitStatus
}

function script(event: unknown): ScriptOutput | undefined {
  const v = payload(event)
  if (!v || Object.keys(v).length !== 3 || typeof v.stdout !== 'string' ||
      typeof v.exitStatus !== 'number' || !Number.isInteger(v.exitStatus)) return
  const { guard, exitStatus, stdout } = v
  if ((guard === 'ok' && exitStatus === 0) || (guard === 'failed' && exitStatus > 0))
    return { guard, exitStatus, stdout }
  return
}

function player(event: unknown): PlayerOutput | undefined {
  const v = payload(event)
  if (!v) return
  const size = Object.keys(v).length
  const { guard } = v
  if (size === 1 && (guard === 'written' || guard === 'clean' || guard === 'invalid')) return { guard }
  if (size !== 2) return
  if (guard === 'changes' && nonblank(v.findings)) return { guard, findings: v.findings }
  if (guard === 'refused' && nonblank(v.reason)) return { guard, reason: v.reason }
  if (guard === 'needsBossReply' && nonblank(v.question)) return { guard, question: v.question }
  return
}

function rules(c: Context) {
  return typeof c.definition === 'string' && typeof c.entry === 'string' &&
    nonblankPath(c.source) && nonblankPath(c.target)
}
function nonblankPath(path: unknown) {
  return typeof path === 'string' && path.length > 0
}

function canEnter(c: Context, id: Step) {
  if (!nonblankPath(c.source) || !nonblankPath(c.target)) return false
  if (id === 'directory') return true
  if (typeof c.directory !== 'string') return false
  if (id === 'definition') return true
  if (typeof c.definition !== 'string') return false
  if (id === 'entryRules') return true
  if (!rules(c)) return false
  if (id === 'protect') return true
  if (typeof c.fingerprint !== 'string') return false
  if (id === 'checkSource') return true
  if (typeof c.diagnostic !== 'string' || !Number.isInteger(c.round) || c.round < 1 || c.round > 3) return false
  if (id === 'code' || id === 'checkProduct') return typeof c.findings === 'string'
  if (typeof c.productOK !== 'boolean' || typeof c.report !== 'string') return false
  if (id === 'confirmInputs') return true
  if (!c.review || !c.productOK || typeof c.comparison !== 'string') return false
  if (id === 'snapshot') return true
  if (typeof c.snapshot !== 'string') return false
  if (id === 'review') return true
  const verdict = player({ output: c.verdict })
  return !!verdict && verdict.guard !== 'written' && verdict.guard !== 'needsBossReply'
}

const identity = {
  code: { role: 'coder', sourceItem: 'slc-normalize-14' },
  review: { role: 'reviewer', sourceItem: 'slc-normalize-18' },
} as const

function setPendingBossQuestion(event: unknown, id: Worker): PendingBossQuestion {
  const p = player(event)
  if (p?.guard !== 'needsBossReply') throw new Error('Missing question')
  return {
    questionId: id, resumeStateId: id, sourceItem: identity[id].sourceItem,
    asker: { kind: 'role', roleId: identity[id].role }, question: p.question,
  }
}

function resumableStates(ids: readonly Worker[]) {
  return ids.map(id => ({
    target: '#' + id,
    guard: ({ context: c, event: e }: { context: Context; event: MachineEvent }) => {
      const q = c.pendingBossQuestion
      return e.type === 'BOSS_REPLY' && nonblank(e.answer) &&
        (e.questionId === undefined || e.questionId === id) &&
        q?.questionId === id && q.resumeStateId === id && q.sourceItem === identity[id].sourceItem &&
        q.asker?.kind === 'role' && q.asker.roleId === identity[id].role && nonblank(q.question) &&
        c.step === id && canEnter(c, id)
    },
    actions: 'answer' as const,
  }))
}

function bossInterrupts(ids: readonly (Step | 'ready')[]) {
  return ids.map(id => ({
    target: '#' + id, reenter: true,
    guard: ({ context, event }: { context: Context; event: MachineEvent }) =>
      event.type === 'BOSS_INTERRUPT' && event.targetId === id &&
      (event.bossIntent === undefined || typeof event.bossIntent === 'string') &&
      (id === 'ready' || (context.step === id && canEnter(context, id))),
    actions: id === 'ready' ? 'reset' as const : 'clearBossReplyContext' as const,
  }))
}

const start = [
  {
    guard: ({ event }: { event: MachineEvent }) => {
      if (event.type !== 'START' || typeof event.bossIntent !== 'string') return false
      const { source, target } = paths(event.bossIntent)
      return !!source && !!target
    },
    actions: 'request', target: '#directory',
  },
  { actions: 'missingPath', target: '#refused' },
] as const
const malformed = { target: '#failed', actions: ['clearBossReplyContext', 'invalidOutput'] } as const
const onError = { target: '#failed', actions: ['clearBossReplyContext', 'captureError'] } as const

function correction(c: Context, findings: string) {
  return {
    round: c.round + 1, findings, verdict: undefined, productOK: undefined,
    report: undefined, snapshot: undefined,
  }
}

export const slcNormalizeMachine = setup({
  types: {} as { context: Context; events: MachineEvent; input: MachineInput; output: MachineOutput },
  actors: {
    script: fromPromise<ScriptOutput, ScriptInput>(async () => { throw new Error('script actor must be provided by the runner') }),
    player: fromPromise<PlayerOutput, PlayerInput>(async () => { throw new Error('player actor must be provided by the runner') }),
  },
  actions: {
    'playbook.acceptedOutcome': (_args, _params: { source: string; target: string; acceptedOutcome: string }) => undefined,
    reset: assign(({ context }) => fresh(context.review)),
    request: assign(({ context, event }) => event.type === 'START'
      ? { ...fresh(context.review), ...paths(event.bossIntent) } : {}),
    missingPath: assign(({ context, event }) => {
      const p = paths(event.type === 'START' && typeof event.bossIntent === 'string' ? event.bossIntent : '')
      return { ...fresh(context.review), reason: [!p.source && 'Source', !p.target && 'Target']
        .filter(Boolean).join(' and ') + ' path missing or empty' }
    }),
    answer: assign(({ event }) => ({ bossReply: event.type === 'BOSS_REPLY' ? event.answer : undefined })),
    clearBossReplyContext: assign({ pendingBossQuestion: undefined, bossReply: undefined }),
    invalidOutput: assign({ lastError: () => ({ name: 'Error', message: 'Invalid actor output or continuation' }) }),
    captureError: assign(({ event }) => {
      const e = 'error' in event ? event.error : undefined
      return { lastError: e instanceof Error
        ? { name: e.name, message: e.message, ...(typeof e.stack === 'string' ? { stack: e.stack } : {}) }
        : { name: 'Error', message: String(e) } }
    }),
  },
}).createMachine({
  id: 'slc-normalize',
  initial: 'ready',
  context: ({ input }) => fresh(input?.review === true),
  output: ({ context }): MachineOutput => context.reason !== undefined
    ? { status: 'refused', phase: 'slc-normalize', reason: context.reason }
    : { status: 'compiled', target: context.target! },
  on: { BOSS_INTERRUPT: bossInterrupts(['ready', ...steps]) },
  states: {
    ready: {
      id: 'ready',
      description: "Waiting for a normalization request.",
      meta: { playbook: { stateId: 'ready', description: "Waiting for a normalization request." } },
      tags: 'playbook.parked',
      on: { START: start },
    },
    failed: {
      id: 'failed',
      description: "Waiting for recovery after a workflow error.",
      meta: { playbook: { stateId: 'failed', description: "Waiting for recovery after a workflow error." } },
      tags: 'playbook.parked',
      on: { START: start },
    },
    awaitBossReply: {
      id: 'awaitBossReply',
      description: "Waiting for Boss to answer the acting agent's question.",
      meta: { playbook: { stateId: 'awaitBossReply', description: "Waiting for Boss to answer the acting agent's question." } },
      tags: 'playbook.parked',
      on: { START: start, BOSS_REPLY: [...resumableStates(workers), malformed] },
    },
    directory: {
      id: 'directory',
      description: "Read the session directory.",
      meta: { playbook: { stateId: 'directory', description: "Read the session directory." } },
      tags: 'playbook.busy',
      entry: assign({ step: 'directory', lastError: undefined }),
      invoke: {
        src: 'script',
        input: (): ScriptInput => ({
          stateId: 'directory', sourceItem: 'slc-normalize-9',
          keepStdout: true,
          values: {  },
          command: "node -e 'process.stdout.write(process.cwd())'",
          result: {
            "ok": "The command exited with status zero. Output shall include `directory: <standard output>`.",
            "failed": "The command exited with a nonzero status. Output shall include `directory: <standard output>`."
          },
        }),
        onError,
        onDone: [
          {
            guard: ({ event }) => script(event)?.guard === 'ok',
            target: '#definition',
            actions: [
              assign(({ context, event }) => ({ directory: script(event)!.stdout, source: resolve(script(event)!.stdout, context.source!), target: resolve(script(event)!.stdout, context.target!) })),
            ],
          },
          {
            guard: ({ event }) => script(event)?.guard === 'failed',
            target: '#refused',
            actions: [
              assign(({ event }) => ({ directory: script(event)!.stdout, reason: diagnostic('Read the session directory', script(event)!) })),
            ],
          },
          malformed,
        ],
      },
    },
    definition: {
      id: 'definition',
      description: "Locate the normalization definition.",
      meta: { playbook: { stateId: 'definition', description: "Locate the normalization definition." } },
      tags: 'playbook.busy',
      entry: assign({ step: 'definition', lastError: undefined }),
      invoke: {
        src: 'script',
        input: (): ScriptInput => ({
          stateId: 'definition', sourceItem: 'slc-normalize-10',
          keepStdout: true,
          values: {  },
          command: "slc check definition normalize",
          result: {
            "ok": "The command exited with status zero. Output shall include `definition: <standard output>`.",
            "failed": "The command exited with a nonzero status. Output shall include `definition: <standard output>`."
          },
        }),
        onError,
        onDone: [
          {
            guard: ({ event }) => script(event)?.guard === 'ok',
            target: '#entryRules',
            actions: [
              assign(({ event }) => ({ definition: script(event)!.stdout })),
            ],
          },
          {
            guard: ({ event }) => script(event)?.guard === 'failed',
            target: '#refused',
            actions: [
              assign(({ event }) => ({ definition: script(event)!.stdout, reason: diagnostic('Locate the normalize definition', script(event)!) })),
            ],
          },
          malformed,
        ],
      },
    },
    entryRules: {
      id: 'entryRules',
      description: "Locate the entry definition.",
      meta: { playbook: { stateId: 'entryRules', description: "Locate the entry definition." } },
      tags: 'playbook.busy',
      entry: assign({ step: 'entryRules', lastError: undefined }),
      invoke: {
        src: 'script',
        input: (): ScriptInput => ({
          stateId: 'entryRules', sourceItem: 'slc-normalize-11',
          keepStdout: true,
          values: {  },
          command: "slc check definition text2gears",
          result: {
            "ok": "The command exited with status zero. Output shall include `entry: <standard output>`.",
            "failed": "The command exited with a nonzero status. Output shall include `entry: <standard output>`."
          },
        }),
        onError,
        onDone: [
          {
            guard: ({ event }) => script(event)?.guard === 'ok',
            target: '#protect',
            actions: [
              assign(({ event }) => ({ entry: script(event)!.stdout })),
            ],
          },
          {
            guard: ({ event }) => script(event)?.guard === 'failed',
            target: '#refused',
            actions: [
              assign(({ event }) => ({ entry: script(event)!.stdout, reason: diagnostic('Locate the entry definition', script(event)!) })),
            ],
          },
          malformed,
        ],
      },
    },
    protect: {
      id: 'protect',
      description: "Fingerprint the protected inputs.",
      meta: { playbook: { stateId: 'protect', description: "Fingerprint the protected inputs." } },
      tags: 'playbook.busy',
      entry: assign({ step: 'protect', lastError: undefined }),
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'protect', sourceItem: 'slc-normalize-12',
          keepStdout: true,
          values: { source: context.source, target: context.target, definition: context.definition, entry: context.entry },
          command: "source='<source>'\ntarget='<target>'\ndefinition='<definition>'\nentry='<entry>'\nslc check input --target \"$target\" \"$source\" \"$definition\" \"$entry\"",
          result: {
            "ok": "The command exited with status zero. Output shall include `fingerprint: <standard output>`.",
            "failed": "The command exited with a nonzero status. Output shall include `fingerprint: <standard output>`."
          },
        }),
        onError,
        onDone: [
          {
            guard: ({ event }) => script(event)?.guard === 'ok',
            target: '#checkSource',
            actions: [
              assign(({ event }) => ({ fingerprint: script(event)!.stdout })),
            ],
          },
          {
            guard: ({ event }) => script(event)?.guard === 'failed',
            target: '#refused',
            actions: [
              assign(({ event }) => ({ fingerprint: script(event)!.stdout, reason: diagnostic('Protect the inputs', script(event)!) })),
            ],
          },
          malformed,
        ],
      },
    },
    checkSource: {
      id: 'checkSource',
      description: "Check the source.",
      meta: { playbook: { stateId: 'checkSource', description: "Check the source." } },
      tags: 'playbook.busy',
      entry: assign({ step: 'checkSource', lastError: undefined }),
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'checkSource', sourceItem: 'slc-normalize-13',
          keepStdout: true,
          values: { source: context.source },
          command: "source='<source>'\nslc check source \"$source\"",
          result: {
            "ok": "The command exited with status zero. Output shall include `diagnostic: <standard output>`.",
            "failed": "The command exited with a nonzero status. Output shall include `diagnostic: <standard output>`."
          },
        }),
        onError,
        onDone: [
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' &&
              rules(context),
            target: '#code',
            actions: [
              assign(({ event }) => ({ diagnostic: script(event)!.stdout })),
            ],
          },
          {
            guard: ({ event }) => script(event)?.guard === 'failed',
            target: '#refused',
            actions: [
              assign(({ event }) => ({ diagnostic: script(event)!.stdout, reason: diagnostic('Check the input', script(event)!) })),
            ],
          },
          malformed,
        ],
      },
    },
    code: {
      id: 'code',
      description: "Ask Coder to normalize or correct the source.",
      meta: { playbook: { stateId: 'code', description: "Ask Coder to normalize or correct the source.", role: 'coder' } },
      tags: 'playbook.busy',
      entry: assign({ step: 'code', lastError: undefined }),
      invoke: {
        src: 'player',
        input: ({ context }): PlayerInput => ({
          stateId: 'code', sourceItem: 'slc-normalize-14',
          role: 'coder',
          definition: context.definition!, source: context.source!, target: context.target!, entry: context.entry!, findings: context.findings!,
          ...(context.pendingBossQuestion && context.bossReply !== undefined
            ? { pendingBossQuestion: context.pendingBossQuestion, bossReply: context.bossReply } : {}),
          prompt: "Follow the definition and its adjacent references. Rewrite the raw Source as entry text using the entry definition as a read-only reference. Write only the target. On correction fix just the findings. Ask Boss about unresolved intent. Report completion or explain why you cannot proceed.\nDefinition: <definition>\nSource: <source>\nTarget: <target>\nEntry definition: <entry>\nFindings: <findings>",
          result: {
            "written": "Coder reports completion.",
            "refused": "Coder explains why work cannot proceed. Output shall include `reason`.",
            "needsBossReply": "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`."
          },
        }),
        onError,
        onDone: [
          {
            guard: ({ event }) => player(event)?.guard === 'written',
            target: '#checkProduct',
            actions: [
              { type: 'playbook.acceptedOutcome', params: { source: 'code', target: 'checkProduct', acceptedOutcome: 'written' } },
              'clearBossReplyContext',
            ],
          },
          {
            guard: ({ event }) => player(event)?.guard === 'refused',
            target: '#refused',
            actions: [
              { type: 'playbook.acceptedOutcome', params: { source: 'code', target: 'refused', acceptedOutcome: 'refused' } },
              'clearBossReplyContext',
              assign(({ event }) => ({ reason: (player(event) as { reason: string }).reason })),
            ],
          },
          {
            guard: ({ event }) => player(event)?.guard === 'needsBossReply',
            target: '#awaitBossReply',
            actions: [
              { type: 'playbook.acceptedOutcome', params: { source: 'code', target: 'awaitBossReply', acceptedOutcome: 'needsBossReply' } },
              assign(({ event }) => ({ pendingBossQuestion: setPendingBossQuestion(event, 'code'), bossReply: undefined })),
            ],
          },
          malformed,
        ],
      },
    },
    checkProduct: {
      id: 'checkProduct',
      description: "Check the normalized product.",
      meta: { playbook: { stateId: 'checkProduct', description: "Check the normalized product." } },
      tags: 'playbook.busy',
      entry: assign({ step: 'checkProduct', lastError: undefined }),
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'checkProduct', sourceItem: 'slc-normalize-15',
          keepStdout: true,
          values: { source: context.source, target: context.target },
          command: "source='<source>'\ntarget='<target>'\nslc check normalized \"$source\" \"$target\"",
          result: {
            "ok": "The command exited with status zero. Output shall include `report: <standard output>`.",
            "failed": "The command exited with a nonzero status. Output shall include `report: <standard output>`."
          },
        }),
        onError,
        onDone: [
          {
            guard: ({ event }) => script(event)?.guard === 'ok',
            target: '#confirmInputs',
            actions: [
              assign(({ event }) => ({ report: script(event)!.stdout, productOK: true })),
            ],
          },
          {
            guard: ({ event }) => script(event)?.guard === 'failed',
            target: '#confirmInputs',
            actions: [
              assign(({ event }) => ({ report: diagnostic('Check the product', script(event)!), productOK: false })),
            ],
          },
          malformed,
        ],
      },
    },
    confirmInputs: {
      id: 'confirmInputs',
      description: "Confirm the protected inputs are unchanged.",
      meta: { playbook: { stateId: 'confirmInputs', description: "Confirm the protected inputs are unchanged." } },
      tags: 'playbook.busy',
      entry: assign({ step: 'confirmInputs', lastError: undefined }),
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'confirmInputs', sourceItem: 'slc-normalize-16',
          keepStdout: true,
          values: { source: context.source, definition: context.definition, fingerprint: context.fingerprint, entry: context.entry },
          command: "source='<source>'\ndefinition='<definition>'\nfingerprint='<fingerprint>'\nentry='<entry>'\nslc check input --same \"$fingerprint\" \"$source\" \"$definition\" \"$entry\"",
          result: {
            "ok": "The command exited with status zero. Output shall include `comparison: <standard output>`.",
            "failed": "The command exited with a nonzero status. Output shall include `comparison: <standard output>`."
          },
        }),
        onError,
        onDone: [
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' &&
              context.productOK === true && !context.review && nonblankPath(context.target),
            target: '#compiled',
            actions: [
              assign(({ event }) => ({ comparison: script(event)!.stdout })),
            ],
          },
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' &&
              context.productOK === true && context.review,
            target: '#snapshot',
            actions: [
              assign(({ event }) => ({ comparison: script(event)!.stdout })),
            ],
          },
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' &&
              context.productOK === false && correctable(context.report) && context.round < 3 && rules(context),
            target: '#code',
            actions: [
              assign(({ context, event }) => ({ comparison: script(event)!.stdout, ...correction(context, context.report!) })),
            ],
          },
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' &&
              context.productOK === false && typeof context.report === 'string' && !correctable(context.report),
            target: '#refused',
            actions: [
              assign(({ context, event }) => ({ comparison: script(event)!.stdout, reason: context.report })),
            ],
          },
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' &&
              context.productOK === false && correctable(context.report) && context.round === 3,
            target: '#refused',
            actions: [
              assign(({ context, event }) => ({ comparison: script(event)!.stdout, reason: 'Unresolved findings after round three: ' + context.report })),
            ],
          },
          {
            guard: ({ event }) => script(event)?.guard === 'failed',
            target: '#refused',
            actions: [
              assign(({ event }) => ({ comparison: script(event)!.stdout, reason: diagnostic('Confirm the inputs', script(event)!) })),
            ],
          },
          malformed,
        ],
      },
    },
    snapshot: {
      id: 'snapshot',
      description: "Take the review snapshot.",
      meta: { playbook: { stateId: 'snapshot', description: "Take the review snapshot." } },
      tags: 'playbook.busy',
      entry: assign({ step: 'snapshot', lastError: undefined }),
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'snapshot', sourceItem: 'slc-normalize-17',
          keepStdout: true,
          values: { source: context.source, definition: context.definition, target: context.target, entry: context.entry },
          command: "source='<source>'\ndefinition='<definition>'\ntarget='<target>'\nentry='<entry>'\nslc check input \"$source\" \"$definition\" \"$entry\" \"$target\"",
          result: {
            "ok": "The command exited with status zero. Output shall include `snapshot: <standard output>`.",
            "failed": "The command exited with a nonzero status. Output shall include `snapshot: <standard output>`."
          },
        }),
        onError,
        onDone: [
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' &&
              rules(context),
            target: '#review',
            actions: [
              assign(({ event }) => ({ snapshot: script(event)!.stdout })),
            ],
          },
          {
            guard: ({ event }) => script(event)?.guard === 'failed',
            target: '#refused',
            actions: [
              assign(({ event }) => ({ snapshot: script(event)!.stdout, reason: diagnostic('Snapshot the files for review', script(event)!) })),
            ],
          },
          malformed,
        ],
      },
    },
    review: {
      id: 'review',
      description: "Ask Reviewer to assess the target.",
      meta: { playbook: { stateId: 'review', description: "Ask Reviewer to assess the target.", role: 'reviewer' } },
      tags: 'playbook.busy',
      entry: assign({ step: 'review', lastError: undefined }),
      invoke: {
        src: 'player',
        input: ({ context }): PlayerInput => ({
          stateId: 'review', sourceItem: 'slc-normalize-18',
          role: 'reviewer',
          definition: context.definition!, source: context.source!, target: context.target!, entry: context.entry!,
          ...(context.pendingBossQuestion && context.bossReply !== undefined
            ? { pendingBossQuestion: context.pendingBossQuestion, bossReply: context.bossReply } : {}),
          prompt: "Review the target against the Source and definition without editing anything. Ask Boss if needed. Report a clean verdict, concrete findings or why review is impossible.\nDefinition: <definition>\nSource: <source>\nTarget: <target>\nEntry definition: <entry>",
          result: {
            "clean": "Reviewer reports a clean verdict.",
            "changes": "Reviewer reports nonempty concrete findings. Output shall include `findings`.",
            "refused": "Reviewer explains why review is impossible. Output shall include `reason`.",
            "invalid": "Reviewer gives an invalid verdict.",
            "needsBossReply": "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`."
          },
        }),
        onError,
        onDone: [
          {
            guard: ({ event }) => player(event)?.guard === 'clean',
            target: '#confirmReview',
            actions: [
              { type: 'playbook.acceptedOutcome', params: { source: 'review', target: 'confirmReview', acceptedOutcome: 'clean' } },
              'clearBossReplyContext',
              assign(({ event }) => ({ verdict: player(event) as Verdict })),
            ],
          },
          {
            guard: ({ event }) => player(event)?.guard === 'changes',
            target: '#confirmReview',
            actions: [
              { type: 'playbook.acceptedOutcome', params: { source: 'review', target: 'confirmReview', acceptedOutcome: 'changes' } },
              'clearBossReplyContext',
              assign(({ event }) => ({ verdict: player(event) as Verdict })),
            ],
          },
          {
            guard: ({ event }) => player(event)?.guard === 'refused',
            target: '#confirmReview',
            actions: [
              { type: 'playbook.acceptedOutcome', params: { source: 'review', target: 'confirmReview', acceptedOutcome: 'refused' } },
              'clearBossReplyContext',
              assign(({ event }) => ({ verdict: player(event) as Verdict })),
            ],
          },
          {
            guard: ({ event }) => player(event)?.guard === 'invalid',
            target: '#confirmReview',
            actions: [
              { type: 'playbook.acceptedOutcome', params: { source: 'review', target: 'confirmReview', acceptedOutcome: 'invalid' } },
              'clearBossReplyContext',
              assign(({ event }) => ({ verdict: player(event) as Verdict })),
            ],
          },
          {
            guard: ({ event }) => player(event)?.guard === 'needsBossReply',
            target: '#awaitBossReply',
            actions: [
              { type: 'playbook.acceptedOutcome', params: { source: 'review', target: 'awaitBossReply', acceptedOutcome: 'needsBossReply' } },
              assign(({ event }) => ({ pendingBossQuestion: setPendingBossQuestion(event, 'review'), bossReply: undefined })),
            ],
          },
          malformed,
        ],
      },
    },
    confirmReview: {
      id: 'confirmReview',
      description: "Confirm nothing changed during review.",
      meta: { playbook: { stateId: 'confirmReview', description: "Confirm nothing changed during review." } },
      tags: 'playbook.busy',
      entry: assign({ step: 'confirmReview', lastError: undefined }),
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'confirmReview', sourceItem: 'slc-normalize-19',
          keepStdout: true,
          values: { source: context.source, definition: context.definition, target: context.target, snapshot: context.snapshot, entry: context.entry },
          command: "source='<source>'\ndefinition='<definition>'\ntarget='<target>'\nsnapshot='<snapshot>'\nentry='<entry>'\nslc check input --same \"$snapshot\" \"$source\" \"$definition\" \"$entry\" \"$target\"",
          result: {
            "ok": "The command exited with status zero. Output shall include `reviewCheck: <standard output>`.",
            "failed": "The command exited with a nonzero status. Output shall include `reviewCheck: <standard output>`."
          },
        }),
        onError,
        onDone: [
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' &&
              context.verdict?.guard === 'clean' && nonblankPath(context.target),
            target: '#compiled',
            actions: [
              assign(({ event }) => ({ reviewCheck: script(event)!.stdout })),
            ],
          },
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' &&
              context.verdict?.guard === 'changes' && nonblank(context.verdict.findings) && context.round < 3 && rules(context),
            target: '#code',
            actions: [
              assign(({ context, event }) => ({ reviewCheck: script(event)!.stdout, ...correction(context, (context.verdict as { findings: string }).findings) })),
            ],
          },
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' &&
              context.verdict?.guard === 'changes' && nonblank(context.verdict.findings) && context.round === 3,
            target: '#refused',
            actions: [
              assign(({ context, event }) => ({ reviewCheck: script(event)!.stdout, reason: 'Unresolved findings after round three: ' + (context.verdict as { findings: string }).findings })),
            ],
          },
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' &&
              context.verdict?.guard === 'refused' && nonblank(context.verdict.reason),
            target: '#refused',
            actions: [
              assign(({ context, event }) => ({ reviewCheck: script(event)!.stdout, reason: (context.verdict as { reason: string }).reason })),
            ],
          },
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' &&
              context.verdict?.guard === 'invalid',
            target: '#refused',
            actions: [
              assign(({ event }) => ({ reviewCheck: script(event)!.stdout, reason: 'Invalid review verdict' })),
            ],
          },
          {
            guard: ({ event }) => script(event)?.guard === 'failed',
            target: '#refused',
            actions: [
              assign(({ event }) => ({ reviewCheck: script(event)!.stdout, reason: diagnostic('Confirm the reviewed files', script(event)!) })),
            ],
          },
          malformed,
        ],
      },
    },
    compiled: {
      id: 'compiled',
      description: "Normalization completed and the target was accepted.",
      meta: { playbook: { stateId: 'compiled', description: "Normalization completed and the target was accepted.", terminal: 'success' } },
      type: 'final',
    },
    refused: {
      id: 'refused',
      description: "Normalization was refused.",
      meta: { playbook: { stateId: 'refused', description: "Normalization was refused.", terminal: 'failure' } },
      type: 'final',
    },
  },
})
