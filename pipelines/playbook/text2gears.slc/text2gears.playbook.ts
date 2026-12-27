// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
// Linked from ./text2gears.fsm.ts with the shared XState factory.
// Exact BOSS_TASK entry, shared classifier, Captain composer and adjudicator.
// Host option definition maps directly to machine input. Abort by natural rejection.

import { text2gearsMachine, type MachineInput } from './text2gears.fsm.ts';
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
  readonly definition: string;
}

export function validateOptions(value: unknown): PlaybookRuntimeOptions {
  const captured = snapshotJsonValue(
    value === undefined ? {} : value,
    'text2gears runtime options',
  );
  if (
    captured === null ||
    typeof captured !== 'object' ||
    Array.isArray(captured) ||
    Object.keys(captured).length !== 1 ||
    !Object.hasOwn(captured, 'definition') ||
    !('definition' in captured) ||
    typeof captured.definition !== 'string'
  ) {
    throw new TypeError(
      'text2gears requires exactly one string option named definition',
    );
  }
  return Object.freeze({ definition: captured.definition });
}

const RESUMABLE_STATE_IDS: ReadonlySet<string> = new Set(['transform']);
const UNFINISHED_FINAL_STATE_IDS: ReadonlySet<string> = new Set(['rejected']);
const VERBATIM_PAYLOAD_FIELDS: ReadonlySet<string> = new Set<string>();

const spec = {
  label: 'text2gears',
  compat: { artifactSchema: 4, runtimeAbi: 1 },
  snapshotOptions: validateOptions,
  machineInput: ({ definition }): MachineInput => ({ definition }),
  entryEvent: {
    type: 'BOSS_TASK',
    textField: 'bossIntent',
    contextField: 'bossIntent',
  },
  transitionEventFields: ['bossIntent', 'targetId', 'answer', 'questionId'],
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
> = createXStatePlaybookRuntime<PlaybookRuntimeOptions>(
  text2gearsMachine,
  spec,
);

export default createPlaybookRuntime;
