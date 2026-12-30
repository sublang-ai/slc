// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PlaybookCaptainRegistryEntry } from '@sublang/playbook/playbook-captain';
import type {
  PlaybookCallResult,
  PlaybookPorts,
  PlaybookRuntime,
  PlaybookRunResult,
  PlaybookSession,
} from '@sublang/playbook/runtime';

import { wrapper } from './public-playbooks-wrapper.js';

const consumer = process.env.SLC_TEST_CONSUMER;
const spex = process.env.SLC_TEST_SPEX_PACKAGES;
if (consumer !== undefined && !isAbsolute(consumer))
  throw new Error('SLC_TEST_CONSUMER must be absolute');
if (spex !== undefined && (!consumer || !isAbsolute(spex)))
  throw new Error(
    'SLC_TEST_SPEX_PACKAGES requires a consumer and an absolute path',
  );

const compiler = consumer
  ? join(consumer, 'node_modules/@sublang/slc')
  : fileURLToPath(new URL('../', import.meta.url));
export const cli = join(compiler, 'dist/cli.js');

// Bypass Vite's checkout resolution for both installed distributions.
const load = consumer && createRequire(join(consumer, 'package.json'));
async function registryEntry(
  id: string,
): Promise<PlaybookCaptainRegistryEntry> {
  const relative = `${id}/playbooks/${id}/${id}.registry.mjs`;
  if (load) {
    const file = spex
      ? join(spex, relative)
      : fileURLToPath(load('@sublang/slc').compilerModules[id]);
    if (
      realpathSync(file) !==
      join(realpathSync(spex ?? join(compiler, 'dist/packages')), relative)
    )
      throw new Error(`Unexpected registry entry for ${id}: ${file}`);
    const engine = '@sublang/playbook/xstate-runtime';
    if (createRequire(file).resolve(engine) !== load.resolve(engine))
      throw new Error(`${id} does not resolve the consumer's Playbook runtime`);
    return load(file).default;
  }
  const url = new URL(`../packages/${relative}`, import.meta.url);
  return (await import(/* @vite-ignore */ url.href)).default;
}

async function compilerRuntime(id: string, review: boolean) {
  const entry = await registryEntry(id);
  const options = review && id !== 'slc-compile' ? { review: true } : {};
  return entry.createRuntime(entry.validateOptions(options));
}

export interface Work {
  phase: string;
  role: string;
  prompt: string;
  resume: string | false;
}

type Verdict = { guard: string; [field: string]: string };
type Worker = (work: Work) => Promise<Verdict>;

export const written = { guard: 'written' };

// Drive registry entries through the public session boundary. Only the agent
// ports are scripted. The engine owns script execution and child suspension.
export class CompilerHost {
  readonly calls: { id: string; text: string }[] = [];
  readonly work: Work[] = [];
  readonly questions: string[] = [];
  readonly transitions: unknown[] = [];
  readonly controller = new AbortController();
  review = false;
  answer?: string;
  interruptTarget?: string;
  wrongTarget?: string;
  private sequence = 0;

  constructor(
    readonly cwd: string,
    readonly worker: Worker,
  ) {}

  async run(id: string, text: string) {
    const frames: { session: PlaybookSession; runtime: PlaybookRuntime }[] = [];
    const signal = this.controller.signal;
    const finishChild = async (
      result: Extract<PlaybookRunResult, { outcome: 'terminal' }>,
    ): Promise<PlaybookCallResult> => {
      const { session, runtime } = frames.pop()!;
      await runtime.dispose();
      const { playbookId, sessionId: childSessionId } = session;
      const output =
        this.wrongTarget && playbookId === 'slc-text2gears'
          ? { status: 'compiled', target: this.wrongTarget }
          : result.output;
      return {
        status: 'ok',
        playbookId,
        childSessionId,
        output,
        terminal: result.terminal,
      };
    };
    const start = async (
      id: string,
      text: string,
      parent?: PlaybookSession,
      parentCallId?: string,
    ) => {
      if (id !== 'wrapper') this.calls.push({ id, text });
      const runtime =
        id === 'wrapper' ? wrapper({}) : await compilerRuntime(id, this.review);
      const sessionId = 'frame-' + ++this.sequence;
      let verdict: Verdict | undefined;
      const ports: PlaybookPorts = {
        async emitStatus() {},
        emitTelemetry: async ({ topic, payload }) => {
          if (topic === 'playbook.fsm.state') this.transitions.push(payload);
        },
        async callCaptain() {
          return { status: 'ok', finalText: 'Acknowledged.' };
        },
        callPlayer: async (role, prompt, _, { resume }) => {
          const work = { phase: id, role, prompt, resume };
          this.work.push(work);
          verdict = await this.worker(work);
          return {
            status: 'ok',
            finalText: verdict.verbatim ?? JSON.stringify(verdict),
            resumeToken: role + '-session',
          };
        },
        callJudge: async (prompt) => {
          if (prompt.includes('Classify the following Boss message')) {
            if (this.interruptTarget)
              return JSON.stringify({
                type: 'BOSS_INTERRUPT',
                targetId: this.interruptTarget,
              });
            return JSON.stringify({
              type: prompt.includes('Pending Boss question:')
                ? 'BOSS_REPLY'
                : 'START',
            });
          }
          if (!verdict) throw new Error('Unexpected judgment: ' + prompt);
          // The runtime carries questions and verbatim refusals from the player.
          return JSON.stringify(
            verdict.verbatim ? { guard: verdict.guard } : verdict,
          );
        },
        callPlaybook: async ({ playbookId, text, callId }) => {
          const result = await start(playbookId, text, session, callId);
          if (result.outcome === 'terminal') {
            return { state: 'settled', result: await finishChild(result) };
          }
          if (result.outcome === 'aborted' || result.outcome === 'failed') {
            await frames.pop()!.runtime.dispose();
            return {
              state: 'settled',
              result: {
                status: result.outcome === 'aborted' ? 'aborted' : 'error',
                playbookId,
                error: result.error ?? {
                  name: 'Error',
                  message: result.outcome,
                },
              },
            };
          }
          return {
            state: 'suspended',
            childSessionId: frames[session.depth + 1].session.sessionId,
          };
        },
      };
      const session: PlaybookSession = {
        sessionId,
        playbookId: id,
        rootSessionId: parent?.rootSessionId ?? sessionId,
        depth: frames.length,
        cwd: this.cwd,
        ports,
        ...(parent && { parentSessionId: parent.sessionId, parentCallId }),
      };
      frames.push({ session, runtime });
      await runtime.init(session);
      return runtime.handleBossInput({ text, signal });
    };
    try {
      let result = await start(id, text);
      if (
        (result.outcome === 'suspended' || result.outcome === 'quiescent') &&
        this.answer
      ) {
        const leaf = frames.at(-1)!.runtime;
        const question = leaf.exportSnapshot?.()?.pendingBossQuestions[0];
        if (!question) throw new Error('Suspended without a question');
        this.questions.push(question.question);
        result = await leaf.handleBossInput({ text: this.answer, signal });
        while (frames.length > 1 && result.outcome === 'terminal') {
          const callId = frames.at(-1)!.session.parentCallId!;
          const childResult = await finishChild(result);
          result = await frames.at(-1)!.runtime.resumePlaybookCall({
            signal,
            callId,
            result: childResult,
          });
        }
      }
      return result;
    } finally {
      for (const frame of frames.reverse()) await frame.runtime.dispose();
    }
  }

  wrap(text: string) {
    return this.run('wrapper', text);
  }
}
