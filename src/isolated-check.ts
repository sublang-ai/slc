// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
import type { RuntimePaths } from './verify-typescript.js';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { existsSync } from 'node:fs';
import { fork } from 'node:child_process';

/** Native permissions and a private complete-report capability isolate every check. */
export async function isolatedCheck(
  job: string,
  args: unknown[],
  signal?: AbortSignal,
  recordControllerEvidence?: (evidence: string) => void,
  onAdvisory?: (finding: string) => void,
  runtime?: RuntimePaths,
  onFault?: (finding: string) => void,
): Promise<string[]> {
  signal?.throwIfAborted();
  if (!process.allowedNodeEnvironmentFlags.has('--allow-net')) {
    const reason =
      'environment: compiler verification requires Node >=25.5.0 with native network permissions; upgrade Node before compiling';
    onFault?.(reason);
    return [reason];
  }
  const built = new URL('./verification-worker.js', import.meta.url),
    workerUrl = existsSync(built)
      ? built
      : new URL('../dist/verification-worker.js', import.meta.url);
  const scratch = await mkdtemp(join(tmpdir(), 'slc-check-'));
  try {
    return await new Promise<string[]>((resolve, reject) => {
      const token = randomUUID(),
        lifecycle = job === 'lifecycle';
      const child = fork(workerUrl, [], {
        execArgv: [
          '--permission',
          '--allow-fs-read=*',
          ...(!lifecycle ? ['--allow-fs-write=' + scratch] : []),
        ],
        serialization: 'advanced',
        stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
        env: {
          ...process.env,
          NODE_OPTIONS: '',
          TMPDIR: scratch,
          TEMP: scratch,
          TMP: scratch,
        },
      });
      let stderr = '',
        settled = false,
        foreignMessages = 0;
      child.stderr?.on('data', (data) => (stderr += String(data)));
      const end = (error?: unknown, findings?: string[]) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        void (async () => {
          if (child.exitCode === null && child.signalCode === null)
            await new Promise<void>((done) => {
              child.once('exit', () => done());
              child.kill('SIGKILL');
            });
          if (findings === undefined) reject(error);
          else resolve(findings);
        })().catch(reject);
      };
      const abort = () => end(signal?.reason);
      const limit = 300_000;
      let success: (() => void) | undefined;
      const timer = setTimeout(() => {
        if (success)
          return end(undefined, [
            `artifact: checked file kept the worker running past the ${limit}ms verification deadline`,
          ]);
        end(
          new Error(
            `checker-failed: isolated verification exceeded ${limit}ms`,
          ),
        );
      }, limit);
      child.on('message', (raw: unknown) => {
        const value =
          raw && typeof raw === 'object'
            ? (raw as Record<string, unknown>)
            : undefined;
        if (
          !value ||
          value.schema !== 'sublang.slc.check-report.v1' ||
          value.token !== token ||
          value.job !== job ||
          value.status !== 'completed' ||
          !Array.isArray(value.findings) ||
          !value.findings.every((finding) => typeof finding === 'string') ||
          !Array.isArray(value.faults) ||
          !value.faults.every((fault) => typeof fault === 'string') ||
          !Array.isArray(value.information) ||
          !value.information.every((finding) => typeof finding === 'string') ||
          !Array.isArray(value.observations)
        ) {
          if (++foreignMessages > 64)
            end(
              new Error(
                'checker-failed: artifact exhausted the unrelated IPC message limit',
              ),
            );
          return;
        }
        const findings = value.findings as string[];
        const information = value.information as string[];
        if (
          lifecycle &&
          !findings.length &&
          !['initialize', 'dispose'].every((operation) =>
            (value.observations as Record<string, unknown>[]).some(
              (item) =>
                item.operation === operation && item.status === 'passed',
            ),
          )
        ) {
          end(new Error('checker-failed: incomplete lifecycle report'));
          return;
        }
        if (settled) return;
        const faults = value.faults;
        const finish = () => {
          try {
            for (const fault of faults) onFault?.(fault);
            for (const finding of information) onAdvisory?.(finding);
            if (
              !findings.length &&
              typeof value.controllerEvidence === 'string'
            )
              recordControllerEvidence?.(value.controllerEvidence);
            end(undefined, findings);
          } catch (error) {
            end(error);
          }
        };
        // A file can start more work even in its own beforeExit listener.
        // A later authenticated failure supersedes provisional success.
        if (runtime && job !== 'types' && !findings.length) success = finish;
        else finish();
      });
      child.once('error', (error) => end(error));
      child.once('close', (code) => {
        if (settled) return;
        if (!success || code === null)
          return end(
            new Error(
              `checker-failed: worker exited ${code} without a complete authenticated report: ${stderr}`,
            ),
          );
        if (code !== 0)
          return end(undefined, [
            `artifact: checked file set exit code ${code}`,
          ]);
        success();
      });
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
      else child.send({ job, args, token, runtime });
    });
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
