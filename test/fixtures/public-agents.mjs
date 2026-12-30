// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// Node --import hook. Keep Playbook's session store, Captain, bindings,
// Cligent dispatch and script execution. Replace only provider calls.
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname } from 'node:path';
import { once } from 'node:events';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';

const mode = process.env.TEST_SLC_MODE;
const root = import.meta.resolve(
  '@sublang/playbook/session-host',
  pathToFileURL(process.env.TEST_SLC_CLI).href,
);
// Default role bindings otherwise query local provider catalogs even
// without review. Keep those probes offline as well.
registerHooks({
  resolve(specifier, context, next) {
    const resolved = next(specifier, context);
    let source = `export * from ${JSON.stringify(resolved.url)};`;
    if (specifier === '@sublang/cligent')
      source +=
        "export async function discoverAgentModels(){return {status:'unavailable',reason:'offline test'};}";
    else if (
      mode === 'parallel' &&
      specifier === '@sublang/playbook/session-host'
    )
      source += `export { withParallelQuestion as openSessionHost } from ${JSON.stringify(import.meta.url)};`;
    else return resolved;
    return {
      shortCircuit: true,
      url: 'data:text/javascript,' + encodeURIComponent(source),
    };
  },
});
const { CodexAdapter } = await import(
  import.meta.resolve('@sublang/cligent/adapters/codex', root)
);
const { ClaudeCodeAdapter } = await import(
  import.meta.resolve('@sublang/cligent/adapters/claude-code', root)
);
const products = JSON.parse(
  readFileSync(process.env.TEST_SLC_PRODUCTS, 'utf8'),
);
const transportError = 'unexpected status 401 Unauthorized';
const refusal =
  mode === 'closing-error' ? 'Source is ambiguous' : transportError;
const question = 'Which Source should I use?';
let guard;
let asked = false;

function captain(prompt) {
  if (mode === 'agentless')
    appendFileSync(process.env.TEST_SLC_CALLS, '{"role":"captain"}\n');
  if (prompt.includes('Check whether existing instructions already answer'))
    return JSON.stringify({ instructionIndex: mode === 'resume' ? 0 : null });
  if (prompt.includes('Classify the following Boss message'))
    return JSON.stringify({
      type: prompt.includes('Pending Boss question:') ? 'BOSS_REPLY' : 'START',
    });
  if (prompt.includes('session-Captain control channel'))
    return guard === 'needsBossReply'
      ? 'Coder asks: ' + question
      : 'The player reported its result.';
  return JSON.stringify(
    // In the text2gears scenario the runtime owns the verbatim reason.
    guard === 'refused' && mode !== 'closing-error'
      ? { guard, reason: refusal }
      : { guard },
  );
}

async function player(agent, role, prompt, options) {
  const phase = /^Definition: .*\/(\w+)\.md$/m.exec(prompt)?.[1];
  const target = [...prompt.matchAll(/^Target: (.*)$/gm)].at(-1)?.[1];
  const { cwd, model, effort, subagentModel, subagentEffort, resume } = options;
  appendFileSync(
    process.env.TEST_SLC_CALLS,
    JSON.stringify({
      agent,
      role,
      phase,
      target,
      cwd,
      model,
      effort,
      subagentModel,
      subagentEffort,
      resume,
      prompt,
    }) + '\n',
  );
  if (mode === 'interrupt') {
    const signal = options.abortSignal;
    // Keep an outstanding provider operation alive until SIGINT reaches it.
    const timer = setTimeout(() => {
      throw new Error('abort never reached adapter');
    }, 10_000);
    const aborted = once(signal, 'abort');
    process.kill(process.pid, 'SIGINT');
    await aborted;
    clearTimeout(timer);
    signal.throwIfAborted();
  }
  if (['refusal', 'provider', 'closing-error'].includes(mode)) {
    guard = 'refused';
    return refusal;
  }
  if (role === 'reviewer') guard = 'clean';
  else if (!asked && ['resume', 'pending', 'parallel'].includes(mode)) {
    asked = true;
    guard = 'needsBossReply';
    return question;
  } else {
    guard = 'written';
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, products[phase]);
  }
  return guard;
}

for (const Adapter of [CodexAdapter, ClaudeCodeAdapter]) {
  Adapter.prototype.run = async function* (prompt, options) {
    const role = /^Role: (coder|reviewer)\b/.exec(prompt)?.[1];
    const result = role
      ? await player(this.agent, role, prompt, options)
      : captain(prompt);
    const sessionId = (role ?? 'captain') + '-session';
    const failed =
      (!!role && mode === 'provider') ||
      (mode === 'closing-error' &&
        prompt.includes('session-Captain control channel'));
    const event = { agent: this.agent, timestamp: Date.now(), sessionId };
    if (failed)
      yield {
        type: 'error',
        ...event,
        payload: { message: transportError, recoverable: false },
      };
    yield {
      type: 'done',
      ...event,
      payload: {
        resumeToken: sessionId,
        status: failed ? 'error' : 'success',
        result,
        usage: { inputTokens: 0, outputTokens: 0, toolUses: 0 },
        durationMs: 0,
      },
    };
  };
}

// These five workflows ask one worker at a time. Exercise the host's plural
// snapshot contract by extending just the returned snapshot of a parked turn.
export async function withParallelQuestion(options) {
  const { openSessionHost } = await import(root);
  const session = await openSessionHost(options);
  return {
    ...session,
    async handleBossTurn(input) {
      const record = structuredClone(await session.handleBossTurn(input));
      const pending =
        record.snapshot.frames.at(-1).runtime.pendingBossQuestions;
      pending.push({
        questionId: 'reviewer',
        asker: { kind: 'role', roleId: 'reviewer' },
        question: 'Keep both outcomes?',
      });
      record.snapshot.pendingBossQuestions = pending;
      return record;
    },
  };
}
