import { assign, fromPromise, setup } from 'xstate';

export const concurrentRoleSets = [] as const;
export type MachineInput = Record<string, never> | undefined;
export type MachineOutput = { findings: string } | Record<string, never>;
type Role = 'coder' | 'reviewer';
const players = ['implement', 'review', 'judge', 'respond', 'reconsider', 'commit'] as const;
type PlayerId = typeof players[number];
type Work = PlayerId | 'repository';
type Jump = Work | 'ready';
export type MachineEvent =
  | { type: 'START'; bossIntent: string }
  | { type: 'BOSS_INTERRUPT'; targetId: Jump }
  | { type: 'BOSS_REPLY'; answer: string; questionId?: string };

export type PendingBossQuestion = {
  questionId: PlayerId;
  resumeStateId: PlayerId;
  sourceItem: string;
  asker: { kind: 'role'; roleId: Role };
  question: string;
};
type Continuation = {
  pendingBossQuestion?: PendingBossQuestion;
  bossReply?: string;
};
type Context = Continuation & {
  bossIntent?: string;
  step?: Work;
  loop: number;
  judgments: number;
  findings?: string;
  judgment?: string;
  argument?: string;
  lastError?: { name: string; message: string; stack?: string };
};
export type ScriptInput = {
  stateId: string;
  sourceItem: string;
  command: string;
  values: Readonly<Record<string, string | undefined>>;
  result: Record<string, string>;
};
export type ScriptOutput =
  | { guard: 'ready'; exitStatus: number }
  | { guard: 'failed'; exitStatus: number };
export type PlayerInput = Continuation & {
  stateId: string;
  sourceItem: string;
  role: Role;
  prompt: string;
  result: Record<string, string>;
  bossIntent?: string;
  findings?: string;
  judgment?: string;
  argument?: string;
};
export type PlayerOutput =
  | { guard: 'done' }
  | { guard: 'clean' }
  | { guard: 'withFindings'; findings: string }
  | { guard: 'agreed'; judgment: string }
  | { guard: 'disputed'; judgment: string }
  | { guard: 'agreed' }
  | { guard: 'disputed'; argument: string }
  | { guard: 'needsBossReply'; question: string };


const calls = {
  repository: {
    stateId: "repository",
    sourceItem: "workflow-text-4",
    command: "[ -e .git ] || git init",
    values: {},
  },
  implement: {
    stateId: "implement",
    sourceItem: "workflow-text-5",
    role: "coder",
    prompt: "Modify the code in the current directory as the input task requires.\nCommit it to Git.\n\n> <boss-intent>",
  },
  review: {
    stateId: "review",
    sourceItem: "workflow-text-6",
    role: "reviewer",
    prompt: "Review the resulting commit.\nRaise reasonable findings for Coder to judge.",
  },
  judge: {
    stateId: "judge",
    sourceItem: "workflow-text-7",
    role: "coder",
    prompt: "Judge the following findings.\nYou may accept or reject them, but explain why.\n\n> <findings>",
  },
  respond: {
    stateId: "respond",
    sourceItem: "workflow-text-8",
    role: "reviewer",
    prompt: "Consider Coder's judgment on your findings.\nState whether you agree and argue any remaining disagreement.\n\n> <judgment>",
  },
  reconsider: {
    stateId: "reconsider",
    sourceItem: "workflow-text-9",
    role: "coder",
    prompt: "Reconsider the findings in light of Reviewer's argument.\nExplain why you accept or reject the findings.\n\n> <findings>\n\n> <argument>",
  },
  commit: {
    stateId: "commit",
    sourceItem: "workflow-text-10",
    role: "coder",
    prompt: "Change the code according to the conclusion on the following findings.\nCommit again, with an empty commit if the conclusion changes nothing.\n\n> <findings>\n\n> <judgment>",
  },
} as const;

const text = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

function output(event: unknown): Record<string, unknown> | undefined {
  if (!event || typeof event !== 'object' || !('output' in event)) return;
  const value = event.output;
  if (!value || typeof value !== 'object') return;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return;
  for (const key of Reflect.ownKeys(value)) {
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== 'string' || !d?.enumerable || !('value' in d)) return;
  }
  return value as Record<string, unknown>;
}

function accepts(event: unknown, guard: string, field?: string) {
  const value = output(event);
  if (!value || value.guard !== guard || !Object.hasOwn(value, 'guard')) return false;
  if (!field) return Object.keys(value).length === 1;
  return Object.keys(value).length === 2 && Object.hasOwn(value, field) && text(value[field]);
}

function scriptResult(event: unknown, guard: ScriptOutput['guard']) {
  const value = output(event);
  if (!value || value.guard !== guard || Object.keys(value).length !== 2 ||
      !Object.hasOwn(value, 'guard') || !Object.hasOwn(value, 'exitStatus')) return false;
  const status = value.exitStatus;
  return typeof status === 'number' && Number.isInteger(status) &&
    (guard === 'ready' ? status === 0 : status > 0);
}

function errorInfo(event: unknown) {
  const error = event && typeof event === 'object' && 'error' in event ? event.error : undefined;
  return error instanceof Error
    ? { name: String(error.name), message: String(error.message),
        ...(typeof error.stack === 'string' ? { stack: error.stack } : {}) }
    : { name: 'Error', message: typeof error === 'string' ? error : 'Invocation failed' };
}

function state(id: string, description: string, role?: Role, terminal?: 'success' | 'failure') {
  return { id, description, meta: { playbook: {
    stateId: id, description, ...(role ? { role } : {}), ...(terminal ? { terminal } : {}),
  } } };
}

function canRestart(c: Context, id: Work) {
  if (c.step !== id || !text(c.bossIntent) || (c.loop !== 1 && c.loop !== 2)) return false;
  switch (id) {
    case 'repository':
    case 'implement': return c.loop === 1;
    case 'review': return c.judgments === 0;
    case 'judge': return text(c.findings) && c.judgments === 0;
    case 'respond':
    case 'reconsider': return text(c.findings) && text(c.judgment) &&
      (c.judgments === 1 || c.judgments === 2) && (id === 'respond' || text(c.argument));
    case 'commit': return text(c.findings) && text(c.judgment) && [1, 2, 3].includes(c.judgments);
  }
}

function bossInterrupts(ids: readonly Jump[]) {
  return ids.map(id => ({
    target: '#' + id, reenter: true,
    guard: ({ context, event }: { context: Context; event: MachineEvent }) =>
      event.type === 'BOSS_INTERRUPT' && event.targetId === id &&
      (id === 'ready' || canRestart(context, id)),
    actions: id === 'ready' ? 'reset' as const : 'clearBossReplyContext' as const,
  }));
}

function resumableStates(ids: readonly PlayerId[]) {
  return ids.map(id => ({
    target: '#' + id,
    guard: ({ context, event }: { context: Context; event: MachineEvent }) => {
      const q = context.pendingBossQuestion;
      return event.type === 'BOSS_REPLY' && text(event.answer) &&
        (event.questionId === undefined || event.questionId === id) &&
        q?.questionId === id && q.resumeStateId === id && text(q.question) &&
        q.sourceItem === calls[id].sourceItem && q.asker?.kind === 'role' &&
        q.asker.roleId === calls[id].role && canRestart(context, id);
    },
    actions: 'answer' as const,
  }));
}

const cleared = { pendingBossQuestion: undefined, bossReply: undefined };
const newLoop = { judgments: 0, judgment: undefined, findings: undefined, argument: undefined };
const fresh = { ...cleared, ...newLoop, loop: 1, lastError: undefined, step: undefined, bossIntent: undefined };
const start = {
  guard: ({ event }: { event: MachineEvent }) => event.type === 'START' && text(event.bossIntent),
  actions: 'start', target: '#repository',
} as const;
const onError = { target: '#failed', actions: 'rememberError' } as const;
const invalid = { target: '#failed', actions: 'malformed' } as const;
type Marker = { source: string; target: string; acceptedOutcome: string };

function accepted(source: PlayerId, target: string, acceptedOutcome: string) {
  return { type: 'playbook.acceptedOutcome', params: { source, target, acceptedOutcome } } as const;
}

function question(id: PlayerId) {
  return {
    guard: ({ event }: { event: unknown }) => accepts(event, 'needsBossReply', 'question'),
    target: '#awaitBossReply',
    actions: [accepted(id, 'awaitBossReply', 'needsBossReply'),
      { type: 'setPendingBossQuestion', params: { id } }],
  } as const;
}

function continuation(c: Context, id: PlayerId): Continuation {
  return c.pendingBossQuestion?.resumeStateId === id && c.bossReply !== undefined
    ? { pendingBossQuestion: c.pendingBossQuestion, bossReply: c.bossReply } : {};
}

export const machine = setup({
  types: {} as { context: Context; events: MachineEvent; input: MachineInput; output: MachineOutput },
  actors: {
    script: fromPromise<ScriptOutput, ScriptInput>(async () => {
      throw new Error('script actor must be provided by the runner');
    }),
    player: fromPromise<PlayerOutput, PlayerInput>(async () => {
      throw new Error('player actor must be provided by the runner');
    }),
  },
  actions: {
    'playbook.acceptedOutcome': (_args, _params: Marker) => undefined,
    start: assign(({ event }) => event.type === 'START' ? { ...fresh, bossIntent: event.bossIntent } : {}),
    reset: assign(() => fresh),
    track: assign((_, params: { id: Work }) => ({ step: params.id, lastError: undefined })),
    clearBossReplyContext: assign(() => cleared),
    setPendingBossQuestion: assign(({ event }, { id }: { id: PlayerId }) => ({
      pendingBossQuestion: {
        questionId: id, resumeStateId: id, sourceItem: calls[id].sourceItem,
        asker: { kind: 'role' as const, roleId: calls[id].role },
        question: output(event)!.question as string,
      },
      bossReply: undefined,
    })),
    answer: assign(({ event }) => event.type === 'BOSS_REPLY' ? { bossReply: event.answer } : {}),
    rememberError: assign(({ event }) => ({ ...cleared, lastError: errorInfo(event) })),
    malformed: assign(() => ({ ...cleared, lastError: { name: 'Error', message: 'Invalid result or reply' } })),
    setupFailed: assign(({ event }) => ({
      lastError: { name: 'Error', message: 'Repository setup exited with status ' + output(event)!.exitStatus },
    })),
    findings: assign(({ event }) => ({ ...cleared, ...newLoop, findings: output(event)!.findings as string })),
    judgment: assign(({ context, event }) => ({
      ...cleared, judgments: context.judgments + 1, judgment: output(event)!.judgment as string,
      argument: undefined,
    })),
    argument: assign(({ event }) => ({ ...cleared, argument: output(event)!.argument as string })),
    secondReview: assign(() => ({ ...cleared, ...newLoop, loop: 2 })),
  },
}).createMachine({
  id: 'workflow',
  initial: 'ready',
  context: () => ({ ...fresh }),
  output: ({ context }): MachineOutput => context.findings === undefined ? {} : { findings: context.findings },
  on: { BOSS_INTERRUPT: bossInterrupts(['ready', 'repository', ...players]) },
  states: {
    ready: {
      ...state('ready', 'Waiting for an input task.'),
      tags: 'playbook.parked', on: { START: start },
    },
    repository: {
      ...state('repository', 'Ensure the current directory is a Git repository root.'),
      tags: 'playbook.busy',
      entry: { type: 'track', params: { id: 'repository' } },
      invoke: {
        src: 'script', input: (): ScriptInput => ({
          ...calls.repository,
          result: {
            ready: "The command exited with status zero.",
            failed: "The command exited with a nonzero status.",
          },
        }), onError,
        onDone: [
          { guard: ({ event }) => scriptResult(event, 'ready'), target: 'implement' },
          { guard: ({ event }) => scriptResult(event, 'failed'), target: 'failed', actions: 'setupFailed' },
          invalid,
        ],
      },
    },
    implement: {
      ...state('implement', 'Implement and commit the input task.', calls.implement.role),
      tags: 'playbook.busy',
      entry: { type: 'track', params: { id: 'implement' } },
      invoke: {
        src: 'player', onError,
        input: ({ context }): PlayerInput => ({
          ...calls.implement,
          ...continuation(context, 'implement'),
          result: {
            done: "The acting agent completed the behavior.",
            needsBossReply: "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.",
          },
          bossIntent: context.bossIntent!,
        }),
        onDone: [
          {
            guard: ({ event }) => accepts(event, 'done'),
            target: 'review',
            actions: [accepted('implement', 'review', 'done'), 'clearBossReplyContext'],
          },
          question('implement'),
          invalid,
        ],
      },
    },
    review: {
      ...state('review', 'Review the resulting commit.', calls.review.role),
      tags: 'playbook.busy',
      entry: { type: 'track', params: { id: 'review' } },
      invoke: {
        src: 'player', onError,
        input: ({ context }): PlayerInput => ({
          ...calls.review,
          ...continuation(context, 'review'),
          result: {
            clean: "Reviewer raised no findings.",
            withFindings: "Reviewer raised findings. Output shall include `findings: <verbatim final text>`.",
            needsBossReply: "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.",
          },
        }),
        onDone: [
          {
            guard: ({ event }) => accepts(event, 'clean'),
            target: 'done',
            actions: [accepted('review', 'done', 'clean'), 'clearBossReplyContext'],
          },
          {
            guard: ({ event }) => accepts(event, 'withFindings', 'findings'),
            target: 'judge',
            actions: [accepted('review', 'judge', 'withFindings'), 'findings'],
          },
          question('review'),
          invalid,
        ],
      },
    },
    judge: {
      ...state('judge', 'Judge the review findings.', calls.judge.role),
      tags: 'playbook.busy',
      entry: { type: 'track', params: { id: 'judge' } },
      invoke: {
        src: 'player', onError,
        input: ({ context }): PlayerInput => ({
          ...calls.judge,
          ...continuation(context, 'judge'),
          result: {
            agreed: "Coder's explained judgment agrees with Reviewer. Output shall include `judgment: <verbatim final text>`.",
            disputed: "Coder's explained judgment leaves disagreement with Reviewer. Output shall include `judgment: <verbatim final text>`.",
            needsBossReply: "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.",
          },
          findings: context.findings!,
        }),
        onDone: [
          {
            guard: ({ event }) => accepts(event, 'agreed', 'judgment'),
            target: 'commit',
            actions: [accepted('judge', 'commit', 'agreed'), 'judgment'],
          },
          {
            guard: ({ event }) => accepts(event, 'disputed', 'judgment'),
            target: 'respond',
            actions: [accepted('judge', 'respond', 'disputed'), 'judgment'],
          },
          question('judge'),
          invalid,
        ],
      },
    },
    respond: {
      ...state('respond', 'Consider the judgment and argue any disagreement.', calls.respond.role),
      tags: 'playbook.busy',
      entry: { type: 'track', params: { id: 'respond' } },
      invoke: {
        src: 'player', onError,
        input: ({ context }): PlayerInput => ({
          ...calls.respond,
          ...continuation(context, 'respond'),
          result: {
            agreed: "Reviewer agreed with Coder's judgment.",
            disputed: "Reviewer argued against Coder's judgment. Output shall include `argument: <verbatim final text>`.",
            needsBossReply: "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.",
          },
          judgment: context.judgment!,
        }),
        onDone: [
          {
            guard: ({ event }) => accepts(event, 'agreed'),
            target: 'commit',
            actions: [accepted('respond', 'commit', 'agreed'), 'clearBossReplyContext'],
          },
          {
            guard: ({ event }) => accepts(event, 'disputed', 'argument'),
            target: 'reconsider',
            actions: [accepted('respond', 'reconsider', 'disputed'), 'argument'],
          },
          question('respond'),
          invalid,
        ],
      },
    },
    reconsider: {
      ...state('reconsider', 'Reconsider the findings after the argument.', calls.reconsider.role),
      tags: 'playbook.busy',
      entry: { type: 'track', params: { id: 'reconsider' } },
      invoke: {
        src: 'player', onError,
        input: ({ context }): PlayerInput => ({
          ...calls.reconsider,
          ...continuation(context, 'reconsider'),
          result: {
            agreed: "Coder's explained judgment agrees with Reviewer. Output shall include `judgment: <verbatim final text>`.",
            disputed: "Coder's explained judgment leaves disagreement with Reviewer. Output shall include `judgment: <verbatim final text>`.",
            needsBossReply: "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.",
          },
          findings: context.findings!,
          argument: context.argument!,
        }),
        onDone: [
          {
            guard: ({ event }) => accepts(event, 'agreed', 'judgment'),
            target: 'commit',
            actions: [accepted('reconsider', 'commit', 'agreed'), 'judgment'],
          },
          {
            guard: ({ context, event }) => accepts(event, 'disputed', 'judgment') && context.judgments === 1,
            target: 'respond',
            actions: [accepted('reconsider', 'respond', 'disputed'), 'judgment'],
          },
          {
            guard: ({ context, event }) => accepts(event, 'disputed', 'judgment') && context.judgments === 2,
            target: 'commit',
            actions: [accepted('reconsider', 'commit', 'disputed'), 'judgment'],
          },
          question('reconsider'),
          invalid,
        ],
      },
    },
    commit: {
      ...state('commit', 'Commit the conclusion of the review.', calls.commit.role),
      tags: 'playbook.busy',
      entry: { type: 'track', params: { id: 'commit' } },
      invoke: {
        src: 'player', onError,
        input: ({ context }): PlayerInput => ({
          ...calls.commit,
          ...continuation(context, 'commit'),
          result: {
            done: "The acting agent completed the behavior.",
            needsBossReply: "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.",
          },
          findings: context.findings!,
          judgment: context.judgment!,
        }),
        onDone: [
          {
            guard: ({ context, event }) => accepts(event, 'done') && context.loop === 1,
            target: 'review',
            actions: [accepted('commit', 'review', 'done'), 'secondReview'],
          },
          {
            guard: ({ context, event }) => accepts(event, 'done') && context.loop === 2 && text(context.findings),
            target: 'reviewFailed',
            actions: [accepted('commit', 'reviewFailed', 'done'), 'clearBossReplyContext'],
          },
          question('commit'),
          invalid,
        ],
      },
    },
    awaitBossReply: {
      ...state('awaitBossReply', "Waiting for Boss to answer the acting agent's question."),
      tags: 'playbook.parked',
      on: { START: start, BOSS_REPLY: [...resumableStates(players), invalid] },
    },
    failed: {
      ...state('failed', 'Work stopped on an error and awaits recovery.'),
      tags: 'playbook.parked', on: { START: start },
    },
    done: {
      ...state('done', 'Review completed successfully without findings.', undefined, 'success'),
      type: 'final',
    },
    reviewFailed: {
      ...state('reviewFailed', 'The second review raised findings and its follow-up commit completed.', undefined, 'failure'),
      type: 'final',
    },
  },
});
