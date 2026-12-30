import { setup, assign, fromPromise } from 'xstate'
import { resolve, isAbsolute } from 'node:path'

export const concurrentRoleSets = [] as const
export type MachineInput = { review?: boolean }
export type MachineOutput =
  | { status: 'compiled'; target: string }
  | { status: 'refused'; phase: 'slc-link'; reason: string }

const work = ['directory', 'definition', 'defaultRuntime', 'protect', 'validate', 'code',
  'checkProduct', 'compare', 'snapshot', 'review', 'confirm'] as const
type Work = typeof work[number]
const workers = ['code', 'review'] as const
type Worker = typeof workers[number]
const identities = {
  code: { stateId: 'code', sourceItem: 'slc-link-10', role: 'coder' },
  review: { stateId: 'review', sourceItem: 'slc-link-14', role: 'reviewer' },
} as const

export type PendingBossQuestion = {
  questionId: Worker
  resumeStateId: Worker
  sourceItem: string
  asker: { kind: 'role'; roleId: 'coder' | 'reviewer' }
  question: string
}
type Continuation = { pendingBossQuestion?: PendingBossQuestion; bossReply?: string }
type Paths = { source: string; target: string; runtime: string; original: string; linkOptions: string }
export type PlayerInput = Continuation & {
  stateId: Worker; sourceItem: string; role: 'coder' | 'reviewer'
  prompt: string; result: Record<string, string>
  definition: string; source: string; target: string; runtime: string; linkOptions: string; findings?: string
}
export type PlayerOutput =
  | { guard: 'written' }
  | { guard: 'clean' }
  | { guard: 'changes'; findings: string }
  | { guard: 'invalid' }
  | { guard: 'refused'; reason: string }
  | { guard: 'needsBossReply'; question: string }
export type ScriptInput = {
  stateId: string; sourceItem: string; command: string
  values: Readonly<Record<string, string | undefined>>
  result: { ok: string; failed: string }; keepStdout: true
}
export type ScriptOutput =
  | { guard: 'ok'; exitStatus: number; stdout: string }
  | { guard: 'failed'; exitStatus: number; stdout: string }

type Context = Continuation & Partial<Paths> & {
  review: boolean; bossIntent?: string; step?: Work
  directory?: string; definition?: string; defaultRuntime?: string
  fingerprint?: string; diagnostic?: string; report?: string; comparison?: string
  snapshot?: string; reviewCheck?: string
  round: number; findings?: string; productClean?: boolean
  verdict?: 'clean' | 'changes' | 'invalid' | 'refused'
  reason?: string; lastError?: { name: string; message: string; stack?: string }
}
type Interrupt = { type: 'BOSS_INTERRUPT'; targetId: Work | 'ready'; bossIntent?: string }
type Reply = { type: 'BOSS_REPLY'; answer: string; questionId?: string }
export type MachineEvent = Interrupt | Reply | { type: 'START'; bossIntent: string }

function parse(text: string, directory: string): Paths {
  let lines = text.split(/\r\n?|\n/)
  if (lines.every(line => !line.trim() || line.startsWith('>')))
    lines = lines.map(line => line.replace(/^> ?/, ''))
  const path = (label: string) => {
    const value = lines.find(line => line.startsWith(label))?.slice(label.length)
    return value ? resolve(directory, value) : ''
  }
  const original = path('Original: ')
  const options: string[] = []
  for (const line of lines) {
    if (line.startsWith('Link option: ') && line.length > 'Link option: '.length)
      options.push(line.slice('Link option: '.length))
  }
  return { source: path('Source: '), target: path('Target: '), runtime: path('Runtime: '),
    original, linkOptions: options.join('\n') }
}

function hasFindings(report: string) {
  try {
    const data = JSON.parse(report)
    const list = data?.findings
    return Array.isArray(list) && list.length > 0
  } catch { return false }
}
function nonblank(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}
function closed(value: unknown, ...fields: string[]): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || ![null, Object.prototype].includes(Object.getPrototypeOf(value))) return false
  return Reflect.ownKeys(value).length === fields.length && fields.every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    return descriptor?.enumerable && 'value' in descriptor
  })
}
function diagnostic(step: string, result: ScriptOutput) {
  return result.stdout.trim() ? result.stdout : step + ' exited with status ' + result.exitStatus
}

function script(value: unknown, guard: ScriptOutput['guard']): value is ScriptOutput {
  return closed(value, 'guard', 'exitStatus', 'stdout') && value.guard === guard &&
    typeof value.stdout === 'string' && typeof value.exitStatus === 'number' &&
    Number.isInteger(value.exitStatus) && (guard === 'ok' ? value.exitStatus === 0 : value.exitStatus > 0)
}
function player(value: unknown, guard: PlayerOutput['guard']): value is PlayerOutput {
  const field = guard === 'changes' ? 'findings' : guard === 'refused' ? 'reason' :
    guard === 'needsBossReply' ? 'question' : undefined
  return closed(value, 'guard', ...(field ? [field] : [])) && value.guard === guard &&
    (!field || nonblank(value[field]))
}

function state(stateId: string, description: string, role?: string, terminal?: 'success' | 'failure') {
  return { id: stateId, description, meta: { playbook: {
    stateId, description, ...(role ? { role } : {}), ...(terminal ? { terminal } : {}),
  } } }
}
function clearBossReplyContext() {
  return { pendingBossQuestion: undefined, bossReply: undefined }
}
function setPendingBossQuestion(id: Worker, question: string): Continuation {
  const { sourceItem, role } = identities[id]
  return { pendingBossQuestion: { questionId: id, resumeStateId: id, sourceItem,
    asker: { kind: 'role', roleId: role }, question }, bossReply: undefined }
}
function readyForPlayer(c: Context) {
  return typeof c.definition === 'string' && typeof c.source === 'string' && isAbsolute(c.source) &&
    typeof c.target === 'string' && isAbsolute(c.target) && typeof c.runtime === 'string' &&
    typeof c.linkOptions === 'string' && typeof c.diagnostic === 'string' &&
    typeof c.fingerprint === 'string' && Number.isInteger(c.round) && c.round >= 1 && c.round <= 3
}
function canEnter(c: Context, id: Work) {
  if (c.step !== id || typeof c.bossIntent !== 'string') return false
  if (id === 'directory') return true
  if (typeof c.directory !== 'string') return false
  if (id === 'definition') return true
  if (typeof c.definition !== 'string') return false
  if (id === 'defaultRuntime') return true
  if (!c.source || !c.target || typeof c.runtime !== 'string' || typeof c.original !== 'string' ||
      typeof c.defaultRuntime !== 'string') return false
  if (id === 'protect') return true
  if (typeof c.fingerprint !== 'string') return false
  if (id === 'validate') return true
  if (!readyForPlayer(c) || typeof c.findings !== 'string') return false
  if (id === 'code' || id === 'checkProduct') return true
  if (typeof c.report !== 'string' || typeof c.productClean !== 'boolean') return false
  if (id === 'compare') return true
  if (!c.productClean || !c.review || typeof c.comparison !== 'string') return false
  if (id === 'snapshot') return true
  return typeof c.snapshot === 'string' && (id === 'review' || c.verdict !== undefined)
}
function bossInterrupts(ids: readonly Interrupt['targetId'][]) {
  return ids.map(id => ({
    target: '#' + id, reenter: true,
    guard: ({ context, event }: { context: Context; event: Interrupt }) =>
      event.targetId === id && (event.bossIntent === undefined || typeof event.bossIntent === 'string') &&
      (id === 'ready' || canEnter(context, id)),
    actions: id === 'ready' ? 'reset' as const : 'restart' as const,
  }))
}
function resumableStates(ids: readonly Worker[]) {
  return ids.map(id => ({
    target: '#' + id,
    guard: ({ context, event }: { context: Context; event: Reply }) => {
      const q = context.pendingBossQuestion
      return nonblank(event.answer) && (event.questionId === undefined || event.questionId === id) &&
        q?.resumeStateId === id && q.questionId === id && q.sourceItem === identities[id].sourceItem &&
        q.asker?.kind === 'role' && q.asker.roleId === identities[id].role && nonblank(q.question) &&
        canEnter(context, id)
    },
    actions: 'answer' as const,
  }))
}
function reset(context: Context): Context {
  return { ...Object.fromEntries(Object.keys(context).map(key => [key, undefined])),
    review: context.review, round: 1 }
}
function errorInfo(error: unknown) {
  return error instanceof Error ? { name: error.name, message: error.message,
    ...(typeof error.stack === 'string' ? { stack: error.stack } : {}) } :
    { name: 'Error', message: String(error) }
}
const malformed = { target: 'failed', actions: 'malformed' } as const
const start = {
  guard: ({ event }: { event: Extract<MachineEvent, { type: 'START' }> }) => typeof event.bossIntent === 'string',
  target: 'directory', actions: 'begin',
} as const

export const slcLinkMachine = setup({
  types: {} as { context: Context; events: MachineEvent; input: MachineInput; output: MachineOutput },
  actors: {
    player: fromPromise<PlayerOutput, PlayerInput>(async () => { throw new Error('player actor must be provided by the runner') }),
    script: fromPromise<ScriptOutput, ScriptInput>(async () => { throw new Error('script actor must be provided by the runner') }),
  },
  actions: {
    'playbook.acceptedOutcome': (_args, _params: { source: string; target: string; acceptedOutcome: string }) => undefined,
    begin: assign(({ context, event }) => event.type === 'START' ?
      { ...reset(context), bossIntent: event.bossIntent, findings: '' } : {}),
    reset: assign(({ context }) => reset(context)),
    restart: assign(() => ({ ...clearBossReplyContext(), lastError: undefined })),
    answer: assign(({ event }) => event.type === 'BOSS_REPLY' ? { bossReply: event.answer } : {}),
    malformed: assign(() => ({ ...clearBossReplyContext(), lastError: errorInfo('Invalid actor result or Boss reply') })),
    retry: assign(({ context }) => ({
      round: context.round + 1, report: undefined, productClean: undefined,
      snapshot: undefined, verdict: undefined, reason: undefined,
    })),
  },
}).createMachine({
  id: 'slc-link',
  initial: 'ready',
  context: ({ input }) => ({ review: input?.review === true, round: 1 }),
  output: ({ context }): MachineOutput => context.reason !== undefined
    ? { status: 'refused', phase: 'slc-link', reason: context.reason }
    : { status: 'compiled', target: context.target! },
  on: { BOSS_INTERRUPT: bossInterrupts(['ready', ...work]) },
  states: {
    ready: {
      ...state('ready', 'Waiting for a link request.'),
      tags: 'playbook.parked', on: { START: start },
    },
    failed: {
      ...state('failed', 'Link execution failed and is awaiting recovery.'),
      tags: 'playbook.parked', on: { START: start },
    },
    awaitBossReply: {
      ...state('awaitBossReply', "Waiting for Boss to answer the acting agent's question."),
      tags: 'playbook.parked',
      on: { START: start, BOSS_REPLY: [...resumableStates(workers), malformed] },
    },
    compiled: {
      ...state('compiled', 'The linked target was accepted.', undefined, 'success'), type: 'final',
    },
    refused: {
      ...state('refused', 'Linking was refused.', undefined, 'failure'), type: 'final',
    },
    directory: {
      ...state('directory', 'Read the session directory.'),
      tags: 'playbook.busy',
      entry: assign({ step: 'directory' as const }),
      invoke: {
        src: 'script',
        input: (): ScriptInput => ({
          stateId: 'directory', sourceItem: 'slc-link-5', keepStdout: true,
          command: "node -e 'process.stdout.write(process.cwd())'",
          values: {},
          result: {
            ok: "The command exited with status zero. Output shall include `directory: <standard output>`.",
            failed: "The command exited with a nonzero status. Output shall include `directory: <standard output>`.",
          },
        }),
        onDone: [
          {
            guard: ({ context, event }) => {
              if (!script(event.output, 'ok') || typeof context.bossIntent !== 'string' || !isAbsolute(event.output.stdout)) return false
              const { source, target } = parse(context.bossIntent, event.output.stdout)
              return !source || !target
            },
            target: 'refused',
            actions: assign(({ context, event }) => ({
              directory: event.output.stdout,
              reason: !parse(context.bossIntent!, event.output.stdout).source ? 'Missing or empty Source path' : 'Missing or empty Target path',
            })),
          },
          {
            guard: ({ context, event }) => script(event.output, 'ok') && typeof context.bossIntent === "string" && isAbsolute(event.output.stdout),
            target: 'definition',
            actions: [assign(({ context, event }) => ({ directory: event.output.stdout, ...parse(context.bossIntent!, event.output.stdout) }))],
          },
          {
            guard: ({ event }) => script(event.output, 'failed'),
            target: 'refused',
            actions: [assign(({ event }) => ({ directory: event.output.stdout, reason: diagnostic('Read the session directory', event.output) }))],
          },
          malformed,
        ],
        onError: { target: 'failed', actions: assign(({ event }) => ({
          ...clearBossReplyContext(), lastError: errorInfo(event.error),
        })) },
      },
    },
    definition: {
      ...state('definition', 'Locate the link definition.'),
      tags: 'playbook.busy',
      entry: assign({ step: 'definition' as const }),
      invoke: {
        src: 'script',
        input: (): ScriptInput => ({
          stateId: 'definition', sourceItem: 'slc-link-6', keepStdout: true,
          command: "slc check definition link",
          values: {},
          result: {
            ok: "The command exited with status zero. Output shall include `definition: <standard output>`.",
            failed: "The command exited with a nonzero status. Output shall include `definition: <standard output>`.",
          },
        }),
        onDone: [
          {
            guard: ({ event }) => script(event.output, 'ok'),
            target: 'defaultRuntime',
            actions: [assign(({ event }) => ({ definition: event.output.stdout }))],
          },
          {
            guard: ({ event }) => script(event.output, 'failed'),
            target: 'refused',
            actions: [assign(({ event }) => ({ definition: event.output.stdout, reason: diagnostic('Locate the link definition', event.output) }))],
          },
          malformed,
        ],
        onError: { target: 'failed', actions: assign(({ event }) => ({
          ...clearBossReplyContext(), lastError: errorInfo(event.error),
        })) },
      },
    },
    defaultRuntime: {
      ...state('defaultRuntime', 'Locate the installed runtime.'),
      tags: 'playbook.busy',
      entry: assign({ step: 'defaultRuntime' as const }),
      invoke: {
        src: 'script',
        input: (): ScriptInput => ({
          stateId: 'defaultRuntime', sourceItem: 'slc-link-7', keepStdout: true,
          command: "slc check definition runtime",
          values: {},
          result: {
            ok: "The command exited with status zero. Output shall include `defaultRuntime: <standard output>`.",
            failed: "The command exited with a nonzero status. Output shall include `defaultRuntime: <standard output>`.",
          },
        }),
        onDone: [
          {
            guard: ({ context, event }) => script(event.output, 'ok') && !!context.source && !!context.target,
            target: 'protect',
            actions: [assign(({ context, event }) => ({ defaultRuntime: event.output.stdout, runtime: context.runtime || event.output.stdout }))],
          },
          {
            guard: ({ event }) => script(event.output, 'failed'),
            target: 'refused',
            actions: [assign(({ event }) => ({ defaultRuntime: event.output.stdout, reason: diagnostic('Locate the default runtime', event.output) }))],
          },
          malformed,
        ],
        onError: { target: 'failed', actions: assign(({ event }) => ({
          ...clearBossReplyContext(), lastError: errorInfo(event.error),
        })) },
      },
    },
    protect: {
      ...state('protect', 'Protect the link inputs.'),
      tags: 'playbook.busy',
      entry: assign({ step: 'protect' as const }),
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'protect', sourceItem: 'slc-link-8', keepStdout: true,
          command: "source='<source>'\ntarget='<target>'\ndefinition='<definition>'\nruntime='<runtime>'\noriginal='<original>'\ngears=$(printf %s \"$source\" | sed -E 's/\\.fsm(\\.(raw|opt[0-9]*))?\\.ts$/.gears.md/')\n[ -f \"$gears\" ] && [ \"$gears\" != \"$source\" ] || gears=\nslc check input --target \"$target\" \"$source\" \"$definition\" \"$runtime\" ${original:+\"$original\"} ${gears:+\"$gears\"}",
          values: { source: context.source, target: context.target, definition: context.definition, runtime: context.runtime, original: context.original },
          result: {
            ok: "The command exited with status zero. Output shall include `fingerprint: <standard output>`.",
            failed: "The command exited with a nonzero status. Output shall include `fingerprint: <standard output>`.",
          },
        }),
        onDone: [
          {
            guard: ({ event }) => script(event.output, 'ok'),
            target: 'validate',
            actions: [assign(({ event }) => ({ fingerprint: event.output.stdout }))],
          },
          {
            guard: ({ event }) => script(event.output, 'failed'),
            target: 'refused',
            actions: [assign(({ event }) => ({ fingerprint: event.output.stdout, reason: diagnostic('Protect the inputs', event.output) }))],
          },
          malformed,
        ],
        onError: { target: 'failed', actions: assign(({ event }) => ({
          ...clearBossReplyContext(), lastError: errorInfo(event.error),
        })) },
      },
    },
    validate: {
      ...state('validate', 'Validate the source FSM.'),
      tags: 'playbook.busy',
      entry: assign({ step: 'validate' as const }),
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'validate', sourceItem: 'slc-link-9', keepStdout: true,
          command: "source='<source>'\nruntime='<runtime>'\nslc check fsm \"$source\" --runtime \"$runtime\"",
          values: { source: context.source, runtime: context.runtime },
          result: {
            ok: "The command exited with status zero. Output shall include `diagnostic: <standard output>`.",
            failed: "The command exited with a nonzero status. Output shall include `diagnostic: <standard output>`.",
          },
        }),
        onDone: [
          {
            guard: ({ context, event }) => script(event.output, 'ok') && typeof context.definition === 'string' && typeof context.runtime === 'string' && typeof context.findings === 'string',
            target: 'code',
            actions: [assign(({ event }) => ({ diagnostic: event.output.stdout }))],
          },
          {
            guard: ({ event }) => script(event.output, 'failed'),
            target: 'refused',
            actions: [assign(({ event }) => ({ diagnostic: event.output.stdout, reason: diagnostic('Check the input', event.output) }))],
          },
          malformed,
        ],
        onError: { target: 'failed', actions: assign(({ event }) => ({
          ...clearBossReplyContext(), lastError: errorInfo(event.error),
        })) },
      },
    },
    code: {
      ...state('code', 'Link or correct the target.', 'coder'),
      tags: 'playbook.busy',
      entry: assign({ step: 'code' as const }),
      invoke: {
        src: 'player',
        input: ({ context }): PlayerInput => ({
          ...identities.code,
          prompt: "Follow the definition and its adjacent references. Link the Source FSM against the runtime with the given options in order. Import the exact TypeScript object by its relative path. Write only the target. On correction fix just the findings. Ask Boss about unresolved intent. Report completion or explain why you cannot proceed.\nDefinition: <definition>\nSource: <source>\nTarget: <target>\nRuntime: <runtime>\nLink options: <link-options>\nFindings: <findings>",
          definition: context.definition!, source: context.source!, target: context.target!, runtime: context.runtime!, linkOptions: context.linkOptions!, findings: context.findings!,
          ...(context.pendingBossQuestion && context.bossReply !== undefined ?
            { pendingBossQuestion: context.pendingBossQuestion, bossReply: context.bossReply } : {}),
          result: {
            written: "Coder reports completion.",
            refused: "Coder explains why work cannot proceed. Output shall include `reason: <verbatim final text>`.",
            needsBossReply: "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.",
          },
        }),
        onDone: [
          {
            guard: ({ event }) => player(event.output, 'written'),
            target: 'checkProduct',
            actions: [{ type: 'playbook.acceptedOutcome', params: { source: 'code', target: 'checkProduct', acceptedOutcome: 'written' } },
              assign(({ event }) => event.output.guard === 'written' ? ({ ...clearBossReplyContext(), comparison: undefined, reviewCheck: undefined }) : {})],
          },
          {
            guard: ({ event }) => player(event.output, 'refused'),
            target: 'refused',
            actions: [{ type: 'playbook.acceptedOutcome', params: { source: 'code', target: 'refused', acceptedOutcome: 'refused' } },
              assign(({ event }) => event.output.guard === 'refused' ? ({ ...clearBossReplyContext(), reason: event.output.reason }) : {})],
          },
          {
            guard: ({ event }) => player(event.output, 'needsBossReply'),
            target: 'awaitBossReply',
            actions: [{ type: 'playbook.acceptedOutcome', params: { source: 'code', target: 'awaitBossReply', acceptedOutcome: 'needsBossReply' } },
              assign(({ event }) => event.output.guard === 'needsBossReply' ? ({ ...setPendingBossQuestion('code', event.output.question) }) : {})],
          },
          malformed,
        ],
        onError: { target: 'failed', actions: assign(({ event }) => ({
          ...clearBossReplyContext(), lastError: errorInfo(event.error),
        })) },
      },
    },
    checkProduct: {
      ...state('checkProduct', 'Check the linked product.'),
      tags: 'playbook.busy',
      entry: assign({ step: 'checkProduct' as const }),
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'checkProduct', sourceItem: 'slc-link-11', keepStdout: true,
          command: "source='<source>'\ntarget='<target>'\noriginal='<original>'\nslc check link \"$target\" \"$source\" ${original:+--original \"$original\"}",
          values: { source: context.source, target: context.target, original: context.original },
          result: {
            ok: "The command exited with status zero. Output shall include `report: <standard output>`.",
            failed: "The command exited with a nonzero status. Output shall include `report: <standard output>`.",
          },
        }),
        onDone: [
          {
            guard: ({ event }) => script(event.output, 'ok'),
            target: 'compare',
            actions: [assign(({ event }) => ({ report: event.output.stdout, productClean: true }))],
          },
          {
            guard: ({ event }) => script(event.output, 'failed'),
            target: 'compare',
            actions: [assign(({ event }) => ({ report: diagnostic('Check the product', event.output), productClean: false }))],
          },
          malformed,
        ],
        onError: { target: 'failed', actions: assign(({ event }) => ({
          ...clearBossReplyContext(), lastError: errorInfo(event.error),
        })) },
      },
    },
    compare: {
      ...state('compare', 'Confirm the inputs are unchanged.'),
      tags: 'playbook.busy',
      entry: assign({ step: 'compare' as const }),
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'compare', sourceItem: 'slc-link-12', keepStdout: true,
          command: "source='<source>'\ndefinition='<definition>'\nfingerprint='<fingerprint>'\nruntime='<runtime>'\noriginal='<original>'\ngears=$(printf %s \"$source\" | sed -E 's/\\.fsm(\\.(raw|opt[0-9]*))?\\.ts$/.gears.md/')\n[ -f \"$gears\" ] && [ \"$gears\" != \"$source\" ] || gears=\nslc check input --same \"$fingerprint\" \"$source\" \"$definition\" \"$runtime\" ${original:+\"$original\"} ${gears:+\"$gears\"}",
          values: { source: context.source, definition: context.definition, fingerprint: context.fingerprint, runtime: context.runtime, original: context.original },
          result: {
            ok: "The command exited with status zero. Output shall include `comparison: <standard output>`.",
            failed: "The command exited with a nonzero status. Output shall include `comparison: <standard output>`.",
          },
        }),
        onDone: [
          {
            guard: ({ context, event }) => script(event.output, 'ok') && readyForPlayer(context) && context.productClean === true && context.review === false,
            target: 'compiled',
            actions: [assign(({ event }) => ({ comparison: event.output.stdout }))],
          },
          {
            guard: ({ context, event }) => script(event.output, 'ok') && readyForPlayer(context) && context.productClean === true && context.review === true,
            target: 'snapshot',
            actions: [assign(({ event }) => ({ comparison: event.output.stdout }))],
          },
          {
            guard: ({ context, event }) => script(event.output, 'ok') && context.productClean === false && typeof context.report === 'string' && hasFindings(context.report) && context.round < 3 && readyForPlayer(context),
            target: 'code',
            actions: [assign(({ context, event }) => ({ comparison: event.output.stdout, findings: context.report })), 'retry'],
          },
          {
            guard: ({ context, event }) => script(event.output, 'ok') && context.productClean === false && typeof context.report === 'string' && (!hasFindings(context.report) || context.round === 3),
            target: 'refused',
            actions: [assign(({ context, event }) => ({ comparison: event.output.stdout, reason: context.report }))],
          },
          {
            guard: ({ event }) => script(event.output, 'failed'),
            target: 'refused',
            actions: [assign(({ event }) => ({ comparison: event.output.stdout, reason: diagnostic('Confirm the inputs', event.output) }))],
          },
          malformed,
        ],
        onError: { target: 'failed', actions: assign(({ event }) => ({
          ...clearBossReplyContext(), lastError: errorInfo(event.error),
        })) },
      },
    },
    snapshot: {
      ...state('snapshot', 'Snapshot the inputs and product.'),
      tags: 'playbook.busy',
      entry: assign({ step: 'snapshot' as const }),
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'snapshot', sourceItem: 'slc-link-13', keepStdout: true,
          command: "source='<source>'\ndefinition='<definition>'\ntarget='<target>'\nruntime='<runtime>'\noriginal='<original>'\ngears=$(printf %s \"$source\" | sed -E 's/\\.fsm(\\.(raw|opt[0-9]*))?\\.ts$/.gears.md/')\n[ -f \"$gears\" ] && [ \"$gears\" != \"$source\" ] || gears=\nslc check input \"$source\" \"$definition\" \"$runtime\" ${original:+\"$original\"} ${gears:+\"$gears\"} \"$target\"",
          values: { source: context.source, definition: context.definition, target: context.target, runtime: context.runtime, original: context.original },
          result: {
            ok: "The command exited with status zero. Output shall include `snapshot: <standard output>`.",
            failed: "The command exited with a nonzero status. Output shall include `snapshot: <standard output>`.",
          },
        }),
        onDone: [
          {
            guard: ({ context, event }) => script(event.output, 'ok') && readyForPlayer(context),
            target: 'review',
            actions: [assign(({ event }) => ({ snapshot: event.output.stdout }))],
          },
          {
            guard: ({ event }) => script(event.output, 'failed'),
            target: 'refused',
            actions: [assign(({ event }) => ({ snapshot: event.output.stdout, reason: diagnostic('Snapshot the files for review', event.output) }))],
          },
          malformed,
        ],
        onError: { target: 'failed', actions: assign(({ event }) => ({
          ...clearBossReplyContext(), lastError: errorInfo(event.error),
        })) },
      },
    },
    review: {
      ...state('review', 'Review the linked product.', 'reviewer'),
      tags: 'playbook.busy',
      entry: assign({ step: 'review' as const }),
      invoke: {
        src: 'player',
        input: ({ context }): PlayerInput => ({
          ...identities.review,
          prompt: "Review the target against the Source and definition without editing anything. Ask Boss if needed. Report a clean verdict, concrete findings or why review is impossible.\nDefinition: <definition>\nSource: <source>\nTarget: <target>\nRuntime: <runtime>\nLink options: <link-options>",
          definition: context.definition!, source: context.source!, target: context.target!, runtime: context.runtime!, linkOptions: context.linkOptions!,
          ...(context.pendingBossQuestion && context.bossReply !== undefined ?
            { pendingBossQuestion: context.pendingBossQuestion, bossReply: context.bossReply } : {}),
          result: {
            clean: "Reviewer reports a clean verdict.",
            changes: "Reviewer reports nonempty concrete findings. Output shall include `findings`.",
            refused: "Reviewer explains why review is impossible. Output shall include `reason: <verbatim final text>`.",
            invalid: "Reviewer gives an invalid verdict.",
            needsBossReply: "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.",
          },
        }),
        onDone: [
          {
            guard: ({ event }) => player(event.output, 'clean'),
            target: 'confirm',
            actions: [{ type: 'playbook.acceptedOutcome', params: { source: 'review', target: 'confirm', acceptedOutcome: 'clean' } },
              assign(({ event }) => event.output.guard === 'clean' ? ({ ...clearBossReplyContext(), verdict: 'clean' as const }) : {})],
          },
          {
            guard: ({ event }) => player(event.output, 'changes'),
            target: 'confirm',
            actions: [{ type: 'playbook.acceptedOutcome', params: { source: 'review', target: 'confirm', acceptedOutcome: 'changes' } },
              assign(({ event }) => event.output.guard === 'changes' ? ({ ...clearBossReplyContext(), verdict: 'changes' as const, findings: event.output.findings }) : {})],
          },
          {
            guard: ({ event }) => player(event.output, 'refused'),
            target: 'confirm',
            actions: [{ type: 'playbook.acceptedOutcome', params: { source: 'review', target: 'confirm', acceptedOutcome: 'refused' } },
              assign(({ event }) => event.output.guard === 'refused' ? ({ ...clearBossReplyContext(), verdict: 'refused' as const, reason: event.output.reason }) : {})],
          },
          {
            guard: ({ event }) => player(event.output, 'invalid'),
            target: 'confirm',
            actions: [{ type: 'playbook.acceptedOutcome', params: { source: 'review', target: 'confirm', acceptedOutcome: 'invalid' } },
              assign(({ event }) => event.output.guard === 'invalid' ? ({ ...clearBossReplyContext(), verdict: 'invalid' as const, reason: 'Invalid review verdict' }) : {})],
          },
          {
            guard: ({ event }) => player(event.output, 'needsBossReply'),
            target: 'awaitBossReply',
            actions: [{ type: 'playbook.acceptedOutcome', params: { source: 'review', target: 'awaitBossReply', acceptedOutcome: 'needsBossReply' } },
              assign(({ event }) => event.output.guard === 'needsBossReply' ? ({ ...setPendingBossQuestion('review', event.output.question) }) : {})],
          },
          malformed,
        ],
        onError: { target: 'failed', actions: assign(({ event }) => ({
          ...clearBossReplyContext(), lastError: errorInfo(event.error),
        })) },
      },
    },
    confirm: {
      ...state('confirm', 'Confirm review changed nothing.'),
      tags: 'playbook.busy',
      entry: assign({ step: 'confirm' as const }),
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'confirm', sourceItem: 'slc-link-15', keepStdout: true,
          command: "source='<source>'\ndefinition='<definition>'\ntarget='<target>'\nsnapshot='<snapshot>'\nruntime='<runtime>'\noriginal='<original>'\ngears=$(printf %s \"$source\" | sed -E 's/\\.fsm(\\.(raw|opt[0-9]*))?\\.ts$/.gears.md/')\n[ -f \"$gears\" ] && [ \"$gears\" != \"$source\" ] || gears=\nslc check input --same \"$snapshot\" \"$source\" \"$definition\" \"$runtime\" ${original:+\"$original\"} ${gears:+\"$gears\"} \"$target\"",
          values: { source: context.source, definition: context.definition, target: context.target, snapshot: context.snapshot, runtime: context.runtime, original: context.original },
          result: {
            ok: "The command exited with status zero. Output shall include `reviewCheck: <standard output>`.",
            failed: "The command exited with a nonzero status. Output shall include `reviewCheck: <standard output>`.",
          },
        }),
        onDone: [
          {
            guard: ({ context, event }) => script(event.output, 'ok') && readyForPlayer(context) && context.verdict === 'clean',
            target: 'compiled',
            actions: [assign(({ event }) => ({ reviewCheck: event.output.stdout }))],
          },
          {
            guard: ({ context, event }) => script(event.output, 'ok') && readyForPlayer(context) && context.verdict === 'changes' && nonblank(context.findings) && context.round < 3,
            target: 'code',
            actions: [assign(({ event }) => ({ reviewCheck: event.output.stdout })), 'retry'],
          },
          {
            guard: ({ context, event }) => script(event.output, 'ok') && context.verdict === 'changes' && nonblank(context.findings) && context.round === 3,
            target: 'refused',
            actions: [assign(({ context, event }) => ({ reviewCheck: event.output.stdout, reason: context.findings }))],
          },
          {
            guard: ({ context, event }) => script(event.output, 'ok') && (context.verdict === 'refused' || context.verdict === 'invalid') && nonblank(context.reason),
            target: 'refused',
            actions: [assign(({ event }) => ({ reviewCheck: event.output.stdout }))],
          },
          {
            guard: ({ event }) => script(event.output, 'failed'),
            target: 'refused',
            actions: [assign(({ event }) => ({ reviewCheck: event.output.stdout, reason: diagnostic('Confirm the reviewed files', event.output) }))],
          },
          malformed,
        ],
        onError: { target: 'failed', actions: assign(({ event }) => ({
          ...clearBossReplyContext(), lastError: errorInfo(event.error),
        })) },
      },
    },
  },
})
