// Linked from ./slc-compile.fsm.ts with no configured options.
// Exact BOSS_TASK entry, shared interrupt classification, script execution,
// nested playbook bridge and natural rejection on abort.
import { machine, type MachineInput } from './slc-compile.fsm.ts'
import {
  createXStatePlaybookRuntime,
  snapshotJsonValue,
  type XStatePlaybookRuntimeFactory,
  type XStatePlaybookRuntimeSpec,
} from '@sublang/playbook/xstate-runtime'

export type {
  PlayerResult, PlayerCallOptions, PlayerSessionStore, CaptainResult,
  CaptainCallOptions, JsonValue, NormalizedError, PlaybookCallRequest,
  PlaybookCallResult, PlaybookCallStart, PlaybookStateValue, PlaybookState,
  PlaybookPendingCall, PlaybookRunResult, PlaybookRuntime,
  PlaybookRuntimeFactory, PlaybookRuntimeSnapshot, PlaybookSession,
  PlaybookPorts, PlaybookTraceEvent, PlaybookTraceType,
  PlaybookControlReceipt, PlaybookControlView,
} from '@sublang/playbook/runtime'

export interface PlaybookRuntimeOptions {
  readonly [key: string]: never
}

export function validateOptions(value: unknown): PlaybookRuntimeOptions {
  const captured = snapshotJsonValue(value === undefined ? {} : value, 'slc-compile runtime options')
  if (captured === null || typeof captured !== 'object' || Array.isArray(captured) ||
      Object.keys(captured).length !== 0) {
    throw new TypeError('slc-compile requires an empty options object')
  }
  return captured as PlaybookRuntimeOptions
}

const VERBATIM_PAYLOAD_FIELDS: ReadonlySet<string> = new Set()
const UNFINISHED_FINAL_STATE_IDS: ReadonlySet<string> = new Set(['refused'])
const runtimeSpec: XStatePlaybookRuntimeSpec<PlaybookRuntimeOptions> = {
  label: 'SLC-COMPILE',
  compat: { artifactSchema: 4, runtimeAbi: 1 },
  snapshotOptions: validateOptions,
  machineInput: (): MachineInput => undefined,
  entryEvent: { type: 'BOSS_TASK', textField: 'bossIntent', contextField: 'bossIntent' },
  transitionEventFields: ['bossIntent', 'targetId'],
  roleStates: {},
  outcomeAuthority: { governedPlayerStates: {} },
  verbatimPayloadFields: VERBATIM_PAYLOAD_FIELDS,
  resumableStateIds: new Set<string>(),
  unfinishedFinalStateIds: UNFINISHED_FINAL_STATE_IDS,
}

export const _internal = { VERBATIM_PAYLOAD_FIELDS, UNFINISHED_FINAL_STATE_IDS }

const createPlaybookRuntime: XStatePlaybookRuntimeFactory<PlaybookRuntimeOptions, 4> =
  createXStatePlaybookRuntime<PlaybookRuntimeOptions>(machine, runtimeSpec)
export default createPlaybookRuntime
