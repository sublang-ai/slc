import { resolve } from 'node:path'
import { setup, assign, fromPromise } from 'xstate'

export const concurrentRoleSets = [] as const
export type MachineInput = { review?: boolean }
export type MachineOutput =
  | { status: 'compiled'; target: string }
  | { status: 'refused'; phase: 'slc-text2gears'; reason: string }

const workers = { coder: 'slc-text2gears-13', reviewer: 'slc-text2gears-17' } as const
type Role = keyof typeof workers
export type PendingBossQuestion = {
  questionId: Role
  resumeStateId: Role
  sourceItem: string
  asker: { kind: 'role'; roleId: Role }
  question: string
}
type Continuation = { pendingBossQuestion?: PendingBossQuestion; bossReply?: string }
type Invocation = { stateId: string; sourceItem: string; result: Readonly<Record<string, string>> }
export type PlayerInput = Invocation & Continuation & {
  role: Role
  prompt: string
  definition: string
  source: string
  target: string
  findings?: string
}
export type PlayerOutput =
  | { guard: 'written' }
  | { guard: 'clean' }
  | { guard: 'changes'; findings: string }
  | { guard: 'refused'; reason: string }
  | { guard: 'needsBossReply'; question: string }
export type ScriptInput = Invocation & {
  command: string
  values: Readonly<Record<string, string | undefined>>
  keepStdout: true
}
export type ScriptOutput =
  | { guard: 'ok'; exitStatus: number; stdout: string }
  | { guard: 'failed'; exitStatus: number; stdout: string }

const jumps = ['ready', 'directory', 'definition', 'protect', 'checkSource', 'coder',
  'checkProduct', 'compare', 'snapshot', 'reviewer', 'confirmReview'] as const
type Jump = typeof jumps[number]
export type MachineEvent =
  | { type: 'START'; bossIntent: string }
  | { type: 'BOSS_INTERRUPT'; targetId: Jump; bossIntent?: string }
  | { type: 'BOSS_REPLY'; answer: string; questionId?: string }

type Context = Continuation & {
  review: boolean
  request?: string
  source?: string
  target?: string
  directory?: string
  definition?: string
  fingerprint?: string
  diagnostic?: string
  report?: string
  comparison?: string
  snapshot?: string
  reviewCheck?: string
  round: number
  findings?: string
  written?: boolean
  passed?: boolean
  verdict?: 'changes' | 'clean' | 'refused' | 'invalid'
  reviewFindings?: string
  reason?: string
  lastError?: { name: string; message: string }
}

function paths(request: string) {
  let lines = request.split(/\r\n?|\n/)
  if (lines.every(line => !line.trim() || line.startsWith('>'))) {
    lines = lines.map(line => line.replace(/^> ?/, ''))
  }
  const read = (label: string) => lines.find(line => line.startsWith(label))?.slice(label.length)
  return { source: read('Source: '), target: read('Target: ') }
}

function hasFindings(report: string) {
  try {
    const data: unknown = JSON.parse(report)
    return !!data && typeof data === 'object' && 'findings' in data &&
      Array.isArray(data.findings) && data.findings.length > 0
  } catch { return false }
}

function text(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function closed(value: unknown, ...keys: string[]): value is Record<string, unknown> {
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
function diagnostic(step: string, result: ScriptOutput) {
  return result.stdout.trim() ? result.stdout : step + ' exited with status ' + result.exitStatus
}

function script(event: unknown): ScriptOutput | undefined {
  const o = output(event)
  if (!closed(o, 'guard', 'exitStatus', 'stdout') || typeof o.stdout !== 'string' ||
      typeof o.exitStatus !== 'number' || !Number.isInteger(o.exitStatus) || o.exitStatus < 0 ||
      o.guard !== (o.exitStatus === 0 ? 'ok' : 'failed')) return
  return o as ScriptOutput
}
function player(event: unknown): PlayerOutput | undefined {
  const o = output(event)
  if (closed(o, 'guard') && (o.guard === 'written' || o.guard === 'clean')) return { guard: o.guard }
  if (closed(o, 'guard', 'findings') && o.guard === 'changes' && text(o.findings))
    return { guard: o.guard, findings: o.findings }
  if (closed(o, 'guard', 'reason') && o.guard === 'refused' && text(o.reason))
    return { guard: o.guard, reason: o.reason }
  if (closed(o, 'guard', 'question') && o.guard === 'needsBossReply' && text(o.question))
    return { guard: o.guard, question: o.question }
}
function badQuestion(event: unknown) {
  const o = output(event)
  return !!o && typeof o === 'object' && Object.getOwnPropertyDescriptor(o, 'guard')?.value === 'needsBossReply'
}
function failure(event: unknown) {
  const error = event && typeof event === 'object' && 'error' in event ? event.error : 'Invalid actor output or Boss reply'
  return error instanceof Error ? { name: error.name, message: error.message }
    : { name: 'Error', message: String(error) }
}

const clearBossReplyContext = { pendingBossQuestion: undefined, bossReply: undefined }
const clearReview = { snapshot: undefined, reviewCheck: undefined, verdict: undefined,
  reviewFindings: undefined, reason: undefined } as const
const clearChecks = { ...clearReview, report: undefined, passed: undefined, comparison: undefined }
function fresh(request?: string) {
  return { ...clearBossReplyContext, ...clearChecks, written: undefined, request, source: undefined, target: undefined,
    directory: undefined, definition: undefined, fingerprint: undefined, diagnostic: undefined,
    round: 1, findings: undefined, lastError: undefined }
}
function setPendingBossQuestion(role: Role, event: unknown): Continuation {
  const o = player(event)
  if (o?.guard !== 'needsBossReply') return clearBossReplyContext
  return { pendingBossQuestion: { questionId: role, resumeStateId: role, sourceItem: workers[role],
    asker: { kind: 'role', roleId: role }, question: o.question }, bossReply: undefined }
}
function matches(q: PendingBossQuestion | undefined, id: Role) {
  return closed(q, 'questionId', 'resumeStateId', 'sourceItem', 'asker', 'question') &&
    q.questionId === id && q.resumeStateId === id && q.sourceItem === workers[id] &&
    closed(q.asker, 'kind', 'roleId') && q.asker.kind === 'role' && q.asker.roleId === id && text(q.question)
}
function continuation(c: Context, id: Role): Continuation {
  return matches(c.pendingBossQuestion, id) && text(c.bossReply)
    ? { pendingBossQuestion: c.pendingBossQuestion!, bossReply: c.bossReply } : {}
}

function canEnter(id: Jump, c: Context): boolean {
  if (id === 'ready') return true
  if (typeof c.request !== 'string') return false
  const p = paths(c.request)
  if (!p.source || !p.target) return false
  if (id === 'directory') return true
  if (typeof c.directory !== 'string' || !c.source || !c.target) return false
  if (id === 'definition') return true
  if (typeof c.definition !== 'string') return false
  if (id === 'protect') return true
  if (typeof c.fingerprint !== 'string') return false
  if (id === 'checkSource') return true
  if (typeof c.diagnostic !== 'string' || !Number.isInteger(c.round) || c.round < 1 || c.round > 3 ||
      (c.round === 1 ? c.findings !== '' : !text(c.findings))) return false
  if (id === 'coder') return true
  if (!c.written) return false
  if (id === 'checkProduct') return true
  if (typeof c.report !== 'string' || typeof c.passed !== 'boolean') return false
  if (id === 'compare') return true
  if (c.review !== true || !c.passed || typeof c.comparison !== 'string') return false
  if (id === 'snapshot') return true
  if (typeof c.snapshot !== 'string') return false
  if (id === 'reviewer') return true
  return c.verdict === 'clean' || (c.verdict === 'changes' && text(c.reviewFindings)) ||
    ((c.verdict === 'refused' || c.verdict === 'invalid') && text(c.reason))
}

type Args = { context: Context; event: MachineEvent }
function bossInterrupts(ids: readonly Jump[]) {
  return ids.map(id => ({
    target: '#' + id, reenter: true,
    guard: ({ context, event }: Args) => event.type === 'BOSS_INTERRUPT' &&
      event.targetId === id && (event.bossIntent === undefined || typeof event.bossIntent === 'string') &&
      canEnter(id, context),
    actions: 'interrupt' as const
  }))
}
function resumableStates(ids: readonly Role[]) {
  return ids.map(id => ({
    target: '#' + id,
    guard: ({ context, event }: Args) => event.type === 'BOSS_REPLY' && text(event.answer) &&
      (event.questionId === undefined || event.questionId === id) &&
      matches(context.pendingBossQuestion, id) && canEnter(id, context),
    actions: 'answer' as const
  }))
}

const start = [
  { guard: ({ event }: Args) => {
      if (event.type !== 'START' || typeof event.bossIntent !== 'string') return false
      const p = paths(event.bossIntent)
      return !!p.source && !!p.target
    }, target: '#directory', actions: 'begin' },
  { guard: ({ event }: Args) => event.type === 'START' && typeof event.bossIntent === 'string',
    target: '#refused', actions: 'pathError' }
] as const

const errorRoute = { target: '#failed', actions: 'rememberError' } as const
function state(id: string, description: string, role?: Role) {
  return { id, description, meta: { playbook: { stateId: id, description, ...(role ? { role } : {}) } } }
}
function terminal(id: string, description: string, terminal: 'success' | 'failure') {
  return { id, description, type: 'final' as const,
    meta: { playbook: { stateId: id, description, terminal } } }
}

export const machine = setup({
  types: {} as { context: Context; events: MachineEvent; input: MachineInput; output: MachineOutput },
  actors: {
    player: fromPromise<PlayerOutput, PlayerInput>(async () => { throw new Error('player actor must be provided by the runner') }),
    script: fromPromise<ScriptOutput, ScriptInput>(async () => { throw new Error('script actor must be provided by the runner') })
  },
  actions: {
    'playbook.acceptedOutcome': (_args, _params: { source: string; target: string; acceptedOutcome: string }) => undefined,
    begin: assign(({ event }) => event.type === 'START' ? fresh(event.bossIntent) : {}),
    pathError: assign(({ event }) => {
      if (event.type !== 'START') return {}
      const p = paths(event.bossIntent)
      return { ...fresh(), reason: 'Missing or empty path: ' +
        [!p.source && 'Source', !p.target && 'Target'].filter(Boolean).join(', ') }
    }),
    answer: assign(({ event }) => event.type === 'BOSS_REPLY' ? { bossReply: event.answer } : {}),
    rememberError: assign(({ event }) => ({ ...clearBossReplyContext, lastError: failure(event) })),
    interrupt: assign(({ context, event }) => {
      if (event.type !== 'BOSS_INTERRUPT') return {}
      const reset = { ...clearBossReplyContext, lastError: undefined }
      const work = { ...reset, ...clearChecks, written: undefined }
      switch (event.targetId) {
        case 'ready': return fresh()
        case 'directory': return fresh(context.request)
        case 'definition': return { ...work, definition: undefined, fingerprint: undefined, diagnostic: undefined }
        case 'protect': return { ...work, fingerprint: undefined, diagnostic: undefined }
        case 'checkSource': return { ...work, diagnostic: undefined }
        case 'coder': return work
        case 'checkProduct': return { ...reset, ...clearChecks }
        case 'compare': return { ...reset, ...clearReview, comparison: undefined }
        case 'snapshot': return { ...reset, ...clearReview }
        case 'reviewer': return { ...reset, ...clearReview, snapshot: context.snapshot }
        case 'confirmReview': return { ...reset, reviewCheck: undefined }
      }
    })
  }
}).createMachine({
  id: 'slc-text2gears',
  initial: 'ready',
  context: ({ input }) => ({ review: input?.review ?? false, round: 1 }),
  output: ({ context }): MachineOutput => context.reason !== undefined
    ? { status: 'refused', phase: 'slc-text2gears', reason: context.reason }
    : { status: 'compiled', target: context.target! },
  on: { BOSS_INTERRUPT: bossInterrupts(jumps) },
  states: {
    ready: { ...state('ready', 'Waiting for a translation request.'), tags: 'playbook.parked', on: { START: start } },
    failed: { ...state('failed', 'Translation paused after an execution error.'), tags: 'playbook.parked', on: { START: start } },
    awaitBossReply: {
      ...state('awaitBossReply', "Waiting for Boss to answer the acting agent's question."),
      tags: 'playbook.parked',
      on: { START: start, BOSS_REPLY: [...resumableStates(['coder', 'reviewer']), errorRoute] }
    },
    compiled: terminal('compiled', 'The GEARS target was compiled and accepted.', 'success'),
    refused: terminal('refused', 'Translation was refused.', 'failure'),
    directory: {
      ...state('directory', 'Read the session directory.'),
      tags: 'playbook.busy',
      invoke: {
        src: 'script',
        input: (): ScriptInput => ({
          stateId: 'directory', sourceItem: 'slc-text2gears-9',
          keepStdout: true, values: {},
          command: "node -e 'process.stdout.write(process.cwd())'",
          result: {
            "ok": "The command exited with zero status. Output shall include `directory: <standard output>`.",
            "failed": "The command exited with nonzero status. Output shall include `directory: <standard output>`."
          }
        }),
        onError: errorRoute,
        onDone: [
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' && typeof context.request === 'string',
            target: '#definition',
            actions: assign(({ context, event }) => ({ directory: script(event)!.stdout, source: resolve(script(event)!.stdout, paths(context.request!).source!), target: resolve(script(event)!.stdout, paths(context.request!).target!) }))
          },
          {
            guard: ({ event }) => script(event)?.guard === 'failed',
            target: '#refused',
            actions: assign(({ event }) => ({ directory: script(event)!.stdout, reason: diagnostic('Read the session directory', script(event)!) }))
          },
          errorRoute
        ]
      }
    },
    definition: {
      ...state('definition', 'Locate the transformation definition.'),
      tags: 'playbook.busy',
      invoke: {
        src: 'script',
        input: (): ScriptInput => ({
          stateId: 'definition', sourceItem: 'slc-text2gears-10',
          keepStdout: true, values: {},
          command: "slc check definition text2gears",
          result: {
            "ok": "The command exited with zero status. Output shall include `definition: <standard output>`.",
            "failed": "The command exited with nonzero status. Output shall include `definition: <standard output>`."
          }
        }),
        onError: errorRoute,
        onDone: [
          {
            guard: ({ event }) => script(event)?.guard === 'ok',
            target: '#protect',
            actions: assign(({ event }) => ({ definition: script(event)!.stdout }))
          },
          {
            guard: ({ event }) => script(event)?.guard === 'failed',
            target: '#refused',
            actions: assign(({ event }) => ({ definition: script(event)!.stdout, reason: diagnostic('Locate the text2gears definition', script(event)!) }))
          },
          errorRoute
        ]
      }
    },
    protect: {
      ...state('protect', 'Protect the inputs.'),
      tags: 'playbook.busy',
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'protect', sourceItem: 'slc-text2gears-11',
          keepStdout: true, values: {source: context.source, target: context.target, definition: context.definition},
          command: "source='<source>'\ntarget='<target>'\ndefinition='<definition>'\nslc check input --target \"$target\" \"$source\" \"$definition\"",
          result: {
            "ok": "The command exited with zero status. Output shall include `fingerprint: <standard output>`.",
            "failed": "The command exited with nonzero status. Output shall include `fingerprint: <standard output>`."
          }
        }),
        onError: errorRoute,
        onDone: [
          {
            guard: ({ event }) => script(event)?.guard === 'ok',
            target: '#checkSource',
            actions: assign(({ event }) => ({ fingerprint: script(event)!.stdout }))
          },
          {
            guard: ({ event }) => script(event)?.guard === 'failed',
            target: '#refused',
            actions: assign(({ event }) => ({ fingerprint: script(event)!.stdout, reason: diagnostic('Protect the inputs', script(event)!) }))
          },
          errorRoute
        ]
      }
    },
    checkSource: {
      ...state('checkSource', 'Check the source.'),
      tags: 'playbook.busy',
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'checkSource', sourceItem: 'slc-text2gears-12',
          keepStdout: true, values: {source: context.source},
          command: "source='<source>'\nslc check source \"$source\"",
          result: {
            "ok": "The command exited with zero status. Output shall include `diagnostic: <standard output>`.",
            "failed": "The command exited with nonzero status. Output shall include `diagnostic: <standard output>`."
          }
        }),
        onError: errorRoute,
        onDone: [
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' && typeof context.definition === 'string',
            target: '#coder',
            actions: assign(({ context, event }) => ({ diagnostic: script(event)!.stdout, findings: context.round === 1 ? '' : context.findings }))
          },
          {
            guard: ({ event }) => script(event)?.guard === 'failed',
            target: '#refused',
            actions: assign(({ event }) => ({ diagnostic: script(event)!.stdout, reason: diagnostic('Check the input', script(event)!) }))
          },
          errorRoute
        ]
      }
    },
    coder: {
      ...state('coder', 'Translate or correct the target.', 'coder'),
      tags: 'playbook.busy',
      invoke: {
        src: 'player',
        input: ({ context }): PlayerInput => ({
          stateId: 'coder', sourceItem: 'slc-text2gears-13',
          role: 'coder', ...continuation(context, 'coder'),
          definition: context.definition!, source: context.source!, target: context.target!, findings: context.findings!,
          prompt: "Follow the definition and its adjacent references. Translate the Source to GEARS. Write only the target. On correction fix just the findings. Ask Boss about unresolved intent. Report completion or explain why you cannot proceed.\nDefinition: <definition>\nSource: <source>\nTarget: <target>\nFindings: <findings>",
          result: {
            "written": "Coder reports completion of the target.",
            "refused": "Coder explains why translation cannot proceed. Output shall include `reason: <verbatim final text>`.",
            "needsBossReply": "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`."
          }
        }),
        onError: errorRoute,
        onDone: [
          {
            guard: ({ event }) => player(event)?.guard === 'written',
            target: '#checkProduct',
            actions: [
              { type: 'playbook.acceptedOutcome', params: { source: 'coder', target: 'checkProduct', acceptedOutcome: 'written' } },
              assign({ ...clearBossReplyContext, written: true })
            ]
          },
          {
            guard: ({ event }) => player(event)?.guard === 'refused',
            target: '#refused',
            actions: [
              { type: 'playbook.acceptedOutcome', params: { source: 'coder', target: 'refused', acceptedOutcome: 'refused' } },
              assign(({ event }) => ({ ...clearBossReplyContext, reason: (player(event) as { reason: string }).reason }))
            ]
          },
          {
            guard: ({ event }) => player(event)?.guard === 'needsBossReply',
            target: '#awaitBossReply',
            actions: [
              { type: 'playbook.acceptedOutcome', params: { source: 'coder', target: 'awaitBossReply', acceptedOutcome: 'needsBossReply' } },
              assign(({ event }) => ({ ...setPendingBossQuestion('coder', event) }))
            ]
          },
          {
            guard: ({ event }) => !badQuestion(event),
            target: '#refused',
            actions: assign({ ...clearBossReplyContext, reason: 'Invalid coder verdict' })
          },
          errorRoute
        ]
      }
    },
    checkProduct: {
      ...state('checkProduct', 'Check the GEARS product.'),
      tags: 'playbook.busy',
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'checkProduct', sourceItem: 'slc-text2gears-14',
          keepStdout: true, values: {source: context.source, target: context.target},
          command: "source='<source>'\ntarget='<target>'\nslc check gears \"$target\" \"$source\"",
          result: {
            "ok": "The command exited with zero status. Output shall include `report: <standard output>`.",
            "failed": "The command exited with nonzero status. Output shall include `report: <standard output>`."
          }
        }),
        onError: errorRoute,
        onDone: [
          {
            guard: ({ event }) => script(event)?.guard === 'ok',
            target: '#compare',
            actions: assign(({ event }) => ({ report: script(event)!.stdout, passed: true }))
          },
          {
            guard: ({ event }) => script(event)?.guard === 'failed',
            target: '#compare',
            actions: assign(({ event }) => ({ report: diagnostic('Check the product', script(event)!), passed: false }))
          },
          errorRoute
        ]
      }
    },
    compare: {
      ...state('compare', 'Confirm the inputs are unchanged.'),
      tags: 'playbook.busy',
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'compare', sourceItem: 'slc-text2gears-15',
          keepStdout: true, values: {source: context.source, definition: context.definition, fingerprint: context.fingerprint},
          command: "source='<source>'\ndefinition='<definition>'\nfingerprint='<fingerprint>'\nslc check input --same \"$fingerprint\" \"$source\" \"$definition\"",
          result: {
            "ok": "The command exited with zero status. Output shall include `comparison: <standard output>`.",
            "failed": "The command exited with nonzero status. Output shall include `comparison: <standard output>`."
          }
        }),
        onError: errorRoute,
        onDone: [
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' && context.passed === true && context.review === false && !!context.target,
            target: '#compiled',
            actions: assign(({ event }) => ({ comparison: script(event)!.stdout }))
          },
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' && context.passed === true && context.review === true,
            target: '#snapshot',
            actions: assign(({ event }) => ({ comparison: script(event)!.stdout }))
          },
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' && context.passed === false && typeof context.report === 'string' && hasFindings(context.report) && context.round < 3 && typeof context.definition === 'string',
            target: '#coder',
            actions: assign(({ context, event }) => ({ comparison: script(event)!.stdout, ...clearReview, findings: context.report!, round: context.round + 1, written: undefined, passed: undefined, report: undefined }))
          },
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' && context.passed === false && typeof context.report === 'string' && (!hasFindings(context.report) || context.round === 3),
            target: '#refused',
            actions: assign(({ context, event }) => ({ comparison: script(event)!.stdout, reason: context.report! }))
          },
          {
            guard: ({ event }) => script(event)?.guard === 'failed',
            target: '#refused',
            actions: assign(({ event }) => ({ comparison: script(event)!.stdout, reason: diagnostic('Confirm the inputs', script(event)!) }))
          },
          errorRoute
        ]
      }
    },
    snapshot: {
      ...state('snapshot', 'Record the review snapshot.'),
      tags: 'playbook.busy',
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'snapshot', sourceItem: 'slc-text2gears-16',
          keepStdout: true, values: {source: context.source, definition: context.definition, target: context.target},
          command: "source='<source>'\ndefinition='<definition>'\ntarget='<target>'\nslc check input \"$source\" \"$definition\" \"$target\"",
          result: {
            "ok": "The command exited with zero status. Output shall include `snapshot: <standard output>`.",
            "failed": "The command exited with nonzero status. Output shall include `snapshot: <standard output>`."
          }
        }),
        onError: errorRoute,
        onDone: [
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' && typeof context.definition === 'string',
            target: '#reviewer',
            actions: assign(({ event }) => ({ snapshot: script(event)!.stdout }))
          },
          {
            guard: ({ event }) => script(event)?.guard === 'failed',
            target: '#refused',
            actions: assign(({ event }) => ({ snapshot: script(event)!.stdout, reason: diagnostic('Snapshot the files for review', script(event)!) }))
          },
          errorRoute
        ]
      }
    },
    reviewer: {
      ...state('reviewer', 'Review the GEARS target.', 'reviewer'),
      tags: 'playbook.busy',
      invoke: {
        src: 'player',
        input: ({ context }): PlayerInput => ({
          stateId: 'reviewer', sourceItem: 'slc-text2gears-17',
          role: 'reviewer', ...continuation(context, 'reviewer'),
          definition: context.definition!, source: context.source!, target: context.target!,
          prompt: "Review the target against the Source and definition without editing anything. Ask Boss if needed. Report a clean verdict, concrete findings or why review is impossible.\nDefinition: <definition>\nSource: <source>\nTarget: <target>",
          result: {
            "clean": "Reviewer reports a clean verdict.",
            "changes": "Reviewer reports nonempty concrete findings [[slc-text2gears-31](#slc-text2gears-31)]. Output shall include `findings: <nonempty reviewer findings>`.",
            "refused": "Reviewer explains why review is impossible. Output shall include `reason: <verbatim final text>`.",
            "needsBossReply": "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`."
          }
        }),
        onError: errorRoute,
        onDone: [
          {
            guard: ({ event }) => player(event)?.guard === 'clean',
            target: '#confirmReview',
            actions: [
              { type: 'playbook.acceptedOutcome', params: { source: 'reviewer', target: 'confirmReview', acceptedOutcome: 'clean' } },
              assign({ ...clearBossReplyContext, verdict: 'clean' as const })
            ]
          },
          {
            guard: ({ event }) => player(event)?.guard === 'changes',
            target: '#confirmReview',
            actions: [
              { type: 'playbook.acceptedOutcome', params: { source: 'reviewer', target: 'confirmReview', acceptedOutcome: 'changes' } },
              assign(({ event }) => ({ ...clearBossReplyContext, verdict: 'changes' as const, reviewFindings: (player(event) as { findings: string }).findings }))
            ]
          },
          {
            guard: ({ event }) => player(event)?.guard === 'refused',
            target: '#confirmReview',
            actions: [
              { type: 'playbook.acceptedOutcome', params: { source: 'reviewer', target: 'confirmReview', acceptedOutcome: 'refused' } },
              assign(({ event }) => ({ ...clearBossReplyContext, verdict: 'refused' as const, reason: (player(event) as { reason: string }).reason }))
            ]
          },
          {
            guard: ({ event }) => player(event)?.guard === 'needsBossReply',
            target: '#awaitBossReply',
            actions: [
              { type: 'playbook.acceptedOutcome', params: { source: 'reviewer', target: 'awaitBossReply', acceptedOutcome: 'needsBossReply' } },
              assign(({ event }) => ({ ...setPendingBossQuestion('reviewer', event) }))
            ]
          },
          {
            guard: ({ event }) => !badQuestion(event),
            target: '#confirmReview',
            actions: assign({ ...clearBossReplyContext, verdict: 'invalid' as const, reason: 'Invalid reviewer verdict or missing findings' })
          },
          errorRoute
        ]
      }
    },
    confirmReview: {
      ...state('confirmReview', 'Confirm nothing changed during review.'),
      tags: 'playbook.busy',
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'confirmReview', sourceItem: 'slc-text2gears-18',
          keepStdout: true, values: {source: context.source, definition: context.definition, target: context.target, snapshot: context.snapshot},
          command: "source='<source>'\ndefinition='<definition>'\ntarget='<target>'\nsnapshot='<snapshot>'\nslc check input --same \"$snapshot\" \"$source\" \"$definition\" \"$target\"",
          result: {
            "ok": "The command exited with zero status. Output shall include `reviewCheck: <standard output>`.",
            "failed": "The command exited with nonzero status. Output shall include `reviewCheck: <standard output>`."
          }
        }),
        onError: errorRoute,
        onDone: [
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' && context.verdict === 'clean' && !!context.target,
            target: '#compiled',
            actions: assign(({ event }) => ({ reviewCheck: script(event)!.stdout }))
          },
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' && context.verdict === 'changes' && text(context.reviewFindings) && context.round < 3 && typeof context.definition === 'string',
            target: '#coder',
            actions: assign(({ context, event }) => ({ reviewCheck: script(event)!.stdout, findings: context.reviewFindings!, round: context.round + 1, written: undefined, passed: undefined, report: undefined, snapshot: undefined, verdict: undefined, reviewFindings: undefined }))
          },
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' && context.verdict === 'changes' && text(context.reviewFindings) && context.round === 3,
            target: '#refused',
            actions: assign(({ context, event }) => ({ reviewCheck: script(event)!.stdout, reason: context.reviewFindings! }))
          },
          {
            guard: ({ context, event }) => script(event)?.guard === 'ok' && (context.verdict === 'refused' || context.verdict === 'invalid') && text(context.reason),
            target: '#refused',
            actions: assign(({ event }) => ({ reviewCheck: script(event)!.stdout }))
          },
          {
            guard: ({ event }) => script(event)?.guard === 'failed',
            target: '#refused',
            actions: assign(({ event }) => ({ reviewCheck: script(event)!.stdout, reason: diagnostic('Confirm the reviewed files', script(event)!) }))
          },
          errorRoute
        ]
      }
    },
  }
})
