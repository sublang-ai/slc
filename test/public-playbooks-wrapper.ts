// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { createRequire } from 'node:module';
import { join } from 'node:path';

// Resolve the caller's engine and XState in the same project as the workflows.
const consumer = process.env.SLC_TEST_CONSUMER;
const load = createRequire(
  consumer ? join(consumer, 'package.json') : import.meta.url,
);
const {
  createXStatePlaybookRuntime,
}: typeof import('@sublang/playbook/xstate-runtime') = load(
  '@sublang/playbook/xstate-runtime',
);
const { assign, fromPromise, setup }: typeof import('xstate') = load('xstate');

// A downstream Playbook caller. Its only knowledge of SLC is the command,
// labelled request and returned record. A refusal never enters the package step.
type Output = Record<string, string>;
const machine = setup({
  types: {
    context: {} as { result: Output },
    events: {} as { type: 'START'; request: string },
  },
  actors: {
    playbook: fromPromise<Output>(async () => {
      throw new Error('unbound playbook');
    }),
    script: fromPromise<{ exitStatus: number }>(async () => {
      throw new Error('unbound script');
    }),
  },
}).createMachine({
  id: 'wrapper',
  initial: 'ready',
  context: { result: {} },
  output: ({ context }) => context.result,
  states: {
    ready: {
      tags: ['playbook.parked'],
      meta: { playbook: { stateId: 'ready' } },
      on: { START: 'compile' },
    },
    compile: {
      id: 'compile',
      tags: ['playbook.suspended'],
      meta: { playbook: { stateId: 'compile', playbookId: 'slc-compile' } },
      invoke: {
        src: 'playbook',
        input: ({ event }) => ({
          stateId: 'compile',
          playbookId: 'slc-compile',
          text: event.request,
        }),
        onDone: [
          {
            guard: ({ event }) => event.output.status === 'compiled',
            actions: assign({ result: ({ event }) => event.output }),
            target: 'pack',
          },
          { target: 'refused' },
        ],
        onError: [
          {
            guard: ({ event }) => refusal(event.error) !== undefined,
            target: 'refused',
            actions: assign({ result: ({ event }) => refusal(event.error)! }),
          },
          { target: 'failed' },
        ],
      },
    },
    pack: {
      id: 'pack',
      tags: ['playbook.busy'],
      meta: { playbook: { stateId: 'pack' } },
      invoke: {
        src: 'script',
        input: ({ context }) => ({
          stateId: 'pack',
          sourceItem: 'WRAPPER-1',
          command: `files='<files>'
node -e 'const fs = require("node:fs"), path = require("node:path");
fs.mkdirSync("package",{recursive:true});
for(const file of JSON.parse(process.argv[1])) fs.copyFileSync(file,path.join("package",path.basename(file)))' "$files"`,
          values: {
            files: JSON.stringify(
              Object.entries(context.result)
                .filter(([key]) => key !== 'status')
                .map(([, value]) => value),
            ),
          },
          result: {
            ok: 'The command exited with status zero.',
            failed: 'The command exited with a nonzero status.',
          },
        }),
        onDone: [
          {
            guard: ({ event }) => event.output.exitStatus === 0,
            target: 'done',
          },
          { target: 'refused' },
        ],
        onError: 'refused',
      },
    },
    done: {
      type: 'final',
      meta: { playbook: { stateId: 'done', terminal: 'success' } },
    },
    refused: {
      type: 'final',
      meta: { playbook: { stateId: 'refused', terminal: 'failure' } },
    },
    failed: {
      tags: ['playbook.parked'],
      meta: { playbook: { stateId: 'failed' } },
    },
  },
});

function refusal(error: unknown) {
  const result = (error as { result?: { output?: Output } })?.result;
  return result?.output?.status === 'refused' ? result.output : undefined;
}

export const wrapper = createXStatePlaybookRuntime(machine, {
  label: 'wrapper',
  compat: { artifactSchema: 4, runtimeAbi: 1 },
  snapshotOptions: () => ({}),
  entryEvent: { type: 'START', textField: 'request' },
  roleStates: {},
  outcomeAuthority: { governedPlayerStates: {} },
});
