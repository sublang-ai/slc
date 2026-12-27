// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
// Linked from ./link.fsm.ts using the shared classifier, Captain composer,
// adjudicator and natural rejection. Required definition maps to machine input.
// Only rejected is unfinished. No control context is exposed.

import { machine, type MachineInput } from './link.fsm.ts';
import {
  createXStatePlaybookRuntime,
  defaultComposeCaptainPrompt,
  snapshotJsonValue,
  type XStatePlaybookRuntimeFactory,
  type XStatePlaybookRuntimeSpec,
} from '@sublang/playbook/xstate-runtime';

export type {
  PlayerResult,
  PlayerCallOptions,
  PlayerSessionStore,
  CaptainResult,
  CaptainCallOptions,
  JsonValue,
  NormalizedError,
  PlaybookCallRequest,
  PlaybookCallResult,
  PlaybookCallStart,
  PlaybookStateValue,
  PlaybookState,
  PlaybookPendingCall,
  PlaybookRunResult,
  PlaybookRuntime,
  PlaybookRuntimeFactory,
  PlaybookRuntimeSnapshot,
  PlaybookSession,
  PlaybookPorts,
  PlaybookTraceEvent,
  PlaybookTraceType,
  PlaybookControlReceipt,
  PlaybookControlView,
} from '@sublang/playbook/runtime';

export interface PlaybookRuntimeOptions {
  readonly definition: MachineInput['definition'];
}

export function validateOptions(value: unknown): PlaybookRuntimeOptions {
  const options = snapshotJsonValue(value === undefined ? {} : value);
  if (
    options === null ||
    typeof options !== 'object' ||
    Array.isArray(options) ||
    Object.keys(options).length !== 1 ||
    !Object.hasOwn(options, 'definition') ||
    !('definition' in options) ||
    typeof options.definition !== 'string'
  ) {
    throw new TypeError(
      'LINK requires exactly one string option named definition.',
    );
  }
  return Object.freeze({ definition: options.definition });
}

const RESUMABLE_STATE_IDS: ReadonlySet<string> = new Set(['linking']);
const UNFINISHED_FINAL_STATE_IDS: ReadonlySet<string> = new Set(['rejected']);
const VERBATIM_PAYLOAD_FIELDS: ReadonlySet<string> = new Set<string>();

const spec = {
  label: 'LINK',
  compat: { artifactSchema: 4, runtimeAbi: 1 },
  snapshotOptions: validateOptions,
  machineInput: ({ definition }: PlaybookRuntimeOptions): MachineInput => ({
    definition,
  }),
  bossEvents: [{ type: 'START' }],
  transitionEventFields: ['targetId', 'answer', 'questionId'],
  roleStates: {},
  outcomeAuthority: { governedPlayerStates: {} },
  resumableStateIds: RESUMABLE_STATE_IDS,
  unfinishedFinalStateIds: UNFINISHED_FINAL_STATE_IDS,
  verbatimPayloadFields: VERBATIM_PAYLOAD_FIELDS,
} satisfies XStatePlaybookRuntimeSpec<PlaybookRuntimeOptions>;

export const _internal = {
  composeCaptainPrompt: defaultComposeCaptainPrompt,
  RESUMABLE_STATE_IDS,
  UNFINISHED_FINAL_STATE_IDS,
  VERBATIM_PAYLOAD_FIELDS,
};

const createPlaybookRuntime: XStatePlaybookRuntimeFactory<
  PlaybookRuntimeOptions,
  4
> = createXStatePlaybookRuntime<PlaybookRuntimeOptions>(machine, spec);
export default createPlaybookRuntime;
