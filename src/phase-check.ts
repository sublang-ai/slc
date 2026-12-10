// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import {
  checkExceptionCategory,
  checkFailureCategory,
  type CheckFailureCategory,
} from './check-report.js';
import { messageOf } from './errors.js';
import { watchProtectedPaths, type MechanicalReview } from './execution.js';

/** Preserve the outcome of a required phase check through its final input audit. */
export async function verifyPhaseCheck(
  check: MechanicalReview,
  protectedPaths: readonly string[] | undefined,
  description: string,
  signal?: AbortSignal,
): Promise<{ reasons: string[]; category: CheckFailureCategory } | undefined> {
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
    // An observed mutation takes precedence even when the checker threw.
    const changes = await unchanged?.();
    return changes?.length
      ? { reasons: changes, category: 'artifact' }
      : refusal;
  } catch (error) {
    return exception(error);
  }
}
