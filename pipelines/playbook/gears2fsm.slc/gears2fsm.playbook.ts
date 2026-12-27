// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
//
// Linked from ./gears2fsm.fsm.ts with definition mapped from the required
// string option. Deterministic BOSS_INTENT entry, shared classification,
// Captain composition and adjudication, natural rejection on abort.
// Unfinished final: rejected. No control context projection.

import {
  gears2fsmMachine,
  type MachineInput,
  type CaptainInput,
} from './gears2fsm.fsm.ts';
import {
  createXStatePlaybookRuntime,
  defaultComposeCaptainPrompt,
  snapshotJsonValue,
  type XStatePlaybookRuntimeFactory,
} from '@sublang/playbook/xstate-runtime';

export type {
  PlayerResult,
  PlayerCallOptions,
  PlayerSessionStore,
  CaptainResult,
  CaptainCallOptions,
  PlaybookPorts,
  PlaybookSession,
  PlaybookTraceEvent,
  PlaybookCallRequest,
  PlaybookCallResult,
  PlaybookCallStart,
  PlaybookStateValue,
  PlaybookState,
  PlaybookRunResult,
  PlaybookRuntime,
  PlaybookRuntimeFactory,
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
    typeof options.definition !== 'string' ||
    !options.definition.trim()
  ) {
    throw new TypeError('Expected only a nonblank definition string.');
  }
  return Object.freeze({ definition: options.definition });
}

const VERBATIM_PAYLOAD_FIELDS = new Set<string>();
const UNFINISHED_FINAL_STATE_IDS = new Set(['rejected']);

const createPlaybookRuntime: XStatePlaybookRuntimeFactory<
  PlaybookRuntimeOptions,
  4
> = createXStatePlaybookRuntime<PlaybookRuntimeOptions>(gears2fsmMachine, {
  label: 'gears2fsm',
  compat: { artifactSchema: 4, runtimeAbi: 1 },
  snapshotOptions: validateOptions,
  machineInput: ({ definition }): MachineInput => ({ definition }),
  entryEvent: {
    type: 'BOSS_INTENT',
    textField: 'bossIntent',
    contextField: 'bossIntent',
  },
  transitionEventFields: ['bossIntent', 'targetId', 'answer', 'questionId'],
  roleStates: {},
  outcomeAuthority: { governedPlayerStates: {} },
  verbatimPayloadFields: VERBATIM_PAYLOAD_FIELDS,
  resumableStateIds: new Set(['transform']),
  unfinishedFinalStateIds: UNFINISHED_FINAL_STATE_IDS,
});

export default createPlaybookRuntime;

export const _internal = {
  composeCaptainPrompt: (input: CaptainInput) =>
    defaultComposeCaptainPrompt(input),
  VERBATIM_PAYLOAD_FIELDS,
  UNFINISHED_FINAL_STATE_IDS,
};
