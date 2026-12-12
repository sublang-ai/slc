// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { fromPromise, setup } from 'xstate';
import * as link from '../pipelines/playbook/link.slc/link.fsm.js';
import {
  checkFsmCoverage,
  checkGearsFsmArtifact,
} from '../src/verify-coverage.js';
describe('independently supplied verification startup input (verification-92)', () => {
  it('does not initialize an actor or use startup data to prove transition paths', async () => {
    let initialized = 0;
    const machine = setup({
      types: { input: {} as { path: string } },
      actors: {
        captain: fromPromise(async () => {
          throw Error('actor must never start');
        }),
      },
    }).createMachine({
      initial: 'ready',
      context: ({ input }) => {
        initialized++;
        return { path: input.path };
      },
      states: {
        ready: {
          on: {
            START: {
              guard: ({ context }) => context.path === 'selected',
              target: 'work',
            },
          },
        },
        work: {
          invoke: {
            src: 'captain',
            input: () => ({
              stateId: 'work',
              sourceItem: 'TASK-1',
              prompt: 'Work.',
              result: { ok: 'Done.' },
            }),
            onDone: 'done',
            onError: 'done',
          },
        },
        awaitBossReply: { tags: 'playbook.parked' },
        done: { type: 'final' },
      },
    });
    const verify = async (machineInput?: Record<string, unknown>) => {
      const information: string[] = [];
      const findings = await checkFsmCoverage(
        { machine },
        {
          ...(machineInput ? { machineInput } : {}),
          onAdvisory: (finding) => information.push(finding),
        },
      );
      return { findings, information };
    };
    const without = await verify();
    expect(without.findings).toEqual([]);
    expect(without.information).toContainEqual(
      expect.stringMatching(/ready:.*START.*unproved/i),
    );
    expect(await verify({ path: 'selected' })).toEqual(without);
    expect(initialized).toBe(0);
  });
  it('rejects named array properties used to conceal a hole before actor access', async () => {
    const values = [1] as number[] & { extra?: number };
    values.length = 2;
    values.extra = 2;
    await expect(
      checkFsmCoverage({}, { machineInput: { values } }),
    ).rejects.toThrow(/machineInput/);
  });
  it('keeps the retained link artifact check valid with independently selected definitions', async () => {
    const [definition, gears, sourceText] = await Promise.all([
      readFile(
        new URL('../pipelines/playbook/link.md', import.meta.url),
        'utf8',
      ),
      readFile(
        new URL(
          '../pipelines/playbook/link.slc/link.gears.md',
          import.meta.url,
        ),
        'utf8',
      ),
      readFile(
        new URL('../pipelines/playbook/link.slc/link.fsm.ts', import.meta.url),
        'utf8',
      ),
    ]);
    const options = {
      machineInput: { definition },
      sourceText,
      artifactSchema: 3 as const,
    };
    expect(await checkGearsFsmArtifact(gears, link, options)).toEqual([]);
  });
  it.each([
    'enabledPlaybooks',
    'stateId',
    'selfPlaybookId',
    'bossIntent',
    'hostCapabilities',
    'context',
    'snapshot',
    'roleBindings',
    'ports',
    'repository',
    'effectLedger',
    'authority',
  ])('rejects caller override of %s before artifact access', async (key) => {
    let reads = 0;
    const module = {
      get machine() {
        reads++;
        return link.linkMachine;
      },
    };
    const opts = { machineInput: { [key]: 'forged' } };
    await expect(checkFsmCoverage(module, opts)).rejects.toThrow(
      /machineInput/,
    );
    expect(reads).toBe(0);
  });
  it('rejects getters and proxies without invoking their hooks', async () => {
    let reads = 0;
    for (const machineInput of [
      Object.defineProperty({}, 'definition', {
        enumerable: true,
        get() {
          reads++;
          return 'forged';
        },
      }),
      new Proxy(
        {},
        {
          ownKeys() {
            reads++;
            return [];
          },
        },
      ),
    ]) {
      const opts = { machineInput };
      await expect(checkFsmCoverage(link, opts)).rejects.toThrow(
        /machineInput/,
      );
    }
    expect(reads).toBe(0);
  });
  it('refuses non-JSON or oversized caller data before artifact access', async () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    let deep: unknown = 'leaf';
    for (let i = 0; i < 34; i++) deep = { nested: deep };
    for (const machineInput of [
      { definition: undefined },
      { definition: 'x'.repeat(1048577) },
      cyclic,
      { deep },
      { values: new Array(2) },
      { count: Infinity },
      { values: Array.from({ length: 4096 }, () => 1) },
    ]) {
      const opts = { machineInput };
      await expect(checkFsmCoverage({}, opts)).rejects.toThrow(/machineInput/);
    }
  });
});
