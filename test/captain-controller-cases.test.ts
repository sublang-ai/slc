// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import assert from 'node:assert/strict';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { CONTROLLER_COMPLETION_V1 } from '../src/controller-contract-value.js';
import {
  checkFsmCoverage,
  checkGearsFsmArtifact,
  loadFsmModule,
} from '../src/verify.js';
import { readCaptainFixtures } from './captain-controller-fixture.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const contract = { controllerCompletionContract: CONTROLLER_COMPLETION_V1 };
const statuses = ['ok', 'rejected', 'failed'] as const;
const decisionFields = {
  respond: ['text'],
  recover: [],
  resume: ['playbookId'],
  start: ['playbookId', 'input'],
  switch: ['playbookId', 'input'],
  dismiss: [],
  deliver: [],
  runtime: ['actionId'],
};
const actingDecisions = Object.keys(decisionFields).filter(
  (action) => action !== 'respond',
);
const attachmentOptionalGuard =
  "case 'switch': return onlyKeys(value, ['action', 'playbookId', 'input', 'attachmentIds']) && selectedTarget(context, value.playbookId) && text(value.input) && (!Object.hasOwn(value, 'attachmentIds') || attachments(value.attachmentIds));";
const runtimeGuard =
  "runtime: ({ context, event }) => hasSelection(event, context, 'runtime'),";
const runtimeArm =
  "{ guard: 'runtime', target: 'reporting', actions: 'rememberSettlement' },";

function replaceOnce(source: string, expected: string, replacement: string) {
  expect(source.split(expected)).toHaveLength(2);
  return source.replace(expected, () => replacement);
}

function attachmentGuard(source: string, condition: string): string {
  return replaceOnce(
    source,
    attachmentOptionalGuard,
    attachmentOptionalGuard.replace(
      "(!Object.hasOwn(value, 'attachmentIds') || attachments(value.attachmentIds))",
      () => `(${condition})`,
    ),
  );
}

function optionalAttachments(source: string): string {
  const attachmentField =
    '`attachmentIds: <unique array of supplied opaque asset identifiers>`';
  const requiredFields =
    'Output shall include `playbookId: <stable catalog id>` and `input: <one nonempty complete standalone request>`';
  const clause = `${requiredFields}, and may include ${attachmentField}.`;
  expect(source.split(clause)).toHaveLength(3);
  return source.replaceAll(
    clause,
    () => `The selection may include ${attachmentField}. ${requiredFields}.`,
  );
}

function expectDecisionFailures(
  findings: string[],
  action: string,
  problem: string,
): void {
  for (const status of statuses) {
    expect(findings).toContain(
      `state deciding: controller result "${action}" (settlement ${status}) ${problem}`,
    );
  }
}

type Completion = Record<string, unknown>;
type Trace = {
  actor: object;
  step: string;
  output?: Completion;
};

// Record XState actions executed during replay. The reporting arms all
// have the same target, so their action labels identify the ordered arm.
function traceRoutes(source: string): string {
  let result =
    'export const coverageTrace: {actor: object; step: string; output?: unknown}[] = [];\n' +
    source;
  for (const action of Object.keys(decisionFields)) {
    const target = action === 'respond' ? 'hub' : 'reporting';
    result = replaceOnce(
      result,
      `{ guard: '${action}', target: '${target}', actions: 'rememberSettlement' },`,
      `{ guard: '${action}', target: '${target}', actions: ['rememberSettlement',
        ({ self, event }) => coverageTrace.push({ actor: self, step: '${action}', output: member(event, 'output') })
      ] },`,
    );
  }
  result = replaceOnce(
    result,
    "id: 'hub',",
    "id: 'hub', entry: ({ self }) => coverageTrace.push({ actor: self, step: 'hub' }),",
  );
  return replaceOnce(
    result,
    "id: 'reporting',",
    "id: 'reporting', exit: ({ self, event }) => coverageTrace.push({ actor: self, step: 'reporting', output: member(event, 'output') }),",
  );
}

function expectRoutes(trace: Trace[], requiredAttachments: boolean): void {
  const actorTraces = new Map<object, Trace[]>();
  for (const entry of trace) {
    const entries = actorTraces.get(entry.actor) ?? [];
    entries.push(entry);
    actorTraces.set(entry.actor, entries);
  }
  const settlements = new Set<Completion>();
  const facts = new Set<unknown>();
  const unresolvedEffects = new Set<unknown>();
  let caseCount = 0;
  for (const [action, fields] of Object.entries(decisionFields)) {
    const expectedStatuses = action === 'respond' ? ['ok'] : statuses;
    const attachments =
      requiredAttachments && (action === 'start' || action === 'switch');
    const expectedFields = [
      'guard',
      'settlement',
      ...fields,
      ...(attachments ? ['attachmentIds'] : []),
    ].sort();
    const decisions = trace.filter(({ step }) => step === action);
    for (const { output } of decisions) {
      assert.ok(output, `${action} completion`);
      expect(Reflect.ownKeys(output)).toHaveLength(expectedFields.length);
      expect(Object.keys(output).sort()).toEqual(expectedFields);
      expect(output.guard).toBe(action);
      const settlement = output.settlement as Completion;
      expect(expectedStatuses).toContain(settlement.status);
      expect(Reflect.ownKeys(settlement)).toHaveLength(3);
      expect(settlement).toStrictEqual({
        status: settlement.status,
        facts: [],
        unresolvedEffects: [],
      });
      if (attachments) {
        expect(output.attachmentIds).toEqual([
          expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
        ]);
      }
    }
    for (const status of expectedStatuses) {
      const completed = decisions.find((entry) => {
        const settlement = entry.output!.settlement as Completion;
        const steps = actorTraces.get(entry.actor)!;
        return (
          settlement.status === status &&
          steps.at(-1)?.step === 'hub' &&
          steps.indexOf(entry) < steps.length - 1
        );
      });
      assert.ok(
        completed?.output,
        `${action} with settlement ${status} returned to the hub`,
      );
      const settlement = completed.output.settlement as Completion;
      settlements.add(settlement);
      facts.add(settlement.facts);
      unresolvedEffects.add(settlement.unresolvedEffects);
      caseCount++;

      const steps = actorTraces.get(completed.actor)!;
      const route = steps.slice(steps.indexOf(completed) + 1);
      if (action === 'respond') {
        expect(route.map(({ step }) => step)).toEqual(['hub']);
      } else {
        expect(route.map(({ step }) => step)).toEqual(['reporting', 'hub']);
        expect(route[0]?.output).toStrictEqual({ guard: 'done' });
      }
    }
  }
  expect(settlements.size).toBe(caseCount);
  expect(facts.size).toBe(caseCount);
  expect(unresolvedEffects.size).toBe(caseCount);
}

describe('recorded Captain controller completion cases', () => {
  let root: string;
  let gears: string;
  let source: string;
  let nextFile = 0;

  async function stage(sourceText: string) {
    const path = join(root, `captain-${nextFile++}.fsm.ts`);
    await writeFile(path, sourceText);
    return loadFsmModule(path);
  }

  async function check(sourceText: string, gearsText = gears) {
    return checkGearsFsmArtifact(gearsText, await stage(sourceText), {
      ...contract,
      sourceText,
    });
  }

  beforeAll(async () => {
    const fixture = await readCaptainFixtures();
    gears = fixture.gears.toString('utf8');
    source = fixture.reconciled.toString('utf8');
    root = await mkdtemp(join(tmpdir(), 'slc-controller-cases-'));
    await symlink(
      join(repo, 'node_modules'),
      join(root, 'node_modules'),
      'junction',
    );
    await writeFile(join(root, 'package.json'), '{"type":"module"}');
  });

  afterAll(async () => {
    if (root !== undefined) await rm(root, { recursive: true, force: true });
  });

  it.each([
    { wording: 'declared attachment fields', declaredAttachments: true },
    { wording: 'optional attachment guidance', declaredAttachments: false },
  ])(
    'drives every decision arm and return with $wording',
    async ({ declaredAttachments }) => {
      const sourceText = traceRoutes(
        declaredAttachments
          ? attachmentGuard(
              source,
              "Object.hasOwn(value, 'attachmentIds') && attachments(value.attachmentIds) && value.attachmentIds.length === 1",
            )
          : optionalAttachments(source),
      );
      const artifact = (await stage(sourceText)) as { coverageTrace: Trace[] };
      const findings = await checkGearsFsmArtifact(
        declaredAttachments ? gears : optionalAttachments(gears),
        artifact,
        { ...contract, sourceText },
      );
      expect(findings).toEqual([]);
      expectRoutes(artifact.coverageTrace, declaredAttachments);
    },
  );

  it('requires the GEARS result map to agree with the optional attachment wording', async () => {
    const findings = await check(optionalAttachments(source));
    expect(findings).toEqual([
      expect.stringMatching(
        /^captain-5: FSM domain result contract .* is not GEARS Results /,
      ),
    ]);
    for (const action of ['start', 'switch']) {
      expect(findings[0]).toMatch(
        new RegExp(`\\["${action}","[^"]+ The selection may include`),
      );
    }
  });

  it.each([
    {
      attachmentCase: 'requires presence under optional wording',
      declared: false,
      guard:
        "Object.hasOwn(value, 'attachmentIds') && attachments(value.attachmentIds)",
    },
    {
      attachmentCase: 'requires omission under a declared field',
      declared: true,
      guard: "!Object.hasOwn(value, 'attachmentIds')",
    },
    {
      attachmentCase: 'requires a string under a declared field',
      declared: true,
      guard: "typeof value.attachmentIds === 'string'",
    },
    {
      attachmentCase: 'requires two identifiers under a declared field',
      declared: true,
      guard:
        'attachments(value.attachmentIds) && value.attachmentIds.length === 2',
    },
  ])('refuses a guard that $attachmentCase', async ({ declared, guard }) => {
    const findings = await check(
      attachmentGuard(declared ? source : optionalAttachments(source), guard),
      declared ? gears : optionalAttachments(gears),
    );
    for (const action of ['start', 'switch']) {
      expectDecisionFailures(
        findings,
        action,
        'has no reachable accepting transition',
      );
    }
  });

  it('refuses runtime with its guard disabled', async () => {
    const findings = await check(
      replaceOnce(source, runtimeGuard, 'runtime: () => false,'),
    );
    expectDecisionFailures(
      findings,
      'runtime',
      'has no reachable accepting transition',
    );
  });

  it('refuses runtime shadowed by a prior arm to the same reporting target', async () => {
    const findings = await check(
      replaceOnce(
        source,
        "recover: ({ context, event }) => hasSelection(event, context, 'recover'),",
        "recover: ({ context, event }) => hasSelection(event, context, 'recover') || hasSelection(event, context, 'runtime'),",
      ),
    );
    expectDecisionFailures(
      findings,
      'recover',
      'selects direct arm 1, already selected by result "runtime"',
    );
  });

  it('refuses runtime selecting a different ordered arm for rejected settlement', async () => {
    // Both arms report and return to the hub. The alternate arm becomes
    // available only after the public turn reaches the decision invocation.
    const reachedContext = replaceOnce(
      replaceOnce(
        source,
        '  parsedDecision?: ParsedActingDecision;',
        '  enteredTurn?: boolean;\n  parsedDecision?: ParsedActingDecision;',
      ),
      '    bossText: event.bossText,',
      '    bossText: event.bossText,\n    enteredTurn: true,',
    );
    const changedGuard = replaceOnce(
      reachedContext,
      runtimeGuard,
      runtimeGuard +
        "\n    rejectedRuntime: ({ context, event }) => context.enteredTurn === true && hasSelection(event, context, 'runtime') && settlementFrom(member(event, 'output'))?.status === 'rejected',",
    );
    const findings = await check(
      replaceOnce(
        changedGuard,
        runtimeArm,
        "{ guard: 'rejectedRuntime', target: 'reporting', actions: 'rememberSettlement' },\n          " +
          runtimeArm,
      ),
    );
    expect(
      findings.filter((finding) =>
        finding.startsWith('state deciding: controller result "runtime"'),
      ),
    ).toEqual([
      'state deciding: controller result "runtime" (settlement rejected) selects direct arm 7, expected 8 for this result',
    ]);
  });

  it('refuses reporting that parks instead of returning to the hub', async () => {
    const sourceText = replaceOnce(
      source,
      "always: { guard: 'missingSettlement', target: 'failed' },",
      "always: { target: 'failed' },",
    );
    const findings = await checkFsmCoverage(await stage(sourceText), {
      ...contract,
      sourceText,
      coverage: { maxAttempts: 4 },
    });
    for (const action of actingDecisions) {
      expectDecisionFailures(
        findings,
        action,
        'reached neither the session hub nor a shutdown final',
      );
    }
  });

  it('refuses runtime requiring the undeclared second action key', async () => {
    const findings = await check(
      replaceOnce(
        source,
        runtimeGuard,
        `runtime: ({ context, event }) => {
      const output = member(event, 'output');
      if (!record(output)) return false;
      const { action, ...completion } = output;
      return action === 'runtime' && hasSelection({ output: completion }, context, 'runtime');
    },`,
      ),
    );
    expectDecisionFailures(
      findings,
      'runtime',
      'has no reachable accepting transition',
    );
  });

  it('charges the settlement cases of each result to one attempt budget', async () => {
    const findings = await checkFsmCoverage(await stage(source), {
      ...contract,
      sourceText: source,
      coverage: { maxAttempts: 2 },
    });
    for (const key of actingDecisions) {
      expect(findings).toContainEqual(
        expect.stringMatching(
          new RegExp(`deciding.*"${key}".*failed.*unverified.*2-attempt`, 'i'),
        ),
      );
    }
    expect(findings.join('\n')).not.toMatch(
      /deciding.*(?:respond|settlement (?:ok|rejected))/i,
    );
  });

  it('identifies a case left unverified by the invocation limit', async () => {
    const findings = await checkFsmCoverage(await stage(source), {
      ...contract,
      sourceText: source,
      coverage: { maxInvocations: 1 },
    });
    expect(findings).toContainEqual(
      expect.stringMatching(
        /(?=.*deciding)(?=.*"start")(?=.*\bok\b)(?=.*unverified)(?=.*1-invocation)/i,
      ),
    );
    expect(findings.join('\n')).not.toMatch(/deciding.*"respond"/i);
  });
});
