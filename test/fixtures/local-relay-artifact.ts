// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

export type RelayCase = 'information' | 'defect' | 'mixed';

export const relayGears = (variant: RelayCase) => `# Review relays

Roles:

${
  variant === 'defect'
    ? ''
    : `### RELAY-1

Captain shall call playbook \`review\`:

> Review the receipt.
> > Receipt: <receipt>

`
}${
  variant === 'information'
    ? ''
    : `### RELAY-2

Captain shall call playbook \`review\`:

> Review the committed changes.
> > Commits: <commits>
> Check the result.
`
}`;

export const relayFsm = (variant: RelayCase, composerCallsPath?: string) => `
import { fromPromise, setup } from 'xstate';
${composerCallsPath === undefined || variant === 'defect' ? '' : "import { appendFileSync } from 'node:fs';"}

export const concurrentRoleSets = [] as const;

${
  variant === 'defect'
    ? ''
    : `function composeReceipt(receipt: string): string {
  ${composerCallsPath === undefined ? '' : `appendFileSync(${JSON.stringify(composerCallsPath)}, 'called\\n');`}
  if (typeof receipt !== 'string') throw new Error('receipt is required at runtime');
  return ${JSON.stringify('Review the receipt.\n> Receipt: ')} + receipt;
}`
}

export const relayMachine = setup({
  types: {
    context: {} as { receipt: string },
    events: {} as { type: 'CALL_DYNAMIC' | 'CALL_CLOSED' | 'BOSS_REPLY' },
    input: {} as Record<string, never>,
  },
  actors: { playbook: fromPromise(async () => undefined) },
}).createMachine({
  id: 'relays',
  initial: 'idle',
  context: { receipt: 'known only at runtime' },
  states: {
    idle: {
      tags: ['playbook.parked'],
      meta: { playbook: { stateId: 'idle' } },
      on: { ${variant === 'defect' ? '' : "CALL_DYNAMIC: 'dynamic',"}
            ${variant === 'information' ? '' : "CALL_CLOSED: 'closed',"} },
    },
${
  variant === 'defect'
    ? ''
    : `    dynamic: {
      id: 'dynamic',
      tags: ['playbook.suspended'],
      meta: { playbook: { stateId: 'dynamic', playbookId: 'review' } },
      invoke: {
        src: 'playbook',
        input: ({ context }) => ({
          stateId: 'dynamic', sourceItem: 'RELAY-1', playbookId: 'review',
          text: composeReceipt(context.receipt),
        }),
        onDone: 'done',
        onError: 'failed',
      },
    },`
}
${
  variant === 'information'
    ? ''
    : `    closed: {
      id: 'closed',
      tags: ['playbook.suspended'],
      meta: { playbook: { stateId: 'closed', playbookId: 'review' } },
      invoke: {
        src: 'playbook',
        input: () => {
          const commits = ['abc', 'def'];
          return {
            stateId: 'closed', sourceItem: 'RELAY-2', playbookId: 'review',
            text: ${JSON.stringify('Review the committed changes.\n> Commits: ')} + commits.join('; ') + ${JSON.stringify('\nCheck the result.')},
          };
        },
        onDone: 'done',
        onError: 'failed',
      },
    },`
}
    done: { type: 'final', meta: { playbook: { stateId: 'done', terminal: 'success' } } },
    failed: { tags: ['playbook.parked'], meta: { playbook: { stateId: 'failed' } } },
    awaitBossReply: { tags: ['playbook.parked'], meta: { playbook: { stateId: 'awaitBossReply' } }, on: { BOSS_REPLY: 'idle' } },
  },
});
`;
