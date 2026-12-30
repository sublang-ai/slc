import { assign, fromPromise, setup } from 'xstate'
import { basename, extname, resolve } from 'node:path'
import { validatePlaybookCallResult } from '@sublang/playbook/xstate-runtime'
import type { PlaybookCallResult } from '@sublang/playbook/runtime'

export const concurrentRoleSets = [] as const
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue }
export type MachineInput = void
export type ScriptInput = {
  stateId: string
  sourceItem: string
  command: string
  values: Readonly<Record<string, string | undefined>>
  result: { ok: string; failed: string }
  keepStdout: true
}
export type ScriptOutput =
  | { guard: 'ok'; exitStatus: number; stdout: string }
  | { guard: 'failed'; exitStatus: number; stdout: string }
export type PlaybookInput = { stateId: string; sourceItem?: string; playbookId: string; text: string }
export type PlaybookOutput = JsonValue | undefined
type Refusal = { status: 'refused'; phase: string; reason: string }
export type MachineOutput = Refusal | {
  status: 'compiled'; source: string; gears: string; fsm: string; linked: string
  entry?: string; manifest?: string
}
type Paths = {
  original: string; source: string; normalized: string; raw: string
  gears: string; fsm: string; linked: string; override: boolean
  options: readonly string[]
}
type Context = {
  bossIntent?: string
  directory?: string
  defaultRuntime?: string
  runtime?: string
  preflight?: string
  completion?: string
  paths?: Paths
  linked?: string
  refusal?: Refusal
  lastError?: { name: string; message: string; stack?: string }
}

function refuse(phase: string, reason: string): Refusal {
  return { status: 'refused', phase, reason }
}

// slc-compile-17 through -29. Only remove the outer quoted relay layer.
function parse(text: string, directory: string): Partial<Context> {
  const input = text.split(/\r\n?|\n/)
  const lines = input.every(line => !line.trim() || line.startsWith('>'))
    ? input.map(line => line.replace(/^> ?/, '')) : input
  const values = (label: string) => lines.filter(line => line.startsWith(label + ': '))
    .map(line => line.slice(label.length + 2))
  const source = values('Source')[0]
  const target = values('Target')[0]
  const runtime = values('Runtime')[0]
  const normalize = values('Normalize')[0] || 'no'
  const optimize = values('Optimize')[0] || 'yes'
  const options = values('Link option').filter(Boolean)
  const invalid = (reason: string) => ({ refusal: refuse('input', reason) })
  if (/[\r\n]/.test(directory)) return invalid('Session directory contains a line break')
  if (!source) return invalid('Source is required')
  if (!['yes', 'no'].includes(normalize)) return invalid('Normalize must be yes or no')
  if (!['yes', 'no'].includes(optimize)) return invalid('Optimize must be yes or no')
  if (options.some(option => option.indexOf('=') < 1)) return invalid('Link option must be name=value')
  const original = resolve(directory, source)
  const file = basename(source)
  const markdown = file.endsWith('.md')
  const suffix = markdown ? (file.endsWith('.text.md') ? '.text.md' : '.md') : extname(file)
  const base = file.slice(0, file.length - suffix.length)
  if (!base) return invalid('Empty source basename')
  const bundle = base + '.playbook'
  const output = basename(directory) === bundle ? directory : resolve(directory, bundle)
  const product = (ending: string) => resolve(output, base + ending)
  const normalized = !markdown || normalize === 'yes' ? product('.text.md') : ''
  return {
    runtime: runtime ? resolve(directory, runtime) : undefined,
    paths: {
      original, normalized, source: original, options, override: !!target,
      raw: optimize === 'yes' ? product('.gears.raw.md') : '',
      gears: product('.gears.md'), fsm: product('.fsm.ts'),
      linked: target ? resolve(directory, target) : product('.playbook.ts'),
    },
  }
}

function outputOf(event: unknown): unknown {
  return event && typeof event === 'object' && 'output' in event ? event.output : undefined
}
function errorOf(event: unknown): unknown {
  return event && typeof event === 'object' && 'error' in event ? event.error : undefined
}

// All accepted actor records are flat and contain only primitive values.
function exact(value: unknown, keys: string[]): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false
  const proto = Object.getPrototypeOf(value)
  return (proto === null || proto === Object.prototype) && Reflect.ownKeys(value).length === keys.length &&
    keys.every(key => {
      const d = Object.getOwnPropertyDescriptor(value, key)
      return d?.enumerable && 'value' in d
    })
}
function script(event: unknown): ScriptOutput | undefined {
  const o = outputOf(event)
  if (!exact(o, ['guard', 'exitStatus', 'stdout']) || typeof o.stdout !== 'string' ||
      typeof o.exitStatus !== 'number' || !Number.isInteger(o.exitStatus)) return
  const { guard, exitStatus, stdout } = o
  if (guard === 'ok' && exitStatus === 0) return { guard, exitStatus, stdout }
  if (guard === 'failed' && exitStatus > 0) return { guard, exitStatus, stdout }
  return
}
function refused(o: unknown): o is Refusal {
  return exact(o, ['status', 'phase', 'reason']) && o.status === 'refused' &&
    typeof o.phase === 'string' && !!o.phase.trim() && typeof o.reason === 'string' && !!o.reason.trim()
}
function compiled(event: unknown, target: string | undefined) {
  const o = outputOf(event)
  return exact(o, ['status', 'target']) && o.status === 'compiled' &&
    typeof target === 'string' && !!target && o.target === target
}
function returned(event: unknown): string {
  const o = outputOf(event)
  if (exact(o, ['status', 'target']) && typeof o.target === 'string') return o.target
  throw new Error('Missing accepted child target')
}
export function authoredChildResult(error: unknown, expectedPlaybookId: string): PlaybookCallResult | undefined {
  if (!(error instanceof Error)) return undefined
  try {
    const result = validatePlaybookCallResult(
      (error as Error & { result?: unknown }).result, expectedPlaybookId,
    )
    return result.status !== 'ok' || result.terminal?.kind === 'failure' ? result : undefined
  } catch {
    return undefined
  }
}
function childFailure(event: unknown, id: string) {
  const result = authoredChildResult(errorOf(event), id)
  if (result?.status !== 'ok') return undefined
  return refused(result.output) ? result.output : refuse(id, 'Unexpected failure terminal result')
}
function terminal(context: Context): MachineOutput {
  if (context.refusal) return context.refusal
  const { source, gears, fsm } = context.paths!
  const lines = context.completion?.split(/\r?\n/) ?? []
  const entry = lines.find(line => line.endsWith('.mjs'))
  const manifest = lines.find(line => basename(line) === 'build-manifest.json')
  return {
    status: 'compiled', source, gears, fsm, linked: context.linked!,
    ...(entry ? { entry } : {}), ...(manifest ? { manifest } : {}),
  }
}
const jumps = ['ready', 'directory', 'defaultRuntime', 'preflight', 'complete'] as const
type Jump = typeof jumps[number]
export type MachineEvent =
  | { type: 'BOSS_TASK'; bossIntent: string }
  | { type: 'BOSS_INTERRUPT'; targetId: Jump; bossIntent?: string }

function reset(bossIntent?: string): Context {
  return { bossIntent, paths: undefined, runtime: undefined, directory: undefined,
    defaultRuntime: undefined, preflight: undefined, completion: undefined,
    linked: undefined, refusal: undefined, lastError: undefined }
}
function bossInterrupts(ids: readonly Jump[]) {
  return ids.map(id => ({
    target: '#' + id, reenter: true,
    guard: ({ context: c, event }: { context: Context; event: MachineEvent }) => {
      if (event.type !== 'BOSS_INTERRUPT' || event.targetId !== id ||
          (event.bossIntent !== undefined && typeof event.bossIntent !== 'string')) return false
      if (id === 'ready') return true
      if (id === 'directory') return typeof (event.bossIntent ?? c.bossIntent) === 'string'
      if (!c.paths || typeof c.directory !== 'string') return false
      if (id === 'defaultRuntime') return c.runtime === undefined
      if (typeof c.runtime !== 'string') return false
      if (id === 'preflight') return c.preflight === undefined
      return !c.paths.override && typeof c.preflight === 'string' && c.linked === c.paths.linked &&
        typeof c.linked === 'string' && typeof c.paths.source === 'string'
    },
    actions: 'restart' as const,
  }))
}
function state(stateId: string, description: string, terminal?: 'success' | 'failure') {
  return { id: stateId, description, meta: { playbook: {
    stateId, description, ...(terminal ? { terminal } : {}),
  } } }
}
const entry = {
  BOSS_TASK: {
    guard: ({ event }: { event: MachineEvent }) => typeof event.bossIntent === 'string',
    target: 'directory', actions: 'start' as const,
  },
}
const failure = { target: 'failed', actions: 'rememberError' } as const
export const machine = setup({
  types: {} as { context: Context; events: MachineEvent; input: MachineInput; output: MachineOutput },
  actors: {
    script: fromPromise<ScriptOutput, ScriptInput>(async () => {
      throw new Error('script actor must be provided by the runner')
    }),
    playbook: fromPromise<PlaybookOutput, PlaybookInput>(async () => {
      throw new Error('playbook actor must be provided by the runner')
    }),
  },
  actions: {
    start: assign(({ event }) => reset(event.bossIntent)),
    restart: assign(({ context, event }) => {
      if (event.type !== 'BOSS_INTERRUPT') return {}
      if (event.targetId === 'ready') return reset()
      if (event.targetId === 'directory') return reset(event.bossIntent ?? context.bossIntent)
      return { lastError: undefined }
    }),
    rememberError: assign(({ event }) => {
      const error = errorOf(event)
      return { lastError: error instanceof Error
        ? { name: error.name, message: error.message, ...(error.stack ? { stack: error.stack } : {}) }
        : { name: 'Error', message: typeof error === 'string' ? error : 'Invalid actor result or invocation error' } }
    }),
  },
}).createMachine({
  id: 'slc-compile',
  initial: 'ready',
  context: {},
  output: ({ context }) => terminal(context),
  on: { BOSS_INTERRUPT: bossInterrupts(jumps) },
  states: {
    // No Captain or player invocation can suspend in this workflow.
    awaitBossReply: {
      ...state('awaitBossReply', "Waiting for Boss to answer the acting agent's question."),
      tags: 'playbook.parked', on: entry,
    },
    ready: { ...state('ready', 'Waiting for a compilation request.'), tags: 'playbook.parked', on: entry },
    failed: { ...state('failed', 'Compilation stopped after an invocation error.'), tags: 'playbook.parked', on: entry },
    done: { ...state('done', 'The playbook was compiled.', 'success'), type: 'final' },
    refused: { ...state('refused', 'Compilation was refused.', 'failure'), type: 'final' },
    directory: {
      ...state('directory', 'Read the session directory.'),
      tags: 'playbook.busy',
      invoke: {
        src: 'script',
        input: (): ScriptInput => ({
          stateId: 'directory', sourceItem: 'slc-compile-7',
          command: "node -e 'process.stdout.write(process.cwd())'",
          values: {},
          keepStdout: true,
          result: {
            ok: "The command exited with status zero. Output shall include `directory: <standard output>`.",
            failed: "The command exited with a nonzero status. Output shall include `directory: <standard output>`.",
          },
        }),
        onDone: [
          {
            guard: ({ context, event }) => {
              const result = script(event)
              if (result?.guard !== 'ok' || typeof context.bossIntent !== 'string') return false
              const p = parse(context.bossIntent, result.stdout)
              return p.refusal !== undefined
            },
            target: 'refused',
            actions: assign(({ context, event }) => {
              const stdout = script(event)!.stdout
              return { directory: stdout, ...parse(context.bossIntent!, stdout) }
            }),
          },
          {
            guard: ({ context, event }) => {
              const result = script(event)
              if (result?.guard !== 'ok' || typeof context.bossIntent !== 'string') return false
              const p = parse(context.bossIntent, result.stdout)
              return !p.refusal && p.runtime === undefined
            },
            target: 'defaultRuntime',
            actions: assign(({ context, event }) => {
              const stdout = script(event)!.stdout
              return { directory: stdout, ...parse(context.bossIntent!, stdout) }
            }),
          },
          {
            guard: ({ context, event }) => {
              const result = script(event)
              if (result?.guard !== 'ok' || typeof context.bossIntent !== 'string') return false
              const p = parse(context.bossIntent, result.stdout)
              return !p.refusal && typeof p.runtime === 'string'
            },
            target: 'preflight',
            actions: assign(({ context, event }) => {
              const stdout = script(event)!.stdout
              return { directory: stdout, ...parse(context.bossIntent!, stdout) }
            }),
          },
          {
            guard: ({ event }) => script(event)?.guard === 'failed',
            target: 'refused',
            actions: assign(({ event }) => {
              const { stdout, exitStatus } = script(event)!
              return { directory: stdout, refusal: refuse('directory', 'Exit status ' + exitStatus + ': ' + stdout) }
            }),
          },
          failure,
        ],
        onError: failure,
      },
    },
    defaultRuntime: {
      ...state('defaultRuntime', 'Locate the installed runtime.'),
      tags: 'playbook.busy',
      invoke: {
        src: 'script',
        input: (): ScriptInput => ({
          stateId: 'defaultRuntime', sourceItem: 'slc-compile-8',
          command: "slc check definition runtime",
          values: {},
          keepStdout: true,
          result: {
            ok: "The command exited with status zero. Output shall include `defaultRuntime: <standard output>`.",
            failed: "The command exited with a nonzero status. Output shall include `defaultRuntime: <standard output>`.",
          },
        }),
        onDone: [
          {
            guard: ({ event }) => script(event)?.guard === 'ok' && /[\r\n]/.test(script(event)!.stdout),
            target: 'refused',
            actions: assign(({ event }) => ({
              defaultRuntime: script(event)!.stdout,
              refusal: refuse('defaultRuntime', 'Runtime path contains a line break'),
            })),
          },
          {
            guard: ({ event }) => script(event)?.guard === 'ok',
            target: 'preflight',
            actions: assign(({ context, event }) => {
              const stdout = script(event)!.stdout
              return { defaultRuntime: stdout, runtime: resolve(context.directory!, stdout) }
            }),
          },
          {
            guard: ({ event }) => script(event)?.guard === 'failed',
            target: 'refused',
            actions: assign(({ event }) => {
              const { stdout, exitStatus } = script(event)!
              return { defaultRuntime: stdout, refusal: refuse('defaultRuntime', 'Exit status ' + exitStatus + ': ' + stdout) }
            }),
          },
          failure,
        ],
        onError: failure,
      },
    },
    preflight: {
      ...state('preflight', 'Check the selected destinations.'),
      tags: 'playbook.busy',
      invoke: {
        src: 'script',
        input: ({ context: c }): ScriptInput => ({
          stateId: 'preflight', sourceItem: 'slc-compile-9',
          command: "original='<original>'\nruntime='<runtime>'\nnormalized='<normalized>'\nraw='<raw>'\ngears='<gears>'\nfsm='<fsm>'\nlinked='<linked>'\nslc check input ${normalized:+--target \"$normalized\"} ${raw:+--target \"$raw\"} --target \"$gears\" --target \"$fsm\" --target \"$linked\" \"$original\" \"$runtime\"",
          values: {
            original: c.paths?.original, runtime: c.runtime, normalized: c.paths?.normalized,
            raw: c.paths?.raw, gears: c.paths?.gears, fsm: c.paths?.fsm, linked: c.paths?.linked,
          },
          keepStdout: true,
          result: {
            ok: "The command exited with status zero. Output shall include `preflight: <standard output>`.",
            failed: "The command exited with a nonzero status. Output shall include `preflight: <standard output>`.",
          },
        }),
        onDone: [
          {
            guard: ({ context: c, event }) => script(event)?.guard === 'ok' && !!c.paths?.normalized,
            target: 'normalize',
            actions: assign(({ event }) => {
              const stdout = script(event)!.stdout
              return { preflight: stdout }
            }),
          },
          {
            guard: ({ context: c, event }) => script(event)?.guard === 'ok' && c.paths?.normalized === '',
            target: 'textToGears',
            actions: assign(({ event }) => {
              const stdout = script(event)!.stdout
              return { preflight: stdout }
            }),
          },
          {
            guard: ({ event }) => script(event)?.guard === 'failed',
            target: 'refused',
            actions: assign(({ event }) => {
              const { stdout, exitStatus } = script(event)!
              return { preflight: stdout, refusal: refuse('preflight', 'Exit status ' + exitStatus + ': ' + stdout) }
            }),
          },
          failure,
        ],
        onError: failure,
      },
    },
    normalize: {
      ...state('normalize', 'Normalize the original source.'),
      tags: 'playbook.suspended',
      invoke: {
        src: 'playbook',
        input: ({ context: c }): PlaybookInput => ({
          stateId: 'normalize', sourceItem: 'slc-compile-10',
          playbookId: 'slc-normalize',
          text: [
            'Source: ' + c.paths?.original,
            'Target: ' + (c.paths?.normalized),
          ].join('\n'),
        }),
        onDone: [
          {
            guard: ({ context: c, event }) => compiled(event, c.paths?.normalized),
            target: 'textToGears',
            actions: assign(({ context, event }) => ({
              paths: { ...context.paths!, source: returned(event) },
            })),
          },
          {
            target: 'refused',
            actions: assign(({ context: c, event }) => {
              const value = outputOf(event)
              return { refusal: refused(value) ? value : refuse('slc-normalize',
                'Expected a compiled result for ' + (c.paths?.normalized) + ', received ' + JSON.stringify(value)) }
            }),
          },
        ],
        onError: [
          {
            guard: ({ event }) => childFailure(event, 'slc-normalize') !== undefined,
            target: 'refused',
            actions: assign(({ event }) => ({ refusal: childFailure(event, 'slc-normalize') })),
          },
          failure,
        ],
      },
    },
    textToGears: {
      ...state('textToGears', 'Transform the effective source into GEARS.'),
      tags: 'playbook.suspended',
      invoke: {
        src: 'playbook',
        input: ({ context: c }): PlaybookInput => ({
          stateId: 'textToGears', sourceItem: 'slc-compile-11',
          playbookId: 'slc-text2gears',
          text: [
            'Source: ' + c.paths?.source,
            'Target: ' + (c.paths?.raw || c.paths?.gears),
          ].join('\n'),
        }),
        onDone: [
          {
            guard: ({ context: c, event }) => compiled(event, c.paths?.raw || c.paths?.gears) && !!c.paths?.raw,
            target: 'prefix',
            actions: assign(({ context, event }) => ({
              paths: { ...context.paths!, raw: returned(event) },
            })),
          },
          {
            guard: ({ context: c, event }) => compiled(event, c.paths?.raw || c.paths?.gears) && c.paths?.raw === '',
            target: 'gearsToFsm',
            actions: assign(({ context, event }) => ({
              paths: { ...context.paths!, gears: returned(event) },
            })),
          },
          {
            target: 'refused',
            actions: assign(({ event }) => {
              const value = outputOf(event)
              return { refusal: refused(value) ? value : refuse('slc-text2gears',
                'Expected a compiled result for ' + ('the requested GEARS target') + ', received ' + JSON.stringify(value)) }
            }),
          },
        ],
        onError: [
          {
            guard: ({ event }) => childFailure(event, 'slc-text2gears') !== undefined,
            target: 'refused',
            actions: assign(({ event }) => ({ refusal: childFailure(event, 'slc-text2gears') })),
          },
          failure,
        ],
      },
    },
    prefix: {
      ...state('prefix', 'Optimize the raw GEARS.'),
      tags: 'playbook.suspended',
      invoke: {
        src: 'playbook',
        input: ({ context: c }): PlaybookInput => ({
          stateId: 'prefix', sourceItem: 'slc-compile-12',
          playbookId: 'slc-prefix',
          text: [
            'Source: ' + c.paths?.raw,
            'Target: ' + (c.paths?.gears),
            'Upstream: ' + c.paths?.source,
          ].join('\n'),
        }),
        onDone: [
          {
            guard: ({ context: c, event }) => compiled(event, c.paths?.gears),
            target: 'gearsToFsm',
            actions: assign(({ context, event }) => ({
              paths: { ...context.paths!, gears: returned(event) },
            })),
          },
          {
            target: 'refused',
            actions: assign(({ context: c, event }) => {
              const value = outputOf(event)
              return { refusal: refused(value) ? value : refuse('slc-prefix',
                'Expected a compiled result for ' + (c.paths?.gears) + ', received ' + JSON.stringify(value)) }
            }),
          },
        ],
        onError: [
          {
            guard: ({ event }) => childFailure(event, 'slc-prefix') !== undefined,
            target: 'refused',
            actions: assign(({ event }) => ({ refusal: childFailure(event, 'slc-prefix') })),
          },
          failure,
        ],
      },
    },
    gearsToFsm: {
      ...state('gearsToFsm', 'Compile the final GEARS into a machine.'),
      tags: 'playbook.suspended',
      invoke: {
        src: 'playbook',
        input: ({ context: c }): PlaybookInput => ({
          stateId: 'gearsToFsm', sourceItem: 'slc-compile-13',
          playbookId: 'slc-gears2fsm',
          text: [
            'Source: ' + c.paths?.gears,
            'Target: ' + (c.paths?.fsm),
            'Runtime: ' + c.runtime,
          ].join('\n'),
        }),
        onDone: [
          {
            guard: ({ context: c, event }) => compiled(event, c.paths?.fsm),
            target: 'link',
            actions: assign(({ context, event }) => ({
              paths: { ...context.paths!, fsm: returned(event) },
            })),
          },
          {
            target: 'refused',
            actions: assign(({ context: c, event }) => {
              const value = outputOf(event)
              return { refusal: refused(value) ? value : refuse('slc-gears2fsm',
                'Expected a compiled result for ' + (c.paths?.fsm) + ', received ' + JSON.stringify(value)) }
            }),
          },
        ],
        onError: [
          {
            guard: ({ event }) => childFailure(event, 'slc-gears2fsm') !== undefined,
            target: 'refused',
            actions: assign(({ event }) => ({ refusal: childFailure(event, 'slc-gears2fsm') })),
          },
          failure,
        ],
      },
    },
    link: {
      ...state('link', 'Link the machine.'),
      tags: 'playbook.suspended',
      invoke: {
        src: 'playbook',
        input: ({ context: c }): PlaybookInput => ({
          stateId: 'link', sourceItem: 'slc-compile-14',
          playbookId: 'slc-link',
          text: [
            'Source: ' + c.paths?.fsm,
            'Target: ' + (c.paths?.linked),
            'Runtime: ' + c.runtime,
            ...(c.paths?.override ? [] : ['Original: ' + c.paths?.original]),
            ...(c.paths?.options ?? []).map(value => 'Link option: ' + value),
          ].join('\n'),
        }),
        onDone: [
          {
            guard: ({ context: c, event }) => compiled(event, c.paths?.linked) && c.paths?.override === true,
            target: 'done',
            actions: assign(({ event }) => ({
              linked: returned(event),
            })),
          },
          {
            guard: ({ context: c, event }) => compiled(event, c.paths?.linked) && c.paths?.override === false,
            target: 'complete',
            actions: assign(({ event }) => ({
              linked: returned(event),
            })),
          },
          {
            target: 'refused',
            actions: assign(({ context: c, event }) => {
              const value = outputOf(event)
              return { refusal: refused(value) ? value : refuse('slc-link',
                'Expected a compiled result for ' + (c.paths?.linked) + ', received ' + JSON.stringify(value)) }
            }),
          },
        ],
        onError: [
          {
            guard: ({ event }) => childFailure(event, 'slc-link') !== undefined,
            target: 'refused',
            actions: assign(({ event }) => ({ refusal: childFailure(event, 'slc-link') })),
          },
          failure,
        ],
      },
    },
    complete: {
      ...state('complete', 'Complete the playbook bundle.'),
      tags: 'playbook.busy',
      invoke: {
        src: 'script',
        input: ({ context: c }): ScriptInput => ({
          stateId: 'complete', sourceItem: 'slc-compile-15',
          command: "source='<source>'\nruntime='<runtime>'\nrawInput='<raw-input>'\nexec 3>&1\nreason=$(slc playbook \"$source\" --complete --link \"$runtime\" ${rawInput:+--original \"$rawInput\"} 2>&1 >&3) || {\n  code=$?\n  printf %s \"$reason\" | node -e 'process.stdout.write(require(\"node:fs\").readFileSync(0,\"utf8\").slice(0,4096))'\n  exit \"$code\"\n}",
          values: {
            source: c.paths?.source, runtime: c.runtime,
            'raw-input': c.paths?.normalized ? c.paths.original : '',
          },
          keepStdout: true,
          result: {
            ok: "The command exited with status zero. Output shall include `completion: <standard output>`.",
            failed: "The command exited with a nonzero status. Output shall include `completion: <standard output>`.",
          },
        }),
        onDone: [
          {
            guard: ({ event }) => script(event)?.guard === 'ok',
            target: 'done',
            actions: assign(({ event }) => {
              const stdout = script(event)!.stdout
              return { completion: stdout }
            }),
          },
          {
            guard: ({ event }) => script(event)?.guard === 'failed',
            target: 'refused',
            actions: assign(({ event }) => {
              const { stdout, exitStatus } = script(event)!
              return { completion: stdout, refusal: refuse('complete', 'Exit status ' + exitStatus + ': ' + stdout) }
            }),
          },
          failure,
        ],
        onError: failure,
      },
    },
  },
})
