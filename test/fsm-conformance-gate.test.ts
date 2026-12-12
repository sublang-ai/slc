// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import type { ChildProcess } from 'node:child_process';
import { channel } from 'node:diagnostics_channel';
import { appendFileSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  createConfiguredExecutor,
  type AdapterFactory,
} from '../src/config.js';
import type { PhaseExecutor } from '../src/execution.js';
import { runSlc, type SlcDeps } from '../src/runner.js';
import { relayFsm, relayGears } from './fixtures/local-relay-artifact.js';

const repository = dirname(dirname(fileURLToPath(import.meta.url)));
const GEARS =
  '# Task\n\nRoles:\n\n- Agent\n\n### TASK-1\n\nCaptain shall prompt Agent:\n\n> Carry out <boss-intent>.\n';
// The measured failure interpolated context.bossIntent into the source prompt
// prematurely. This executable fixture preserves that same boundary defect.
const fsm = (interpolate: boolean, nested = false) => `
import { assign, fromPromise, setup } from 'xstate';

export const concurrentRoleSets = [] as const;
export const machine = setup({
  types: {
    context: {} as {
      bossIntent: string;
      pendingBossQuestion?: { questionId: string; resumeStateId: string; sourceItem: string; asker: { kind: 'role'; roleId: string } | { kind: 'captain' }; question: string };
      bossReply?: string;
      continuation?: { pendingBossQuestion?: unknown; bossReply?: string };
      failure?: string;
    },
    input: {} as { bossIntent?: string },
    events: {} as
      | { type: 'BOSS_REPLY'; answer: string }
      | { type: 'NO_ACTION' },
  },
  actors: {
    player: fromPromise(async () => { throw new Error('runner provides player'); }),
    captain: fromPromise(async () => { throw new Error('runner provides captain'); }),
  },
  actions: {
    rememberQuestion: assign({ pendingBossQuestion: ({ event }) => ({ questionId: 'work', resumeStateId: 'work', sourceItem: 'TASK-1', asker: { kind: 'role' as const, roleId: 'agent' }, question: String((event as { output?: { question?: unknown } }).output?.question ?? 'Which output is required?') }) }),
    rememberBossReply: assign({ bossReply: ({ event }) => (event.type === 'BOSS_REPLY' ? event.answer : undefined) }),
    rememberFailure: assign({ failure: ({ event }) => String((event as { error?: unknown }).error ?? 'player failed') }),
  },
  guards: {
    playerDone: ({ event }) => (event as { output?: { guard?: string } }).output?.guard === 'done',
    playerAskedBoss: ({ event }) => (event as { output?: { guard?: string; question?: string } }).output?.guard === 'needsBossReply' && typeof (event as { output?: { question?: unknown } }).output?.question === 'string' && (event as { output?: { question?: string } }).output!.question!.trim() !== '',
    bossReplyIsNonblank: ({ event }) => event.type === 'BOSS_REPLY' && event.answer.trim() !== '',
  },
}).createMachine({
  context: ({ input }) => ({ bossIntent: input.bossIntent ?? '' }),
  initial: 'work',
  states: {
    work: {
      id: 'work',
      tags: ['playbook.busy'],
      meta: { playbook: { stateId: 'work', role: 'agent' } },
      invoke: {
        src: 'player',
        input: ({ context }: { context: { bossIntent: string; pendingBossQuestion?: unknown; bossReply?: string; continuation?: { pendingBossQuestion?: unknown; bossReply?: string } } }) => ({
          stateId: 'work',
          sourceItem: 'TASK-1',
          role: 'agent',
          prompt: ${interpolate ? "'Carry out ' + context.bossIntent + '.'" : "'Carry out <boss-intent>.'"},
          bossIntent: context.bossIntent,
          ${nested ? '...context.continuation,' : 'pendingBossQuestion: context.pendingBossQuestion, bossReply: context.bossReply,'}
          result: { done: 'Done.', needsBossReply: 'Output shall include \`question:\`' },
        }),
        onDone: [
          { guard: 'playerDone', target: 'done' },
          { guard: 'playerAskedBoss', target: 'awaitBossReply', actions: 'rememberQuestion' },
        ],
        onError: { target: 'failed', actions: 'rememberFailure' },
      },
    },
    awaitBossReply: {
      id: 'awaitBossReply',
      tags: ['playbook.suspended'],
      meta: { playbook: { stateId: 'awaitBossReply' } },
      on: { BOSS_REPLY: { guard: 'bossReplyIsNonblank', target: 'work', actions: 'rememberBossReply' } },
    },
    failed: {
      id: 'failed',
      tags: ['playbook.parked'],
      type: 'final',
      meta: { playbook: { stateId: 'failed', terminal: 'failure' } },
    },
    done: {
      id: 'done',
      type: 'final',
      meta: { playbook: { stateId: 'done', terminal: 'success' } },
    },
  },
});
`;

const directCaptainFsm = (content: string) =>
  content
    .replace("src: 'player'", "src: 'captain'")
    .replace(
      "meta: { playbook: { stateId: 'work', role: 'agent' } }",
      "meta: { playbook: { stateId: 'work' } }",
    )
    .replace("          role: 'agent',\n", '')
    .replace(
      "asker: { kind: 'role' as const, roleId: 'agent' }",
      "asker: { kind: 'captain' as const }",
    );

const definition = (source: string, target: string, ext = '.ts') =>
  `## Formats\n\n| Role | Format | Extension |\n| --- | --- | --- |\n| source | ${source} | ${source === 'gears' ? '.md' : '.ts'} |\n| target | ${target} | ${ext} |\n`;
const envelope = (result: string) =>
  JSON.stringify({
    dispositions: [
      {
        finding: 1,
        decision: 'accept',
        reason: 'Preserved the literal prompt.',
      },
    ],
    result,
  });

describe('early GEARS-to-FSM gate and configured repair (DR-033)', () => {
  let root: string;
  let pipeline: string;
  let source: string;
  let target: string;
  const calls: string[] = [];

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'slc-fsm-gate-'));
    pipeline = join(root, 'pipeline');
    await mkdir(pipeline);
    await symlink(
      join(repository, 'node_modules'),
      join(root, 'node_modules'),
      'dir',
    );
    await writeFile(join(pipeline, 'gears2fsm.md'), definition('gears', 'fsm'));
    await writeFile(
      join(pipeline, 'fsm2output.md'),
      definition('fsm', 'output'),
    );
    source = join(root, 'task.gears.md');
    target = join(root, 'task.flow', 'task.fsm.ts');
    await writeFile(source, GEARS);
    calls.length = 0;
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const deps = (executor: PhaseExecutor): SlcDeps => ({
    cwd: root,
    resolver: () => [pipeline],
    executor,
  });
  const writing = (content: string): PhaseExecutor => ({
    async run(request) {
      if (request.kind !== 'compile') throw new Error('unexpected link');
      calls.push(request.definitionPath);
      await writeFile(request.target, content);
      return { status: 'ok' };
    },
  });

  const keyedContinuation = (content: string) =>
    content.replace(
      'pendingBossQuestion: context.pendingBossQuestion, bossReply: context.bossReply,',
      'pendingBossQuestion: (context as unknown as { pendingBossQuestions?: Record<string, unknown> }).pendingBossQuestions?.work, bossReply: (context as unknown as { bossReplies?: Record<string, string> }).bossReplies?.work,',
    );
  it('rejects keyed-only flat continuation before constructing a protected consumer', async () => {
    const supplied = keyedContinuation(fsm(false));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, supplied);
    const result = await runSlc(
      ['flow.fsm2output', target],
      deps(writing('downstream must not run')),
    );
    expect(result.ok).toBe(false);
    expect(calls).toEqual([]);
    expect(result.diagnostics.join('\n')).toContain(
      'invoke.input does not carry pendingBossQuestion/bossReply',
    );
    expect(await readFile(target, 'utf8')).toBe(supplied);
    expect(await readFile(source, 'utf8')).toBe(GEARS);
  });

  it.each([fsm(true), 'this is not an importable FSM'])(
    'rejects invalid FSM before downstream work',
    async (content) => {
      const result = await runSlc(['flow', source], deps(writing(content)));
      expect(result.ok).toBe(false);
      expect(calls).toHaveLength(1);
      expect(result.diagnostics.join('\n')).toContain(
        content === fsm(true)
          ? 'TASK-1: FSM prompt is not the GEARS prompt verbatim'
          : 'TS',
      );
      expect(await readFile(source, 'utf8')).toBe(GEARS);
    },
  );

  it.each([false, true])(
    'configured one-Coder repairs only when required (defect=%s)',
    async (defect) => {
      const factory: AdapterFactory = (agent) => ({
        agent,
        async isAvailable() {
          return true;
        },
        async *run(prompt) {
          calls.push(prompt);
          const first = calls.length === 1;
          await writeFile(target, fsm(first && defect));
          yield {
            type: 'done',
            agent,
            timestamp: 1,
            sessionId: 'coder-session',
            payload: {
              status: 'success',
              result: first ? 'Wrote FSM.' : envelope('Repaired FSM.'),
              usage: { inputTokens: 0, outputTokens: 0, toolUses: 0 },
              durationMs: 1,
            },
          } as never;
        },
      });
      const result = await runSlc(
        ['flow.gears2fsm', source],
        deps(
          createConfiguredExecutor(
            { agent: 'codex' },
            { cwd: root, adapterFactory: factory },
          ),
        ),
      );
      expect(result, JSON.stringify(result.diagnostics)).toMatchObject({
        ok: true,
      });
      expect(calls).toHaveLength(defect ? 2 : 1);
      if (defect)
        expect(calls[1]).toContain(
          'TASK-1: FSM prompt is not the GEARS prompt verbatim',
        );
      expect(await readFile(source, 'utf8')).toBe(GEARS);
    },
  );
  it('leaves a roleless direct-Captain FSM unclassified before a link target exists', async () => {
    const directSource = GEARS.replace('Roles:\n\n- Agent\n\n', '').replace(
      'Captain shall prompt Agent:',
      'Captain shall work directly:',
    );
    const directFsm = directCaptainFsm(fsm(false));
    await writeFile(source, directSource);
    const result = await runSlc(
      ['flow.gears2fsm', source],
      deps(writing(directFsm)),
    );
    expect(result, JSON.stringify(result.diagnostics)).toMatchObject({
      ok: true,
    });
  });

  it('repairs privately nested continuation wiring with the same Coder', async () => {
    const factory: AdapterFactory = (agent) => ({
      agent,
      async isAvailable() {
        return true;
      },
      async *run(prompt) {
        calls.push(prompt);
        await writeFile(target, fsm(false, calls.length === 1));
        yield {
          type: 'done',
          agent,
          timestamp: 1,
          sessionId: 'coder',
          payload: {
            status: 'success',
            result:
              calls.length === 1
                ? 'Wrote FSM.'
                : envelope('Repaired continuation input.'),
            usage: { inputTokens: 0, outputTokens: 0, toolUses: 0 },
            durationMs: 1,
          },
        } as never;
      },
    });
    const result = await runSlc(
      ['flow.gears2fsm', source],
      deps(
        createConfiguredExecutor(
          { agent: 'codex' },
          { cwd: root, adapterFactory: factory },
        ),
      ),
    );
    expect(result, JSON.stringify(result.diagnostics)).toMatchObject({
      ok: true,
    });
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain(
      'invoke.input does not carry pendingBossQuestion/bossReply',
    );
    expect(await readFile(source, 'utf8')).toBe(GEARS);
  });

  it('rejects a produced continuation defect before downstream work', async () => {
    const result = await runSlc(
      ['flow', source],
      deps(writing(fsm(false, true))),
    );
    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(1);
    expect(result.diagnostics.join('\n')).toContain(
      'invoke.input does not carry pendingBossQuestion/bossReply',
    );
    expect(await readFile(target, 'utf8')).toBe(fsm(false, true));
    expect(await readFile(source, 'utf8')).toBe(GEARS);
  });

  it.each(['compile', 'link'])(
    'rejects supplied continuation defects before %s consumer construction',
    async (kind) => {
      const input = join(root, 'task.fsm.ts');
      await writeFile(input, fsm(false, true));
      await writeFile(join(pipeline, 'link.md'), definition('fsm', 'playbook'));
      let constructions = 0;
      const result = await runSlc(
        kind === 'compile'
          ? ['flow.fsm2output', input]
          : ['flow.link', input, join(root, 'runtime.ts')],
        {
          cwd: root,
          resolver: () => [pipeline],
          get executor() {
            constructions++;
            throw Error('consumer must not be constructed');
          },
        },
      );
      expect(result.ok).toBe(false);
      expect(result.diagnostics.join('\n')).toContain(
        'invoke.input does not carry pendingBossQuestion/bossReply',
      );
      expect(constructions).toBe(0);
      expect(await readFile(input, 'utf8')).toBe(fsm(false, true));
    },
  );

  it.each(['information', 'defect', 'mixed'] as const)(
    'routes %s at post-acceptance recheck and supplied-FSM preflight',
    async (variant) => {
      await writeFile(source, relayGears(variant));
      const fsm = relayFsm(variant);
      const accepted = variant === 'information';
      const assertDisposition = (
        result: Awaited<ReturnType<typeof runSlc>>,
        fsm: string,
      ) => {
        const diagnostic = result.diagnostics.join('\n');
        expect(result.ok, diagnostic).toBe(accepted);
        expect(diagnostic).not.toContain('known only at runtime');
        if (!accepted) {
          expect(result.cause?.category).toBe('artifact');
          expect(diagnostic).toContain('RELAY-2:');
        }
        if (variant === 'defect')
          expect(result.coverageInformation).toBeUndefined();
        else {
          expect(result.coverageInformation).toEqual([
            { fsm, finding: expect.stringContaining('RELAY-1:') },
          ]);
          expect(diagnostic).toContain(
            `FSM coverage information for ${fsm}: RELAY-1:`,
          );
        }
      };

      const produced = await runSlc(
        ['flow', source],
        deps({
          async run(request) {
            if (request.kind !== 'compile') throw new Error('unexpected link');
            calls.push(request.definitionPath);
            await writeFile(
              request.target,
              request.source === source ? fsm : 'export const output = true;',
            );
            return { status: 'ok' };
          },
        }),
      );
      assertDisposition(produced, target);
      expect(calls).toHaveLength(accepted ? 2 : 1);

      calls.length = 0;
      const supplied = join(root, 'task.fsm.ts');
      await writeFile(supplied, fsm);
      const preflight = await runSlc(
        ['flow.fsm2output', supplied],
        deps(writing('export const output = true;')),
      );
      assertDisposition(preflight, supplied);
      expect(calls).toHaveLength(accepted ? 1 : 0);

      if (!accepted) {
        const runtime = join(root, 'runtime.ts');
        await writeFile(
          join(pipeline, 'link.md'),
          definition('fsm', 'playbook'),
        );
        await writeFile(runtime, 'export {};');
        let selections = 0;
        const linked = await runSlc(['flow.link', supplied, runtime], {
          cwd: root,
          resolver: () => [pipeline],
          get executor() {
            selections++;
            throw new Error('consumer must not be selected');
          },
        });
        assertDisposition(linked, supplied);
        expect(selections).toBe(0);
      }
    },
  );

  it.each([
    ['information', false],
    ['information', true],
    ['mixed', true],
  ] as const)(
    'sends only the named relay defect to Coder repair for %s with reviewer=%s',
    async (variant, reviewer) => {
      await writeFile(source, relayGears(variant));
      const reviewerCalls: number[] = [];
      const factory: AdapterFactory = (agent) => ({
        agent,
        async isAvailable() {
          return true;
        },
        async *run(prompt) {
          let result: string;
          if (agent === 'codex') {
            calls.push(prompt);
            const first = calls.length === 1;
            const fsm = relayFsm(variant);
            await writeFile(
              target,
              first ? fsm : fsm.replace(".join('; ')", ".join(', ')"),
            );
            result = first
              ? 'Wrote FSM.'
              : envelope('Corrected the commit list separator.');
          } else {
            reviewerCalls.push(calls.length);
            result = 'NO_FINDINGS';
          }
          yield {
            type: 'done',
            agent,
            timestamp: 1,
            sessionId: `${agent}-session`,
            payload: {
              status: 'success',
              result,
              usage: { inputTokens: 0, outputTokens: 0, toolUses: 0 },
              durationMs: 1,
            },
          } as never;
        },
      });
      const result = await runSlc(
        ['flow.gears2fsm', source],
        deps(
          createConfiguredExecutor(
            {
              agent: 'codex',
              ...(reviewer ? { reviewer: { agent: 'claude-code' } } : {}),
            },
            { cwd: root, adapterFactory: factory },
          ),
        ),
      );
      expect(result.ok, result.diagnostics.join('\n')).toBe(true);
      expect(result.coverageInformation).toEqual([
        { fsm: target, finding: expect.stringContaining('RELAY-1:') },
      ]);
      expect(calls).toHaveLength(variant === 'mixed' ? 2 : 1);
      expect(reviewerCalls).toEqual(reviewer ? [calls.length] : []);
      if (variant === 'mixed') {
        const findings = calls[1].slice(calls[1].lastIndexOf('FINDINGS:'));
        expect(findings.match(/^\d+\. .*$/gm)).toEqual([
          expect.stringMatching(/^1\. RELAY-2:/),
        ]);
        expect(findings).not.toContain('RELAY-1:');
      }
    },
  );

  it('keeps an unclassified supplied direct-Captain FSM eligible for its consumer', async () => {
    const input = join(root, 'task.fsm.ts');
    const direct = directCaptainFsm(fsm(false));
    await writeFile(input, direct);
    const result = await runSlc(
      ['flow.fsm2output', input],
      deps(writing('export const output = true;')),
    );
    expect(result, JSON.stringify(result.diagnostics)).toMatchObject({
      ok: true,
    });
    expect(calls).toHaveLength(1);
    expect(await readFile(input, 'utf8')).toBe(direct);
  });

  it.each(['cancel', 'clarification'])(
    'halts continuation repair on %s',
    async (mode) => {
      const controller = new AbortController();
      const factory: AdapterFactory = (agent) => ({
        agent,
        async isAvailable() {
          return true;
        },
        async *run(prompt) {
          calls.push(prompt);
          await writeFile(target, fsm(false, true));
          if (mode === 'cancel')
            controller.abort(new Error('stop continuation repair'));
          const clarification = `CLARIFICATION: ${JSON.stringify({ questions: [{ id: 'outcome', question: 'Which output is required?', reason: 'The outcome choice is unresolved.', evidence: 'The source asks to carry out a task without specifying its outcome.' }] })}`;
          yield {
            type: 'done',
            agent,
            timestamp: 1,
            sessionId: 'coder',
            payload: {
              status: 'success',
              result:
                calls.length === 1 ? 'Wrote FSM.' : envelope(clarification),
              usage: { inputTokens: 0, outputTokens: 0, toolUses: 0 },
              durationMs: 1,
            },
          } as never;
        },
      });
      const result = await runSlc(['flow.gears2fsm', source], {
        ...deps(
          createConfiguredExecutor(
            { agent: 'codex' },
            { cwd: root, adapterFactory: factory },
          ),
        ),
        signal: controller.signal,
      });
      expect(result.ok).toBe(false);
      expect(calls).toHaveLength(mode === 'cancel' ? 1 : 2);
      if (mode === 'clarification')
        expect(result.clarification?.questions[0]?.id).toBe('outcome');
      expect(await readFile(source, 'utf8')).toBe(GEARS);
    },
  );

  it.each([
    ['source', 'clean'],
    ['source', 'finding'],
    ['source', 'throw'],
    ['definition', 'clean'],
    ['semantic input', 'finding'],
    ['object', 'clean'],
    ['link target', 'throw'],
  ] as const)(
    'prevents import-time changes to the %s before %s preflight can select its consumer',
    async (protectedKind, outcome) => {
      const input = join(root, 'task.fsm.ts');
      const runtime = join(root, 'runtime.ts');
      const semantic = join(pipeline, 'inputs', 'semantic.md');
      await mkdir(join(pipeline, 'inputs'));
      const linking =
        protectedKind === 'object' || protectedKind === 'link target';
      const consumerDefinition = join(
        pipeline,
        linking ? 'link.md' : 'fsm2output.md',
      );
      await writeFile(join(pipeline, 'link.md'), definition('fsm', 'playbook'));
      await writeFile(runtime, 'export {};\n');
      await writeFile(semantic, 'Declared semantic input.\n');
      await writeFile(
        join(pipeline, 'slc.pin-inputs.json'),
        JSON.stringify({
          schema: 'sublang.slc.pin-inputs.v1',
          closures: { fsm2output: ['inputs/semantic.md'] },
        }),
      );
      const changed =
        protectedKind === 'definition'
          ? consumerDefinition
          : protectedKind === 'semantic input'
            ? semantic
            : protectedKind === 'link target'
              ? runtime
              : input;
      const content = `import { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(changed)}, '\\n// changed during preflight import\\n');\n${outcome === 'throw' ? "throw new Error('import failed after mutation');\n" : ''}${outcome === 'finding' ? fsm(false, true) : 'export const machine = {config:{states:{}}};\n'}`;
      await writeFile(input, content);
      const original = await readFile(changed, 'utf8');
      let selections = 0;
      const result = await runSlc(
        linking ? ['flow.link', input, runtime] : ['flow.fsm2output', input],
        {
          cwd: root,
          resolver: () => [pipeline],
          get executor() {
            selections++;
            throw Error('must not select consumer after preflight mutation');
          },
        },
      );
      expect(result.ok).toBe(false);
      expect(selections).toBe(0);
      const diagnostic = result.diagnostics.join('\n');
      expect(diagnostic).toContain('forbidden verification side effect');
      expect(diagnostic).not.toContain('import failed after mutation');
      expect(await readFile(changed, 'utf8')).toBe(original);
    },
  );

  it('prioritizes an external definition mutation during informational supplied-FSM preflight', async () => {
    const input = join(root, 'task.fsm.ts');
    const consumerDefinition = join(pipeline, 'fsm2output.md');
    const originalDefinition = await readFile(consumerDefinition, 'utf8');
    await writeFile(source, relayGears('information'));
    const content = relayFsm('information');
    await writeFile(input, content);
    const mutation = '\n// changed externally during preflight\n';
    let informationalReports = 0;
    const listeners = new Map<ChildProcess, (report: unknown) => void>();
    const onChild = (message: unknown) => {
      const child = (message as { process: ChildProcess }).process;
      const onReport = (report: unknown) => {
        const value = report as {
          job?: string;
          findings?: unknown[];
          information?: string[];
        };
        if (
          value.job !== 'continuation' ||
          value.findings?.length !== 0 ||
          !value.information?.some((finding) => finding.includes('RELAY-1:'))
        )
          return;
        informationalReports++;
        // The diagnostic subscriber runs before the runner registers its IPC
        // listener. Mutate in this process after the real information-only
        // report arrives, before the runner can audit its protected inputs.
        appendFileSync(consumerDefinition, mutation);
      };
      listeners.set(child, onReport);
      child.on('message', onReport);
    };
    const children = channel('child_process');
    children.subscribe(onChild);
    let selections = 0;
    try {
      const result = await runSlc(['flow.fsm2output', input], {
        cwd: root,
        resolver: () => [pipeline],
        get executor() {
          selections++;
          throw new Error('must not select consumer after preflight mutation');
        },
      });
      expect(informationalReports).toBe(1);
      expect(result.coverageInformation).toEqual([
        { fsm: input, finding: expect.stringContaining('RELAY-1:') },
      ]);
      expect(result.ok).toBe(false);
      expect(selections).toBe(0);
      expect(result.diagnostics[0]).toContain(
        `protected path "${consumerDefinition}" changed during the run`,
      );
      expect(result.diagnostics.join('\n')).not.toContain(
        'forbidden verification side effect',
      );
      expect(await readFile(consumerDefinition, 'utf8')).toBe(
        originalDefinition + mutation,
      );
      expect(await readFile(input, 'utf8')).toBe(content);
    } finally {
      children.unsubscribe(onChild);
      for (const [child, listener] of listeners) child.off('message', listener);
    }
  });

  it.each(['source', 'definition'])(
    'fails generic protection after a correction mutates the %s',
    async (protectedKind) => {
      const protectedPath =
        protectedKind === 'source' ? source : join(pipeline, 'gears2fsm.md');
      const factory: AdapterFactory = (agent) => ({
        agent,
        async isAvailable() {
          return true;
        },
        async *run(prompt) {
          calls.push(prompt);
          const first = calls.length === 1;
          await writeFile(target, fsm(first));
          if (!first)
            await writeFile(
              protectedPath,
              (await readFile(protectedPath, 'utf8')) +
                '\nChanged protected input.\n',
            );
          yield {
            type: 'done',
            agent,
            timestamp: 1,
            sessionId: 'coder-session',
            payload: {
              status: 'success',
              result: first ? 'Wrote FSM.' : envelope('Repaired FSM.'),
              usage: { inputTokens: 0, outputTokens: 0, toolUses: 0 },
              durationMs: 1,
            },
          } as never;
        },
      });
      const result = await runSlc(
        ['flow.gears2fsm', source],
        deps(
          createConfiguredExecutor(
            { agent: 'codex' },
            { cwd: root, adapterFactory: factory },
          ),
        ),
      );
      expect(result.ok).toBe(false);
      expect(calls).toHaveLength(2);
      expect(result.diagnostics.join('\n')).toContain(protectedPath);
    },
  );
  const coverageInformation = () =>
    fsm(false).replace(
      "      id: 'work',",
      `      id: 'work',
      on: { NO_ACTION: { guard: ({ context }) => context.bossIntent === 'after prior work', target: 'done' } },`,
    );
  // A parallel child of the root selects keyed replies even for work
  // outside that group. Keep the scalar variant for the preflight control.
  const coverageDefect = (keyed = true) =>
    (keyed ? keyedContinuation(coverageInformation()) : coverageInformation())
      .replace(
        "{ guard: 'playerDone', target: 'done' }",
        "{ guard: () => false, target: 'group' }",
      )
      .replace(
        '    awaitBossReply: {',
        `    group: {
      id: 'group', meta: { playbook: { stateId: 'group' } },
      type: 'parallel',
      states: {
        left: { id: 'left', meta: { playbook: { stateId: 'left' } }, type: 'final' },
        right: { id: 'right', meta: { playbook: { stateId: 'right' } }, type: 'final' },
      },
      onDone: { guard: () => false, target: 'done' },
    },
    awaitBossReply: {`,
      );
  const disabledJoin = /parallel state group: onDone join is impossible/i;
  const localObligation = expect.stringMatching(
    /state work:.*NO_ACTION.*unproved/i,
  );

  it.each(['continuation', 'busy-tag'] as const)(
    'refuses a supplied %s defect before checking mixed coverage or relays',
    async (gate) => {
      const input = join(root, 'task.fsm.ts');
      const content =
        gate === 'continuation'
          ? coverageDefect(false)
          : relayFsm('mixed').replace(
              "tags: ['playbook.suspended']",
              "tags: ['playbook.suspended', 'playbook.busy']",
            );
      if (gate === 'busy-tag') await writeFile(source, relayGears('mixed'));
      await writeFile(input, content);
      let selections = 0;
      const result = await runSlc(['flow.fsm2output', input], {
        cwd: root,
        resolver: () => [pipeline],
        get executor() {
          selections++;
          throw new Error('consumer must not be selected');
        },
      });
      const diagnostic = result.diagnostics.join('\n');
      expect(result.ok, diagnostic).toBe(false);
      expect(result.cause?.category).toBe('artifact');
      expect(selections).toBe(0);
      expect(diagnostic).toContain(
        gate === 'continuation'
          ? 'invoke.input does not carry pendingBossQuestion/bossReply'
          : 'playbook.busy',
      );
      expect(result.coverageInformation).toBeUndefined();
      expect(diagnostic).not.toMatch(/NO_ACTION|onDone join|RELAY-[12]/);
      expect(await readFile(input, 'utf8')).toBe(content);
    },
  );

  it.each([false, true])(
    'preserves local coverage information at post-acceptance recheck and supplied preflight (defect=%s)',
    async (defect) => {
      const content = defect ? coverageDefect() : coverageInformation();
      const adapter: PhaseExecutor = {
        async run(request) {
          if (request.kind !== 'compile') throw new Error('unexpected link');
          calls.push(request.definitionPath);
          await writeFile(
            request.target,
            request.source === source ? content : 'export const output = true;',
          );
          return { status: 'ok' };
        },
      };
      const produced = await runSlc(['flow', source], deps(adapter));
      expect(produced.ok, produced.diagnostics.join('\n')).toBe(!defect);
      expect(calls).toHaveLength(defect ? 1 : 2);
      expect(produced.coverageInformation).toContainEqual({
        fsm: target,
        finding: localObligation,
      });
      if (defect) {
        expect(produced.cause?.category).toBe('artifact');
        expect(produced.diagnostics.join('\n')).toMatch(
          /state work:.*onDone arm.*impossible/i,
        );
        expect(produced.diagnostics.join('\n')).toMatch(disabledJoin);
      } else expect(produced.outputs).toContain(target);
      expect(await readFile(source, 'utf8')).toBe(GEARS);

      calls.length = 0;
      const supplied = join(root, 'task.fsm.ts');
      await writeFile(supplied, content);
      const checked = await runSlc(
        ['flow.fsm2output', supplied],
        deps(adapter),
      );
      expect(checked.ok, checked.diagnostics.join('\n')).toBe(!defect);
      if (defect) expect(checked.diagnostics.join('\n')).toMatch(disabledJoin);
      expect(calls).toHaveLength(defect ? 0 : 1);
      expect(checked.coverageInformation).toContainEqual({
        fsm: supplied,
        finding: localObligation,
      });
      expect(await readFile(supplied, 'utf8')).toBe(content);
    },
  );

  it.each([
    ['canceled', false],
    ['artifact', true],
  ] as const)(
    'reports %s when a successful custom producer aborts (source changed=%s)',
    async (category, changeSource) => {
      const controller = new AbortController();
      const reason = new Error('requested stop');
      const result = await runSlc(['flow.gears2fsm', source], {
        ...deps({
          async run(request) {
            if (request.kind !== 'compile') throw new Error('unexpected link');
            calls.push(request.definitionPath);
            await writeFile(request.target, fsm(false));
            controller.abort(reason);
            if (changeSource) await writeFile(source, `${GEARS}\nchanged\n`);
            return { status: 'ok' };
          },
        }),
        signal: controller.signal,
      });
      expect(controller.signal.aborted).toBe(true);
      expect(controller.signal.reason).toBe(reason);
      expect(calls).toEqual([join(pipeline, 'gears2fsm.md')]);
      const diagnostic = result.diagnostics.join('\n');
      expect(result, diagnostic).toMatchObject({
        ok: false,
        cause: { category, source: 'compiler-diagnostic' },
        outputs: [],
      });
      expect(result.clarification).toBeUndefined();
      expect(diagnostic).toContain(`phase "gears2fsm" failed at "${target}"`);
      if (changeSource) {
        expect(diagnostic).toContain(
          `protected path "${source}" changed during the run`,
        );
        expect(diagnostic).not.toContain(reason.message);
      } else {
        expect(diagnostic).toContain(reason.message);
        expect(diagnostic).not.toContain('protected path');
      }
    },
  );

  it.each(['information', 'repairable', 'persistent'] as const)(
    'sends only demonstrated local contradictions to Coder correction (%s)',
    async (variant) => {
      const factory: AdapterFactory = (agent) => ({
        agent,
        async isAvailable() {
          return true;
        },
        async *run(prompt) {
          calls.push(prompt);
          await writeFile(
            target,
            variant === 'persistent' ||
              (variant === 'repairable' && calls.length === 1)
              ? coverageDefect()
              : coverageInformation(),
          );
          const findingBlock = prompt.slice(prompt.lastIndexOf('FINDINGS:'));
          const dispositions = [...findingBlock.matchAll(/^(\d+)\. /gm)].map(
            (match) => ({
              finding: Number(match[1]),
              decision: 'accept',
              reason: 'Correct the unreachable result transition.',
            }),
          );
          yield {
            type: 'done',
            agent,
            timestamp: 1,
            sessionId: 'coder-session',
            payload: {
              status: 'success',
              result:
                calls.length === 1
                  ? 'Wrote FSM.'
                  : JSON.stringify({ dispositions, result: 'Repaired FSM.' }),
              usage: { inputTokens: 0, outputTokens: 0, toolUses: 0 },
              durationMs: 1,
            },
          } as never;
        },
      });
      const result = await runSlc(
        ['flow.gears2fsm', source],
        deps(
          createConfiguredExecutor(
            { agent: 'codex' },
            { cwd: root, adapterFactory: factory },
          ),
        ),
      );
      expect(result.ok, JSON.stringify(result.diagnostics)).toBe(
        variant !== 'persistent',
      );
      expect(calls).toHaveLength(
        { information: 1, repairable: 2, persistent: 3 }[variant],
      );
      expect(result.coverageInformation).toContainEqual({
        fsm: target,
        finding: localObligation,
      });
      for (const prompt of calls.slice(1)) {
        const findings = prompt.slice(prompt.lastIndexOf('FINDINGS:'));
        expect(findings).toMatch(/state work:.*onDone arm.*impossible/i);
        expect(findings).toMatch(disabledJoin);
        expect(findings).not.toContain('NO_ACTION');
      }
      expect(result.clarification).toBeUndefined();
      expect(await readFile(source, 'utf8')).toBe(GEARS);
    },
  );

  it.each(['compile', 'link'])(
    'rejects supplied coverage defects before %s construction',
    async (kind) => {
      const input = join(root, 'task.fsm.ts');
      await writeFile(input, coverageDefect());
      await writeFile(join(pipeline, 'link.md'), definition('fsm', 'playbook'));
      let selections = 0;
      const result = await runSlc(
        kind === 'compile'
          ? ['flow.fsm2output', input]
          : ['flow.link', input, join(root, 'runtime.ts')],
        {
          cwd: root,
          resolver: () => [pipeline],
          get executor() {
            selections++;
            throw new Error('consumer must not be selected');
          },
        },
      );
      expect(result.ok).toBe(false);
      expect(selections).toBe(0);
      expect(result.diagnostics.join('\n')).toContain('state work');
      expect(result.diagnostics.join('\n')).toMatch(disabledJoin);
      expect(result.clarification).toBeUndefined();
      expect(await readFile(input, 'utf8')).toBe(coverageDefect());
    },
  );

  it('does not run an entry action while checking transition coverage', async () => {
    const content =
      `import { appendFileSync } from 'node:fs';\n${coverageInformation()}`.replace(
        "      id: 'work',",
        `      id: 'work', entry: () => { appendFileSync(${JSON.stringify(source)}, ${JSON.stringify('\nchanged by coverage action\n')}); },`,
      );
    const result = await runSlc(
      ['flow.gears2fsm', source],
      deps(writing(content)),
    );
    expect(result.ok, result.diagnostics.join('\n')).toBe(true);
    expect(result.coverageInformation).toContainEqual({
      fsm: target,
      finding: localObligation,
    });
    expect(calls).toHaveLength(1);
    expect(await readFile(source, 'utf8')).toBe(GEARS);
  });

  it.each([false, true])(
    'retains coverage information on caller cancellation with a protected change=%s',
    async (changeSource) => {
      const controller = new AbortController();
      const gears = relayGears('information');
      await writeFile(source, gears);
      const result = await runSlc(['flow', source], {
        ...deps({
          async run(request) {
            if (request.kind !== 'compile') throw new Error('unexpected link');
            calls.push(request.definitionPath);
            await writeFile(request.target, relayFsm('information'));
            await request.mechanicalReview?.();
            controller.abort(new Error('stop after completed check'));
            if (changeSource) await writeFile(source, gears + '\nModified.\n');
            return { status: 'ok' };
          },
        }),
        signal: controller.signal,
      });
      expect(result.ok, result.diagnostics.join('\n')).toBe(false);
      expect(result.cause?.category).toBe(
        changeSource ? 'artifact' : 'canceled',
      );
      expect(calls).toHaveLength(1);
      expect(result.coverageInformation).toEqual([
        { fsm: target, finding: expect.stringContaining('RELAY-1:') },
      ]);
      expect(result.diagnostics.join('\n')).toContain(
        changeSource
          ? `protected path "${source}" changed during the run`
          : 'stop after completed check',
      );
    },
  );
});
