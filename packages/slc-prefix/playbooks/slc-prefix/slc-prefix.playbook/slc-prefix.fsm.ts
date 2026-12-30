import { assign, fromPromise, setup } from 'xstate'
import { resolve } from 'node:path'

export const concurrentRoleSets = [] as const
export type MachineInput = { review?: boolean }
export type MachineOutput =
  | { status: 'compiled'; target: string }
  | { status: 'refused'; phase: 'slc-prefix'; reason: string }

const steps = ['directory', 'definition', 'protect', 'checkInput', 'code', 'checkProduct',
  'confirmInputs', 'snapshot', 'review', 'confirmReview'] as const
type Step = typeof steps[number]
const workers = {
  code: { role: 'coder', sourceItem: 'slc-prefix-14' },
  review: { role: 'reviewer', sourceItem: 'slc-prefix-18' },
} as const
type Worker = keyof typeof workers
type PendingBossQuestion = {
  questionId: Worker
  resumeStateId: Worker
  sourceItem: string
  asker: { kind: 'role'; roleId: 'coder' | 'reviewer' }
  question: string
}
type Continuation = { pendingBossQuestion?: PendingBossQuestion; bossReply?: string }
type Paths = { source: string; target: string; upstream: string }
type Invocation = { stateId: string; sourceItem: string; result: Readonly<Record<string, string>> }
export type ScriptInput = Invocation & {
  command: string
  values: Readonly<Record<string, string | undefined>>
  keepStdout?: true
}
export type ScriptOutput =
  | { guard: 'ok'; exitStatus: number; stdout: string }
  | { guard: 'failed'; exitStatus: number; stdout: string }
export type PlayerInput = Invocation & Paths & Continuation & {
  role: 'coder' | 'reviewer'
  prompt: string
  definition: string
  findings?: string
}
export type PlayerOutput =
  | { guard: 'written' }
  | { guard: 'clean' }
  | { guard: 'changes'; findings: string }
  | { guard: 'invalid' }
  | { guard: 'refused'; reason: string }
  | { guard: 'needsBossReply'; question: string }

type Interrupt = { type: 'BOSS_INTERRUPT'; targetId: Step | 'ready' | 'failed'; bossIntent?: string }
type Reply = { type: 'BOSS_REPLY'; answer: string; questionId?: string }
type Events = Interrupt | Reply | { type: 'START'; bossIntent: string }
type Context = Continuation & {
  review: boolean
  step?: Step
  request?: Paths
  paths?: Paths
  directory?: string
  definition?: string
  fingerprint?: string
  diagnostic?: string
  report?: string
  comparison?: string
  snapshot?: string
  reviewCheck?: string
  productOk?: boolean
  verdict?: 'clean' | 'changes' | 'refused' | 'invalid'
  round: number
  findings?: string
  reason?: string
  lastError?: { name: string; message: string; stack?: string }
}

function parse(text: string): Paths {
  let lines = text.split(/\r?\n/)
  if (lines.every(line => !line.trim() || line.startsWith('>'))) {
    lines = lines.map(line => line.replace(/^> ?/, ''))
  }
  const read = (label: string) => lines.find(line => line.startsWith(label))?.slice(label.length) ?? ''
  return { source: read('Source: '), target: read('Target: '), upstream: read('Upstream: ') }
}

function missing(paths: Paths) {
  return Object.keys(paths).filter(key => paths[key as keyof Paths] === '').join(', ')
}

function hasFindings(report: string) {
  try {
    const parsed = JSON.parse(report)
    return Array.isArray(parsed?.findings) && parsed.findings.length > 0
  } catch { return false }
}

function nonblank(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function closed(value: unknown, keys: string[]): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false
  const proto = Object.getPrototypeOf(value)
  return (proto === null || proto === Object.prototype) &&
    Reflect.ownKeys(value).length === keys.length && keys.every(key => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key)
      return descriptor?.enumerable && 'value' in descriptor
    })
}

function script(value: unknown, guard: ScriptOutput['guard']): value is ScriptOutput {
  return closed(value, ['guard', 'exitStatus', 'stdout']) && value.guard === guard &&
    typeof value.stdout === 'string' && typeof value.exitStatus === 'number' &&
    Number.isInteger(value.exitStatus) && (guard === 'ok' ? value.exitStatus === 0 : value.exitStatus > 0)
}

function player(value: unknown, guard: PlayerOutput['guard']): value is PlayerOutput {
  const field = guard === 'refused' ? 'reason' : guard === 'changes' ? 'findings' :
    guard === 'needsBossReply' ? 'question' : undefined
  return closed(value, field ? ['guard', field] : ['guard']) && value.guard === guard &&
    (!field || nonblank(value[field]))
}

function describe(stateId: string, description: string, role?: string) {
  return { id: stateId, description, meta: { playbook: { stateId, description, ...(role ? { role } : {}) } } }
}

function terminal(stateId: string, description: string, kind: 'success' | 'failure') {
  return { id: stateId, description, type: 'final' as const,
    meta: { playbook: { stateId, description, terminal: kind } } }
}

function clearBossReplyContext() {
  return { pendingBossQuestion: undefined, bossReply: undefined }
}

function setPendingBossQuestion(id: Worker, question: string): Continuation {
  return { pendingBossQuestion: { questionId: id, resumeStateId: id,
    sourceItem: workers[id].sourceItem, asker: { kind: 'role', roleId: workers[id].role }, question },
    bossReply: undefined }
}

function canEnter(c: Context, id: Step) {
  if (c.step !== id || !c.request || missing(c.request)) return false
  if (id === 'directory') return true
  if (!c.paths || typeof c.directory !== 'string') return false
  if (id === 'definition') return true
  if (typeof c.definition !== 'string') return false
  if (id === 'protect') return true
  if (typeof c.fingerprint !== 'string') return false
  if (id === 'checkInput') return true
  if (typeof c.diagnostic !== 'string' || ![1,2,3].includes(c.round)) return false
  if (id === 'code') return typeof c.findings === 'string'
  if (id === 'checkProduct') return true
  if (typeof c.report !== 'string' || typeof c.productOk !== 'boolean') return false
  if (id === 'confirmInputs') return true
  if (!c.review || !c.productOk || typeof c.comparison !== 'string') return false
  if (id === 'snapshot') return true
  return typeof c.snapshot === 'string' && (id === 'review' || c.verdict !== undefined)
}

function bossInterrupts(ids: readonly Interrupt['targetId'][]) {
  return ids.map(id => ({
    target: '#' + id, reenter: true,
    guard: ({ context, event }: { context: Context; event: Interrupt }) =>
      event.targetId === id && (event.bossIntent === undefined || typeof event.bossIntent === 'string') &&
      (id === 'ready' || (id === 'failed' ? !!context.lastError : canEnter(context, id))),
    actions: id === 'ready' ? 'reset' as const : 'clearReply' as const,
  }))
}

function resumableStates(ids: readonly Worker[]) {
  return ids.map(id => ({
    target: '#' + id,
    guard: ({ context, event }: { context: Context; event: Reply }) => {
      const q = context.pendingBossQuestion
      return canEnter(context, id) && nonblank(event.answer) &&
        (event.questionId === undefined || event.questionId === id) &&
        q?.questionId === id && q.resumeStateId === id && q.sourceItem === workers[id].sourceItem &&
        q.asker?.kind === 'role' && q.asker.roleId === workers[id].role && nonblank(q.question)
    },
    actions: 'answer' as const,
  }))
}

const cleanRound = {
  report: undefined, productOk: undefined, comparison: undefined, snapshot: undefined,
  verdict: undefined, reviewCheck: undefined, reason: undefined,
}
const reset = () => ({
  ...clearBossReplyContext(), ...cleanRound, step: undefined, request: undefined, paths: undefined,
  directory: undefined, definition: undefined, fingerprint: undefined, diagnostic: undefined,
  round: 1, findings: undefined, lastError: undefined,
})

const start = [
  { guard: ({ event }: { event: { bossIntent: string } }) =>
      typeof event.bossIntent === 'string' && !missing(parse(event.bossIntent)),
    target: '#directory', actions: 'start' },
  { target: '#refused', actions: 'badRequest' },
] as const
const malformed = { target: '#failed', actions: 'malformed' } as const
const onError = { target: '#failed', actions: 'rememberError' } as const
function accepted(source: Worker, target: string, acceptedOutcome: PlayerOutput['guard']) {
  return { type: 'playbook.acceptedOutcome', params: { source, target, acceptedOutcome } } as const
}

export const slcPrefixMachine = setup({
  types: {} as { context: Context; events: Events; input: MachineInput; output: MachineOutput },
  actors: {
    script: fromPromise<ScriptOutput, ScriptInput>(() => { throw new Error('script actor must be provided by the runner') }),
    player: fromPromise<PlayerOutput, PlayerInput>(() => { throw new Error('player actor must be provided by the runner') }),
  },
  actions: {
    'playbook.acceptedOutcome': (_args, _params: { source: string; target: string; acceptedOutcome: string }) => undefined,
    reset: assign(reset),
    start: assign(({ event }) => event.type === 'START' ? { ...reset(), request: parse(event.bossIntent) } : {}),
    badRequest: assign(({ event }) => ({ ...reset(), reason: 'Missing or empty path: ' +
      missing(parse(event.type === 'START' && typeof event.bossIntent === 'string' ? event.bossIntent : '')) })),
    clearReply: assign(clearBossReplyContext),
    answer: assign(({ event }) => ({ bossReply: event.type === 'BOSS_REPLY' ? event.answer : undefined })),
    malformed: assign(() => ({ ...clearBossReplyContext(),
      lastError: { name: 'TypeError', message: 'Invalid actor result or Boss reply' } })),
    rememberError: assign(({ event }) => {
      const error: unknown = 'error' in event ? event.error : undefined
      return { ...clearBossReplyContext(), lastError: error instanceof Error ?
        { name: error.name, message: error.message, ...(typeof error.stack === 'string' ? { stack: error.stack } : {}) } :
        { name: 'Error', message: String(error) } }
    }),
  },
}).createMachine({
  id: 'slc-prefix',
  initial: 'ready',
  context: ({ input }) => ({ review: input?.review === true, round: 1 }),
  output: ({ context }): MachineOutput => context.reason !== undefined ?
    { status: 'refused', phase: 'slc-prefix', reason: context.reason } :
    { status: 'compiled', target: context.paths!.target },
  on: { BOSS_INTERRUPT: bossInterrupts(['ready', ...steps, 'failed']) },
  states: {
    ready: { ...describe('ready', 'Waiting for a prefix request.'), tags: 'playbook.parked', on: { START: start } },
    failed: { ...describe('failed', 'Waiting for recovery after an execution error.'), tags: 'playbook.parked', on: { START: start } },
    awaitBossReply: {
      ...describe('awaitBossReply', "Waiting for Boss to answer the acting agent's question."),
      tags: 'playbook.parked',
      on: { START: start, BOSS_REPLY: [...resumableStates(['code', 'review']), malformed] },
    },
    compiled: terminal('compiled', 'The prefixed GEARS target was accepted.', 'success'),
    refused: terminal('refused', 'The prefix pass was refused.', 'failure'),
    directory: {
      ...describe('directory', 'Read the session directory.'), tags: 'playbook.busy',
      entry: assign({ step: 'directory', lastError: undefined }),
      invoke: {
        src: 'script',
        input: (): ScriptInput => ({
          stateId: 'directory', sourceItem: 'slc-prefix-10',
          command: "node -e 'process.stdout.write(process.cwd())'",
          keepStdout: true, values: {},
          result: {
            "ok": "The command exited with zero status. Output shall include `directory: <standard output>`.",
            "failed": "The command exited with nonzero status. Output shall include `directory: <standard output>`."
          },
        }),
        onError,
        onDone: [
          {
            guard: ({ event }) => script(event.output, 'ok'),
            target: 'definition',
            actions: assign(({ context, event }) => ({ directory: event.output.stdout, paths: {
              source: resolve(event.output.stdout, context.request!.source),
              target: resolve(event.output.stdout, context.request!.target),
              upstream: resolve(event.output.stdout, context.request!.upstream),
            } })),
          },
          {
            guard: ({ event }) => script(event.output, 'failed'),
            target: 'refused',
            actions: assign(({ event }) => ({ directory: event.output.stdout, reason: event.output.stdout || 'Read the session directory failed' })),
          },
          malformed,
        ],
      },
    },
    definition: {
      ...describe('definition', 'Locate the prefix definition.'), tags: 'playbook.busy',
      entry: assign({ step: 'definition', lastError: undefined }),
      invoke: {
        src: 'script',
        input: (): ScriptInput => ({
          stateId: 'definition', sourceItem: 'slc-prefix-11',
          command: "slc check definition prefix",
          keepStdout: true, values: {},
          result: {
            "ok": "The command exited with zero status. Output shall include `definition: <standard output>`.",
            "failed": "The command exited with nonzero status. Output shall include `definition: <standard output>`."
          },
        }),
        onError,
        onDone: [
          {
            guard: ({ event }) => script(event.output, 'ok'),
            target: 'protect',
            actions: assign(({ event }) => ({ definition: event.output.stdout })),
          },
          {
            guard: ({ event }) => script(event.output, 'failed'),
            target: 'refused',
            actions: assign(({ event }) => ({ definition: event.output.stdout, reason: event.output.stdout || 'Locate the prefix definition failed' })),
          },
          malformed,
        ],
      },
    },
    protect: {
      ...describe('protect', 'Protect the inputs.'), tags: 'playbook.busy',
      entry: assign({ step: 'protect', lastError: undefined }),
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'protect', sourceItem: 'slc-prefix-12',
          command: "source='<source>'\ntarget='<target>'\ndefinition='<definition>'\nupstream='<upstream>'\nslc check input --target \"$target\" \"$source\" \"$definition\" \"$upstream\"",
          keepStdout: true, values: { source: context.paths?.source, target: context.paths?.target, definition: context.definition, upstream: context.paths?.upstream },
          result: {
            "ok": "The command exited with zero status. Output shall include `fingerprint: <standard output>`.",
            "failed": "The command exited with nonzero status. Output shall include `fingerprint: <standard output>`."
          },
        }),
        onError,
        onDone: [
          {
            guard: ({ event }) => script(event.output, 'ok'),
            target: 'checkInput',
            actions: assign(({ event }) => ({ fingerprint: event.output.stdout })),
          },
          {
            guard: ({ event }) => script(event.output, 'failed'),
            target: 'refused',
            actions: assign(({ event }) => ({ fingerprint: event.output.stdout, reason: event.output.stdout || 'Protect the inputs failed' })),
          },
          malformed,
        ],
      },
    },
    checkInput: {
      ...describe('checkInput', 'Check the source GEARS.'), tags: 'playbook.busy',
      entry: assign({ step: 'checkInput', lastError: undefined }),
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'checkInput', sourceItem: 'slc-prefix-13',
          command: "source='<source>'\nslc check gears \"$source\"",
          keepStdout: true, values: { source: context.paths?.source },
          result: {
            "ok": "The command exited with zero status. Output shall include `diagnostic: <standard output>`.",
            "failed": "The command exited with nonzero status. Output shall include `diagnostic: <standard output>`."
          },
        }),
        onError,
        onDone: [
          {
            guard: ({ context, event }) => script(event.output, 'ok') && typeof context.definition === 'string',
            target: 'code',
            actions: assign(({ event }) => ({ diagnostic: event.output.stdout, findings: '' })),
          },
          {
            guard: ({ event }) => script(event.output, 'failed'),
            target: 'refused',
            actions: assign(({ event }) => ({ diagnostic: event.output.stdout, reason: event.output.stdout || 'Check the source GEARS failed' })),
          },
          malformed,
        ],
      },
    },
    code: {
      ...describe('code', 'Apply the prefix pass.', 'coder'), tags: 'playbook.busy',
      entry: assign({ step: 'code', lastError: undefined }),
      invoke: {
        src: 'player',
        input: ({ context }): PlayerInput => ({
          stateId: 'code', sourceItem: 'slc-prefix-14',
          role: 'coder', ...context.paths!, definition: context.definition!, findings: context.findings!,
          ...(context.pendingBossQuestion && context.bossReply !== undefined ?
            { pendingBossQuestion: context.pendingBossQuestion, bossReply: context.bossReply } : {}),
          prompt: "Follow the definition and its adjacent references. Apply the prefix pass to the Source GEARS, preserving prompt fidelity to Upstream. Write only the target. On correction fix just the findings. Ask Boss about unresolved intent. Report completion or explain why you cannot proceed.\nDefinition: <definition>\nSource: <source>\nTarget: <target>\nUpstream: <upstream>\nFindings: <findings>",
          result: {
            "written": "Coder reports completion.",
            "refused": "Coder explains why the work cannot proceed. Output shall include `reason`.",
            "invalid": "Coder gives an invalid verdict.",
            "needsBossReply": "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`."
          },
        }),
        onError,
        onDone: [
          {
            guard: ({ event }) => player(event.output, 'written'),
            target: 'checkProduct',
            actions: [accepted('code', 'checkProduct', 'written'), assign(() => ({ ...clearBossReplyContext() }))],
          },
          {
            guard: ({ event }) => player(event.output, 'refused'),
            target: 'refused',
            actions: [accepted('code', 'refused', 'refused'), assign(({ event }) => ({ ...clearBossReplyContext(), reason: event.output.guard === 'refused' ? event.output.reason : undefined }))],
          },
          {
            guard: ({ event }) => player(event.output, 'invalid'),
            target: 'refused',
            actions: [accepted('code', 'refused', 'invalid'), assign(() => ({ ...clearBossReplyContext(), reason: 'Invalid coder verdict' }))],
          },
          {
            guard: ({ event }) => player(event.output, 'needsBossReply'),
            target: 'awaitBossReply',
            actions: [accepted('code', 'awaitBossReply', 'needsBossReply'), assign(({ event }) => setPendingBossQuestion('code', event.output.guard === 'needsBossReply' ? event.output.question : ''))],
          },
          malformed,
        ],
      },
    },
    checkProduct: {
      ...describe('checkProduct', 'Check the product.'), tags: 'playbook.busy',
      entry: assign({ step: 'checkProduct', lastError: undefined }),
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'checkProduct', sourceItem: 'slc-prefix-15',
          command: "source='<source>'\ntarget='<target>'\nupstream='<upstream>'\nslc check gears \"$target\" \"$upstream\"",
          keepStdout: true, values: { source: context.paths?.source, target: context.paths?.target, upstream: context.paths?.upstream },
          result: {
            "ok": "The command exited with zero status. Output shall include `report: <standard output>`.",
            "failed": "The command exited with nonzero status. Output shall include `report: <standard output>`."
          },
        }),
        onError,
        onDone: [
          {
            guard: ({ event }) => script(event.output, 'ok'),
            target: 'confirmInputs',
            actions: assign(({ event }) => ({ report: event.output.stdout, productOk: true })),
          },
          {
            guard: ({ event }) => script(event.output, 'failed'),
            target: 'confirmInputs',
            actions: assign(({ event }) => ({ report: event.output.stdout, productOk: false })),
          },
          malformed,
        ],
      },
    },
    confirmInputs: {
      ...describe('confirmInputs', 'Confirm the inputs are unchanged.'), tags: 'playbook.busy',
      entry: assign({ step: 'confirmInputs', lastError: undefined }),
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'confirmInputs', sourceItem: 'slc-prefix-16',
          command: "source='<source>'\ndefinition='<definition>'\nfingerprint='<fingerprint>'\nupstream='<upstream>'\nslc check input --same \"$fingerprint\" \"$source\" \"$definition\" \"$upstream\"",
          keepStdout: true, values: { source: context.paths?.source, definition: context.definition, fingerprint: context.fingerprint, upstream: context.paths?.upstream },
          result: {
            "ok": "The command exited with zero status. Output shall include `comparison: <standard output>`.",
            "failed": "The command exited with nonzero status. Output shall include `comparison: <standard output>`."
          },
        }),
        onError,
        onDone: [
          {
            guard: ({ context, event }) => script(event.output, 'ok') && context.productOk === true && context.review === false,
            target: 'compiled',
            actions: assign(({ event }) => ({ comparison: event.output.stdout })),
          },
          {
            guard: ({ context, event }) => script(event.output, 'ok') && context.productOk === true && context.review === true,
            target: 'snapshot',
            actions: assign(({ event }) => ({ comparison: event.output.stdout })),
          },
          {
            guard: ({ context, event }) => script(event.output, 'ok') && context.productOk === false && typeof context.report === 'string' && !hasFindings(context.report),
            target: 'refused',
            actions: assign(({ context, event }) => ({ comparison: event.output.stdout, reason: context.report || 'Product check failed' })),
          },
          {
            guard: ({ context, event }) => script(event.output, 'ok') && context.productOk === false && typeof context.report === 'string' && hasFindings(context.report) && context.round < 3 && typeof context.definition === 'string',
            target: 'code',
            actions: assign(({ context, event }) => ({ ...cleanRound, findings: context.report, round: context.round + 1, comparison: event.output.stdout })),
          },
          {
            guard: ({ context, event }) => script(event.output, 'ok') && context.productOk === false && typeof context.report === 'string' && hasFindings(context.report) && context.round === 3,
            target: 'refused',
            actions: assign(({ context, event }) => ({ comparison: event.output.stdout, reason: 'Unresolved findings after round three: ' + context.report })),
          },
          {
            guard: ({ event }) => script(event.output, 'failed'),
            target: 'refused',
            actions: assign(({ event }) => ({ comparison: event.output.stdout, reason: event.output.stdout || 'Confirm the inputs are unchanged failed' })),
          },
          malformed,
        ],
      },
    },
    snapshot: {
      ...describe('snapshot', 'Snapshot files for review.'), tags: 'playbook.busy',
      entry: assign({ step: 'snapshot', lastError: undefined }),
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'snapshot', sourceItem: 'slc-prefix-17',
          command: "source='<source>'\ndefinition='<definition>'\ntarget='<target>'\nupstream='<upstream>'\nslc check input \"$source\" \"$definition\" \"$upstream\" \"$target\"",
          keepStdout: true, values: { source: context.paths?.source, definition: context.definition, target: context.paths?.target, upstream: context.paths?.upstream },
          result: {
            "ok": "The command exited with zero status. Output shall include `snapshot: <standard output>`.",
            "failed": "The command exited with nonzero status. Output shall include `snapshot: <standard output>`."
          },
        }),
        onError,
        onDone: [
          {
            guard: ({ context, event }) => script(event.output, 'ok') && typeof context.definition === 'string',
            target: 'review',
            actions: assign(({ event }) => ({ snapshot: event.output.stdout })),
          },
          {
            guard: ({ event }) => script(event.output, 'failed'),
            target: 'refused',
            actions: assign(({ event }) => ({ snapshot: event.output.stdout, reason: event.output.stdout || 'Snapshot files for review failed' })),
          },
          malformed,
        ],
      },
    },
    review: {
      ...describe('review', 'Review the target.', 'reviewer'), tags: 'playbook.busy',
      entry: assign({ step: 'review', lastError: undefined }),
      invoke: {
        src: 'player',
        input: ({ context }): PlayerInput => ({
          stateId: 'review', sourceItem: 'slc-prefix-18',
          role: 'reviewer', ...context.paths!, definition: context.definition!,
          ...(context.pendingBossQuestion && context.bossReply !== undefined ?
            { pendingBossQuestion: context.pendingBossQuestion, bossReply: context.bossReply } : {}),
          prompt: "Review the target against the Source and definition without editing anything. Ask Boss if needed. Report a clean verdict, concrete findings or why review is impossible.\nDefinition: <definition>\nSource: <source>\nTarget: <target>\nUpstream: <upstream>",
          result: {
            "clean": "Reviewer reports a clean verdict.",
            "changes": "Reviewer reports nonempty concrete findings. Output shall include `findings`.",
            "refused": "Reviewer explains why review is impossible. Output shall include `reason`.",
            "invalid": "Reviewer gives an invalid verdict, including a request for changes without nonempty findings.",
            "needsBossReply": "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`."
          },
        }),
        onError,
        onDone: [
          {
            guard: ({ event }) => player(event.output, 'clean'),
            target: 'confirmReview',
            actions: [accepted('review', 'confirmReview', 'clean'), assign(() => ({ ...clearBossReplyContext(), verdict: 'clean' as const }))],
          },
          {
            guard: ({ event }) => player(event.output, 'changes'),
            target: 'confirmReview',
            actions: [accepted('review', 'confirmReview', 'changes'), assign(({ event }) => ({ ...clearBossReplyContext(), verdict: 'changes' as const, findings: event.output.guard === 'changes' ? event.output.findings : undefined }))],
          },
          {
            guard: ({ event }) => player(event.output, 'refused'),
            target: 'confirmReview',
            actions: [accepted('review', 'confirmReview', 'refused'), assign(({ event }) => ({ ...clearBossReplyContext(), verdict: 'refused' as const, reason: event.output.guard === 'refused' ? event.output.reason : undefined }))],
          },
          {
            guard: ({ event }) => player(event.output, 'invalid'),
            target: 'confirmReview',
            actions: [accepted('review', 'confirmReview', 'invalid'), assign(() => ({ ...clearBossReplyContext(), verdict: 'invalid' as const, reason: 'Invalid reviewer verdict' }))],
          },
          {
            guard: ({ event }) => player(event.output, 'needsBossReply'),
            target: 'awaitBossReply',
            actions: [accepted('review', 'awaitBossReply', 'needsBossReply'), assign(({ event }) => setPendingBossQuestion('review', event.output.guard === 'needsBossReply' ? event.output.question : ''))],
          },
          malformed,
        ],
      },
    },
    confirmReview: {
      ...describe('confirmReview', 'Confirm the reviewed files are unchanged.'), tags: 'playbook.busy',
      entry: assign({ step: 'confirmReview', lastError: undefined }),
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'confirmReview', sourceItem: 'slc-prefix-19',
          command: "source='<source>'\ndefinition='<definition>'\ntarget='<target>'\nsnapshot='<snapshot>'\nupstream='<upstream>'\nslc check input --same \"$snapshot\" \"$source\" \"$definition\" \"$upstream\" \"$target\"",
          keepStdout: true, values: { source: context.paths?.source, definition: context.definition, target: context.paths?.target, snapshot: context.snapshot, upstream: context.paths?.upstream },
          result: {
            "ok": "The command exited with zero status. Output shall include `reviewCheck: <standard output>`.",
            "failed": "The command exited with nonzero status. Output shall include `reviewCheck: <standard output>`."
          },
        }),
        onError,
        onDone: [
          {
            guard: ({ context, event }) => script(event.output, 'ok') && context.verdict === 'clean',
            target: 'compiled',
            actions: assign(({ event }) => ({ reviewCheck: event.output.stdout })),
          },
          {
            guard: ({ context, event }) => script(event.output, 'ok') && (context.verdict === 'invalid' || context.verdict === 'refused') && nonblank(context.reason),
            target: 'refused',
            actions: assign(({ event }) => ({ reviewCheck: event.output.stdout })),
          },
          {
            guard: ({ context, event }) => script(event.output, 'ok') && context.verdict === 'changes' && nonblank(context.findings) && context.round < 3 && typeof context.definition === 'string',
            target: 'code',
            actions: assign(({ context, event }) => ({ ...cleanRound, findings: context.findings, round: context.round + 1, reviewCheck: event.output.stdout })),
          },
          {
            guard: ({ context, event }) => script(event.output, 'ok') && context.verdict === 'changes' && nonblank(context.findings) && context.round === 3,
            target: 'refused',
            actions: assign(({ context, event }) => ({ reviewCheck: event.output.stdout, reason: 'Unresolved findings after round three: ' + context.findings })),
          },
          {
            guard: ({ event }) => script(event.output, 'failed'),
            target: 'refused',
            actions: assign(({ event }) => ({ reviewCheck: event.output.stdout, reason: event.output.stdout || 'Confirm the reviewed files are unchanged failed' })),
          },
          malformed,
        ],
      },
    },
  },
})
