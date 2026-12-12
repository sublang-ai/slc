// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createMachine } from 'xstate';
import {
  checkFsmCoverage,
  checkGearsFsmArtifact,
  checkGearsFsmConformanceAsync,
  fsmCoverageTestTimeout,
  generateFsmCoverageTest,
  type CoverageBudget,
} from '../src/verify-coverage.js';
import { generateGearsFsmConformanceTest } from '../src/verify.js';
import { resolveRunConfig, buildSlcDeps, usageText } from '../src/app.js';
import { loadConfigFile } from '../src/config-file.js';
import { runSlc } from '../src/runner.js';
import { relayFsm, relayGears } from './fixtures/local-relay-artifact.js';

const large = {
  maxInvocations: 12,
  maxAttempts: 1024,
  maxDurationMs: 900_000,
};

describe('legacy coverage configuration at public boundaries', () => {
  it('applies file policy and environment overrides to the installed check command before artifact access', async () => {
    const root = await mkdtemp(join(tmpdir(), 'slc-budget-check-cli-'));
    const repository = fileURLToPath(new URL('..', import.meta.url));
    try {
      await symlink(
        join(repository, 'node_modules'),
        join(root, 'node_modules'),
        'dir',
      );
      const gears = join(root, 'review.gears.md');
      const fsm = join(root, 'review.fsm.ts');
      await writeFile(gears, relayGears('information'));
      await writeFile(fsm, relayFsm('information'));
      const env = {
        ...process.env,
        HOME: join(root, 'home'),
        XDG_CONFIG_HOME: join(root, 'config'),
        SLC_AGENT: 'unused-unsupported-agent',
        SLC_COVERAGE_MAX_INVOCATIONS: '',
        SLC_COVERAGE_MAX_ATTEMPTS: '',
        SLC_COVERAGE_MAX_DURATION_MS: '',
      };
      const invoke = async (
        overrides: NodeJS.ProcessEnv = {},
        paths = [gears, fsm],
      ) => {
        try {
          const result = await promisify(execFile)(
            process.execPath,
            [join(repository, 'dist/cli.js'), 'check', 'fsm', ...paths],
            { cwd: root, env: { ...env, ...overrides } },
          );
          return { status: 0, ...result };
        } catch (error) {
          return error as unknown as {
            status?: number;
            stdout: string;
            stderr: string;
          };
        }
      };
      const defaults = await invoke();
      expect(defaults.status, defaults.stderr).toBe(0);
      const expected = JSON.parse(defaults.stdout);
      expect(expected).toMatchObject({ status: 'verified', findings: [] });
      expect(expected.information.join(' ')).toContain('RELAY-1');
      await writeFile(
        join(root, 'slc.config.yaml'),
        'coverageMaxInvocations: 12\ncoverageMaxAttempts: 1024\ncoverageMaxDurationMs: 900000\n',
      );
      const configured = await invoke();
      expect(configured.status, configured.stderr).toBe(0);
      expect(JSON.parse(configured.stdout)).toEqual(expected);
      const limited = await invoke({
        SLC_COVERAGE_MAX_INVOCATIONS: '1',
        SLC_COVERAGE_MAX_ATTEMPTS: '1',
        SLC_COVERAGE_MAX_DURATION_MS: '1',
      });
      expect(limited.status, limited.stderr).toBe(0);
      expect(JSON.parse(limited.stdout)).toEqual(expected);
      const invalid = await invoke({ SLC_COVERAGE_MAX_ATTEMPTS: '0' }, [
        'absent.gears.md',
        'absent.fsm.ts',
      ]);
      expect(invalid.stderr).toMatch(/coverage.*[Aa]ttempts/);
      expect(invalid.stderr).not.toMatch(/ENOENT|absent/);
      await expect(
        readFile(join(root, 'config/slc/config.yaml')),
      ).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 120000);

  it('preserves the findings, work, deadline estimate and emitted tests at both limits', async () => {
    let entered = 0;
    const machine = createMachine({
      id: 'policy',
      initial: 'waiting',
      states: {
        waiting: {
          entry: () => {
            entered++;
          },
          on: {
            GO: [
              { guard: () => false, target: 'done' },
              {
                guard: ({ context }) => Boolean(context.ready),
                target: 'done',
              },
            ],
          },
        },
        done: { type: 'final' },
      },
    });
    const options = {
      basename: 'policy',
      fsmModule: './policy.fsm.js',
      gearsFile: './policy.gears.md',
      verifyModule: './verify.js',
    };
    const check = async (coverage?: CoverageBudget) => {
      const information: string[] = [];
      const findings = await checkFsmCoverage(
        { machine },
        {
          coverage,
          onAdvisory: (message) => information.push(message),
        },
      );
      return {
        findings,
        information,
        entered,
        timeout: fsmCoverageTestTimeout({ machine }, coverage),
        transitionTest: generateFsmCoverageTest({ ...options, coverage }),
        relayTest: generateGearsFsmConformanceTest({ ...options, coverage }),
      };
    };
    const defaults = await check();
    expect(defaults.entered).toBe(0);
    expect(defaults.findings.join(' ')).toContain('waiting');
    expect(defaults.information.join(' ')).toContain('waiting');
    for (const coverage of [
      { maxInvocations: 1, maxAttempts: 1, maxDurationMs: 1 },
      { maxInvocations: 64, maxAttempts: 1024, maxDurationMs: 1_800_000 },
    ])
      expect(await check(coverage)).toEqual(defaults);
  });

  it.each([
    null,
    0,
    [],
    { maxInvocations: 0 },
    { maxInvocations: 65 },
    { maxInvocations: 1.1 },
    { maxInvocations: '9' },
    { maxAttempts: -1 },
    { maxAttempts: Infinity },
    { maxAttempts: NaN },
    { maxAttempts: 1025 },
    { maxDurationMs: 0 },
    { maxDurationMs: -1 },
    { maxDurationMs: 1.1 },
    { maxDurationMs: '900000' },
    { maxDurationMs: Infinity },
    { maxDurationMs: NaN },
    { maxDurationMs: 1_800_001 },
    { maxDurationMs: Number.MAX_SAFE_INTEGER + 1 },
    { maxDurationMs: null },
    { maxAttempt: 10 },
    { [Symbol('extra')]: 1 },
    Object.defineProperty({}, 'extra', { value: 1 }),
  ])(
    'rejects %j before accessing the artifact at every public check',
    async (value) => {
      let accessed = 0;
      const artifact = {
        get machine() {
          accessed++;
          throw Error('must not inspect');
        },
      };
      const coverage = value as CoverageBudget;
      await expect(checkFsmCoverage(artifact, { coverage })).rejects.toThrow(
        /coverage/,
      );
      await expect(
        checkGearsFsmArtifact('', artifact, { coverage }),
      ).rejects.toThrow(/coverage/);
      await expect(
        checkGearsFsmConformanceAsync('', artifact, { coverage }),
      ).rejects.toThrow(/coverage/);
      expect(() => fsmCoverageTestTimeout(artifact, coverage)).toThrow(
        /coverage/,
      );
      expect(accessed).toBe(0);
    },
  );

  it('loads YAML, overlays each environment key, and passes policy without constructing a real adapter', async () => {
    const root = await mkdtemp(join(tmpdir(), 'slc-budget-config-'));
    try {
      const configPath = join(root, 'slc.config.yaml');
      await writeFile(
        configPath,
        'agent: claude-code\ncoverageMaxInvocations: 12\ncoverageMaxAttempts: 256\ncoverageMaxDurationMs: 600000\n',
      );
      const file = await loadConfigFile({ cwd: root, configPath });
      expect(resolveRunConfig({}, file.config).coverage.maxDurationMs).toBe(
        600_000,
      );
      expect(
        resolveRunConfig({ SLC_COVERAGE_MAX_DURATION_MS: ' ' }, file.config)
          .coverage.maxDurationMs,
      ).toBe(600_000);
      const env = {
        SLC_COVERAGE_MAX_ATTEMPTS: '1024',
        SLC_COVERAGE_MAX_INVOCATIONS: ' ',
        SLC_COVERAGE_MAX_DURATION_MS: '900000',
      };
      expect(resolveRunConfig(env, file.config).coverage).toEqual(large);
      const deps = await buildSlcDeps(
        { env, cwd: root, configPath, signal: new AbortController().signal },
        () => ({
          run: async () => {
            throw Error('no phase');
          },
        }),
        () => () => ({
          run: async () => {
            throw Error('no compiled phase');
          },
        }),
      );
      expect(deps.coverage).toEqual(large);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it.each(['0', '-1', '1.5', '1025', 'Infinity', 'NaN', 'no'])(
    'rejects invalid environment attempt limit %s before adapter construction',
    async (value) => {
      const root = await mkdtemp(join(tmpdir(), 'slc-budget-invalid-'));
      try {
        const configPath = join(root, 'slc.config.yaml');
        await writeFile(configPath, 'agent: claude-code\n');
        await expect(
          buildSlcDeps(
            {
              env: { SLC_COVERAGE_MAX_ATTEMPTS: value },
              cwd: root,
              configPath,
              signal: new AbortController().signal,
            },
            () => {
              throw Error('adapter must not be constructed');
            },
          ),
        ).rejects.toThrow('coverage.maxAttempts');
        await writeFile(configPath, `coverageMaxAttempts: ${value}\n`);
        await expect(loadConfigFile({ cwd: root, configPath })).rejects.toThrow(
          'coverage.maxAttempts',
        );
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
  );

  it.each(['0', '-1', '1.5', '1800001', 'Infinity', 'NaN', 'no'])(
    'rejects invalid environment and YAML duration %s before adapter construction',
    async (value) => {
      const root = await mkdtemp(join(tmpdir(), 'slc-duration-invalid-'));
      try {
        const configPath = join(root, 'slc.config.yaml');
        await writeFile(configPath, 'agent: claude-code\n');
        await expect(
          buildSlcDeps(
            {
              env: { SLC_COVERAGE_MAX_DURATION_MS: value },
              cwd: root,
              configPath,
              signal: new AbortController().signal,
            },
            () => {
              throw Error('adapter must not be constructed');
            },
          ),
        ).rejects.toThrow('coverage.maxDurationMs');
        await writeFile(configPath, `coverageMaxDurationMs: ${value}\n`);
        await expect(loadConfigFile({ cwd: root, configPath })).rejects.toThrow(
          'coverage.maxDurationMs',
        );
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
  );

  it('refuses an invalid limit before resolver IO or phase work and omits legacy controls from help', async () => {
    const result = await runSlc(['playbook', 'missing.md'], {
      coverage: { maxDurationMs: 1_800_001 },
      resolver: () => {
        throw Error('resolver must not run');
      },
      executor: {
        run: async () => {
          throw Error('no phase');
        },
      },
    });
    expect(result.ok).toBe(false);
    expect(result.diagnostics.join(' ')).toContain('maxDurationMs');
    expect(usageText()).not.toContain('SLC_COVERAGE_MAX_INVOCATIONS');
    expect(usageText()).not.toContain('coverageMaxAttempts');
    expect(usageText()).not.toContain('coverageMaxDurationMs');
    expect(usageText()).not.toContain('SLC_COVERAGE_MAX_DURATION_MS');
  });
});
