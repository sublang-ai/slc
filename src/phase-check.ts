// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import {
  checkExceptionCategory,
  checkFailureCategory,
  type CheckFailureCategory,
} from './check-report.js';
import { messageOf } from './errors.js';
import { watchProtectedPaths, type MechanicalReview } from './execution.js';

interface CheckRefusal {
  reasons: string[];
  category: CheckFailureCategory;
}

/** Apply final protected-input observations to a required check's outcome. */
export async function auditPhaseCheck(
  unchanged: (() => Promise<string[]>) | undefined,
  refusal: CheckRefusal | undefined,
  signal?: AbortSignal,
): Promise<CheckRefusal | undefined> {
  try {
    const changes = await unchanged?.();
    if (changes?.length) return { reasons: changes, category: 'artifact' };
    if (refusal === undefined && signal?.aborted)
      return { reasons: [messageOf(signal.reason)], category: 'canceled' };
    return refusal;
  } catch (error) {
    // This error came from host filesystem observation.
    const message = error instanceof Error ? error.message : String(error);
    return {
      reasons: [
        ...(refusal?.reasons ?? []),
        `protected-input audit could not finish: ${message}`,
      ],
      category:
        refusal?.category ?? (signal?.aborted ? 'canceled' : 'checker-failed'),
    };
  }
}

/** Preserve the outcome of a required phase check through its final input audit. */
export async function verifyPhaseCheck(
  check: MechanicalReview,
  protectedPaths: readonly string[] | undefined,
  description: string,
  signal?: AbortSignal,
): Promise<CheckRefusal | undefined> {
  const exception = (error: unknown) => {
    const message = messageOf(error);
    return {
      reasons: [`${description} could not run: ${message}`],
      category: checkExceptionCategory(message, signal),
    };
  };
  try {
    const unchanged =
      protectedPaths && (await watchProtectedPaths(protectedPaths));
    let refusal;
    try {
      const findings = await check();
      if (findings.length)
        refusal = {
          reasons: [...findings],
          category: checkFailureCategory(findings),
        };
    } catch (error) {
      refusal = exception(error);
    }
    return auditPhaseCheck(unchanged, refusal, signal);
  } catch (error) {
    return exception(error);
  }
}
