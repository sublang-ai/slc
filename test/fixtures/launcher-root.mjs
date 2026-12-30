// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { createRequire } from 'node:module';

// Use the same Playbook peer as the installed SLC.
const load = createRequire(process.env.TEST_SLC_CLI);
const { createXStatePlaybookRuntime } = load(
  '@sublang/playbook/xstate-runtime',
);
const { assign, fromPromise, setup } = load('xstate');

export function entry(id, start, states) {
  const machine = setup({
    actors: {
      playbook: fromPromise(() => {
        throw new Error('unbound playbook');
      }),
    },
  }).createMachine({
    id,
    initial: 'ready',
    context: {},
    output: ({ context }) => context.result,
    states: {
      ready: {
        tags: ['playbook.parked'],
        meta: { playbook: { stateId: 'ready' } },
        on: { START: start },
      },
      ...states,
      done: {
        type: 'final',
        meta: { playbook: { stateId: 'done', terminal: 'success' } },
      },
    },
  });
  const createRuntime = createXStatePlaybookRuntime(machine, {
    label: id,
    compat: { artifactSchema: 4, runtimeAbi: 1 },
    snapshotOptions: () => ({}),
    entryEvent: { type: 'START', textField: 'request' },
    roleStates: {},
    outcomeAuthority: { governedPlayerStates: {} },
  });
  return {
    id,
    command: id,
    intent: 'Compile and package a workflow.',
    artifactSchema: 4,
    runtimeProfile: { kind: 'shared-factory', compat: createRuntime.compat },
    concurrentRoleSets: [],
    requiredRoleIds: [],
    validateOptions: () => ({}),
    createRuntime,
  };
}

function call(stateId, playbookId, text, target) {
  return {
    id: stateId,
    tags: ['playbook.suspended'],
    meta: { playbook: { stateId, playbookId } },
    invoke: {
      src: 'playbook',
      input: ({ event }) => ({ stateId, playbookId, text: text(event) }),
      onDone: {
        target,
        actions: assign({ result: ({ event }) => event.output }),
      },
      onError: {
        target: 'refused',
        actions: assign({ result: ({ event }) => event.error.result?.output }),
      },
    },
  };
}

export default entry('wrapper', 'compile', {
  compile: call('compile', 'slc-compile', (event) => event.request, 'pack'),
  pack: call('pack', 'package-files', (event) => event.output.linked, 'done'),
  refused: {
    type: 'final',
    meta: { playbook: { stateId: 'refused', terminal: 'failure' } },
  },
});
