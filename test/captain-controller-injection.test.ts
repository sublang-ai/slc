// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import {
  cp,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  checkGearsFsmArtifact,
  loadFsmModule,
  type CoverageBudget,
} from '@sublang/slc/verify';

import { resolveArtifactControllerContract } from '../src/controller-contract-evidence.js';
import { CONTROLLER_COMPLETION_V1 } from '../src/controller-contract-value.js';
import { reservedSlcPipelineDir } from '../src/resolver.js';
import { readCaptainFixtures } from './captain-controller-fixture.js';

const repo = fileURLToPath(new URL('..', import.meta.url));
const statuses = ['ok', 'rejected', 'failed'] as const;
const parsedEntry =
  "PARSED_ACTION: { guard: 'parsedAction', target: 'deciding', actions: 'receiveTurn' },";
const reportingFallback =
  "always: { guard: 'missingSettlement', target: 'failed' },";
const close = {
  type: 'PARSED_ACTION',
  bossText: 'Close delivered',
  decision: { action: 'runtime', actionId: 'close-delivered' },
} satisfies InjectionEvent;
const prefixReply = {
  type: 'PARSED_RESPOND',
  bossText: 'Prefix reply',
} as const;

type InjectionEvent = {
  type: 'PARSED_ACTION';
  bossText: string;
  decision: { action: string } & Record<string, unknown>;
};
type WitnessEvent = typeof prefixReply | InjectionEvent;

function replaceOnce(source: string, expected: string, replacement: string) {
  expect(source.split(expected)).toHaveLength(2);
  return source.replace(expected, () => replacement);
}

function witnessed(source: string, ...sequences: WitnessEvent[][]) {
  const data = {
    schema: 'sublang.slc.coverage-witnesses.v1',
    entries: sequences.map((events) => ({ events })),
  };
  return `${source}\nexport const coverageWitnesses = ${JSON.stringify(data)};\n`;
}

function divertInjectedReport(
  source: string,
  target: 'failed' | 'hub' | 'answeringCommand',
) {
  return replaceOnce(
    source,
    reportingFallback,
    `always: [{ guard: ({ context }) => context.bossText === 'Close delivered', target: '${target}' },
        { guard: 'missingSettlement', target: 'failed' }],`,
  );
}

type Trace = { actor: object; step: string; value?: unknown };

function traceRoutes(source: string, arm = 'runtime') {
  let traced = `${source}
export const coverageTrace: { actor: object; step: string; value?: unknown }[] = [];
function traceInput(actor: object, bossText: string | undefined, input: CaptainInput): CaptainInput {
  coverageTrace.push(input.stateId === 'deciding'
    ? { actor, step: 'decision input', value: { bossText, parsedDecision: input.parsedDecision } }
    : { actor, step: 'reporting input' });
  return input;
}
`;
  traced = replaceOnce(
    traced,
    "input: ({ context }): CaptainInput => ({\n          stateId: 'deciding',",
    `input: ({ context, self }): CaptainInput => traceInput(self, context.bossText, {
          stateId: 'deciding',`,
  );
  traced = replaceOnce(
    traced,
    `{ guard: '${arm}', target: 'reporting', actions: 'rememberSettlement' },`,
    `{ guard: '${arm}', target: 'reporting', actions: ['rememberSettlement',
          ({ self, event }) => coverageTrace.push({ actor: self, step: '${arm} arm', value: member(event, 'output') })] },`,
  );
  traced = replaceOnce(
    traced,
    "input: (): CaptainInput => ({\n          stateId: 'reporting',",
    `input: ({ self }): CaptainInput => traceInput(self, undefined, {
          stateId: 'reporting',`,
  );
  traced = replaceOnce(
    traced,
    "id: 'reporting',",
    "id: 'reporting', exit: ({ self, event }) => coverageTrace.push({ actor: self, step: 'reporting completion', value: member(event, 'output') }),",
  );
  return replaceOnce(
    traced,
    "id: 'hub',",
    "id: 'hub', entry: ({ self }) => coverageTrace.push({ actor: self, step: 'hub' }),",
  );
}

function expectRoutes(trace: Trace[], event: InjectionEvent) {
  const actorTraces = new Map<object, Trace[]>();
  for (const entry of trace) {
    const entries = actorTraces.get(entry.actor) ?? [];
    entries.push(entry);
    actorTraces.set(entry.actor, entries);
  }
  const routes = [...actorTraces.values()].flatMap((steps) =>
    steps.flatMap((step, index) =>
      step.step === 'decision input' && steps[index - 1]?.step === 'hub'
        ? [
            steps
              .slice(index)
              .map(({ step, value }) =>
                value === undefined ? { step } : { step, value },
              ),
          ]
        : [],
    ),
  );
  const { action: guard, ...payload } = event.decision;
  for (const status of statuses) {
    const expectedRoute = [
      {
        step: 'decision input',
        value: { bossText: event.bossText, parsedDecision: event.decision },
      },
      {
        step: `${guard} arm`,
        value: {
          guard,
          ...payload,
          settlement: { status, facts: [], unresolvedEffects: [] },
        },
      },
      { step: 'reporting input' },
      { step: 'reporting completion', value: { guard: 'done' } },
      { step: 'hub' },
    ];
    expect(
      routes,
      `${event.bossText} with ${status} settlement`,
    ).toContainEqual(expectedRoute);
  }
}

function allowInjectedAttachments(source: string) {
  const entry = replaceOnce(
    source,
    "      return !Object.hasOwn(value, 'attachmentIds');",
    '      return true;',
  );
  return replaceOnce(
    entry,
    "  if (parsed.action !== chosen.action || Object.hasOwn(chosen, 'attachmentIds')) return false;",
    `  if (parsed.action !== chosen.action ||
    JSON.stringify('attachmentIds' in parsed ? parsed.attachmentIds : undefined) !==
    JSON.stringify('attachmentIds' in chosen ? chosen.attachmentIds : undefined)) return false;`,
  );
}

function expectInjectionFinding(
  findings: string[],
  result: string,
  detail?: RegExp,
) {
  expect(
    findings.some(
      (finding) =>
        /witness|inject/i.test(finding) &&
        finding.includes(`"${result}"`) &&
        (detail === undefined || detail.test(finding)),
    ),
    findings.join('\n'),
  ).toBe(true);
}

describe('witnessed Captain controller completions', () => {
  let root: string;
  let definitions: string;
  let gears: string;
  let source: string;
  let nextFile = 0;

  beforeAll(async () => {
    const fixtures = await readCaptainFixtures();
    gears = fixtures.gears.toString('utf8');
    source = fixtures.reconciled.toString('utf8');
    root = await mkdtemp(join(tmpdir(), 'slc-controller-injection-'));
    definitions = join(root, 'definitions', 'playbook');
    await Promise.all([
      cp(reservedSlcPipelineDir(), definitions, { recursive: true }),
      symlink(
        join(repo, 'node_modules'),
        join(root, 'node_modules'),
        'junction',
      ),
      writeFile(join(root, 'package.json'), '{"type":"module"}'),
    ]);
    await Promise.all(
      ['gears2fsm.md', 'link.md'].map(async (name) => {
        const path = join(definitions, name);
        await writeFile(
          path,
          `${await readFile(path, 'utf8')}\n\n## Controller completion contract\n\n${CONTROLLER_COMPLETION_V1}\n`,
        );
      }),
    );
  });

  afterAll(async () => {
    if (root !== undefined) await rm(root, { recursive: true, force: true });
  });

  async function check(sourceText: string, coverage?: CoverageBudget) {
    const path = join(root, `captain-${nextFile++}.fsm.ts`);
    const bytes = Buffer.from(sourceText);
    await writeFile(path, bytes);
    const artifact = (await loadFsmModule(path)) as { coverageTrace: Trace[] };
    const controllerCompletionContract =
      await resolveArtifactControllerContract(path, bytes, definitions);
    expect(controllerCompletionContract).toBe(CONTROLLER_COMPLETION_V1);
    const findings = await checkGearsFsmArtifact(gears, artifact, {
      sourceText,
      coverage,
      controllerCompletionContract,
    });
    return { findings, trace: artifact.coverageTrace };
  }

  it('observes the recorded close selection, ordered arm, reporting and return for each status', async () => {
    const { findings, trace } = await check(
      traceRoutes(witnessed(source, [close])),
    );
    expect(findings).toEqual([]);
    expectRoutes(trace, close);
  });

  it('accepts a witnessed arm whose declared target returns directly to the hub', async () => {
    const direct = replaceOnce(
      source,
      "{ guard: 'deliver', target: 'reporting', actions: 'rememberSettlement' }",
      "{ guard: 'deliver', target: 'hub', actions: 'rememberSettlement' }",
    );
    const deliver = { ...close, decision: { action: 'deliver' } };
    expect((await check(witnessed(direct, [deliver]))).findings).toEqual([]);
  });

  it('credits reporting arms reached on ordinary and witnessed failed settlements', async () => {
    const start = source.indexOf('    reporting: {');
    expect(start).toBeGreaterThan(0);
    const done = "{ guard: 'done', target: 'hub' }";
    const reporting = replaceOnce(
      source.slice(start),
      done,
      `{ guard: ({ context, event }) => context.settlementStatus === 'failed' &&
          context.bossText === 'Close delivered' && member(member(event, 'output'), 'guard') === 'done', target: 'hub' },
        { guard: ({ context, event }) => context.settlementStatus === 'failed' &&
          member(member(event, 'output'), 'guard') === 'done', target: 'hub' },
        ${done}`,
    );
    const machine = source.slice(0, start) + reporting;
    // An ordinary failed settlement reaches arm 1. Only the witnessed close reaches arm 0.
    expect((await check(machine)).findings).toEqual([
      'state reporting: onDone arm 0 (target hub) remains unverified after bounded probing',
    ]);
    expect((await check(witnessed(machine, [close]))).findings).toEqual([]);
  });

  it.each([
    ['ignored event', (source: string) => replaceOnce(source, parsedEntry, '')],
    [
      'entry to the failure state',
      (source: string) =>
        replaceOnce(
          source,
          parsedEntry,
          parsedEntry.replace("'deciding'", "'failed'"),
        ),
    ],
    [
      'parked reporting',
      (source: string) => divertInjectedReport(source, 'failed'),
    ],
    [
      'reporting skipped',
      (source: string) => divertInjectedReport(source, 'hub'),
    ],
    [
      'a different prose invocation replacing the closing reply',
      (source: string) => divertInjectedReport(source, 'answeringCommand'),
    ],
    [
      'changed selection',
      (source: string) =>
        replaceOnce(
          source,
          'Object.freeze({ ...event.decision })',
          "Object.freeze(event.decision.action === 'runtime' ? { ...event.decision, actionId: 'changed-close' } : { ...event.decision })",
        ),
    ],
    [
      'a decision invocation input with an undeclared hidden field',
      (source: string) =>
        replaceOnce(
          source,
          'Object.freeze({ ...event.decision })',
          "Object.freeze(Object.defineProperty({ ...event.decision }, 'unexpected', { value: true }))",
        ),
    ],
    [
      'different ordered arm',
      (source: string) =>
        replaceOnce(
          source,
          "recover: ({ context, event }) => hasSelection(event, context, 'recover'),",
          "recover: ({ context, event }) => hasSelection(event, context, 'recover') || (context.parsedDecision?.action === 'runtime' && hasSelection(event, context, 'runtime')),",
        ),
    ],
  ] as const)(
    'refuses %s only when the close is witnessed',
    async (_name, mutate) => {
      const mutant = mutate(source);
      expect((await check(mutant)).findings).toEqual([]);
      const { findings } = await check(witnessed(mutant, [close]));
      expectInjectionFinding(findings, 'runtime');
    },
  );

  it('replays each injected event through its own public prefix', async () => {
    const first = { ...close, bossText: 'First close' };
    const second = { ...close, bossText: 'Second close' };
    const prefixedSource = replaceOnce(
      source,
      "typeof event.bossText === 'string' && isParsedActingDecision(event.decision, context),",
      `typeof event.bossText === 'string' && isParsedActingDecision(event.decision, context) &&
        (event.bossText !== 'First close' || context.bossText === 'Prefix reply') &&
        (event.bossText !== 'Second close' || context.bossText === 'First close'),`,
    );
    const { findings, trace } = await check(
      traceRoutes(
        witnessed(prefixedSource, [close], [prefixReply, first, second]),
      ),
    );
    expect(findings).toEqual([]);
    for (const event of [close, first, second]) expectRoutes(trace, event);
  });

  it('preserves supplied optional attachment IDs', async () => {
    const deliver = {
      ...close,
      bossText: 'Deliver these attachments',
      decision: {
        action: 'deliver',
        attachmentIds: [`sha256:${'1'.repeat(64)}`, `sha256:${'a'.repeat(64)}`],
      },
    };
    const { findings, trace } = await check(
      traceRoutes(
        witnessed(allowInjectedAttachments(source), [deliver]),
        'deliver',
      ),
    );
    expect(findings).toEqual([]);
    expectRoutes(trace, deliver);
  });

  it.each([
    ['missing', {}],
    ['invalid', { attachmentIds: ['invalid-id'] }],
  ] as const)(
    'refuses a witnessed selection with %s required attachment evidence',
    async (_name, attachments) => {
      const start = {
        ...close,
        bossText: 'Start the playbook',
        decision: {
          action: 'start',
          playbookId: 'coverage-child-playbook',
          input: 'Handle this request',
          ...attachments,
        },
      };
      // The runtime accepts these inputs so replay must enforce the declared payload.
      const permissive = replaceOnce(
        allowInjectedAttachments(source),
        "typeof id === 'string' && /^sha256:[0-9a-f]{64}$/.test(id)",
        "typeof id === 'string'",
      );
      const { findings } = await check(witnessed(permissive, [start]));
      expectInjectionFinding(findings, 'start');
    },
  );

  it('charges prefix invocations to the witnessed case limit', async () => {
    const { findings } = await check(witnessed(source, [prefixReply, close]), {
      maxInvocations: 2,
    });
    expectInjectionFinding(
      findings,
      'runtime',
      /(?=.*unverified)(?=.*2-invocation)/i,
    );
  });

  it('charges witnessed cases to the same attempt limit as ordinary runtime cases', async () => {
    const { findings } = await check(witnessed(source, [close]), {
      maxAttempts: 5,
    });
    expect(findings).toHaveLength(1);
    expectInjectionFinding(
      findings,
      'runtime',
      /settlement failed.*unverified.*5-attempt/i,
    );
  });
});
