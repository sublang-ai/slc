// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AgentOptions } from '@sublang/cligent';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfigFile, type FileConfig } from '../src/config-file.js';
import { resolveRunConfig } from '../src/app.js';
import {
  createConfiguredAgentClient,
  SUPPORTED_AGENTS,
  type AdapterFactory,
  type AgentSelection,
} from '../src/config.js';

/** Fields a case adds to what the installed Cligent returns as defaults. */
const cligent = vi.hoisted(() => ({ extraDefaults: {} as object }));
vi.mock('@sublang/cligent', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@sublang/cligent')>();
  return {
    ...actual,
    defaultAgentModels: (
      ...args: Parameters<typeof actual.defaultAgentModels>
    ) => ({ ...actual.defaultAgentModels(...args), ...cligent.extraDefaults }),
  };
});

let home: string;
beforeEach(async () => {
  cligent.extraDefaults = {};
  home = await mkdtemp(join(tmpdir(), 'slc-model-defaults-'));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

/** Runs one performing call for a role and returns the options its adapter got. */
async function deliver(role: AgentSelection): Promise<AgentOptions> {
  const seen: AgentOptions[] = [];
  const factory: AdapterFactory = (agent) => ({
    agent,
    async isAvailable() {
      return true;
    },
    async *run(_prompt, options) {
      seen.push(options as AgentOptions);
      yield {
        type: 'done',
        agent,
        timestamp: 1,
        sessionId: 'models',
        payload: {
          status: 'success',
          usage: { inputTokens: 0, outputTokens: 0, toolUses: 0 },
          durationMs: 1,
        },
      } as never;
    },
  });
  await createConfiguredAgentClient(role, { adapterFactory: factory }).run({
    prompt: 'check',
    model: role.model,
    signal: new AbortController().signal,
  });
  expect(seen).toHaveLength(1);
  return seen[0]!;
}

it('resolves the opt-in primary default and delivers it (cli-51)', async () => {
  for (const [agent, parent] of [
    ['claude-code', 'claude-fable-5-2'],
    ['codex', 'gpt-6-astra'],
  ] as const) {
    const selection = resolveRunConfig(
      { HOME: home },
      { agent, reviewerAgent: agent, modelDefaults: true },
    ).selection;
    for (const role of [selection, selection.reviewer!]) {
      expect(role.model).toBe(parent);
      expect((await deliver(role)).model).toBe(parent);
    }
    expect(
      resolveRunConfig({}, { agent, modelDefaults: false }).selection.model,
    ).toBeUndefined();
    expect(resolveRunConfig({}, { agent }).selection.model).toBeUndefined();
  }
});

it.each(SUPPORTED_AGENTS)(
  'sends %s no subagent model its user did not choose (cli-51)',
  async (agent) => {
    // Cligent 0.41 returns a child for Claude and Codex; force one for every
    // adapter so the check also holds on a release that returns none.
    cligent.extraDefaults = { subagentModel: 'cligent-child' };
    for (const [env, file] of [
      [{}, { modelDefaults: true }],
      [{}, { modelDefaults: false }],
      [{}, {}],
      // Naming only the primary model chooses no subagent model.
      [{ SLC_MODEL: 'custom', SLC_REVIEWER_MODEL: 'custom' }, {}],
      [{}, { modelDefaults: true, model: 'custom', reviewerModel: 'custom' }],
      [
        { SLC_SUBAGENT_MODEL: '   ', SLC_REVIEWER_SUBAGENT_MODEL: '   ' },
        { modelDefaults: true },
      ],
      [
        {},
        {
          modelDefaults: true,
          subagentModel: false,
          reviewerSubagentModel: false,
        },
      ],
      [
        { SLC_SUBAGENT_MODEL: 'false', SLC_REVIEWER_SUBAGENT_MODEL: 'false' },
        {
          modelDefaults: true,
          subagentModel: 'named-child',
          reviewerSubagentModel: 'named-child',
        },
      ],
    ] as [Record<string, string>, FileConfig][]) {
      const selection = resolveRunConfig(
        { HOME: home, ...env },
        { agent, reviewerAgent: agent, ...file },
      ).selection;
      for (const role of [selection, selection.reviewer!]) {
        expect(role).not.toHaveProperty('subagentModel');
        expect((await deliver(role)).subagentModel).toBeUndefined();
        if (env.SLC_MODEL ?? file.model) expect(role.model).toBe('custom');
      }
    }
  },
);

it('delivers a chosen subagent model beside the default primary (cli-51)', async () => {
  for (const [agent, parent] of [
    ['claude-code', 'claude-fable-5-2'],
    ['codex', 'gpt-6-astra'],
  ] as const) {
    for (const child of ['named-child', 'inherit']) {
      for (const [env, file] of [
        [{}, { subagentModel: child, reviewerSubagentModel: child }],
        [
          { SLC_SUBAGENT_MODEL: child, SLC_REVIEWER_SUBAGENT_MODEL: child },
          { subagentModel: 'yaml-child', reviewerSubagentModel: false },
        ],
      ] as [Record<string, string>, FileConfig][]) {
        const selection = resolveRunConfig(
          { HOME: home, ...env },
          { agent, reviewerAgent: agent, modelDefaults: true, ...file },
        ).selection;
        for (const role of [selection, selection.reviewer!]) {
          expect(await deliver(role)).toMatchObject({
            model: parent,
            subagentModel: child,
          });
        }
      }
    }
  }
});

it('refuses a Reviewer subagent setting without a Reviewer agent', () => {
  expect(() =>
    resolveRunConfig(
      { SLC_REVIEWER_SUBAGENT_MODEL: 'false' },
      { agent: 'codex' },
    ),
  ).toThrow(/reviewer agent/);
});

it('passes the run environment and home for each role to Cligent', async () => {
  const claude = join(home, '.claude');
  const codex = join(home, 'isolated-codex');
  await mkdir(claude);
  await mkdir(codex);
  await writeFile(
    join(claude, 'settings.json'),
    JSON.stringify({
      env: { ANTHROPIC_BASE_URL: 'https://example.test/anthropic' },
    }),
  );
  await writeFile(
    join(codex, 'config.toml'),
    [
      'model_provider = "azure"',
      '[model_providers.azure]',
      'name = "Azure"',
      'base_url = "https://example.test/openai"',
    ].join('\n'),
  );
  const selection = resolveRunConfig(
    { HOME: home, CODEX_HOME: codex },
    { agent: 'claude-code', reviewerAgent: 'codex', modelDefaults: true },
  ).selection;
  for (const role of [selection, selection.reviewer!]) {
    expect(role.model).toBeUndefined();
    expect(role.subagentModel).toBeUndefined();
  }
});

it('keeps explicit child inheritance and provider settings', () => {
  const selection = resolveRunConfig(
    {
      HOME: home,
      SLC_SUBAGENT_MODEL: 'inherit',
      ANTHROPIC_BASE_URL: 'https://user:secret@custom.test',
    },
    {
      agent: 'claude-code',
      modelDefaults: true,
      model: 'authored',
      subagentModel: false,
    },
  ).selection;
  expect(selection.model).toBe('authored');
  expect(selection.subagentModel).toBe('inherit');
  const reviewed = resolveRunConfig(
    { HOME: home },
    { agent: 'codex', reviewerAgent: 'claude-code', modelDefaults: true },
  ).selection;
  expect(reviewed.reviewer?.model).toBe('claude-fable-5-2');
  expect(reviewed.reviewer?.subagentModel).toBeUndefined();
  expect(
    resolveRunConfig(
      { HOME: home },
      { agent: 'claude-code', modelDefaults: true, subagentModel: false },
    ).selection.subagentModel,
  ).toBeUndefined();
  expect(
    resolveRunConfig(
      { SLC_MODEL: '   ', SLC_SUBAGENT_MODEL: '   ' },
      { agent: 'claude-code' },
    ).selection.model,
  ).toBeUndefined();
  expect(() =>
    resolveRunConfig({ SLC_SUBAGENT_MODEL: 'pinned' }, { agent: 'opencode' }),
  ).toThrow(/SLC_SUBAGENT_MODEL.*adapter "opencode"/);
  expect(() =>
    resolveRunConfig(
      { SLC_REVIEWER_SUBAGENT_MODEL: 'pinned' },
      { agent: 'claude-code', reviewerAgent: 'opencode' },
    ),
  ).toThrow(/SLC_REVIEWER_SUBAGENT_MODEL.*adapter "opencode"/);
});

it('seeds adapter-aware defaults while preserving authored legacy omission', async () => {
  const cwd = join(home, 'work');
  const configHome = join(home, 'config');
  await mkdir(cwd);
  const fresh = await loadConfigFile({ cwd, configHome });
  expect(fresh.config.modelDefaults).toBe(true);
  expect(
    resolveRunConfig({ HOME: home }, fresh.config).selection,
  ).not.toHaveProperty('subagentModel');
  expect(resolveRunConfig({ HOME: home }, fresh.config).selection.model).toBe(
    'claude-fable-5-2',
  );
  expect(
    resolveRunConfig({ HOME: home, SLC_AGENT: 'codex' }, fresh.config).selection
      .model,
  ).toBe('gpt-6-astra');
  await writeFile(
    join(cwd, 'slc.config.yaml'),
    'agent: claude-code\nsubagentModel: false\n',
  );
  const legacy = await loadConfigFile({ cwd, configHome });
  expect(resolveRunConfig({}, legacy.config).selection.model).toBeUndefined();
  expect(
    resolveRunConfig({}, legacy.config).selection.subagentModel,
  ).toBeUndefined();
});
