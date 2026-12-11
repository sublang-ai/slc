// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

/**
 * FSM transition-coverage verification for a compiled `playbook` artifact
 * (verification-6; DR-009).
 *
 * {@link checkFsmCoverage} drives the artifact's machine with scripted Captain
 * and nested-playbook actors and returns findings when a declared transition
 * is not reachable: every ordinary Captain result key must fire a transition
 * out (with `needsBossReply` suspending in the Boss-reply wait state and
 * resuming on `BOSS_REPLY`), every controller action must return to its session
 * hub or shutdown final without a wait, nested calls must transition on success
 * and failure, every `onError` arm must land on its target, every
 * `BOSS_INTERRUPT` target must be enterable, and guard-free root entry events
 * must transition.
 * Context-dependent `onDone` arms that a jumped-in actor cannot satisfy are
 * covered by deterministic guard-satisfiability probing — candidate values
 * mined from the guard's own source — so an unsatisfiable arm is still flagged.
 * The checker needs only the artifact and `xstate`; the emitted per-artifact
 * test runs it beside the artifacts. See specs/packages/verification.md.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual, types as utilTypes } from 'node:util';

import { createActor, fromPromise } from 'xstate';

import {
  CONTROLLER_COMPLETION_V1,
  resolveControllerCompletionContract,
  type ControllerCompletionContract,
} from './controller-contract-value.js';
import {
  AWAIT_BOSS_REPLY_STATE,
  BOSS_REPLY_EVENT,
  INTERRUPT_EVENT,
  NEEDS_BOSS_REPLY,
  VERIFY_MODULE,
  controllerDecisionNearMiss,
  enumerateCaptainStates,
  enumeratePlaybookStates,
  enumerateScriptStates,
  initialStateTarget,
  isControllerDecisionResult,
  isControllerMachine,
  loadFsmModule,
  normalizeArms,
  prepareGearsFsmConformance,
  findConcurrentRoleSets,
  ReachedLiteralChildChecks,
  type GearsFsmConformanceOptions,
  resolveArtifactSchemaForVerification,
  usesKeyedBossQuestionContext,
  type CaptainState,
  type MachineConfigLike,
} from './verify.js';

/** The `gears2fsm`-mandated captain actor name a machine declares. */
export const CAPTAIN_ACTOR = 'captain';

/** Finite per-target search limits; omission retains historical defaults. */
export interface CoverageBudget {
  maxInvocations?: number;
  maxAttempts?: number;
  /**
   * Duration ceiling in milliseconds: 1..1,800,000; default 300,000.
   * Smaller derived allowances and caller timeouts still apply.
   */
  maxDurationMs?: number;
}

/** Validate before artifact access and return an independent immutable policy. */
export function resolveCoverageBudget(
  value: CoverageBudget = {},
): Readonly<Required<CoverageBudget>> {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new TypeError('coverage must be an object');
  for (const key of Reflect.ownKeys(value))
    if (
      key !== 'maxInvocations' &&
      key !== 'maxAttempts' &&
      key !== 'maxDurationMs'
    )
      throw new TypeError(`Unknown coverage budget key: ${String(key)}`);
  const {
    maxInvocations = 8,
    maxAttempts = 64,
    maxDurationMs = 300_000,
  } = value;
  for (const [key, limit, cap] of [
    ['maxInvocations', maxInvocations, 64],
    ['maxAttempts', maxAttempts, 1024],
    ['maxDurationMs', maxDurationMs, 1_800_000],
  ] as const) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > cap)
      throw new RangeError(
        `coverage.${key} must be an integer from 1 to ${cap}`,
      );
  }
  return Object.freeze({ maxInvocations, maxAttempts, maxDurationMs });
}

interface CoverageWitness {
  input?: Record<string, unknown>;
  events: Record<string, unknown>[];
}

interface CoverageRun {
  machineInput?: Record<string, unknown>;
  witnesses: readonly CoverageWitness[];
  coverage: Readonly<Required<CoverageBudget>>;
  controllerCompletionContract: ControllerCompletionContract;
  controllerMachine?: boolean;
  literalChecks?: ReachedLiteralChildChecks;
  controllerCase?: string;
  artifactSchema?: 1 | 3;
  questionFindings: Set<string>;
  declaredResultValues: readonly unknown[];
  declaredMisses: WeakMap<InvokeLike, Map<number, DeclaredMiss[]>>;
  machineInputs: WeakMap<MachineConfigLike, CoverageMachineInput>;
  signal?: AbortSignal;
  deadline: number;
  lastYield: number;
  actors: Set<{ stop(): unknown }>;
}

// Each check owns its resources, including concurrent checks and async actor
// callbacks. No current-run variable is shared between invocations.
const coverageRuns = new AsyncLocalStorage<CoverageRun>();

/** Incomplete coverage is not an unsatisfiable transition or Source question. */
export class FsmCoverageDeadlineError extends Error {
  constructor(controllerCase?: string) {
    super(
      controllerCase === undefined
        ? 'FSM transition coverage incomplete: cooperative deadline exceeded'
        : `${controllerCase} unverified: cooperative deadline exceeded (maxDurationMs)`,
    );
    this.name = 'FsmCoverageDeadlineError';
  }
}

function coverageCheckpoint(): void {
  const run = coverageRuns.getStore();
  run?.signal?.throwIfAborted();
  if (run !== undefined && performance.now() >= run.deadline)
    throw new FsmCoverageDeadlineError(run.controllerCase);
}

/** Deliver pending cancellation between bounded blocks of synchronous work. */
async function coverageYield(force = false): Promise<void> {
  coverageCheckpoint();
  const run = coverageRuns.getStore();
  if (run !== undefined && (force || performance.now() - run.lastYield >= 8)) {
    try {
      await delay(0, undefined, { signal: run.signal });
    } finally {
      coverageCheckpoint();
    }
    run.lastYield = performance.now();
  }
}

function trackCoverageActor<T extends { stop(): unknown }>(actor: T): T {
  const run = coverageRuns.getStore();
  if (run !== undefined) {
    run.actors.add(actor);
    const stop = actor.stop.bind(actor);
    actor.stop = () => {
      try {
        return stop();
      } finally {
        run.actors.delete(actor);
      }
    };
  }
  return actor;
}

/** Release every actor without replacing an already propagating failure. */
function stopCoverageActors(
  actors: Iterable<{ stop(): unknown }>,
  preserveFailure: boolean,
): void {
  let failed = false;
  let firstError: unknown;
  for (const actor of actors) {
    try {
      actor.stop();
    } catch (error) {
      if (!failed) firstError = error;
      failed = true;
    }
  }
  if (failed && !preserveFailure) throw firstError;
}

/** The minimal machine surface the coverage driver needs. */
interface MachineLike {
  config: MachineConfigLike & { id?: string };
  provide(implementations: { actors: Record<string, unknown> }): MachineLike;
  /** XState exposes `setup()`-registered guards and actions here. */
  implementations?: {
    guards?: Record<string, unknown>;
    actions?: Record<string, unknown>;
  };
  /** XState's resolved state nodes expose the actual invocation actor ids. */
  root?: ResolvedStateNodeLike;
}

interface InvokeLike {
  id?: string;
  src?: unknown;
  input?: (arg: { context: Record<string, unknown> }) => unknown;
  onDone?: unknown;
  onError?: unknown;
}

interface StateNodeLike {
  id?: string;
  meta?: { playbook?: { stateId?: unknown } };
  type?: string;
  tags?: string | readonly string[];
  initial?: MachineConfigLike['initial'];
  states?: Record<string, StateNodeLike>;
  invoke?: InvokeLike | readonly InvokeLike[];
  onDone?: unknown;
  on?: Record<string, unknown>;
  after?: unknown;
  entry?: unknown;
  exit?: unknown;
}

interface ResolvedStateNodeLike {
  id?: string;
  states?: Record<string, ResolvedStateNodeLike>;
  invoke?: InvokeLike[];
}

interface StateRef {
  key: string;
  path: readonly string[];
  configId?: string;
  stableId: string;
  state: StateNodeLike;
  parent?: StateRef;
}

interface CaptainRef {
  binding: CaptainState;
  invocation: InvokeLike;
  invocationIndex: number;
  ref: StateRef;
}

interface PlaybookRef {
  invocation: InvokeLike;
  invocationIndex: number;
  ref: StateRef;
}

interface DynamicPlaybookFields {
  playbookIdContext: string;
  textContext: string;
}

function stateRefKey(ref: StateRef): string {
  return ref.path.join('\u0000');
}

function sameStateRef(
  left: StateRef | undefined,
  right: StateRef | undefined,
): boolean {
  return (
    left !== undefined &&
    right !== undefined &&
    stateRefKey(left) === stateRefKey(right)
  );
}

function captainPublicStateId(captain: CaptainRef): string {
  return captain.binding.stateId || captain.ref.stableId;
}

/** The public interrupt id that enters a leaf's complete structured region. */
function interruptTargetForRef(ref: StateRef, fallback: string): string {
  let ancestor = ref.parent;
  while (ancestor !== undefined) {
    if (ancestor.state.type === 'parallel') return ancestor.stableId;
    ancestor = ancestor.parent;
  }
  return fallback;
}

function captainInterruptTarget(captain: CaptainRef): string {
  return interruptTargetForRef(captain.ref, captainPublicStateId(captain));
}

type GuardArgs = { context: unknown; event: unknown };
type GuardImplementation = (args: GuardArgs, params?: unknown) => unknown;

function invokeGuard(
  guard: GuardImplementation,
  args: GuardArgs,
  ...params: [] | [unknown]
): unknown {
  coverageCheckpoint();
  try {
    return guard(args, ...params);
  } finally {
    coverageCheckpoint();
  }
}

interface ResolvedGuard {
  run(args: GuardArgs): unknown;
  /** Values hidden in an implementation or parameter descriptor seed probing. */
  probeValues: unknown[];
  /** The actual functions and bound parameters behind the ordered predicate. */
  predicates: { implementation: GuardImplementation; params?: unknown }[];
}

/** Scalar values carried by a parameterized XState guard descriptor. */
function descriptorValues(value: unknown, seen = new Set<object>()): unknown[] {
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return [value];
  }
  if (typeof value !== 'object' || value === null || seen.has(value)) return [];
  seen.add(value);
  return Object.values(value).flatMap((item) => descriptorValues(item, seen));
}

/** Resolves inline, named, and parameterized named XState guards. */
function resolveGuard(
  machine: MachineLike,
  guard: unknown,
): ResolvedGuard | undefined {
  if (typeof guard === 'function') {
    const implementation = guard as GuardImplementation;
    return {
      run: (args) => invokeGuard(implementation, args),
      probeValues: minedLiterals(implementation),
      predicates: [{ implementation }],
    };
  }

  const descriptor =
    typeof guard === 'string'
      ? { type: guard, params: undefined }
      : typeof guard === 'object' && guard !== null && 'type' in guard
        ? (guard as { type?: unknown; params?: unknown })
        : undefined;
  if (typeof descriptor?.type !== 'string') return undefined;
  const candidate = machine.implementations?.guards?.[descriptor.type];
  if (typeof candidate !== 'function') return undefined;
  const implementation = candidate as GuardImplementation;
  const params = descriptor.params;
  return {
    run: (args) =>
      invokeGuard(
        implementation,
        args,
        typeof params === 'function'
          ? (params as (args: GuardArgs) => unknown)(args)
          : params,
      ),
    probeValues: [
      ...minedLiterals(implementation),
      ...(typeof params === 'function' ? minedLiterals(params) : []),
      ...descriptorValues(params),
    ],
    predicates: [{ implementation, params }],
  };
}

function guardLabel(guard: unknown): string {
  if (typeof guard === 'string') return guard;
  try {
    return JSON.stringify(guard) ?? String(guard);
  } catch {
    coverageCheckpoint();
    return String(guard);
  }
}

/**
 * Finds the XState machine an `fsm` module exports — the export carrying a
 * `.config.states` and a `.provide` — so the coverage driver can supply the
 * scripted captain.
 *
 * @throws when the module exports no such machine.
 */
export function findMachine(fsmModule: unknown): MachineLike {
  if (typeof fsmModule === 'object' && fsmModule !== null) {
    for (const value of Object.values(fsmModule)) {
      if (
        typeof value === 'object' &&
        value !== null &&
        'config' in value &&
        'provide' in value &&
        typeof (value as { provide: unknown }).provide === 'function'
      ) {
        const config = (value as { config?: unknown }).config;
        if (
          typeof config === 'object' &&
          config !== null &&
          'states' in config
        ) {
          return value as MachineLike;
        }
      }
    }
  }
  throw new Error(
    'fsm module exports no providable XState machine with a `.config.states`',
  );
}

/** How long a driven actor may take to settle; transitions resolve in microtasks. */
const SETTLE_MS = 1_000;

/** Bounded structured-machine probes use these shorter settle windows. */
const PARALLEL_SETTLE_MS = 250;
const PARALLEL_QUESTION_SETTLE_MS = 500;

/** Stable values shared by machine input, result output, and guard probing. */
const COVERAGE_PLAYBOOK_ID = 'coverage-child-playbook';
const COVERAGE_PLAYBOOK_INPUT = 'coverage: complete the child request';
const COVERAGE_FINAL_RESPONSE = 'coverage: completed response';
const COVERAGE_ENABLED_PLAYBOOKS = [
  {
    id: COVERAGE_PLAYBOOK_ID,
    command: '/coverage-child',
    intent: 'Exercise a nested playbook transition.',
  },
] as const;

/**
 * Supplies the required Captain-session catalog without assuming that every
 * artifact consumes these input fields. XState ignores unused machine input.
 */
const COVERAGE_MACHINE_INPUT = {
  stateId: 'coverage-root-playbook',
  selfPlaybookId: 'coverage-root-playbook',
  bossIntent: 'Exercise the compiled playbook transitions.',
  enabledPlaybooks: COVERAGE_ENABLED_PLAYBOOKS,
};

interface CoverageMachineInput {
  stateId: string;
  selfPlaybookId: string;
  bossIntent: string;
  enabledPlaybooks: readonly { id: string; command: string; intent: string }[];
}

/** Literal bindings, not arbitrary guard literals, declare extra child ids. */
function coverageMachineInput(machine: MachineLike): CoverageMachineInput {
  const cached = coverageRuns.getStore()?.machineInputs.get(machine.config);
  if (cached !== undefined) return freshMachineInput(cached);
  const enabledPlaybooks: CoverageMachineInput['enabledPlaybooks'][number][] = [
    ...COVERAGE_ENABLED_PLAYBOOKS,
  ];
  const ids = new Set<string>(enabledPlaybooks.map((entry) => entry.id));
  for (const binding of enumeratePlaybookStates(machine.config)) {
    if (
      binding.playbookIdContext !== undefined ||
      binding.textContext !== undefined ||
      (binding.bindingFindings?.length ?? 0) > 0 ||
      binding.playbookId === '' ||
      ids.has(binding.playbookId)
    ) {
      continue;
    }
    ids.add(binding.playbookId);
    enabledPlaybooks.push({
      id: binding.playbookId,
      command: `/${binding.playbookId}`,
      intent: 'Exercise a declared literal child transition.',
    });
  }
  const input = { ...COVERAGE_MACHINE_INPUT, enabledPlaybooks };
  coverageRuns.getStore()?.machineInputs.set(machine.config, input);
  return freshMachineInput(input);
}

/** Cached templates are never passed to artifact code, including seed actors. */
function freshMachineInput(
  template: CoverageMachineInput,
): CoverageMachineInput {
  const caller = coverageRuns.getStore()?.machineInput;
  return {
    ...(caller === undefined ? {} : snapshotCallerMachineInput(caller)),
    ...template,
    enabledPlaybooks: template.enabledPlaybooks.map((entry) => ({ ...entry })),
  };
}

/**
 * A valid Captain context for direct guard evaluation. Dynamic call fields use
 * the same id as the catalog entry, preserving exact catalog-membership guards.
 */
function coverageGuardContext(
  dynamic?: DynamicPlaybookFields,
  input: CoverageMachineInput = COVERAGE_MACHINE_INPUT,
): Record<string, unknown> {
  return {
    ...input,
    remainingPlan: [],
    completedCallResults: [
      {
        playbookId: COVERAGE_PLAYBOOK_ID,
        status: 'ok',
        output: { response: 'coverage: prior child result' },
      },
    ],
    completedCallSignatures: [],
    nextPlaybookId: COVERAGE_PLAYBOOK_ID,
    nextPlaybookInput: COVERAGE_PLAYBOOK_INPUT,
    finalResponse: COVERAGE_FINAL_RESPONSE,
    ...(dynamic === undefined
      ? {}
      : {
          [dynamic.playbookIdContext]: COVERAGE_PLAYBOOK_ID,
          [dynamic.textContext]: COVERAGE_PLAYBOOK_INPUT,
        }),
  };
}

/** Context produced by the machine's real initializer for the coverage input. */
function initializedMachineContext(
  machine: MachineLike,
): Record<string, unknown> {
  let actor: DrivenActor | undefined;
  let failed = false;
  try {
    actor = trackCoverageActor(
      createActor(
        machine as never,
        { input: coverageMachineInput(machine) } as never,
      ) as unknown as DrivenActor,
    );
    return actor.getSnapshot().context;
  } catch {
    failed = true;
    coverageCheckpoint();
    return {};
  } finally {
    stopCoverageActors(actor === undefined ? [] : [actor], failed);
  }
}

/** Real initialized fields plus deterministic values needed by guard probes. */
function initializedCoverageContext(
  machine: MachineLike,
  dynamic?: DynamicPlaybookFields,
): Record<string, unknown> {
  return {
    ...initializedMachineContext(machine),
    ...coverageGuardContext(dynamic, coverageMachineInput(machine)),
  };
}

/** The `Output shall include` clause a result description declares. */
const OUTPUT_CLAUSE = /(?:Output shall include|输出应包含)\s*(.*)$/s;
/** Every plain or annotated backticked identifier field inside that clause. */
const REQUIRED_FIELD = /`([A-Za-z_$][A-Za-z0-9_$]*)(?::[^`]*)?`/g;

/** Structured fields named by the generic Captain result contracts. */
const STRUCTURED_RESULT_FIELD =
  /\b(response|question|remainingPlan|nextPlaybookId|nextPlaybookInput)\b/g;

function requiredFields(description: string): string[] {
  const clause = OUTPUT_CLAUSE.exec(description)?.[1];
  // An explicit clause owns the payload schema. Generic Captain words in the
  // preceding outcome prose must not invent extra fields in a closed record.
  // Preserve older Captain descriptions that predate explicit output clauses.
  return [
    ...new Set(
      [
        ...(clause ?? description).matchAll(
          clause === undefined ? STRUCTURED_RESULT_FIELD : REQUIRED_FIELD,
        ),
      ].map((match) => match[1]),
    ),
  ];
}

type ControllerSettlementStatus = 'ok' | 'rejected' | 'failed';

function controllerSettlement(status: ControllerSettlementStatus) {
  return { status, facts: [], unresolvedEffects: [] };
}

function controllerSettlementStatuses(
  state: CaptainState,
  key: string,
  contract: ControllerCompletionContract,
): readonly (ControllerSettlementStatus | undefined)[] {
  if (
    contract !== CONTROLLER_COMPLETION_V1 ||
    state.actor !== 'captain' ||
    key === NEEDS_BOSS_REPLY ||
    !Object.hasOwn(state.result, key) ||
    state.bindingFindings?.includes(
      'invoke.input.result is not a string-valued object',
    ) ||
    !isControllerDecisionResult(state.result)
  ) {
    return [undefined];
  }
  return key === 'respond' ? ['ok'] : ['ok', 'rejected', 'failed'];
}

const COVERAGE_ATTACHMENT_ID = `sha256:${'0'.repeat(64)}`;

function synthesizedFieldValue(field: string): unknown {
  switch (field) {
    case 'text':
      return COVERAGE_FINAL_RESPONSE;
    case 'playbookId':
      return COVERAGE_PLAYBOOK_ID;
    case 'input':
      return COVERAGE_PLAYBOOK_INPUT;
    case 'actionId':
      return 'coverage-runtime-action';
    case 'question':
      return 'What should happen next?';
    case 'remainingPlan':
      return [];
    case 'nextPlaybookId':
      return COVERAGE_PLAYBOOK_ID;
    case 'nextPlaybookInput':
      return COVERAGE_PLAYBOOK_INPUT;
    case 'response':
      return COVERAGE_FINAL_RESPONSE;
    default:
      return `coverage:${field}`;
  }
}

/** Synthesizes a captain output that selects `key` under the state's contract. */
function synthOutput(
  state: CaptainState,
  key: string,
  settlementStatus?: ControllerSettlementStatus,
): Record<string, unknown> {
  if (state.actor === 'script') {
    return {
      guard: key,
      exitStatus: Object.keys(state.result)[0] === key ? 0 : 1,
    };
  }
  const output: Record<string, unknown> = { guard: key };
  for (const field of requiredFields(state.result[key] ?? '')) {
    if (field === 'guard') continue;
    if (settlementStatus !== undefined) {
      if (field === 'settlement' || field === 'action') {
        continue;
      }
      if (field === 'attachmentIds') {
        if (key === 'start' || key === 'switch' || key === 'deliver') {
          output.attachmentIds = [COVERAGE_ATTACHMENT_ID];
        }
        continue;
      }
    }
    Object.defineProperty(output, field, {
      value: synthesizedFieldValue(field),
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  if (settlementStatus !== undefined) {
    output.settlement = controllerSettlement(settlementStatus);
  }
  return output;
}

function needsDeclaredResultReplay(state: CaptainState): boolean {
  return (
    state.actor !== 'script' &&
    Object.values(state.result).some((description) =>
      requiredFields(description).some(
        (field) =>
          field !== 'guard' &&
          synthesizedFieldValue(field) === `coverage:${field}`,
      ),
    )
  );
}

const CONTROLLER_ACTING_PAYLOAD = {
  resume: ['playbookId'],
  start: ['playbookId', 'input'],
  switch: ['playbookId', 'input'],
  dismiss: [],
  deliver: [],
  runtime: ['actionId'],
  recover: [],
} as const;

function copyControllerAttachmentIds(value: unknown): string[] | undefined {
  if (
    utilTypes.isProxy(value) ||
    !Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Array.prototype ||
    Reflect.ownKeys(value).length !== value.length + 1
  )
    return undefined;
  const ids = new Set<string>();
  for (let index = 0; index < value.length; index++) {
    const entry = Object.getOwnPropertyDescriptor(value, index);
    if (!entry?.enumerable || !('value' in entry)) return undefined;
    const id: unknown = entry.value;
    if (
      typeof id !== 'string' ||
      !/^sha256:[0-9a-f]{64}$/.test(id) ||
      ids.has(id)
    )
      return undefined;
    ids.add(id);
  }
  return [...ids];
}

/** Project the supplied acting selection without synthesizing its payload. */
function injectedControllerOutput(
  state: CaptainState,
  decision: unknown,
  status: ControllerSettlementStatus,
  machineInput: CoverageMachineInput,
): Record<string, unknown> | undefined {
  if (
    decision === null ||
    typeof decision !== 'object' ||
    utilTypes.isProxy(decision)
  )
    return undefined;
  const prototype: unknown = Object.getPrototypeOf(decision);
  if (prototype !== Object.prototype && prototype !== null) return undefined;
  const action = Object.getOwnPropertyDescriptor(decision, 'action');
  if (!action?.enumerable || !('value' in action)) return undefined;
  const guard: unknown = action.value;
  if (
    typeof guard !== 'string' ||
    !Object.hasOwn(CONTROLLER_ACTING_PAYLOAD, guard) ||
    !Object.hasOwn(state.result, guard)
  )
    return undefined;

  const fields: readonly string[] =
    CONTROLLER_ACTING_PAYLOAD[guard as keyof typeof CONTROLLER_ACTING_PAYLOAD];
  const description = state.result[guard];
  if (
    fields.some((field) => !Object.hasOwn(decision, field)) ||
    (OUTPUT_CLAUSE.test(description) &&
      requiredFields(description).some(
        (field) => !Object.hasOwn(decision, field),
      ))
  )
    return undefined;

  const output: Record<string, unknown> = { guard };
  for (const key of Reflect.ownKeys(decision)) {
    if (key === 'action') continue;
    if (typeof key !== 'string') return undefined;
    const entry = Object.getOwnPropertyDescriptor(decision, key);
    if (!entry?.enumerable || !('value' in entry)) return undefined;
    const value: unknown = entry.value;
    if (
      key === 'attachmentIds' &&
      (guard === 'start' || guard === 'switch' || guard === 'deliver')
    ) {
      const ids = copyControllerAttachmentIds(value);
      if (ids === undefined) return undefined;
      output.attachmentIds = ids;
      continue;
    }
    if (
      !fields.includes(key) ||
      typeof value !== 'string' ||
      value.trim().length === 0
    )
      return undefined;
    if (
      key === 'playbookId' &&
      (value === machineInput.selfPlaybookId ||
        !machineInput.enabledPlaybooks.some(
          (playbook) => playbook.id === value,
        ))
    )
      return undefined;
    output[key] = value;
  }
  output.settlement = controllerSettlement(status);
  return output;
}

/** Concrete predecessor outputs from the same contract used at the target. */
function* controllerOutputs(
  state: CaptainState,
  contract: ControllerCompletionContract,
  requiredKey?: string,
) {
  for (const key of requiredKey === undefined
    ? Object.keys(state.result)
    : [requiredKey]) {
    for (const status of controllerSettlementStatuses(state, key, contract))
      yield synthOutput(state, key, status);
  }
}

/** Status constants local to the guard, including its parameter descriptor. */
function scriptGuardStatuses(guard: ResolvedGuard | undefined): number[] {
  if (!guard) return [];
  const constants = guard.predicates.flatMap(({ implementation, params }) =>
    [implementation, params].flatMap((fn) =>
      typeof fn === 'function'
        ? numericLiterals(Function.prototype.toString.call(fn))
        : [],
    ),
  );
  return [...guard.probeValues, ...constants].filter(isNonzeroStatus);
}

function isNonzeroStatus(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

/** One bounded completion seed order for acceptance, arm checks and replay. */
function resultOutputCandidates(
  state: CaptainState,
  key: string,
  selectedGuard: ResolvedGuard | undefined,
  orderedGuard: ResolvedGuard,
): Record<string, unknown>[] {
  const output = synthOutput(state, key);
  if (state.actor !== 'script' || output.exitStatus === 0) return [output];
  const { declaredResultValues } = coverageRuns.getStore()!;
  const selectedStatuses = new Set([1, ...scriptGuardStatuses(selectedGuard)]);
  const armStatuses = new Set([
    ...selectedStatuses,
    ...scriptGuardStatuses(orderedGuard),
  ]);
  const minedStatuses = new Set(
    declaredResultValues
      .filter(isNonzeroStatus)
      .filter((value) => !armStatuses.has(value)),
  );
  // An earlier arm can supply the boundary that lets this arm run. Keep
  // those values ahead of the shared pool, reserving one slot for a distinct
  // mined value if earlier-arm constants would otherwise crowd them all out.
  const armLimit =
    minedStatuses.size === 0
      ? MAX_SCRIPT_EXIT_STATUSES
      : Math.max(selectedStatuses.size, MAX_SCRIPT_EXIT_STATUSES - 1);
  const prioritized = [...armStatuses].slice(0, armLimit);
  return [...prioritized, ...minedStatuses]
    .slice(0, MAX_SCRIPT_EXIT_STATUSES)
    .map((exitStatus) => ({ guard: key, exitStatus }));
}

function invocations(state: StateNodeLike): readonly InvokeLike[] {
  if (Array.isArray(state.invoke)) return state.invoke;
  return state.invoke === undefined ? [] : [state.invoke as InvokeLike];
}

function invocationSource(src: unknown): string | undefined {
  if (typeof src === 'string') return src;
  if (
    typeof src === 'object' &&
    src !== null &&
    'type' in src &&
    typeof src.type === 'string'
  ) {
    return src.type;
  }
  return undefined;
}

/** Walks every state node in declaration order while retaining its ancestry. */
function stateRefs(config: MachineConfigLike): StateRef[] {
  const out: StateRef[] = [];
  const visit = (
    states: Record<string, StateNodeLike>,
    parent?: StateRef,
  ): void => {
    for (const [key, state] of Object.entries(states)) {
      const path = [...(parent?.path ?? []), key];
      const ref: StateRef = {
        key,
        path,
        ...(typeof state.id === 'string' ? { configId: state.id } : {}),
        stableId:
          typeof state.meta?.playbook?.stateId === 'string'
            ? state.meta.playbook.stateId
            : typeof state.id === 'string'
              ? state.id
              : path.join('.'),
        state,
        ...(parent === undefined ? {} : { parent }),
      };
      out.push(ref);
      if (state.states !== undefined) visit(state.states, ref);
    }
  };
  visit((config.states ?? {}) as Record<string, StateNodeLike>);
  return out;
}

/** States entered by default, including every active parallel region. */
function enteredStateRefs(
  state: Pick<StateNodeLike, 'type' | 'initial' | 'states'>,
  refs: readonly StateRef[],
  parent?: StateRef,
): StateRef[] {
  const active: StateRef[] = [];
  const initial = initialStateTarget(state.initial);
  const keys =
    state.type === 'parallel'
      ? Object.keys(state.states ?? {})
      : initial !== undefined
        ? [initial]
        : [];
  for (const key of keys) {
    const path = [...(parent?.path ?? []), key];
    const ref = refs.find(
      (candidate) => candidate.path.join('\u0000') === path.join('\u0000'),
    );
    if (ref === undefined) continue;
    active.push(ref, ...enteredStateRefs(ref.state, refs, ref));
  }
  return active;
}

function initialActiveRefs(
  config: MachineConfigLike,
  refs: readonly StateRef[],
): StateRef[] {
  return enteredStateRefs(config as StateNodeLike, refs);
}

/** A target enters itself and only its default active descendants. */
function targetEntersRef(
  refs: readonly StateRef[],
  target: StateRef | undefined,
  invocation: StateRef,
): boolean {
  return (
    target !== undefined &&
    (sameStateRef(target, invocation) ||
      enteredStateRefs(target.state, refs, target).some((ref) =>
        sameStateRef(ref, invocation),
      ))
  );
}

/** Captain bindings paired with the nested state node that owns the invoke. */
function captainRefs(config: MachineConfigLike): CaptainRef[] {
  const out: CaptainRef[] = [];
  const refs = stateRefs(config);
  const used = new Set<InvokeLike>();
  // Script states drive like other work states: the scripted actor resolves
  // one of the two declared exit-status guards (DR-013).
  const workBindings = [
    ...enumerateCaptainStates(config),
    ...enumerateScriptStates(config).map((state) => ({
      stateId: state.stateId,
      sourceItem: state.sourceItem,
      actor: 'script' as const,
      player: '',
      prompt: state.command,
      result: state.result,
      ...(state.statePath === undefined ? {} : { statePath: state.statePath }),
    })),
  ];
  for (const binding of workBindings) {
    const statePath = binding.statePath;
    const ref =
      (statePath === undefined
        ? undefined
        : refs.find((candidate) => candidate.path.join('.') === statePath)) ??
      refs.find(
        (candidate) =>
          candidate.stableId === binding.stateId ||
          (candidate.path.length === 1 && candidate.key === binding.stateId),
      );
    if (ref === undefined) continue;
    const choices = invocations(ref.state);
    const invocationIndex = choices.findIndex((invocation) => {
      if (used.has(invocation)) return false;
      const source = invocationSource(invocation.src);
      const matchingActor =
        source === binding.actor ||
        // Playbook 0.9 represented delegated work as a `captain` invoke with
        // an input.player field. Retain that immutable bundle until the atomic
        // Playbook 1.0 refresh while driving new `player` invokes distinctly.
        (binding.actor === 'player' && source === 'captain');
      if (
        (!matchingActor && source !== undefined) ||
        typeof invocation.input !== 'function'
      ) {
        return matchingActor && binding.sourceItem === '';
      }
      try {
        const input = invocation.input({ context: coverageGuardContext() });
        if (
          typeof input !== 'object' ||
          input === null ||
          Array.isArray(input)
        ) {
          return matchingActor && binding.sourceItem === '';
        }
        const sourceItem = (input as { sourceItem?: unknown }).sourceItem;
        if (binding.sourceItem !== '') return sourceItem === binding.sourceItem;
        return matchingActor;
      } catch {
        coverageCheckpoint();
        return matchingActor && binding.sourceItem === '';
      }
    });
    // A malformed explicit work invoke can lack a distinguishable input;
    // retain declaration order rather than silently dropping coverage.
    const selected =
      invocationIndex >= 0
        ? invocationIndex
        : choices.findIndex(
            (invocation) =>
              !used.has(invocation) &&
              (invocationSource(invocation.src) === binding.actor ||
                (binding.actor === 'player' &&
                  invocationSource(invocation.src) === 'captain')),
          );
    if (selected < 0) continue;
    used.add(choices[selected]);
    out.push({
      binding,
      invocation: choices[selected],
      invocationIndex: selected,
      ref,
    });
  }
  return out;
}

function playbookRefs(config: MachineConfigLike): PlaybookRef[] {
  return stateRefs(config).flatMap((ref) =>
    invocations(ref.state).flatMap((invocation, invocationIndex) =>
      invocationSource(invocation.src) === 'playbook'
        ? [{ invocation, invocationIndex, ref }]
        : [],
    ),
  );
}

// Local copy: this module is copied verbatim beside the artifact (verification-12),
// so it may not import a sibling module.
function coverageErrorMessage(error: unknown): string {
  try {
    if (
      error instanceof Error &&
      'code' in error &&
      error.code === 'ERR_ACCESS_DENIED'
    ) {
      const detail = error as Error & {
        permission?: unknown;
        resource?: unknown;
      };
      return `artifact: forbidden verification side effect (${String(detail.permission)} at ${String(detail.resource)}): ${error.message}`;
    }
    return error instanceof Error ? error.message : String(error);
  } catch {
    coverageCheckpoint();
    return 'unknown error';
  }
}

/** Dynamic target/text context names declared by a nested playbook input. */
function dynamicPlaybookFields(
  playbook: PlaybookRef,
): DynamicPlaybookFields | undefined {
  if (typeof playbook.invocation.input !== 'function') return undefined;
  let input: unknown;
  try {
    input = playbook.invocation.input({ context: coverageGuardContext() });
  } catch {
    coverageCheckpoint();
    return undefined;
  }
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return undefined;
  }
  const playbookIdContext = (input as { playbookIdContext?: unknown })
    .playbookIdContext;
  const textContext = (input as { textContext?: unknown }).textContext;
  return typeof playbookIdContext === 'string' &&
    typeof textContext === 'string'
    ? { playbookIdContext, textContext }
    : undefined;
}

function tagsOf(state: StateNodeLike): readonly string[] {
  if (typeof state.tags === 'string') return [state.tags];
  return Array.isArray(state.tags) ? state.tags : [];
}

/** XState's built-in actions that send the machine an event by themselves. */
const EVENT_RAISING_ACTION_TYPES: ReadonlySet<string> = new Set([
  'xstate.raise',
  'xstate.sendTo',
  'xstate.enqueueActions',
]);

/**
 * Whether an `entry` or `exit` action list can move the machine without an
 * external event: a built-in raise, send, or enqueue, written inline or behind
 * a `setup()`-registered name. An action that only assigns keeps a parked leaf
 * inert (DR-053).
 */
function raisesEvent(machine: MachineLike, actions: unknown): boolean {
  const typeOf = (action: unknown): string | undefined => {
    if (typeof action === 'string') return action;
    if (
      (typeof action === 'object' && action !== null) ||
      typeof action === 'function'
    ) {
      const type = (action as { type?: unknown }).type;
      return typeof type === 'string' ? type : undefined;
    }
    return undefined;
  };
  const list: readonly unknown[] =
    actions === undefined ? [] : Array.isArray(actions) ? actions : [actions];
  return list.some((action) => {
    const type = typeOf(action);
    if (type === undefined) return false;
    if (EVENT_RAISING_ACTION_TYPES.has(type)) return true;
    const named = typeOf(machine.implementations?.actions?.[type]);
    return named !== undefined && EVENT_RAISING_ACTION_TYPES.has(named);
  });
}

function stateRefForTarget(
  refs: readonly StateRef[],
  target: string,
  source?: StateRef,
): StateRef | undefined {
  const absolute = target.startsWith('#');
  const normalized = absolute
    ? target.slice(1)
    : target.startsWith('.')
      ? target.slice(1)
      : target;
  if (!absolute && source?.parent !== undefined) {
    const siblingPath = [...source.parent.path, normalized].join('.');
    const sibling = refs.find((ref) => ref.path.join('.') === siblingPath);
    if (sibling !== undefined) return sibling;
  }

  const byStableId = refs.find(
    (ref) => ref.stableId === normalized || ref.configId === normalized,
  );
  if (byStableId !== undefined) return byStableId;

  const byPath = refs.find((ref) => ref.path.join('.') === normalized);
  if (byPath !== undefined) return byPath;
  const byKey = refs.filter((ref) => ref.key === normalized);
  return byKey.length === 1 ? byKey[0] : undefined;
}

function resolvedStateNode(
  machine: MachineLike,
  ref: StateRef,
): ResolvedStateNodeLike | undefined {
  let node = machine.root;
  for (const key of ref.path) {
    node = node?.states?.[key];
    if (node === undefined) return undefined;
  }
  return node;
}

type Snapshot = {
  value: unknown;
  context: Record<string, unknown>;
  status?: string;
  error?: unknown;
  getMeta?: () => Record<string, unknown>;
};

interface DrivenActor {
  readonly coverageInputs: ReadonlyMap<string, Record<string, unknown>>;
  readonly coverageTransitions: readonly TransitionObservation[];
  readonly coverageErrors: readonly {
    eventType: string;
    error: unknown;
  }[];
  send(event: Record<string, unknown>): void;
  getSnapshot(): Snapshot;
  start(): unknown;
  stop(): unknown;
  subscribe(observer: {
    next?: (snapshot: Snapshot) => void;
    error?: (error: unknown) => void;
  }): { unsubscribe(): void };
}

interface TransitionObservation {
  reenter?: boolean;
  sourceId?: string;
  targetIds: readonly string[];
  enteredFinalIds?: readonly string[];
  event?: Record<string, unknown>;
  root: boolean;
  armIndex?: number;
}

/** A scripted invocation resolves an output, rejects, or hangs (`null`). */
type ScriptResult = Record<string, unknown> | Error | undefined | null;
type CaptainScript = (
  input: Record<string, unknown>,
  actorId: string,
) => ScriptResult | Promise<ScriptResult>;
type PlaybookScript = (
  input: Record<string, unknown>,
  actorId: string,
) => ScriptResult | Promise<ScriptResult>;

function makeActor(
  machine: MachineLike,
  script: CaptainScript,
  playbookScript: PlaybookScript = () => null,
  observeTransition?: (transition: TransitionObservation) => void,
  publicInput?: Record<string, unknown>,
  observeInputs?: (provided: MachineLike) => void,
): DrivenActor {
  coverageCheckpoint();
  const coverageInputs = new Map<string, Record<string, unknown>>();
  const coverageErrors: { eventType: string; error: unknown }[] = [];
  const coverageTransitions: TransitionObservation[] = [];
  const workActor = fromPromise(
    async ({
      input,
      self,
    }: {
      input: Record<string, unknown>;
      self: { id: string };
    }) => {
      coverageInputs.set(self.id, {
        stateId: input?.stateId,
        sourceItem: input?.sourceItem,
        role: input?.role,
      });
      const output = await script(input ?? {}, self.id);
      if (output === null) return new Promise(() => {});
      if (output instanceof Error) throw output;
      return output;
    },
  );
  const provided = machine.provide({
    actors: {
      [CAPTAIN_ACTOR]: workActor,
      player: workActor,
      script: workActor,
      // A child script is opt-in. All unrelated child invocations hang until
      // the driven actor is stopped, preserving Captain and parallel probes.
      playbook: fromPromise(
        async ({
          input,
          self,
        }: {
          input: Record<string, unknown>;
          self: { id: string };
        }) => {
          const output = await playbookScript(input ?? {}, self.id);
          if (output === null) return new Promise(() => {});
          if (output instanceof Error) throw output;
          return output;
        },
      ),
    },
  });
  observeInputs?.(provided);
  const actor = trackCoverageActor(
    createActor(
      provided as never,
      {
        input: { ...coverageMachineInput(machine), ...publicInput },
        inspect: (inspection: unknown) => {
          if (
            typeof inspection !== 'object' ||
            inspection === null ||
            !('event' in inspection)
          ) {
            return;
          }
          const inspectedTransitions = (
            inspection as { _transitions?: unknown }
          )._transitions;
          if (
            (inspection as { type?: unknown }).type === '@xstate.microstep' &&
            Array.isArray(inspectedTransitions)
          ) {
            for (const transition of inspectedTransitions) {
              if (typeof transition !== 'object' || transition === null) {
                continue;
              }
              const source = (transition as { source?: unknown }).source;
              const target = (transition as { target?: unknown }).target;
              const event = (inspection as { event?: unknown }).event;
              const activeNodes = (
                inspection as {
                  snapshot?: { _nodes?: readonly unknown[] };
                }
              ).snapshot?._nodes;
              const arms = (
                source as { transitions?: Map<string, unknown[]> } | undefined
              )?.transitions?.get(
                typeof event === 'object' && event !== null
                  ? String((event as { type?: unknown }).type)
                  : '',
              );
              const observed: TransitionObservation = {
                root: source === provided.root,
                reenter: (transition as { reenter?: unknown }).reenter === true,
                ...(typeof event === 'object' && event !== null
                  ? { event: event as Record<string, unknown> }
                  : {}),
                ...(arms === undefined
                  ? {}
                  : { armIndex: arms.indexOf(transition) }),
                ...(typeof source === 'object' &&
                source !== null &&
                typeof (source as { id?: unknown }).id === 'string'
                  ? { sourceId: (source as { id: string }).id }
                  : {}),
                targetIds: Array.isArray(target)
                  ? target.flatMap((candidate) =>
                      typeof candidate === 'object' &&
                      candidate !== null &&
                      typeof (candidate as { id?: unknown }).id === 'string'
                        ? [(candidate as { id: string }).id]
                        : [],
                    )
                  : [],
                ...(Array.isArray(target) && activeNodes !== undefined
                  ? {
                      enteredFinalIds: target.flatMap((candidate) =>
                        candidate?.type === 'final' &&
                        typeof candidate.id === 'string' &&
                        activeNodes.includes(candidate)
                          ? [candidate.id as string]
                          : [],
                      ),
                    }
                  : {}),
              };
              coverageTransitions.push(observed);
              observeTransition?.(observed);
            }
          }
          const event = (inspection as { event?: unknown }).event;
          if (typeof event !== 'object' || event === null) return;
          const eventType = (event as { type?: unknown }).type;
          if (
            typeof eventType === 'string' &&
            eventType.startsWith('xstate.error.actor.')
          ) {
            coverageErrors.push({
              eventType,
              error: (event as { error?: unknown }).error,
            });
          }
        },
      } as never,
    ) as unknown as DrivenActor,
  );
  Object.defineProperty(actor, 'coverageInputs', { value: coverageInputs });
  Object.defineProperty(actor, 'coverageErrors', {
    value: coverageErrors,
  });
  Object.defineProperty(actor, 'coverageTransitions', {
    value: coverageTransitions,
  });
  actor.subscribe({ error: () => {} });
  actor.start();
  coverageCheckpoint();
  return actor;
}

/**
 * An arming gate for drive scripts: a machine whose initial state invokes the
 * captain fires an invocation at actor start, before the driver jumps into the
 * state under test; an unarmed script leaves that eager invocation hanging so
 * it can neither consume the one-shot output nor race the machine to a final
 * state. Drives arm the gate after start and before the jump.
 */
interface ArmingGate {
  armed: boolean;
}

/** A script that rejects the captain invocation for the given source item. */
function throwingScript(sourceItem: string, gate: ArmingGate): CaptainScript {
  return (input) => {
    if (!gate.armed || input.sourceItem !== sourceItem) return null;
    return new Error('coverage: forced captain failure');
  };
}

/** A script that resolves `output` once for the given source item, then hangs. */
function onceScript(
  sourceItem: string,
  output: Record<string, unknown>,
  gate: ArmingGate,
): CaptainScript {
  let used = false;
  return (input) => {
    if (!gate.armed || used || input.sourceItem !== sourceItem) return null;
    used = true;
    return output;
  };
}

/** Waits until the actor's snapshot satisfies `predicate`, or times out. */
function settle(
  actor: DrivenActor,
  predicate: (snapshot: Snapshot) => boolean,
  ms = SETTLE_MS,
): Promise<boolean> {
  coverageCheckpoint();
  const run = coverageRuns.getStore();
  return new Promise((resolveSettled, reject) => {
    let subscription: { unsubscribe(): void } | undefined = undefined;
    let settled = false;
    const finish = (outcome: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      subscription?.unsubscribe();
      run?.signal?.removeEventListener('abort', aborted);
      try {
        coverageCheckpoint();
        resolveSettled(outcome);
      } catch (error) {
        reject(error);
      }
    };
    const aborted = () => finish(false);
    const remaining =
      run === undefined ? ms : Math.max(0, run.deadline - performance.now());
    const timer = setTimeout(
      () => finish(predicate(actor.getSnapshot())),
      Math.min(ms, Math.ceil(remaining)),
    );
    run?.signal?.addEventListener('abort', aborted, { once: true });
    subscription = actor.subscribe({
      next: (snapshot) => {
        if (predicate(snapshot)) finish(true);
      },
      // XState reports an actor failure as unhandled when any observer lacks
      // an error listener. A failed transition is a false settle result; its
      // owning probe records the actionable coverage finding.
      error: () => finish(false),
    });
    if (settled) subscription.unsubscribe();
    if (predicate(actor.getSnapshot())) finish(true);
    if (run?.signal?.aborted) aborted();
  });
}

/** Lets XState process an event whose correct outcome is no transition. */
async function settleNoTransition(): Promise<void> {
  coverageCheckpoint();
  const run = coverageRuns.getStore();
  try {
    await delay(
      Math.min(
        10,
        run === undefined
          ? 10
          : Math.max(0, Math.ceil(run.deadline - performance.now())),
      ),
      undefined,
      { signal: run?.signal },
    );
  } finally {
    coverageCheckpoint();
  }
}

function activeStateIds(snapshot: Snapshot): Set<string> {
  const ids = new Set<string>();
  if (typeof snapshot.getMeta === 'function') {
    for (const [nodeId, raw] of Object.entries(snapshot.getMeta())) {
      if (typeof raw !== 'object' || raw === null) continue;
      const playbook = (raw as { playbook?: unknown }).playbook;
      if (typeof playbook !== 'object' || playbook === null) continue;
      const stateId = (playbook as { stateId?: unknown }).stateId;
      if (typeof stateId === 'string') ids.add(stateId);
      // XState's metadata map keys are public state-node ids. Retain them as
      // an additional compatibility surface for authored metadata that omits
      // playbook.stateId.
      ids.add(nodeId.startsWith('#') ? nodeId.slice(1) : nodeId);
    }
  }

  const walkValue = (value: unknown, prefix: readonly string[] = []): void => {
    if (typeof value === 'string') {
      ids.add(value);
      ids.add([...prefix, value].join('.'));
      return;
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return;
    }
    for (const [key, nested] of Object.entries(value)) {
      ids.add([...prefix, key].join('.'));
      walkValue(nested, [...prefix, key]);
    }
  };
  walkValue(snapshot.value);
  return ids;
}

const atState =
  (ref: StateRef) =>
  (snapshot: Snapshot): boolean => {
    const active = activeStateIds(snapshot);
    return (
      active.has(ref.stableId) ||
      active.has(ref.path.join('.')) ||
      (ref.path.length === 1 && active.has(ref.key))
    );
  };

const leftState =
  (ref: StateRef) =>
  (snapshot: Snapshot): boolean =>
    !atState(ref)(snapshot);

/** The actor id XState actually uses for a declared invocation. */
function invocationActorId(
  machine: MachineLike,
  invocation: Pick<
    CaptainRef | PlaybookRef,
    'ref' | 'invocation' | 'invocationIndex'
  >,
): string {
  const resolved = resolvedStateNode(machine, invocation.ref)?.invoke?.[
    invocation.invocationIndex
  ]?.id;
  if (typeof resolved === 'string') return resolved;
  const declared = invocation.invocation.id;
  if (typeof declared === 'string') return declared;
  if (typeof invocation.ref.state.id === 'string') {
    return `0.${invocation.ref.state.id}`;
  }
  return `0.${typeof machine.config.id === 'string' ? machine.config.id : '(machine)'}.${invocation.ref.path.join('.')}`;
}

function invocationEvent(
  machine: MachineLike,
  captain: CaptainRef,
  kind: 'done' | 'error',
): Record<string, unknown> {
  const actorId = invocationActorId(machine, captain);
  return { type: `xstate.${kind}.actor.${actorId}`, actorId };
}

function transitionArms(raw: unknown): unknown[] {
  return Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
}

function rawArmTarget(arm: unknown): string | undefined {
  if (typeof arm === 'string') return arm;
  if (typeof arm !== 'object' || arm === null) return undefined;
  const target = (arm as { target?: unknown }).target;
  return typeof target === 'string' ? target : undefined;
}

function armGuard(arm: unknown): unknown {
  return typeof arm === 'object' && arm !== null
    ? (arm as { guard?: unknown }).guard
    : undefined;
}

/** The first transition arm XState selects for one concrete actor event. */
function directlySelectedEventArm(
  machine: MachineLike,
  arms: readonly unknown[],
  event: Record<string, unknown>,
  context: Record<string, unknown> = coverageGuardContext(),
): number | undefined {
  for (const [index, arm] of arms.entries()) {
    const rawGuard = armGuard(arm);
    if (rawGuard === undefined) return index;
    const guard = resolveGuard(machine, rawGuard);
    if (guard === undefined) return undefined;
    try {
      if (guard.run({ context, event })) return index;
    } catch {
      coverageCheckpoint();
      return undefined;
    } finally {
      coverageCheckpoint();
    }
  }
  return undefined;
}

/**
 * Builds the predicate that selects one ordered XState transition arm: every
 * preceding guarded arm must reject and the selected arm must accept (or be
 * the unguarded fallback). An earlier unguarded arm shadows all later arms.
 */
function orderedArmPredicate(
  machine: MachineLike,
  arms: readonly unknown[],
  selected: number,
): ResolvedGuard | undefined {
  const prior: ResolvedGuard[] = [];
  for (let index = 0; index <= selected; index++) {
    const rawGuard = armGuard(arms[index]);
    if (rawGuard === undefined) {
      if (index < selected) {
        return { run: () => false, probeValues: [], predicates: [] };
      }
      return {
        run: (args) => prior.every((guard) => !guard.run(args)),
        probeValues: prior.flatMap((guard) => guard.probeValues),
        predicates: prior.flatMap((guard) => guard.predicates),
      };
    }
    const guard = resolveGuard(machine, rawGuard);
    if (guard === undefined) return undefined;
    if (index === selected) {
      return {
        run: (args) =>
          prior.every((candidate) => !candidate.run(args)) && guard.run(args),
        probeValues: [
          ...prior.flatMap((candidate) => candidate.probeValues),
          ...guard.probeValues,
        ],
        predicates: [...prior, guard].flatMap((guard) => guard.predicates),
      };
    }
    prior.push(guard);
  }
  return undefined;
}

interface InterruptDrive {
  event: Record<string, unknown>;
  context: Record<string, unknown>;
  satisfiable: boolean;
}

/** A bounded satisfying context/event pair for one authored interrupt arm. */
function interruptDriveForRef(
  machine: MachineLike,
  refs: readonly StateRef[],
  target: StateRef,
  targetId: string,
  extraValues: readonly unknown[] = [],
  selectedArmIndex?: number,
  reachedContext?: Record<string, unknown>,
): InterruptDrive {
  const arms = transitionArms((machine.config.on ?? {})[INTERRUPT_EVENT]);
  const armIndex =
    selectedArmIndex ??
    arms.findIndex((arm) => {
      const rawTarget = rawArmTarget(arm);
      if (rawTarget === undefined) return false;
      const resolvedTarget = stateRefForTarget(refs, rawTarget);
      return (
        targetEntersRef(refs, resolvedTarget, target) ||
        resolvedTarget?.stableId === targetId
      );
    });
  const rawTarget = rawArmTarget(arms[armIndex]);
  const entryTarget =
    rawTarget === undefined ? undefined : stateRefForTarget(refs, rawTarget);
  const base = {
    type: INTERRUPT_EVENT,
    targetId:
      entryTarget !== undefined && !sameStateRef(entryTarget, target)
        ? entryTarget.stableId
        : targetId,
  };
  const initialContext = reachedContext ?? initializedMachineContext(machine);
  if (armIndex < 0 || armIndex >= arms.length) {
    return { event: base, context: initialContext, satisfiable: false };
  }
  const guard = orderedArmPredicate(machine, arms, armIndex);
  if (guard === undefined) {
    return { event: base, context: initialContext, satisfiable: false };
  }
  const assignment = probeGuardAssignment(
    guard.run,
    {},
    [{ tag: 'e:', base }],
    [
      ...guard.probeValues,
      ...refs.flatMap((ref) => [
        ref.key,
        ref.stableId,
        ...(ref.configId === undefined ? [] : [ref.configId]),
      ]),
      ...extraValues,
    ],
    {
      initialContext,
      assignContext: false,
    },
  );
  return assignment === undefined
    ? { event: base, context: initialContext, satisfiable: false }
    : {
        event: assignedPayload(base, assignment, 'e:'),
        context: assignment.context,
        satisfiable: true,
      };
}

/** The existing first satisfying event remains unchanged for direct callers. */
function entryDriveForRef(
  machine: MachineLike,
  refs: readonly StateRef[],
  target: StateRef,
  extraValues: readonly unknown[] = [],
  initialContext: Record<string, unknown> = initializedMachineContext(machine),
): InterruptDrive | undefined {
  const first = entryDrivesForRef(
    machine,
    refs,
    target,
    extraValues,
    initialContext,
  ).next();
  return first.done ? undefined : first.value;
}

/** Lazy one-field public events, never new context or an unguarded entry. */
function* entryDrivesForRef(
  machine: MachineLike,
  refs: readonly StateRef[],
  target: StateRef,
  extraValues: readonly unknown[] = [],
  initialContext: Record<string, unknown> = initializedMachineContext(machine),
): Generator<InterruptDrive, void> {
  const initialPath = initialActiveRefs(machine.config, refs);
  const surfaces = [
    ...initialPath
      .slice()
      .reverse()
      .map((source) => ({ source, events: source.state.on ?? {} })),
    { source: undefined, events: machine.config.on ?? {} },
  ] as const;
  for (const { source, events } of surfaces) {
    for (const [eventType, raw] of Object.entries(events)) {
      if (eventType === INTERRUPT_EVENT) continue;
      const arms = transitionArms(raw);
      for (const [armIndex, arm] of arms.entries()) {
        const rawTarget = rawArmTarget(arm);
        if (
          rawTarget === undefined ||
          !targetEntersRef(
            refs,
            stateRefForTarget(refs, rawTarget, source),
            target,
          )
        ) {
          continue;
        }
        const guard = orderedArmPredicate(machine, arms, armIndex);
        if (guard === undefined) continue;
        const base = { type: eventType };
        const values = [
          ...guard.probeValues,
          ...refs.flatMap((ref) => [
            ref.key,
            ref.stableId,
            ...(ref.configId === undefined ? [] : [ref.configId]),
          ]),
          ...extraValues,
        ];
        const probeBudget = { probes: 0 };
        const assignment = probeGuardAssignment(
          guard.run,
          {},
          [{ tag: 'e:', base }],
          values,
          {
            initialContext,
            assignContext: false,
            probeBudget,
          },
        );
        if (assignment !== undefined) {
          const event: Record<string, unknown> = assignedPayload(
            base,
            assignment,
            'e:',
          );
          yield { event, context: assignment.context, satisfiable: true };
          const entryFields = Object.keys(assignment.payloads['e:'] ?? {});
          // A guard-free START may copy its task into context only in an
          // action. Observe those event reads during a real, stopped entry;
          // never infer context keys or alter a private actor snapshot.
          if (
            entryFields.length === 0 &&
            armGuard(arm) === undefined &&
            typeof arm === 'object' &&
            arm !== null &&
            'actions' in arm
          ) {
            const reads = new Set<string>();
            const observed = new Proxy(
              { ...event },
              {
                get(value, key, receiver) {
                  if (
                    typeof key === 'string' &&
                    key !== 'type' &&
                    !Reflect.has(value, key) &&
                    reads.size < 5
                  )
                    reads.add(key);
                  return Reflect.get(value, key, receiver);
                },
              },
            );
            const actor = makeActor(
              machine,
              () => null,
              () => null,
            );
            try {
              if (++probeBudget.probes > MAX_PROBES) return;
              actor.send(observed);
            } finally {
              actor.stop();
            }
            if (reads.size <= 4) entryFields.push(...reads);
          }
          const fields = entryFields
            .filter((field) => field !== 'type')
            .map((field) => ({ field, cursor: 0 }));
          const candidates = [
            ...new Set([
              ...minedLiterals(guard.run),
              ...values,
              ...GENERIC_VALUES,
            ]),
          ];
          // Scan each field to its next admitted value before returning to a
          // permissive sibling field. Only accepted variants consume replays.
          while (fields.some((field) => field.cursor < candidates.length)) {
            for (const field of fields) {
              while (field.cursor < candidates.length) {
                coverageCheckpoint();
                const value = candidates[field.cursor++];
                if (Object.is(value, event[field.field])) continue;
                if (++probeBudget.probes > MAX_PROBES) return;
                const nextEvent = { ...event, [field.field]: value };
                let accepted = false;
                try {
                  accepted = Boolean(
                    guard.run({
                      context: assignment.context,
                      event: nextEvent,
                    }),
                  );
                } catch {
                  coverageCheckpoint();
                } finally {
                  coverageCheckpoint();
                }
                if (!accepted) continue;
                yield {
                  event: nextEvent,
                  context: assignment.context,
                  satisfiable: true,
                };
                break;
              }
            }
          }
        }
      }
    }
  }
  return;
}

/** The arm XState selects for one concrete invocation output and context. */
function directlySelectedArm(
  machine: MachineLike,
  captain: CaptainRef,
  output: Record<string, unknown>,
  context: Record<string, unknown> = coverageGuardContext(),
): number | undefined {
  const event = {
    ...invocationEvent(machine, captain, 'done'),
    output,
  };
  return directlySelectedEventArm(
    machine,
    transitionArms(captain.invocation.onDone),
    event,
    context,
  );
}

function directTargetRef(
  machine: MachineLike,
  refs: readonly StateRef[],
  captain: CaptainRef,
  output: Record<string, unknown>,
  context: Record<string, unknown> = coverageGuardContext(),
): StateRef | undefined {
  const arms = transitionArms(captain.invocation.onDone);
  const selected = directlySelectedArm(machine, captain, output, context);
  if (selected === undefined) return undefined;
  const target = rawArmTarget(arms[selected]);
  return target === undefined
    ? undefined
    : stateRefForTarget(refs, target, captain.ref);
}

/*
 * Guard-satisfiability probing: a jumped-in actor carries the initial context,
 * so an arm guarded on accumulated state (e.g. a routing field set by an
 * earlier transition) cannot fire in the driven run. Such arms are checked
 * deterministically instead: candidate context/event values are mined from the
 * guard function's own source literals, and the arm is flagged only when no
 * bounded assignment satisfies it.
 */

const GENERIC_VALUES: unknown[] = [
  'coverage',
  true,
  false,
  1,
  ['coverage'],
  COVERAGE_ENABLED_PLAYBOOKS,
];
const MAX_PROBES = 30_000;
const MAX_SCRIPT_EXIT_STATUSES = 8;
const PROBES_PER_TIMEOUT_MILLISECOND = 50;
const COVERAGE_TIMEOUT_MARGIN_MS = 5_000;
const MIN_COVERAGE_TEST_TIMEOUT_MS = 10_000;

function minedLiterals(fn: unknown): string[] {
  let source: string;
  try {
    source = String(fn);
  } catch {
    coverageCheckpoint();
    return [];
  }
  const literals = source.match(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g) ?? [];
  return [...new Set(literals.map((literal) => literal.slice(1, -1)))];
}

// Routing-field values (e.g. a change origin or review subject) are bound at
// helper call sites, invisible in the guard closures themselves; the module's
// identifier-like string literals recover them without dragging prompt prose
// into the candidate pool.
const IDENTIFIER_LITERAL = /^[A-Za-z][A-Za-z0-9_-]*$/;

// Bound comparisons (cycle limits, retry counters, exit statuses) route on
// integers that neither the string miner nor the generic value pool supplies:
// GENERIC_VALUES carries only 1, and minedLiterals matches quoted text alone. A
// machine gating on `>= 2` or `=== 0` is therefore reported unsatisfiable purely
// for want of a candidate. Mining the artifact's own integers recovers exactly
// the bounds it routes on.
function numericLiterals(sourceText: string): number[] {
  return [
    ...new Set(
      (sourceText.match(/(?<![\w.$])\d+(?![\w.$])/g) ?? []).map(Number),
    ),
  ];
}

/** Mines identifier-like string literals from an artifact's source text. */
export function identifierLiterals(sourceText: string): string[] {
  const literals =
    sourceText.match(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g) ?? [];
  return [
    ...new Set(
      literals
        .map((literal) => literal.slice(1, -1))
        .filter((literal) => IDENTIFIER_LITERAL.test(literal)),
    ),
  ];
}

/**
 * Reports whether a bounded search finds a context/output assignment under
 * which the guard passes, seeding candidate values from the guard's source and
 * the caller's extra candidates (typically the machine's state keys and the
 * artifact's identifier literals, since typed routing fields hold values that
 * guards compare against helper-bound constants).
 *
 * A conjunctive guard short-circuits, so each probe pass reveals at most one
 * new field read; the search deepens iteratively — assign a discovered field
 * each candidate value, re-probe for the next read — within a global probe
 * budget, and an exhausted budget reports unsatisfiable ("under probing").
 */
export function guardSatisfiable(
  guard: (arg: { context: unknown; event: unknown }) => unknown,
  baseOutput: Record<string, unknown>,
  extraValues: readonly unknown[] = [],
): boolean {
  return (
    probeGuardAssignment(
      guard,
      {},
      [{ eventField: 'output', tag: 'o:', base: baseOutput }],
      extraValues,
    ) !== undefined
  );
}

interface ProbeOptions {
  /** Public entry alternatives share the first solve's finite counter. */
  probeBudget?: { probes: number };
  initialContext?: Record<string, unknown>;
  /** Nested-call driving varies actor output, not unreachable context. */
  assignContext?: boolean;
  /** Interrupt entry may replace initialized accumulated-state sentinels. */
  varyExistingContext?: boolean;
  /** Raw child results have no declared acting-output field schema. */
  discoverPayloadShape?: boolean;
  /** A selected-arm hint never replaces ordered concrete evaluation. */
  payloadShapeGuard?: (arg: GuardArgs) => unknown;
  /** Only generic placeholders in a complete declared acting result vary. */
  declaredResultFields?: readonly string[];
  /** Ordinary direct Captain judge fields can also take pool primitives. */
  declaredCaptainResult?: boolean;
  declaredArm?: { invocation: InvokeLike; index: number; guard: ResolvedGuard };
  /** Host-owned context is not a mutable guard-probe input. */
  fixedContextFields?: readonly string[];
}

interface DeclaredMiss {
  predicates: ResolvedGuard['predicates'];
  event: Readonly<Record<string, unknown>>;
  seed: [string, unknown][];
  fields: readonly string[];
  values: readonly (string | number | boolean)[];
  allowance: number;
  context: [PropertyKey, PropertyDescriptor | undefined][];
  nullPrototype: boolean;
}

/**
 * Bound which slots of the concrete context can reach a guard. A closed arrow
 * binding can omit context completely or only read named slots. Scan every
 * mention independently, including comments: an ambiguous mention widens the
 * dependency to the whole record. This is only a cache eligibility test. The
 * guard still receives the original arguments during search and real replay.
 */
function declaredContextSlots(fn: GuardImplementation): string[] | undefined {
  const source = Function.prototype.toString.call(fn);
  const binding =
    /^\s*\(\s*\{\s*((?:event|context)(?:\s*,\s*(?:event|context))?)\s*,?\s*\}\s*\)\s*=>/.exec(
      source,
    );
  if (!binding) return undefined;
  if (!binding[1].includes('context')) return [];
  if (source.length > 65_536) return undefined;
  const body = source.slice(binding[0].length);
  if (/[^\p{ASCII}]|\\|\beval\b|\bdelete\b/u.test(body)) return undefined;
  const keys = new Set<string>();
  for (const use of body.matchAll(/\bcontext\b/g)) {
    const field = /^(?:\?\.|\.)([A-Za-z_$][\w$]*)/.exec(
      body.slice(use.index + use[0].length),
    );
    if (!field) return undefined;
    keys.add(field[1]);
    if (keys.size > 128) return undefined;
  }
  return [...keys];
}

/** Capture fresh descriptors, preserving absence, flags, scalar types and order. */
function declaredMissContext(
  predicates: DeclaredMiss['predicates'],
  context: Record<string, unknown>,
): Pick<DeclaredMiss, 'context' | 'nullPrototype'> | undefined {
  if (utilTypes.isProxy(context)) return undefined;
  const prototype = Object.getPrototypeOf(context);
  if (prototype !== null && prototype !== Object.prototype) return undefined;
  const namedKeys = new Set<PropertyKey>();
  let wholeRecord = false;
  for (const { implementation, params } of predicates) {
    // The ordinary XState guard is a pure predicate of its inputs. A proxy
    // implementation, computed parameters or an object parameter can carry
    // dependencies this snapshot does not track.
    if (
      utilTypes.isProxy(implementation) ||
      (params !== null &&
        (typeof params === 'object' || typeof params === 'function'))
    )
      return undefined;
    const fields = declaredContextSlots(implementation);
    if (fields === undefined) wholeRecord = true;
    else for (const field of fields) namedKeys.add(field);
  }
  // Whole-record observations include enumeration order even if another
  // predicate in the same ordered arm also names one of the keys directly.
  const keys = wholeRecord
    ? new Set([...Reflect.ownKeys(context), ...namedKeys])
    : namedKeys;
  if (keys.size > 128) return undefined;
  const slots: DeclaredMiss['context'] = [];
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(context, key);
    if (descriptor === undefined) {
      if (prototype !== null && key in prototype) return undefined;
    } else if (
      !('value' in descriptor) ||
      (descriptor.value !== null && typeof descriptor.value === 'object') ||
      typeof descriptor.value === 'function'
    )
      return undefined;
    slots.push([key, descriptor]);
  }
  return { context: slots, nullPrototype: prototype === null };
}

function probeGuardAssignment(
  guard: (arg: GuardArgs) => unknown,
  fixedEvent: Readonly<Record<string, unknown>>,
  payloads: readonly ProbePayload[],
  extraValues: readonly unknown[],
  options: ProbeOptions = {},
): ProbeAssignment | undefined {
  const baseContext =
    options.declaredResultFields === undefined
      ? { ...(options.initialContext ?? {}) }
      : overlaidObject(options.initialContext ?? {}, {});
  // Guards are predicates over fixed seed objects. Snapshot their descriptors
  // once within this probe, while keeping every candidate independently mutable
  // and retaining accessors, prototypes and non-enumerable Error properties.
  const bases = new WeakMap<
    object,
    {
      prototype: object | null;
      descriptors: PropertyDescriptorMap;
      data?: Record<string, unknown>;
    }
  >();
  const overlay = (
    base: object,
    assigned: Record<string, unknown>,
  ): Record<string, unknown> => {
    let shape = bases.get(base);
    if (shape === undefined) {
      shape = {
        prototype: Object.getPrototypeOf(base) as object | null,
        descriptors: Object.getOwnPropertyDescriptors(base),
      };
      const descriptors = shape.descriptors;
      if (
        (shape.prototype === Object.prototype || shape.prototype === null) &&
        Reflect.ownKeys(descriptors).every((key) => {
          const descriptor = Reflect.get(
            descriptors,
            key,
          ) as PropertyDescriptor;
          return (
            'value' in descriptor &&
            descriptor.enumerable === true &&
            descriptor.configurable === true &&
            descriptor.writable === true
          );
        })
      ) {
        // Define once from descriptors: never read seed getters or assign an
        // own __proto__ through a setter. Spread only this private data seed.
        shape.data = Object.create(Object.prototype, descriptors) as Record<
          string,
          unknown
        >;
      }
      bases.set(base, shape);
    }
    const copy =
      shape.data === undefined
        ? (Object.create(shape.prototype, shape.descriptors) as Record<
            string,
            unknown
          >)
        : { ...shape.data };
    if (shape.data !== undefined && shape.prototype === null)
      Object.setPrototypeOf(copy, null);
    return Object.assign(copy, assigned);
  };
  // Guard-source literals first: the likeliest matches are tried earliest.
  const values = [
    ...new Set([...minedLiterals(guard), ...extraValues, ...GENERIC_VALUES]),
  ];
  const declaredCandidates = options.declaredResultFields?.length
    ? [
        ...new Set([
          ...extraValues.flatMap((value) =>
            typeof value === 'string' || Number.isSafeInteger(value)
              ? [String(value)]
              : [],
          ),
          ...(options.declaredCaptainResult
            ? extraValues.filter(
                (value): value is boolean | number =>
                  typeof value === 'boolean' ||
                  (typeof value === 'number' && Number.isFinite(value)),
              )
            : []),
        ]),
      ]
    : [];
  const reachedContext =
    (options.discoverPayloadShape === true ||
      options.declaredResultFields !== undefined) &&
    options.assignContext === false
      ? Object.getOwnPropertyDescriptors(options.initialContext ?? {})
      : undefined;
  let reachedValues = 0;
  const reachedCandidates: unknown[] = [];
  const declaredValues = new Map<string, string[]>();
  const declaredDistinct = new Set<string>();
  const noteContextRead = (field: string, declaredField?: string): void => {
    if (reachedContext === undefined || !Object.hasOwn(reachedContext, field))
      return;
    const descriptor = reachedContext[field];
    if (!('value' in descriptor)) return;
    const value: unknown = descriptor.value;
    if (options.declaredResultFields !== undefined) {
      // A declared placeholder already has a string shape. Associate only a
      // following context read with that output field, rather than varying
      // unrelated fields or spending the budget on initial preconditions.
      if (
        declaredField === undefined ||
        typeof value !== 'string' ||
        value === ''
      )
        return;
      if (!declaredDistinct.has(value)) {
        if (reachedValues >= 4) return;
        reachedValues++;
        declaredDistinct.add(value);
      }
      const candidates = declaredValues.get(declaredField) ?? [];
      if (!candidates.includes(value)) {
        candidates.push(value);
        declaredValues.set(declaredField, candidates);
      }
      return;
    }
    if (
      reachedValues >= 4 ||
      !(
        value === null ||
        typeof value === 'string' ||
        typeof value === 'boolean' ||
        (typeof value === 'number' && Number.isFinite(value))
      ) ||
      values.some((candidate) => Object.is(candidate, value)) ||
      reachedCandidates.some((candidate) => Object.is(candidate, value))
    )
      return;
    reachedValues++;
    reachedCandidates.push(value);
  };
  function* candidateValues(
    key: string,
    hasBaseline: boolean,
    baseline: unknown,
    deferBaseline = false,
  ): Generator<unknown> {
    if (hasBaseline && !deferBaseline) yield baseline;
    const guided = key.startsWith('o:')
      ? declaredValues.get(key.slice(2))
      : undefined;
    if (guided !== undefined) {
      for (let index = 0; index < guided.length; index++) {
        if (guided[index] !== baseline) yield guided[index];
      }
      if (hasBaseline && deferBaseline) yield baseline;
      return;
    }
    // A deeper failed candidate can reveal a fixed-context value needed by
    // this field. On every resume, try new bounded hints before the static tail.
    // Admission keeps the two pools disjoint; Object.is retains signed zero.
    const triedReached: unknown[] = [];
    let index = 0;
    while (true) {
      const hint = reachedCandidates.findIndex(
        (value) =>
          (!hasBaseline || value !== baseline) &&
          !triedReached.some((tried) => Object.is(tried, value)),
      );
      if (hint !== -1) {
        const value = reachedCandidates[hint];
        triedReached.push(value);
        yield value;
        continue;
      }
      if (index === values.length) break;
      const value = values[index++];
      if (!hasBaseline || value !== baseline) yield value;
    }
    if (hasBaseline && deferBaseline) yield baseline;
  }
  const probeBudget = options.probeBudget ?? { probes: 0 };
  const discovered = new Map<string, Set<string>>();

  const eventFor = (assignment: ProbeAssignment): Record<string, unknown> => {
    let event = { ...fixedEvent };
    for (const payload of payloads) {
      if (payload.eventField === undefined) {
        event = overlay(
          overlay(payload.base, event),
          assignment.payloads[payload.tag] ?? {},
        );
      } else {
        event[payload.eventField] = overlay(
          payload.base,
          assignment.payloads[payload.tag] ?? {},
        );
      }
    }
    return event;
  };

  const passes = (assignment: ProbeAssignment, predicate = guard): boolean => {
    coverageCheckpoint();
    probeBudget.probes++;
    try {
      return Boolean(
        predicate({ context: assignment.context, event: eventFor(assignment) }),
      );
    } catch {
      coverageCheckpoint();
      return false;
    } finally {
      coverageCheckpoint();
    }
  };

  // Records the unassigned fields the guard reads under the given assignment.
  const readsUnder = (
    assignment: ProbeAssignment,
    discoverShape = false,
    collectDeclared = false,
  ): string[] => {
    coverageCheckpoint();
    const reads = new Set<string>();
    // Enumeration also queries descriptors. Prefer semantic property reads so
    // those incidental queries cannot starve the existing bounded search.
    let descriptorRead: string | undefined;
    const enumerated = new Set<string>();
    let declaredField: string | undefined;
    const contextRead = (field: string): void => {
      noteContextRead(field, declaredField);
      if (declaredField !== undefined && declaredValues.has(declaredField))
        reads.add(`o:${declaredField}`);
    };
    // An earlier arm's fields cannot satisfy a false selected guard. Once that
    // guard accepts, ordered reads can discover how to exclude the earlier arm.
    // This concrete guidance check shares the existing acceptance-probe budget.
    const selectedPending =
      !discoverShape &&
      options.discoverPayloadShape === true &&
      options.payloadShapeGuard !== undefined &&
      !passes(assignment, options.payloadShapeGuard);
    if (probeBudget.probes > MAX_PROBES) return [];
    let shapeTag: string | undefined;
    let shapeWidth = 0;
    const noteShapeField = (tag: string, field: string): void => {
      if (!discoverShape || tag !== shapeTag) return;
      const fields = discovered.get(tag) ?? new Set<string>();
      fields.add(field);
      discovered.set(tag, fields);
    };
    const recording = (
      base: object,
      assigned: Record<string, unknown>,
      tag: string,
      varyExisting = false,
    ): unknown => {
      const target = overlay(base, assigned);
      if (tag === shapeTag) {
        // These placeholders only expose reads behind a key-count predicate.
        // They never enter an assignment or the real guard/replay evaluation.
        let index = 0;
        while (Object.keys(target).length < shapeWidth) {
          const key = `__slc_probe_${index++}`;
          if (!Object.hasOwn(target, key)) {
            Object.defineProperty(target, key, {
              value: null,
              enumerable: true,
              configurable: true,
              writable: true,
            });
          }
        }
      }
      return new Proxy(target, {
        ownKeys(target) {
          enumerated.add(tag);
          return Reflect.ownKeys(target);
        },
        getOwnPropertyDescriptor(target, prop) {
          const descriptor = Reflect.getOwnPropertyDescriptor(target, prop);
          if (tag === 'c:' && typeof prop === 'string') contextRead(prop);
          if (
            tag !== 'c:' &&
            typeof prop === 'string' &&
            descriptor === undefined
          ) {
            // Ordinary descriptor reads guide values without inventing one.
            reads.add(`${tag}${prop}`);
            enumerated.add(tag);
            noteShapeField(tag, prop);
            // Discovery can follow a chain of Object.hasOwn checks without
            // choosing semantic values. Only concrete evaluation may accept
            // the resulting named shape; this descriptor never reaches replay.
            if (discoverShape && tag === shapeTag) {
              return {
                value: null,
                enumerable: true,
                configurable: true,
                writable: true,
              };
            }
          }
          if (
            tag !== 'c:' &&
            typeof prop === 'string' &&
            descriptor !== undefined &&
            'value' in descriptor &&
            !discoverShape &&
            shapeTag === undefined
          ) {
            if (
              tag === 'o:' &&
              options.declaredResultFields?.includes(prop) &&
              !Object.hasOwn(assigned, prop)
            ) {
              declaredField = prop;
              if (collectDeclared) descriptorRead = `o:${prop}`;
            }
            const payload = payloads.find((item) => item.tag === tag);
            // An assigned field cannot guide another choice, but reading it
            // must not erase an earlier unresolved descriptor-value hint.
            if (
              (varyExisting ||
                payload?.varyExisting === true ||
                payload?.shapeFields?.includes(prop)) &&
              !Object.hasOwn(assigned, prop)
            )
              descriptorRead = `${tag}${prop}`;
          }
          return descriptor;
        },
        get(target, prop) {
          if (typeof prop !== 'string') return undefined;
          if (
            tag !== 'c:' &&
            (tag !== 'o:' || options.declaredResultFields === undefined) &&
            !discoverShape &&
            shapeTag === undefined
          )
            descriptorRead = undefined;
          if (tag === 'c:') contextRead(prop);
          else if (
            tag === 'o:' &&
            options.declaredResultFields?.includes(prop) &&
            !Object.hasOwn(assigned, prop)
          ) {
            // An ordinary unassigned value read takes over the context hint.
            // Fixed or assigned fields leave the latest unresolved field in place.
            declaredField = prop;
            if (collectDeclared) reads.add(`o:${prop}`);
          }
          if (prop in target) {
            const payload = payloads.find((item) => item.tag === tag);
            if (
              (varyExisting ||
                payload?.varyExisting === true ||
                payload?.shapeFields?.includes(prop)) &&
              !(prop in assigned)
            ) {
              reads.add(`${tag}${prop}`);
            }
            return target[prop];
          }
          reads.add(`${tag}${prop}`);
          noteShapeField(tag, prop);
          return undefined;
        },
        has(target, prop) {
          if (typeof prop === 'string' && !(prop in target)) {
            reads.add(`${tag}${prop}`);
          }
          return prop in target;
        },
      });
    };
    const trace = (): void => {
      try {
        let event = { ...fixedEvent };
        for (const payload of payloads) {
          if (payload.eventField === undefined) {
            event = recording(
              overlay(payload.base, event),
              assignment.payloads[payload.tag] ?? {},
              payload.tag,
            ) as Record<string, unknown>;
          } else {
            event[payload.eventField] = recording(
              payload.base,
              assignment.payloads[payload.tag] ?? {},
              payload.tag,
            );
          }
        }
        (discoverShape || shapeTag !== undefined || selectedPending
          ? (options.payloadShapeGuard ?? guard)
          : guard)({
          context: recording(
            baseContext,
            assignment.contextOverrides,
            'c:',
            options.varyExistingContext === true,
          ),
          event,
        });
      } catch {
        coverageCheckpoint();
        // Reads observed before the throw still guide the search.
      } finally {
        coverageCheckpoint();
      }
    };
    trace();
    // Exact cardinality may short-circuit before any named property is read.
    // Fixed-context reads cannot guide values, so they do not suppress padding.
    // Explore only an observed payload enumeration, within the same four-field
    // assignment bound. Context and fixed event fields remain unchanged.
    if (
      options.discoverPayloadShape === true &&
      (discoverShape ||
        ![...reads].some(
          (key) =>
            !key.startsWith('c:') ||
            (options.assignContext !== false &&
              !options.fixedContextFields?.includes(key.slice(2))),
        ))
    ) {
      for (const payload of payloads) {
        if (!enumerated.has(payload.tag)) continue;
        shapeTag = payload.tag;
        // Overriding existing default data keys preserves their enumerable set.
        // New keys can encounter inherited setters; keep the original trials
        // for those, event-level merges and descriptor-backed seeds.
        const data = bases.get(payload.base)?.data;
        const assigned = assignment.payloads[payload.tag] ?? {};
        const unpaddedWidth =
          payload.eventField !== undefined &&
          data !== undefined &&
          !Object.hasOwn(assigned, '__proto__') &&
          Object.keys(assigned).every((key) => Object.hasOwn(data, key))
            ? Object.keys(data).length
            : undefined;
        let previousWidth: number | undefined;
        for (shapeWidth = 1; shapeWidth <= 4; shapeWidth++) {
          coverageCheckpoint();
          if (++probeBudget.probes > MAX_PROBES) return [...reads];
          // Keep every logical trial's charge, but evaluate an identical
          // guidance-only padding shape once within this payload/read pass.
          // The first selected-shape trace remains separate from trace() above.
          const width =
            unpaddedWidth === undefined
              ? undefined
              : Math.max(unpaddedWidth, shapeWidth);
          if (width !== undefined && width === previousWidth) continue;
          previousWidth = width;
          trace();
        }
      }
    }
    // An explicit assignable read is the next useful constraint. Descriptor
    // queries made by enumeration are fallback guidance only when none remains.
    return [
      ...reads,
      ...([...reads].some(
        (key) =>
          !key.startsWith('c:') ||
          (options.assignContext !== false &&
            !options.fixedContextFields?.includes(key.slice(2))),
      )
        ? []
        : descriptorRead === undefined
          ? []
          : [descriptorRead]),
    ];
  };

  const initial: ProbeAssignment = {
    context: baseContext,
    contextOverrides: {},
    payloads: {},
  };
  if (options.discoverPayloadShape === true) {
    // Enrichment must not add an optional field to an already valid seed.
    if (passes(initial)) return initial;
    // Exact own-field tests may hide every semantic read. Learn their names
    // once, then let ordinary value reads guide the same bounded search over
    // a fresh JSON-safe shape rather than exhausting unrelated combinations.
    readsUnder(initial, true);
    payloads = payloads.map((payload) => {
      const fields = discovered.get(payload.tag);
      if (fields === undefined || fields.size > 4) return payload;
      const shapeFields = [...fields].filter(
        (field) => !Object.hasOwn(payload.base, field),
      );
      const base = overlay(payload.base, {});
      for (const field of shapeFields) {
        Object.defineProperty(base, field, {
          value: null,
          enumerable: true,
          configurable: true,
          writable: true,
        });
      }
      return {
        ...payload,
        base,
        shapeFields,
      };
    });
  }

  function* search(
    assignment: ProbeAssignment,
    depth: number,
    deferred: boolean,
    declaredDepth?: number,
  ): Generator<void, ProbeAssignment | undefined> {
    // Resume before evaluation so the other traversal shares every probe charge.
    yield;
    coverageCheckpoint();
    if (probeBudget.probes >= MAX_PROBES) return undefined;
    if (declaredDepth === undefined || depth === declaredDepth) {
      if (passes(assignment)) return assignment;
    }
    if (depth >= (declaredDepth ?? 4)) return undefined;
    // Each declared-output trace runs the original predicate for guidance.
    // It shares the allowance with concrete evaluations across all depths.
    if (
      options.declaredResultFields !== undefined &&
      ++probeBudget.probes > MAX_PROBES
    )
      return undefined;
    for (const key of readsUnder(
      assignment,
      false,
      declaredDepth !== undefined,
    )) {
      const tag = key.slice(0, 2);
      const field = key.slice(2);
      if (
        options.declaredResultFields !== undefined &&
        (tag !== 'o:' || !options.declaredResultFields.includes(field))
      )
        continue;
      if (
        tag === 'c:' &&
        (options.assignContext === false ||
          options.fixedContextFields?.includes(field))
      )
        continue;
      const assigned =
        tag === 'c:'
          ? assignment.contextOverrides
          : (assignment.payloads[tag] ?? {});
      const payload = payloads.find((item) => item.tag === tag);
      if (
        payload?.shapeFields !== undefined &&
        discovered.get(tag)?.has(field) &&
        !payload.shapeFields.includes(field)
      )
        continue;
      if (
        payload?.shapeFields !== undefined &&
        new Set([...payload.shapeFields, ...Object.keys(assigned), field])
          .size > 4
      )
        continue;
      const base = tag === 'c:' ? baseContext : payload?.base;
      const hasBaseline =
        base !== undefined && Object.prototype.hasOwnProperty.call(base, field);
      const baseline = hasBaseline
        ? (base as Record<string, unknown>)[field]
        : undefined;
      const candidates =
        declaredDepth === undefined
          ? candidateValues(
              key,
              hasBaseline,
              baseline,
              deferred &&
                payload?.shapeFields?.includes(field) === true &&
                baseline === null,
            )
          : new Set([
              ...(declaredValues.get(field) ?? []),
              ...declaredCandidates,
            ]);
      for (const value of candidates) {
        coverageCheckpoint();
        if (probeBudget.probes >= MAX_PROBES) return undefined;
        if (declaredDepth !== undefined && value === baseline) continue;
        const nextDepth = depth + (hasBaseline && value === baseline ? 0 : 1);
        const next =
          tag === 'c:'
            ? {
                ...assignment,
                context: { ...assignment.context, [field]: value },
                contextOverrides: { ...assigned, [field]: value },
              }
            : {
                ...assignment,
                payloads: {
                  ...assignment.payloads,
                  [tag]: {
                    ...(assignment.payloads[tag] ?? {}),
                    [field]: value,
                  },
                },
              };
        const found = yield* search(next, nextDepth, deferred, declaredDepth);
        if (found !== undefined) return found;
      }
    }
    return undefined;
  }

  if (options.declaredResultFields !== undefined) {
    const arm = options.declaredArm;
    const cache = coverageRuns.getStore()?.declaredMisses;
    const predicates = arm?.guard.predicates;
    const context =
      cache && predicates && options.declaredResultFields.length > 0
        ? declaredMissContext(predicates, options.initialContext ?? {})
        : undefined;
    // coverageArmResults constructs the fixed event and complete data seed.
    // An object-valued field would share mutable data with the predicate.
    const seed = Object.entries(payloads[0].base);
    const evidence: DeclaredMiss | undefined =
      context &&
      predicates &&
      seed.every(([, value]) => typeof value === 'string')
        ? {
            predicates,
            event: fixedEvent,
            seed,
            fields: options.declaredResultFields,
            values: declaredCandidates,
            allowance: MAX_PROBES - probeBudget.probes,
            ...context,
          }
        : undefined;
    const byArm = arm && cache?.get(arm.invocation);
    const misses = arm && byArm?.get(arm.index);
    coverageCheckpoint();
    if (evidence && misses?.some((entry) => isDeepStrictEqual(entry, evidence)))
      return undefined;
    // The complete seed and the existing reached-string guidance go first.
    // Then deepen one changed placeholder at a time under the same budget.
    for (const limit of [undefined, 1, 2, 3, 4]) {
      if (limit !== undefined && limit > options.declaredResultFields.length)
        break;
      const traversal = search(initial, 0, false, limit);
      let step = traversal.next();
      while (!step.done) step = traversal.next();
      if (step.value !== undefined) return step.value;
      if (probeBudget.probes >= MAX_PROBES) break;
    }
    coverageCheckpoint();
    if (evidence && cache && arm) {
      if (misses) misses.push(evidence);
      else if (byArm) byArm.set(arm.index, [evidence]);
      else cache.set(arm.invocation, new Map([[arm.index, [evidence]]]));
    }
    return undefined;
  }

  const shapes = payloads;
  const slots = shapes.flatMap((payload, index) =>
    (payload.shapeFields ?? []).map((field) => ({ index, field })),
  );
  if (slots.length > 4) return undefined;
  // An observed own-field read may be an optional branch discriminator.
  // Try at most sixteen concrete shapes, sharing the same probe budget.
  for (
    let mask = 0;
    mask < 1 << slots.length && probeBudget.probes <= MAX_PROBES;
    mask++
  ) {
    payloads = shapes.map((payload, index) => {
      if (payload.shapeFields === undefined) return payload;
      const fields = slots
        .filter(
          (slot, bit) => slot.index === index && (mask & (1 << bit)) !== 0,
        )
        .map((slot) => slot.field);
      const base = overlay(payload.base, {});
      for (const field of payload.shapeFields) {
        if (!fields.includes(field)) delete base[field];
      }
      return { ...payload, base, shapeFields: fields };
    });
    const paired = payloads.some(
      (payload) => (payload.shapeFields?.length ?? 0) > 0,
    );
    const continuations = [
      search(initial, 0, false),
      ...(paired ? [search(initial, 0, true)] : []),
    ];
    const active = continuations.map(() => true);
    let found: ProbeAssignment | undefined;
    try {
      while (active.some(Boolean) && found === undefined) {
        for (let index = 0; index < continuations.length; index++) {
          if (!active[index]) continue;
          const step = continuations[index].next();
          if (step.done) {
            active[index] = false;
            if (step.value !== undefined) {
              found = step.value;
              break;
            }
          }
        }
      }
    } finally {
      // Neither continuation may retain a suspended read across presence masks.
      for (const continuation of continuations) continuation.return(undefined);
    }
    if (found === undefined) continue;
    for (const payload of payloads) {
      if (payload.shapeFields === undefined) continue;
      found.payloads[payload.tag] = {
        ...Object.fromEntries(
          payload.shapeFields.map((field) => [field, null]),
        ),
        ...found.payloads[payload.tag],
      };
    }
    return found;
  }
  return undefined;
}

function probeGuardSatisfiable(
  guard: (arg: GuardArgs) => unknown,
  fixedEvent: Readonly<Record<string, unknown>>,
  payloads: readonly ProbePayload[],
  extraValues: readonly unknown[],
  initialContext?: Record<string, unknown>,
): boolean {
  return (
    probeGuardAssignment(guard, fixedEvent, payloads, extraValues, {
      initialContext,
      varyExistingContext: true,
      fixedContextFields: ['enabledPlaybooks'],
    }) !== undefined
  );
}

interface ProbePayload {
  /** Omit to vary missing top-level event fields while preserving fixed ones. */
  eventField?: string;
  /** A two-character assignment/read tag, such as `o:` or `r:`. */
  tag: string;
  base: object;
  /** Error properties are variable inputs even when the seed already has one. */
  varyExisting?: boolean;
  /** Missing raw-child fields learned before semantic value-read guidance. */
  shapeFields?: readonly string[];
}

interface ProbeAssignment {
  context: Record<string, unknown>;
  contextOverrides: Record<string, unknown>;
  payloads: Record<string, Record<string, unknown>>;
}

function overlaidObject(
  base: object,
  assigned: Record<string, unknown>,
): Record<string, unknown> {
  const copy = Object.create(Object.getPrototypeOf(base)) as Record<
    string,
    unknown
  >;
  Object.defineProperties(copy, Object.getOwnPropertyDescriptors(base));
  Object.assign(copy, assigned);
  return copy;
}

/**
 * Bounded guard probing with a fixed, real event surface. Only context and the
 * named nested payloads are assignable; event-level fields such as `type` and
 * `actorId` remain the values XState actually supplies.
 */
function doneGuardSatisfiable(
  guard: ResolvedGuard,
  event: Readonly<Record<string, unknown>>,
  output: Record<string, unknown>,
  extraValues: readonly unknown[],
  fixedOutput = false,
  initialContext?: Record<string, unknown>,
): boolean {
  return probeGuardSatisfiable(
    guard.run,
    fixedOutput ? { ...event, output } : event,
    fixedOutput ? [] : [{ eventField: 'output', tag: 'o:', base: output }],
    [...guard.probeValues, ...extraValues],
    initialContext,
  );
}

/** A concrete initialized-context/output assignment selecting one done arm. */
function controllerDoneGuardAssignment(
  guard: ResolvedGuard,
  event: Readonly<Record<string, unknown>>,
  output: Record<string, unknown>,
  extraValues: readonly unknown[],
  initialContext: Record<string, unknown>,
): ProbeAssignment | undefined {
  return probeGuardAssignment(
    guard.run,
    event,
    [{ eventField: 'output', tag: 'o:', base: output }],
    [...guard.probeValues, ...extraValues],
    { initialContext, varyExistingContext: true },
  );
}

function errorGuardSatisfiable(
  guard: ResolvedGuard,
  event: Readonly<Record<string, unknown>>,
  error: Error,
  extraValues: readonly unknown[],
  initialContext?: Record<string, unknown>,
): boolean {
  return probeGuardSatisfiable(
    guard.run,
    event,
    [{ eventField: 'error', tag: 'r:', base: error, varyExisting: true }],
    [...guard.probeValues, ...extraValues],
    initialContext,
  );
}

function isDescendantOf(ref: StateRef, ancestor: StateRef): boolean {
  return (
    ref.path.length > ancestor.path.length &&
    ancestor.path.every((part, index) => ref.path[index] === part)
  );
}

/** Picks the initially active Captain leaf from each immediate parallel region. */
function parallelBranchCaptains(
  parallel: StateRef,
  refs: readonly StateRef[],
  captains: readonly CaptainRef[],
): CaptainRef[] {
  const regions = refs.filter((ref) => ref.parent === parallel);
  const selected: CaptainRef[] = [];
  for (const region of regions) {
    const captain = captains.find((candidate) =>
      targetEntersRef(refs, region, candidate.ref),
    );
    if (captain !== undefined) selected.push(captain);
  }
  return selected;
}

function repeatedParallelRoleFindings(
  refs: readonly StateRef[],
  captains: readonly CaptainRef[],
): string[] {
  const findings: string[] = [];
  for (const parallel of refs.filter((ref) => ref.state.type === 'parallel')) {
    const regions = refs.filter((ref) => ref.parent === parallel);
    const priorRoles = new Set<string>();
    for (const region of regions) {
      // Sequential appearances inside one region are never concurrent. Fold
      // the complete descendant region to a set, then compare across siblings;
      // nested parallel descendants are therefore visible to their ancestors
      // and are also checked independently at their own parallel boundary.
      const regionRoles = new Set(
        captains.flatMap((captain) => {
          if (
            captain.binding.actor !== 'player' ||
            (!sameStateRef(captain.ref, region) &&
              !isDescendantOf(captain.ref, region))
          ) {
            return [];
          }
          const role = captain.binding.role?.trim().toLowerCase();
          return role === undefined || role === '' ? [] : [role];
        }),
      );
      for (const role of regionRoles) {
        if (priorRoles.has(role)) {
          findings.push(
            `parallel state ${parallel.stableId} repeats canonical role ${role}`,
          );
        }
      }
      for (const role of regionRoles) priorRoles.add(role);
    }
  }
  return [...new Set(findings)];
}

function scriptedOutputs(
  entries: readonly {
    captain: CaptainRef;
    output: Record<string, unknown>;
  }[],
): { script: CaptainScript; calls: Map<string, number> } {
  const calls = new Map<string, number>();
  const byState = new Map(
    entries.map(({ captain, output }) => [
      captainPublicStateId(captain),
      output,
    ]),
  );
  const bySource = new Map(
    entries.map(({ captain, output }) => [captain.binding.sourceItem, output]),
  );
  return {
    calls,
    script: (input) => {
      const stateId =
        typeof input.stateId === 'string' ? input.stateId : undefined;
      const sourceItem =
        typeof input.sourceItem === 'string' ? input.sourceItem : undefined;
      const key = stateId ?? sourceItem;
      const output =
        (stateId === undefined ? undefined : byState.get(stateId)) ??
        (sourceItem === undefined ? undefined : bySource.get(sourceItem));
      if (key === undefined || output === undefined) return null;
      const count = (calls.get(key) ?? 0) + 1;
      calls.set(key, count);
      return count === 1 ? output : null;
    },
  };
}

function callCount(
  calls: ReadonlyMap<string, number>,
  captain: CaptainRef,
): number {
  return (
    calls.get(captainPublicStateId(captain)) ??
    calls.get(captain.binding.sourceItem) ??
    0
  );
}

type PlaybookOutcome = 'onDone' | 'onError';

interface PlaybookEntryPlan {
  captain: CaptainRef;
  output: Record<string, unknown>;
}

interface ChildCoverageEntry {
  drive?: InterruptDrive;
  preceding?: PlaybookEntryPlan;
  alternatives?: Iterator<InterruptDrive, void>;
}

/** One public drive or the actual initialized state, never a private jump. */
function childCoverageDrive(
  machine: MachineLike,
  refs: readonly StateRef[],
  ref: StateRef,
  targetId: string,
  candidates: readonly unknown[],
): ChildCoverageEntry | undefined {
  const interrupt = interruptDriveForRef(
    machine,
    refs,
    ref,
    targetId,
    candidates,
  );
  const alternatives = entryDrivesForRef(
    machine,
    refs,
    ref,
    candidates,
    initializedMachineContext(machine),
  );
  // A valid interrupt need not preserve every public entry's reached context.
  if (interrupt.satisfiable) return { drive: interrupt, alternatives };
  const entry = alternatives.next();
  if (!entry.done) return { drive: entry.value, alternatives };
  return initialActiveRefs(machine.config, refs).some((active) =>
    sameStateRef(active, ref),
  )
    ? {}
    : undefined;
}

type CoverageInvocation =
  { kind: 'acting'; value: CaptainRef } | { kind: 'child'; value: PlaybookRef };

interface CoveragePathStep {
  node: CoverageInvocation;
  result: Exclude<ScriptResult, null>;
  next: CoverageInvocation;
  questionWait?: StateRef;
  siblingCompletion?: {
    target: StateRef;
    eventType: string;
    armIndex: number;
  };
  join?: ParallelJoinStep;
  interrupt?: {
    event: Record<string, unknown>;
    armIndex: number;
    targetId: string;
  };
}

interface ParallelJoinStep {
  parallel: StateRef;
  final: StateRef;
  target: StateRef;
  armIndex: number;
  completion: { eventType: string; armIndex: number };
}

function regionFinished(
  region: StateRef,
  refs: readonly StateRef[],
  snapshot: Snapshot,
): boolean {
  if (region.state.type === 'final') return atState(region)(snapshot);
  const children = refs.filter((ref) => ref.parent === region);
  return region.state.type === 'parallel'
    ? children.length > 0 &&
        children.every((child) => regionFinished(child, refs, snapshot))
    : children.some(
        (child) => child.state.type === 'final' && atState(child)(snapshot),
      );
}

/** A scheduling hint only: unsupported data never compares equal or loses a path. */
function questionProgressSnapshot(
  context: Record<string, unknown>,
): { value: unknown } | undefined {
  let visits = 0;
  let textSize = 0;
  const active = new Set<object>();
  const copies = new Map<object, object>();
  const unsupported = Symbol('unsupported');
  const copy = (value: unknown, depth: number): unknown => {
    if (++visits > 128 || depth > 8) throw unsupported;
    if (typeof value === 'string') {
      textSize += value.length;
      if (textSize > 65536) throw unsupported;
    }
    if (
      value === null ||
      ['undefined', 'boolean', 'number', 'string', 'bigint'].includes(
        typeof value,
      )
    )
      return value;
    if (
      typeof value !== 'object' ||
      utilTypes.isProxy(value) ||
      active.has(value)
    )
      throw unsupported;
    const previous = copies.get(value);
    if (previous !== undefined) return previous;
    const prototype = Object.getPrototypeOf(value);
    if (
      prototype !== Object.prototype &&
      prototype !== null &&
      prototype !== Array.prototype
    )
      throw unsupported;
    const keys = Reflect.ownKeys(value);
    if (keys.length > 128) throw unsupported;
    if (
      Array.isArray(value) &&
      (value.length > 127 || keys.length !== value.length + 1)
    )
      throw unsupported;
    const result = Array.isArray(value)
      ? []
      : (Object.create(prototype) as object);
    copies.set(value, result);
    active.add(value);
    for (const key of keys) {
      if (typeof key !== 'string') throw unsupported;
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (descriptor === undefined || !('value' in descriptor))
        throw unsupported;
      Object.defineProperty(result, key, {
        ...descriptor,
        value: copy(descriptor.value, depth + 1),
      });
    }
    active.delete(value);
    return result;
  };
  try {
    return { value: copy(context, 0) };
  } catch {
    return undefined;
  }
}

interface CoveragePath {
  root: CoverageInvocation;
  drive?: InterruptDrive;
  steps: readonly CoveragePathStep[];
  witness?: CoverageWitness;
  fifoOnly?: boolean;
  remainingStatuses?: readonly Record<string, unknown>[];
  alternatives?: Iterator<InterruptDrive, void>;
}

interface PendingCoverageInvocation {
  node: CoverageInvocation;
  input: Record<string, unknown>;
  inputContext?: Record<string, unknown>;
  complete(result: ScriptResult): void;
}

/** The source region when the two invocations can be active concurrently. */
function parallelSiblingRegion(
  machine: MachineLike,
  source: StateRef,
  other: StateRef,
): StateRef | undefined {
  for (
    let region: StateRef | undefined = source;
    region;
    region = region.parent
  ) {
    const parent = region.parent;
    if (
      (parent?.state ?? (machine.config as StateNodeLike)).type ===
        'parallel' &&
      (parent === undefined || isDescendantOf(other, parent)) &&
      !sameStateRef(other, region) &&
      !isDescendantOf(other, region)
    )
      return region;
  }
  return undefined;
}

function coverageNodeKey(node: CoverageInvocation): string {
  return `${stateRefKey(node.value.ref)}:${node.value.invocationIndex}`;
}

function coverageNodes(
  captains: readonly CaptainRef[],
  playbooks: readonly PlaybookRef[],
): CoverageInvocation[] {
  return [
    ...captains.map((value): CoverageInvocation => ({ kind: 'acting', value })),
    ...playbooks.map((value): CoverageInvocation => ({ kind: 'child', value })),
  ];
}

function observedTransition(
  machine: MachineLike,
  transitions: readonly TransitionObservation[],
  source: StateRef,
  eventType: string,
  armIndex: number,
  target: StateRef,
): TransitionObservation | undefined {
  const sourceId = resolvedStateNode(machine, source)?.id;
  const targetId = resolvedStateNode(machine, target)?.id;
  return sourceId === undefined || targetId === undefined
    ? undefined
    : transitions.find(
        (transition) =>
          transition.sourceId === sourceId &&
          transition.event?.type === eventType &&
          transition.armIndex === armIndex &&
          transition.targetIds.includes(targetId),
      );
}

/** Require the indicated final entry and the subsequent ordered parent join. */
async function completeParallelJoin(
  machine: MachineLike,
  actor: DrivenActor,
  pending: PendingCoverageInvocation,
  result: Exclude<ScriptResult, null>,
  join: ParallelJoinStep,
): Promise<boolean> {
  const { parallel, final, target, armIndex, completion } = join;
  const parallelId = resolvedStateNode(machine, parallel)?.id;
  const finalId = resolvedStateNode(machine, final)?.id;
  if (parallelId === undefined || finalId === undefined) return false;
  const before = actor.coverageTransitions.length;
  pending.complete(result);
  const finished = await settle(
    actor,
    () =>
      actor.coverageTransitions
        .slice(before)
        .some((transition) => transition.event?.type === completion.eventType),
    PARALLEL_SETTLE_MS,
  );
  if (!finished || actor.getSnapshot().status === 'error') return false;
  const observed = actor.coverageTransitions.slice(before);
  const entered = observedTransition(
    machine,
    observed,
    pending.node.value.ref,
    completion.eventType,
    completion.armIndex,
    final,
  );
  return (
    entered?.enteredFinalIds?.includes(finalId) === true &&
    observedTransition(
      machine,
      observed.slice(observed.indexOf(entered) + 1),
      parallel,
      `xstate.done.state.${parallelId}`,
      armIndex,
      target,
    ) !== undefined
  );
}

/** The exact ordered output candidates used both for entry and target arms. */
function coverageArmResults(
  machine: MachineLike,
  node: CoverageInvocation,
  outcome: PlaybookOutcome,
  armIndex: number,
  context: Record<string, unknown>,
  input: Record<string, unknown>,
  candidates: readonly unknown[],
  dynamicTarget?: DynamicPlaybookFields,
  requiredResult?: string,
  includeBare = false,
  firstOnly = false,
): Exclude<ScriptResult, null>[] {
  const arms = transitionArms(node.value.invocation[outcome]);
  const guard = orderedArmPredicate(machine, arms, armIndex);
  if (guard === undefined) return [];
  const { declaredResultValues, controllerMachine } = coverageRuns.getStore()!;
  const declaredCaptainResult =
    node.kind === 'acting' &&
    node.value.binding.actor === 'captain' &&
    !controllerMachine;
  const selectedGuard = resolveGuard(machine, armGuard(arms[armIndex]));
  const shapeGuard =
    node.kind === 'child' && outcome === 'onDone'
      ? selectedGuard?.run
      : undefined;
  const childValues =
    node.kind === 'child' && outcome === 'onDone'
      ? [{ name: 'Error', message: 'coverage: child failure' }]
      : [];
  const actorId = invocationActorId(machine, node.value);
  const event = {
    type: `xstate.${outcome === 'onDone' ? 'done' : 'error'}.actor.${actorId}`,
    actorId,
  };
  const bases: (Record<string, unknown> | Error)[] =
    outcome === 'onError'
      ? node.kind === 'child'
        ? [
            nestedFailure(
              typeof input.playbookId === 'string'
                ? input.playbookId
                : COVERAGE_PLAYBOOK_ID,
            ),
            nestedAborted(
              typeof input.playbookId === 'string'
                ? input.playbookId
                : COVERAGE_PLAYBOOK_ID,
            ),
            nestedFailureTerminal(
              typeof input.playbookId === 'string'
                ? input.playbookId
                : COVERAGE_PLAYBOOK_ID,
            ),
            new Error('coverage: generic nested playbook failure'),
          ]
        : [new Error('coverage: forced captain failure')]
      : node.kind === 'child'
        ? [{}, nestedSuccessOutput(), { invalidCoverageOutput: undefined }]
        : (requiredResult === undefined
            ? Object.keys(node.value.binding.result)
            : [requiredResult]
          ).flatMap((key) =>
            resultOutputCandidates(
              node.value.binding,
              key,
              selectedGuard,
              guard,
            ).map((output) => ({
              ...output,
              ...(dynamicTarget === undefined ||
              node.value.binding.actor === 'script'
                ? {}
                : {
                    [dynamicTarget.playbookIdContext]: COVERAGE_PLAYBOOK_ID,
                    [dynamicTarget.textContext]: COVERAGE_PLAYBOOK_INPUT,
                  }),
            })),
          );
  if (
    includeBare &&
    node.kind === 'acting' &&
    node.value.binding.actor !== 'script' &&
    outcome === 'onDone'
  ) {
    bases.push(
      ...Object.keys(node.value.binding.result).map((guard) => ({ guard })),
    );
  }
  const results: Exclude<ScriptResult, null>[] = [];
  for (const base of bases) {
    coverageCheckpoint();
    if (
      node.kind === 'acting' &&
      node.value.binding.actor === 'script' &&
      outcome === 'onDone'
    ) {
      if (
        directlySelectedEventArm(
          machine,
          arms,
          { ...event, output: base },
          context,
        ) === armIndex
      ) {
        results.push(base);
        if (firstOnly) return results;
      }
      continue;
    }
    const output = base as Record<string, unknown>;
    const description =
      node.kind === 'acting' && outcome === 'onDone'
        ? node.value.binding.result[String(output.guard)]
        : undefined;
    // The separate bare question seed audits malformed completions at a
    // defensive arm. It never drives a declared result or a predecessor.
    const bareQuestion =
      includeBare &&
      output.guard === NEEDS_BOSS_REPLY &&
      !Object.hasOwn(output, 'question');
    const fields =
      !bareQuestion &&
      description !== undefined &&
      OUTPUT_CLAUSE.test(description)
        ? requiredFields(description).filter(
            (field) =>
              field !== 'guard' && output[field] === `coverage:${field}`,
          )
        : undefined;
    const assignment = probeGuardAssignment(
      guard.run,
      event,
      [
        {
          eventField: outcome === 'onDone' ? 'output' : 'error',
          tag: outcome === 'onDone' ? 'o:' : 'r:',
          base,
          ...(outcome === 'onError' ? { varyExisting: true } : {}),
        },
      ],
      fields?.length
        ? [
            ...(selectedGuard?.probeValues ?? []),
            ...guard.probeValues,
            ...GENERIC_VALUES,
            ...declaredResultValues,
          ]
        : [
            ...guard.probeValues,
            ...GENERIC_VALUES,
            ...candidates,
            ...childValues,
          ],
      {
        initialContext: context,
        assignContext: false,
        discoverPayloadShape: node.kind === 'child' && outcome === 'onDone',
        declaredResultFields: fields,
        declaredCaptainResult,
        declaredArm: {
          invocation: node.value.invocation,
          index: armIndex,
          guard,
        },
        ...(shapeGuard === undefined ? {} : { payloadShapeGuard: shapeGuard }),
      },
    );
    if (assignment !== undefined) {
      results.push(
        assignedPayload(base, assignment, outcome === 'onDone' ? 'o:' : 'r:'),
      );
      if (firstOnly) return results;
    }
  }
  // The public successful child envelope may omit output entirely. Probe that
  // one concrete value without object synthesis or mutable reached context.
  if (
    node.kind === 'child' &&
    outcome === 'onDone' &&
    probeGuardAssignment(guard.run, { ...event, output: undefined }, [], [], {
      initialContext: context,
      assignContext: false,
    }) !== undefined
  )
    results.push(undefined);
  return results;
}

/** Replay every prefix transition; no persisted private-state restoration. */
async function replayCoveragePath(
  machine: MachineLike,
  nodes: readonly CoverageInvocation[],
  path: CoveragePath,
  controllerRoute?: ControllerRoute,
): Promise<{
  actor: DrivenActor;
  pending?: PendingCoverageInvocation;
  siblingInvocations: PendingCoverageInvocation[];
  questionContexts: ReadonlyMap<
    string,
    ReturnType<typeof questionProgressSnapshot>
  >;
  inputFailure?: string;
  continueWith(script: CaptainScript): void;
}> {
  const gate = { armed: path.drive === undefined };
  let expected = path.root;
  let downstream: CaptainScript | undefined;
  const pending = new Map<string, PendingCoverageInvocation>();
  const inputContexts = new Map<string, Record<string, unknown>>();
  const questionContexts = new Map<
    string,
    ReturnType<typeof questionProgressSnapshot>
  >();
  const script: CaptainScript = (input, actorId) => {
    if (downstream !== undefined) return downstream(input, actorId);
    const node = nodes.find(
      (candidate) => invocationActorId(machine, candidate.value) === actorId,
    );
    if (
      !gate.armed ||
      node === undefined ||
      (coverageNodeKey(node) !== coverageNodeKey(expected) &&
        (controllerRoute !== undefined ||
          parallelSiblingRegion(machine, node.value.ref, expected.value.ref) ===
            undefined))
    )
      return null;
    const stateId =
      node.kind === 'acting'
        ? captainPublicStateId(node.value)
        : node.value.ref.stableId;
    // A flat acting binding may use its node id instead of an input stateId.
    const flatBinding =
      controllerRoute === undefined &&
      node.kind === 'acting' &&
      node.value.binding.actor !== 'script' &&
      node.value.ref.path.length === 1 &&
      input.stateId === undefined &&
      input.sourceItem === node.value.binding.sourceItem;
    if (
      (input.stateId !== stateId && !flatBinding) ||
      (controllerRoute && input.parsedDecision !== undefined)
    )
      return null;
    return new Promise<ScriptResult>((complete) => {
      const key = coverageNodeKey(node);
      const inputContext = inputContexts.get(key);
      inputContexts.delete(key);
      pending.set(key, { node, input, inputContext, complete });
    });
  };
  const checks = coverageRuns.getStore()?.literalChecks;
  const literalChecks =
    checks !== undefined &&
    (path.drive === undefined ||
      isDeepStrictEqual(path.drive.context, initializedMachineContext(machine)))
      ? checks
      : undefined;
  const literalInputFailure = 'reached invocation input evaluation failed';
  const literalInputFailures = new Set<unknown>();
  const observeInputs =
    literalChecks === undefined
      ? undefined
      : (provided: MachineLike) => {
          for (const node of nodes) {
            if (
              node.kind !== 'child' ||
              !literalChecks.tracks(node.value.invocation)
            )
              continue;
            const { ref, invocationIndex, invocation } = node.value;
            // The verifier's provided machine has its own resolved invocation
            // objects. Record a fault only inside the real input evaluation.
            const resolved = resolvedStateNode(provided, ref)?.invoke?.[
              invocationIndex
            ];
            const input = resolved?.input;
            if (
              resolved === undefined ||
              typeof input !== 'function' ||
              resolved ===
                resolvedStateNode(machine, ref)?.invoke?.[invocationIndex]
            )
              continue;
            resolved.input = (args) => {
              try {
                const value = input(args);
                inputContexts.set(coverageNodeKey(node), args.context);
                return value;
              } catch (error) {
                literalInputFailures.add(error);
                literalChecks.inputFailed(invocation);
                throw error;
              }
            };
          }
        };
  const actor = controllerRoute
    ? makeControllerActor(
        controllerRoute,
        script,
        path.witness?.input,
        observeInputs,
      )
    : makeActor(
        machine,
        script,
        script,
        undefined,
        path.witness?.input,
        observeInputs,
      );
  const observedInputs = new WeakSet<PendingCoverageInvocation>();
  const observe = (current: PendingCoverageInvocation | undefined) => {
    if (
      literalChecks !== undefined &&
      current?.node.kind === 'child' &&
      current.inputContext !== undefined &&
      !observedInputs.has(current) &&
      atState(current.node.value.ref)(actor.getSnapshot())
    ) {
      observedInputs.add(current);
      literalChecks.observe(
        current.node.value.invocation,
        current.inputContext,
        current.input,
      );
    }
  };
  gate.armed = true;
  if (path.drive !== undefined) actor.send(path.drive.event);
  for (const event of path.witness?.events ?? []) {
    coverageCheckpoint();
    pending.clear();
    actor.send(event);
    await coverageYield(true);
  }
  const currentInvocation = () => pending.get(coverageNodeKey(expected));
  const wait = () =>
    settle(
      actor,
      (snapshot) =>
        (currentInvocation() !== undefined &&
          atState(expected.value.ref)(snapshot)) ||
        snapshot.status === 'done' ||
        snapshot.status === 'error',
      PARALLEL_SETTLE_MS,
    );
  let completedPrefix = true;
  for (const step of path.steps) {
    await coverageYield();
    await wait();
    const current = pending.get(coverageNodeKey(step.node));
    if (
      current === undefined ||
      !atState(step.node.value.ref)(actor.getSnapshot())
    ) {
      completedPrefix = false;
      break;
    }
    observe(current);
    const questionContext =
      step.questionWait === undefined
        ? undefined
        : questionProgressSnapshot(actor.getSnapshot().context);
    pending.delete(coverageNodeKey(step.node));
    expected = step.next;
    if (step.siblingCompletion !== undefined) {
      const { target, eventType, armIndex } = step.siblingCompletion;
      const before = actor.coverageTransitions.length;
      const continuing = currentInvocation();
      observe(continuing);
      current.complete(step.result);
      if (
        continuing === undefined ||
        !(await settle(
          actor,
          (snapshot) =>
            currentInvocation() === continuing &&
            atState(expected.value.ref)(snapshot) &&
            atState(target)(snapshot) &&
            observedTransition(
              machine,
              actor.coverageTransitions.slice(before),
              step.node.value.ref,
              eventType,
              armIndex,
              target,
            ) !== undefined,
          PARALLEL_SETTLE_MS,
        ))
      ) {
        completedPrefix = false;
        break;
      }
    } else if (step.interrupt !== undefined) {
      const before = actor.coverageTransitions.length;
      actor.send(step.interrupt.event);
      if (
        !actor.coverageTransitions
          .slice(before)
          .some(
            (transition) =>
              transition.root &&
              transition.armIndex === step.interrupt!.armIndex &&
              transition.event === step.interrupt!.event &&
              transition.targetIds.includes(step.interrupt!.targetId),
          )
      ) {
        completedPrefix = false;
        break;
      }
    } else if (step.join !== undefined) {
      if (
        !(await completeParallelJoin(
          machine,
          actor,
          current,
          step.result,
          step.join,
        ))
      ) {
        completedPrefix = false;
        break;
      }
    } else
      current.complete(
        controllerRoute ? structuredClone(step.result) : step.result,
      );
    if (step.questionWait !== undefined) {
      if (
        !(await settle(actor, atState(step.questionWait), PARALLEL_SETTLE_MS))
      ) {
        completedPrefix = false;
        break;
      }
      const questioning = (
        step.node as Extract<CoverageInvocation, { kind: 'acting' }>
      ).value;
      if (
        reachedBossQuestionFinding(machine, questioning, actor, step.result) !==
        undefined
      ) {
        completedPrefix = false;
        break;
      }
      questionContexts.set(coverageNodeKey(step.next), questionContext);
      actor.send({
        type: BOSS_REPLY_EVENT,
        questionId: captainPublicStateId(questioning),
        answer: 'Proceed as planned.',
      });
    }
  }
  await wait();
  const snapshot = actor.getSnapshot();
  const arrived = currentInvocation();
  observe(arrived);
  const failure = actor.coverageErrors.find(
    ({ eventType }) =>
      eventType ===
      `xstate.error.actor.${invocationActorId(machine, expected.value)}`,
  );
  const inputError = failure !== undefined ? failure.error : snapshot.error;
  return {
    actor,
    questionContexts,
    siblingInvocations: completedPrefix
      ? [...pending.values()].filter(
          (invocation) =>
            invocation !== arrived &&
            atState(invocation.node.value.ref)(snapshot),
        )
      : [],
    continueWith(script) {
      downstream = script;
    },
    ...(!completedPrefix ||
    arrived === undefined ||
    !atState(expected.value.ref)(snapshot)
      ? {}
      : { pending: arrived }),
    ...(failure !== undefined || snapshot.status === 'error'
      ? {
          inputFailure: literalInputFailures.has(inputError)
            ? literalInputFailure
            : coverageErrorMessage(inputError),
        }
      : {}),
  };
}

interface CoverageSearchResult {
  covered: boolean;
  entered: boolean;
  limitation?: string;
  inputFailure?: string;
}

/** Distances order admitted paths; only a replay can establish an edge. */
function predecessorDistances(
  incoming: ReadonlyMap<string, Set<string>>,
  target: string,
  tried: ReadonlySet<string>,
): Map<string, number> {
  const distance = new Map([[target, 0]]);
  for (const [next, depth] of distance) {
    for (const predecessor of incoming.get(next) ?? []) {
      if (next === target && tried.has(predecessor)) continue;
      if (!distance.has(predecessor)) distance.set(predecessor, depth + 1);
    }
  }
  return distance;
}

interface ReplayFamily {
  paths: CoveragePath[];
  tried: Set<string>;
  distances?: Map<string, number>;
}

/** Keep the rotation and budget shared by every path, including lazy entries. */
class CoverageFrontier {
  private readonly families: ReplayFamily[];
  private cursor = 0;

  constructor(
    roots: CoveragePath[],
    private readonly target: string,
    private readonly distances: Map<string, number>,
  ) {
    const families = new Map<string, ReplayFamily>();
    for (const root of roots) {
      const key = coverageNodeKey(root.root);
      const family = families.get(key) ?? {
        paths: [],
        tried: new Set<string>(),
      };
      family.paths.push(root);
      families.set(key, family);
    }
    this.families = [...families.values()];
  }

  private priority(path: CoveragePath, family: ReplayFamily, revisit: boolean) {
    const last = path.steps.at(-1);
    if (!last || path.fifoOnly) return Infinity;
    const next = coverageNodeKey(last.next);
    if (revisit) {
      // Prefer a path which has already visited the pending child and can
      // return to it. Distance here and below orders work only.
      return path.steps.some(
        (step) => coverageNodeKey(step.node) === this.target,
      )
        ? (this.distances.get(next) ?? Infinity)
        : Infinity;
    }
    const source = coverageNodeKey(last.node);
    if (next === this.target) {
      if (last.questionWait || !family.tried.has(source)) return -1;
      return this.distances.size + 1;
    }
    if (family.distances) {
      const to = family.distances.get(next) ?? Infinity;
      if (to < (family.distances.get(source) ?? Infinity)) return to;
    }
    return Infinity;
  }

  take(
    revisit: boolean,
  ): { path: CoveragePath; family: ReplayFamily } | undefined {
    for (let scanned = 0; scanned < this.families.length; scanned++) {
      const family = this.families[this.cursor];
      this.cursor = (this.cursor + 1) % this.families.length;
      let best = -1;
      let bestPriority = Infinity;
      for (const [index, path] of family.paths.entries()) {
        const priority = this.priority(path, family, false);
        const revisitPriority = revisit
          ? this.priority(path, family, true)
          : Infinity;
        // A child revisit is preferred only within the current family's turn.
        const rank =
          revisitPriority < Infinity
            ? revisitPriority
            : priority + this.distances.size + 2;
        if (best < 0 || rank < bestPriority) {
          best = index;
          bestPriority = rank;
        }
      }
      if (best >= 0) return { family, path: family.paths.splice(best, 1)[0] };
    }
    return undefined;
  }
}

/** Finite path replay, including bounded canonical question/reply revisits. */
async function searchCoverageEntry(
  machine: MachineLike,
  target: CoverageInvocation,
  refs: readonly StateRef[],
  captains: readonly CaptainRef[],
  playbooks: readonly PlaybookRef[],
  candidates: readonly unknown[],
  check: (
    actor: DrivenActor,
    pending: PendingCoverageInvocation,
    replay: ControllerReplay & {
      retry(): Promise<
        { actor: DrivenActor; pending: PendingCoverageInvocation } | undefined
      >;
    },
  ) => Promise<boolean>,
  controller?: { route: ControllerRoute; attempts: { used: number } },
  parallelJoin?: {
    attempts: { used: number };
    maxAttempts: number;
    ready(snapshot: Snapshot): boolean;
  },
): Promise<CoverageSearchResult> {
  const runBudget = coverageRuns.getStore()!.coverage;
  const budget = {
    ...runBudget,
    maxAttempts: parallelJoin?.maxAttempts ?? runBudget.maxAttempts,
  };
  const nodes = coverageNodes(captains, playbooks);
  const nodesForTarget = (raw: unknown, source: StateRef) => {
    const targetName = rawArmTarget(raw);
    const targetRef =
      targetName === undefined
        ? undefined
        : stateRefForTarget(refs, targetName, source);
    return nodes.filter((node) =>
      targetEntersRef(refs, targetRef, node.value.ref),
    );
  };
  const successorsForCompletion = (
    node: CoverageInvocation,
    outcome: PlaybookOutcome,
    arm: unknown,
    armIndex: number,
  ): { next: CoverageInvocation; join?: ParallelJoinStep }[] => {
    const source = node.value.ref;
    const successors: { next: CoverageInvocation; join?: ParallelJoinStep }[] =
      nodesForTarget(arm, source).map((next) => ({ next }));
    const rawTarget = rawArmTarget(arm);
    const final =
      rawTarget === undefined
        ? undefined
        : stateRefForTarget(refs, rawTarget, source);
    const parallel = final?.parent?.parent;
    if (final?.state.type !== 'final' || parallel?.state.type !== 'parallel')
      return successors;
    const eventType = `xstate.${outcome === 'onDone' ? 'done' : 'error'}.actor.${invocationActorId(machine, node.value)}`;
    for (const [index, joinArm] of transitionArms(
      parallel.state.onDone,
    ).entries()) {
      const name = rawArmTarget(joinArm);
      const target =
        name === undefined
          ? undefined
          : stateRefForTarget(refs, name, parallel);
      if (target === undefined) continue;
      for (const next of nodesForTarget(joinArm, parallel))
        successors.push({
          next,
          join: {
            parallel,
            final,
            target,
            armIndex: index,
            completion: { eventType, armIndex },
          },
        });
    }
    return successors;
  };
  const targetKey = coverageNodeKey(target);
  const incoming = new Map<string, Set<string>>();
  for (const node of nodes) {
    for (const outcome of ['onDone', 'onError'] as const) {
      for (const [index, arm] of transitionArms(
        node.value.invocation[outcome],
      ).entries()) {
        for (const { next } of successorsForCompletion(
          node,
          outcome,
          arm,
          index,
        )) {
          const key = coverageNodeKey(next);
          if (!incoming.has(key)) incoming.set(key, new Set());
          incoming.get(key)!.add(coverageNodeKey(node));
        }
      }
    }
  }
  const distance = predecessorDistances(incoming, targetKey, new Set());
  const rootInterruptArms = transitionArms(
    (machine.config.on ?? {})[INTERRUPT_EVENT],
  );
  const canInterrupt = rootInterruptArms.some((arm) =>
    nodesForTarget(arm, target.value.ref).some((next) =>
      distance.has(coverageNodeKey(next)),
    ),
  );
  const reachable = canInterrupt
    ? new Set(nodes.map(coverageNodeKey))
    : distance;
  const terminalJoinPath =
    parallelJoin !== undefined &&
    rootInterruptArms.length === 0 &&
    !(
      target.kind === 'acting' &&
      Object.hasOwn(target.value.binding.result, NEEDS_BOSS_REPLY)
    ) &&
    ![...incoming].some(
      ([next, sources]) => reachable.has(next) && sources.has(targetKey),
    );
  const roots: CoveragePath[] = [];
  for (const node of [
    target,
    ...nodes.filter(
      (node) => coverageNodeKey(node) !== coverageNodeKey(target),
    ),
  ]) {
    if (!reachable.has(coverageNodeKey(node))) continue;
    const entry = childCoverageDrive(
      machine,
      refs,
      node.value.ref,
      node.kind === 'acting'
        ? captainInterruptTarget(node.value)
        : interruptTargetForRef(node.value.ref, node.value.ref.stableId),
      candidates,
    );
    if (entry !== undefined) roots.push({ root: node, ...entry, steps: [] });
  }
  for (const node of nodes) {
    if (!reachable.has(coverageNodeKey(node))) continue;
    for (const witness of coverageRuns.getStore()?.witnesses ?? []) {
      if (
        controller !== undefined &&
        witness.events.some(isControllerInjection)
      )
        continue;
      if (witness.events.length <= budget.maxInvocations)
        roots.unshift({ root: node, steps: [], witness });
    }
  }
  const frontier = new CoverageFrontier(roots, targetKey, distance);
  const attempts = controller?.attempts ??
    parallelJoin?.attempts ?? { used: 0 };
  const depthLimit = `exhausted ${budget.maxInvocations}-invocation path depth`;
  const attemptLimit = `exhausted ${budget.maxAttempts}-attempt path budget`;
  let entered = false;
  let transitionCovered = false;
  const needsLiteral = () =>
    parallelJoin === undefined &&
    target.kind === 'child' &&
    (coverageRuns.getStore()?.literalChecks?.needs(target.value.invocation) ??
      false);
  const limitations = new Set<string>();
  let unsupportedSiblingCompletion = false;
  let inputFailure: string | undefined;
  while (attempts.used < budget.maxAttempts) {
    await coverageYield();
    const revisit = transitionCovered && needsLiteral();
    const selected = frontier.take(revisit);
    if (!selected) break;
    const { path, family } = selected;
    attempts.used++;
    let replay = await replayCoveragePath(
      machine,
      nodes,
      path,
      controller?.route,
    );
    try {
      if (transitionCovered && !needsLiteral())
        return { covered: true, entered };
      if (replay.inputFailure !== undefined) inputFailure = replay.inputFailure;
      if (
        !transitionCovered &&
        replay.pending !== undefined &&
        coverageNodeKey(replay.pending.node) === targetKey &&
        (parallelJoin?.ready(replay.actor.getSnapshot()) ?? true)
      ) {
        entered = true;
        const depth =
          path.steps.length + (path.witness?.events.length ?? 0) + 1;
        if (parallelJoin !== undefined && depth > budget.maxInvocations) {
          limitations.add(depthLimit);
          continue;
        }
        if (
          await check(replay.actor, replay.pending, {
            depth,
            continueWith: replay.continueWith,
            retry: async () => {
              if (attempts.used >= budget.maxAttempts) return undefined;
              replay.actor.stop();
              attempts.used++;
              replay = await replayCoveragePath(
                machine,
                nodes,
                path,
                controller?.route,
              );
              return replay.pending === undefined
                ? undefined
                : { actor: replay.actor, pending: replay.pending };
            },
          })
        ) {
          transitionCovered = true;
          if (!needsLiteral()) return { covered: true, entered };
        } else {
          const last = path.steps.at(-1);
          if (
            last &&
            !last.questionWait &&
            !last.interrupt &&
            !last.siblingCompletion
          ) {
            const predecessor = coverageNodeKey(last.node);
            if (!family.tried.has(predecessor)) {
              family.tried.add(predecessor);
              family.distances = predecessorDistances(
                incoming,
                targetKey,
                family.tried,
              );
            }
          }
        }
        // No re-entry is needed if the last branch has no way back to
        // this join and no other pending invocation can change its context.
        if (terminalJoinPath && replay.siblingInvocations.length === 0)
          continue;
        // A target check may have completed its actor. Re-enter the same
        // authored prefix before considering successors, charging that replay
        // against the same attempt limit.
        replay.actor.stop();
        if (attempts.used >= budget.maxAttempts) {
          if (parallelJoin === undefined) limitations.add(attemptLimit);
          break;
        }
        attempts.used++;
        replay = await replayCoveragePath(
          machine,
          nodes,
          path,
          controller?.route,
        );
      }
      const pending = replay.pending;
      if (pending === undefined) {
        family.distances ??= distance;
        continue;
      }
      const node = pending.node;
      const snapshot = replay.actor.getSnapshot();
      const context = snapshot.context;
      type NextStep = CoveragePathStep & {
        statuses?: Record<string, unknown>[];
      };
      const nextSteps: NextStep[] = [];

      for (const [armIndex, arm] of rootInterruptArms.entries()) {
        for (const next of nodesForTarget(arm, node.value.ref)) {
          if (coverageNodeKey(next) !== coverageNodeKey(target)) continue;
          if (!reachable.has(coverageNodeKey(next))) continue;
          const drive = interruptDriveForRef(
            machine,
            refs,
            next.value.ref,
            next.kind === 'acting'
              ? captainInterruptTarget(next.value)
              : interruptTargetForRef(next.value.ref, next.value.ref.stableId),
            candidates,
            armIndex,
            context,
          );
          if (!drive.satisfiable) continue;
          const rawTarget = rawArmTarget(arm);
          const targetRef =
            rawTarget === undefined
              ? undefined
              : stateRefForTarget(refs, rawTarget);
          const targetId =
            targetRef === undefined
              ? undefined
              : resolvedStateNode(machine, targetRef)?.id;
          if (targetId !== undefined)
            nextSteps.push({
              node,
              result: undefined,
              next,
              interrupt: { event: drive.event, armIndex, targetId },
            });
        }
      }
      for (const outcome of ['onDone', 'onError'] as const) {
        if (controller !== undefined && outcome === 'onError') continue;
        for (const [index, arm] of transitionArms(
          node.value.invocation[outcome],
        ).entries()) {
          for (const { next, join } of successorsForCompletion(
            node,
            outcome,
            arm,
            index,
          )) {
            if (!reachable.has(coverageNodeKey(next))) continue;
            if (
              join !== undefined &&
              refs.some(
                (ref) =>
                  ref.parent === join.parallel &&
                  ref !== join.final.parent &&
                  !regionFinished(ref, refs, snapshot),
              )
            )
              continue;
            const dynamic =
              next.kind === 'child'
                ? dynamicPlaybookFields(next.value)
                : undefined;
            const results =
              controller !== undefined && node.kind === 'acting'
                ? [
                    ...controllerOutputs(
                      node.value.binding,
                      CONTROLLER_COMPLETION_V1,
                    ),
                  ].filter(
                    (output) =>
                      directlySelectedArm(
                        machine,
                        node.value,
                        output,
                        context,
                      ) === index,
                  )
                : coverageArmResults(
                    machine,
                    node,
                    outcome,
                    index,
                    context,
                    pending.input,
                    candidates,
                    dynamic,
                  );
            const representatives = new Map<string, NextStep>();
            for (const result of results) {
              const step = {
                node,
                result,
                next,
                ...(join === undefined ? {} : { join }),
              };
              if (
                node.kind === 'acting' &&
                node.value.binding.actor === 'script' &&
                outcome === 'onDone' &&
                result &&
                !(result instanceof Error) &&
                typeof result.guard === 'string'
              ) {
                const first = representatives.get(result.guard);
                if (first) {
                  (first.statuses ??= []).push(result);
                  continue;
                }
                representatives.set(result.guard, step);
              }
              nextSteps.push(step);
            }
          }
        }
      }
      // Other regions can establish context while the audited invocation
      // remains pending. Only offer completions of live sibling invocations
      // whose original arm stays within that sibling's region.
      for (const sibling of replay.siblingInvocations) {
        const source = sibling.node.value.ref;
        const region = parallelSiblingRegion(machine, source, node.value.ref);
        if (region === undefined) continue;
        for (const outcome of ['onDone', 'onError'] as const) {
          const eventType = `xstate.${outcome === 'onDone' ? 'done' : 'error'}.actor.${invocationActorId(machine, sibling.node.value)}`;
          for (const [armIndex, arm] of transitionArms(
            sibling.node.value.invocation[outcome],
          ).entries()) {
            const rawTarget = rawArmTarget(arm);
            if (
              rawTarget === undefined &&
              typeof arm === 'object' &&
              arm !== null &&
              'actions' in arm &&
              (!('target' in arm) || arm.target === undefined) &&
              coverageArmResults(
                machine,
                sibling.node,
                outcome,
                armIndex,
                context,
                sibling.input,
                candidates,
                undefined,
                undefined,
                false,
                true,
              ).length > 0
            ) {
              unsupportedSiblingCompletion = true;
            }
            const siblingTarget =
              rawTarget === undefined
                ? undefined
                : stateRefForTarget(refs, rawTarget, source);
            if (
              siblingTarget === undefined ||
              (!sameStateRef(siblingTarget, region) &&
                !isDescendantOf(siblingTarget, region))
            )
              continue;
            for (const result of coverageArmResults(
              machine,
              sibling.node,
              outcome,
              armIndex,
              context,
              sibling.input,
              candidates,
            )) {
              if (
                result &&
                !(result instanceof Error) &&
                result.guard === NEEDS_BOSS_REPLY
              )
                continue;
              nextSteps.push({
                node: sibling.node,
                result,
                next: node,
                siblingCompletion: {
                  target: siblingTarget,
                  eventType,
                  armIndex,
                },
              });
            }
          }
        }
      }
      if (
        node.kind === 'acting' &&
        Object.hasOwn(node.value.binding.result, NEEDS_BOSS_REPLY)
      ) {
        for (const [index, arm] of transitionArms(
          node.value.invocation.onDone,
        ).entries()) {
          const rawTarget = rawArmTarget(arm);
          const waitRef =
            rawTarget === undefined
              ? undefined
              : stateRefForTarget(refs, rawTarget, node.value.ref);
          if (
            waitRef === undefined ||
            (waitRef.stableId !== AWAIT_BOSS_REPLY_STATE &&
              !tagsOf(waitRef.state).includes('playbook.parked'))
          )
            continue;
          for (const result of coverageArmResults(
            machine,
            node,
            'onDone',
            index,
            context,
            pending.input,
            candidates,
            undefined,
            NEEDS_BOSS_REPLY,
          )) {
            // A malformed question can legitimately reach a parked failure;
            // ordinary arm coverage owns it, not a question/reply prefix.
            if (
              result === undefined ||
              result instanceof Error ||
              typeof result.question !== 'string'
            )
              continue;
            nextSteps.push({
              node,
              result,
              next: node,
              questionWait: waitRef,
            });
          }
        }
      }
      // A genuine dead end can guide later work. A canonical question still
      // offers a continuation even when it returns to the same invocation.
      if (nextSteps.length === 0) family.distances ??= distance;
      const continuations: CoveragePath[] = [];
      for (const { statuses, ...step } of nextSteps) {
        if (
          path.steps.length + (path.witness?.events.length ?? 0) + 1 >=
          budget.maxInvocations
        ) {
          limitations.add(depthLimit);
          continue;
        }
        const successor: CoveragePath = {
          root: path.root,
          drive: path.drive,
          witness: path.witness,
          steps: [...path.steps, step],
        };
        // Both visits must come from this actor's replay. A fresh value set
        // at entry can differ across replays without changing on reply.
        const previousQuestion =
          step.questionWait === undefined
            ? undefined
            : replay.questionContexts.get(coverageNodeKey(step.next));
        const questionContext =
          previousQuestion === undefined
            ? undefined
            : questionProgressSnapshot(context);
        const repeatedQuestion =
          questionContext !== undefined &&
          previousQuestion !== undefined &&
          isDeepStrictEqual(questionContext.value, previousQuestion.value);
        successor.fifoOnly = step.interrupt !== undefined || repeatedQuestion;
        if (statuses) successor.remainingStatuses = statuses;
        if (coverageNodeKey(step.next) === targetKey && !successor.fifoOnly)
          continuations.push(successor);
        else family.paths.push(successor);
      }
      // Replay a discovered target, including its canonical question continuation,
      // before unrelated prefixes in its family; retain candidate order and budgets.
      family.paths.unshift(...continuations);
    } finally {
      replay.actor.stop();
      // Admit one more status only after a replay of its representative.
      // It takes a new turn at the tail of this family under the same budget.
      if (path.remainingStatuses?.length) {
        const [result, ...remainingStatuses] = path.remainingStatuses;
        const steps = path.steps.slice();
        steps[steps.length - 1] = { ...steps[steps.length - 1], result };
        family.paths.push({
          ...path,
          steps,
          remainingStatuses,
          fifoOnly: true,
        });
      }
      if (
        (!transitionCovered || needsLiteral()) &&
        path.alternatives !== undefined &&
        attempts.used < budget.maxAttempts
      ) {
        const next = path.alternatives.next();
        if (!next.done)
          family.paths.push({
            root: path.root,
            drive: next.value,
            steps: [],
            alternatives: path.alternatives,
          });
      }
    }
  }
  if (
    parallelJoin === undefined &&
    attempts.used >= budget.maxAttempts &&
    (!transitionCovered || needsLiteral())
  )
    limitations.add(attemptLimit);
  if (unsupportedSiblingCompletion && (!transitionCovered || needsLiteral()))
    limitations.add(
      'unsupported sibling completion ordering through an action-only arm',
    );
  const limitation =
    limitations.size === 0 ? undefined : [...limitations].join('; ');
  if (parallelJoin === undefined && target.kind === 'child') {
    const literalChecks = coverageRuns.getStore()?.literalChecks;
    for (const detail of limitations)
      literalChecks?.searchLimited(target.value.invocation, detail);
  }
  return {
    covered: transitionCovered,
    entered,
    ...(limitation === undefined ? {} : { limitation }),
    ...(inputFailure === undefined ? {} : { inputFailure }),
  };
}

interface CaptainPredecessorPlan {
  playbook: PlaybookRef;
  entry?: PlaybookEntryPlan;
  childOutput: Record<string, unknown>;
}

/**
 * The value the bridge resolves a completed child with: a child that reached
 * a success terminal, or an older child that published no terminal kind,
 * resolves with its own output and reaches `onDone`.
 */
function nestedSuccessOutput(): Record<string, unknown> {
  return {
    outcome: 'terminal',
    state: { value: 'done', context: {} },
    output: { response: 'coverage: nested playbook completed' },
    response: 'coverage: nested playbook completed',
  };
}

function nestedFailure(playbookId: string): Error {
  const error = new Error('coverage: forced nested playbook failure');
  Object.defineProperty(error, 'result', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: {
      status: 'error',
      playbookId,
      error: {
        name: 'Error',
        message: 'coverage: forced nested playbook failure',
      },
    },
  });
  return error;
}

/** A public aborted result may omit both child-session and error data. */
function nestedAborted(playbookId: string): Error {
  const error = new Error(`Child playbook ${playbookId} aborted`);
  error.name = 'NestedPlaybookCallError';
  Object.defineProperty(error, 'result', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: { status: 'aborted', playbookId },
  });
  return error;
}

/**
 * A child that completed at its own authored failure terminal. The bridge
 * rejects the call with that exact `ok` result, so a recovering first
 * `onError` arm written for it is satisfiable under probing.
 */
function nestedFailureTerminal(playbookId: string): Error {
  const terminal = {
    stateId: 'coverageFailureTerminal',
    kind: 'failure',
    description: 'coverage: the child reported its own failure terminal',
  };
  const error = new Error(
    `Child playbook ${playbookId} reached failure terminal ${terminal.stateId}`,
  );
  error.name = 'NestedPlaybookCallError';
  Object.defineProperty(error, 'result', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: {
      status: 'ok',
      playbookId,
      childSessionId: 'coverage-child-session',
      output: { response: 'coverage: nested playbook failure terminal' },
      terminal,
    },
  });
  return error;
}

function assignedPayload<T extends object>(
  base: T,
  assignment: ProbeAssignment,
  tag: string,
): T {
  return overlaidObject(base, assignment.payloads[tag] ?? {}) as T;
}

/**
 * Finds a valid Captain result that populates a dynamic call's target and text
 * before entering it. This exercises the authored assignment and exact catalog
 * guard instead of jumping into the call with impossible empty context.
 */
function playbookEntryPlan(
  machine: MachineLike,
  playbook: PlaybookRef,
  refs: readonly StateRef[],
  captains: readonly CaptainRef[],
  dynamic: DynamicPlaybookFields,
): PlaybookEntryPlan | undefined {
  const context = initializedCoverageContext(machine, dynamic);
  for (const captain of captains) {
    const arms = transitionArms(captain.invocation.onDone);
    for (const [armIndex, arm] of arms.entries()) {
      const rawTarget = rawArmTarget(arm);
      if (
        rawTarget === undefined ||
        !targetEntersRef(
          refs,
          stateRefForTarget(refs, rawTarget, captain.ref),
          playbook.ref,
        )
      ) {
        continue;
      }
      for (const key of Object.keys(captain.binding.result)) {
        const output = {
          ...synthOutput(captain.binding, key),
          [dynamic.playbookIdContext]: COVERAGE_PLAYBOOK_ID,
          [dynamic.textContext]: COVERAGE_PLAYBOOK_INPUT,
        };
        if (
          directlySelectedArm(machine, captain, output, context) === armIndex
        ) {
          return { captain, output };
        }
      }
    }
  }
  return undefined;
}

/**
 * Finds a child-success path into a Captain state whose public interrupt has
 * valid accumulated-context preconditions (for example Captain reassessment
 * after one child call). The checker then drives the authored predecessor
 * instead of manufacturing context or treating the guarded jump as dead.
 */
function captainPredecessorPlan(
  machine: MachineLike,
  target: CaptainRef,
  playbooks: readonly PlaybookRef[],
  refs: readonly StateRef[],
  captains: readonly CaptainRef[],
): CaptainPredecessorPlan | undefined {
  const candidateValues = refs.flatMap((ref) => [
    ref.key,
    ref.stableId,
    ...(ref.configId === undefined ? [] : [ref.configId]),
  ]);
  for (const playbook of playbooks) {
    const dynamic = dynamicPlaybookFields(playbook);
    const entry =
      dynamic === undefined
        ? undefined
        : playbookEntryPlan(machine, playbook, refs, captains, dynamic);
    if (dynamic !== undefined && entry === undefined) continue;
    if (entry !== undefined && sameStateRef(entry.captain.ref, target.ref)) {
      continue;
    }
    const actorId = invocationActorId(machine, playbook);
    const fixedEvent = {
      type: `xstate.done.actor.${actorId}`,
      actorId,
    };
    const arms = transitionArms(playbook.invocation.onDone);
    for (const [armIndex, arm] of arms.entries()) {
      const rawTarget = rawArmTarget(arm);
      if (
        rawTarget === undefined ||
        !targetEntersRef(
          refs,
          stateRefForTarget(refs, rawTarget, playbook.ref),
          target.ref,
        )
      ) {
        continue;
      }
      const guard = orderedArmPredicate(machine, arms, armIndex);
      if (guard === undefined) continue;
      for (const base of [
        nestedSuccessOutput(),
        { invalidCoverageOutput: undefined },
      ]) {
        const assignment = probeGuardAssignment(
          guard.run,
          fixedEvent,
          [{ eventField: 'output', tag: 'o:', base }],
          [...guard.probeValues, ...candidateValues],
          {
            initialContext: initializedCoverageContext(machine, dynamic),
            assignContext: false,
          },
        );
        if (assignment !== undefined) {
          return {
            playbook,
            ...(entry === undefined ? {} : { entry }),
            childOutput: assignedPayload(base, assignment, 'o:'),
          };
        }
      }
    }
  }
  return undefined;
}

/** The direct interrupt required by the retained one-child legacy driver. */
function captainPredecessorDrive(
  machine: MachineLike,
  predecessor: CaptainPredecessorPlan,
  refs: readonly StateRef[],
  values: readonly unknown[],
): InterruptDrive {
  const entryRef = predecessor.entry?.captain.ref ?? predecessor.playbook.ref;
  const entryId =
    predecessor.entry === undefined
      ? interruptTargetForRef(
          predecessor.playbook.ref,
          predecessor.playbook.ref.stableId,
        )
      : captainInterruptTarget(predecessor.entry.captain);
  return interruptDriveForRef(machine, refs, entryRef, entryId, values);
}

/** Select the same bounded searches for dispatch and timeout accounting. */
function requiresPathReplay(
  machine: MachineLike,
  captain: CaptainRef,
  refs: readonly StateRef[],
  captains: readonly CaptainRef[],
  playbooks: readonly PlaybookRef[],
  hasInterrupt: boolean,
  values: readonly unknown[] = [],
): boolean {
  if (!hasInterrupt) return true;
  if (
    captains.some((sibling) =>
      parallelSiblingRegion(machine, sibling.ref, captain.ref),
    ) ||
    playbooks.some((sibling) =>
      parallelSiblingRegion(machine, sibling.ref, captain.ref),
    )
  )
    return true;
  const direct = interruptDriveForRef(
    machine,
    refs,
    captain.ref,
    captainInterruptTarget(captain),
    values,
  );
  if (!direct.satisfiable && captain.binding.actor !== 'script') return true;
  const predecessor = captainPredecessorPlan(
    machine,
    captain,
    playbooks,
    refs,
    captains,
  );
  if (predecessor !== undefined)
    return !captainPredecessorDrive(machine, predecessor, refs, values)
      .satisfiable;
  // Keep the single-hop script driver when a public event enters it directly.
  return (
    !direct.satisfiable &&
    entryDriveForRef(machine, refs, captain.ref, values) === undefined
  );
}

interface ControllerCaptainEntryPlan {
  drive: InterruptDrive;
  preceding: Array<{
    captain: CaptainRef;
    output: Record<string, unknown>;
  }>;
}

/**
 * Finds a controller path from a hub event to an acting state. Controller-only
 * intermediate states are entered through earlier Captain results rather than
 * through the ordinary workflow interrupt surface.
 */
function controllerCaptainEntryPlan(
  machine: MachineLike,
  target: CaptainRef,
  refs: readonly StateRef[],
  captains: readonly CaptainRef[],
  candidates: readonly unknown[],
  initialContext: Record<string, unknown>,
): ControllerCaptainEntryPlan | undefined {
  const queue: Array<{
    captain: CaptainRef;
    drive: InterruptDrive;
    preceding: ControllerCaptainEntryPlan['preceding'];
  }> = [];
  for (const captain of captains) {
    const drive = entryDriveForRef(
      machine,
      refs,
      captain.ref,
      candidates,
      initialContext,
    );
    if (drive?.satisfiable === true) {
      queue.push({ captain, drive, preceding: [] });
    }
  }

  const visited = new Set<string>();
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) break;
    const key = stateRefKey(current.captain.ref);
    if (visited.has(key)) continue;
    visited.add(key);
    if (sameStateRef(current.captain.ref, target.ref)) {
      return { drive: current.drive, preceding: current.preceding };
    }

    for (const resultKey of Object.keys(current.captain.binding.result)) {
      const output = synthOutput(current.captain.binding, resultKey);
      const nextRef = directTargetRef(
        machine,
        refs,
        current.captain,
        output,
        initialContext,
      );
      const nextCaptain = captains.find((candidate) =>
        targetEntersRef(refs, nextRef, candidate.ref),
      );
      if (
        nextCaptain !== undefined &&
        !visited.has(stateRefKey(nextCaptain.ref))
      ) {
        queue.push({
          captain: nextCaptain,
          drive: current.drive,
          preceding: [
            ...current.preceding,
            { captain: current.captain, output },
          ],
        });
      }
    }
  }
  return undefined;
}

/**
 * Finds one bounded downstream Captain path to the controller hub or final.
 * A Captain state is expanded at most once: its outgoing edges depend only on
 * the fixed initialized context and synthesized result output, so revisiting
 * it cannot uncover a new route and would turn a broken cyclic controller into
 * exponential work.
 */
interface ControllerCaptainExitPlan {
  following: ControllerCaptainEntryPlan['preceding'];
  /**
   * `dead` means a Captain-only graph was exhausted; `runtime` leaves a
   * non-Captain target to the bounded actor settle below.
   */
  outcome: 'planned' | 'dead' | 'runtime';
}

function controllerCaptainExitPlan(
  machine: MachineLike,
  captain: CaptainRef,
  output: Record<string, unknown>,
  refs: readonly StateRef[],
  captains: readonly CaptainRef[],
  hub: StateRef | undefined,
  initialContext: Record<string, unknown>,
): ControllerCaptainExitPlan {
  const firstTarget = directTargetRef(
    machine,
    refs,
    captain,
    output,
    initialContext,
  );
  if (firstTarget === undefined) return { following: [], outcome: 'dead' };
  if (sameStateRef(firstTarget, hub) || firstTarget.state.type === 'final') {
    return { following: [], outcome: 'planned' };
  }

  const firstCaptain = captains.find((candidate) =>
    targetEntersRef(refs, firstTarget, candidate.ref),
  );
  if (firstCaptain === undefined) {
    return { following: [], outcome: 'runtime' };
  }

  const queue: Array<{
    captain: CaptainRef;
    following: ControllerCaptainEntryPlan['preceding'];
  }> = [{ captain: firstCaptain, following: [] }];
  const visited = new Set<string>();
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) break;
    const currentKey = stateRefKey(current.captain.ref);
    if (visited.has(currentKey)) continue;
    visited.add(currentKey);

    for (const nextOutput of controllerOutputs(
      current.captain.binding,
      coverageRuns.getStore()?.controllerCompletionContract ?? null,
    )) {
      const following = [
        ...current.following,
        { captain: current.captain, output: nextOutput },
      ];
      const nextRef = directTargetRef(
        machine,
        refs,
        current.captain,
        nextOutput,
        initialContext,
      );
      if (nextRef === undefined) continue;
      if (sameStateRef(nextRef, hub) || nextRef.state.type === 'final') {
        return { following, outcome: 'planned' };
      }
      const nextCaptain = captains.find((candidate) =>
        targetEntersRef(refs, nextRef, candidate.ref),
      );
      if (
        nextCaptain !== undefined &&
        !visited.has(stateRefKey(nextCaptain.ref))
      ) {
        queue.push({ captain: nextCaptain, following });
      }
    }
  }
  return { following: [], outcome: 'dead' };
}

/** Prefer the shortest legal continuation, then drive it in the live actor. */
function controllerExitOutput(
  machine: MachineLike,
  next: CaptainRef,
  refs: readonly StateRef[],
  captains: readonly CaptainRef[],
  hub: StateRef | undefined,
  nextContext: Record<string, unknown>,
) {
  let shortest = Infinity;
  let chosen: Record<string, unknown> | undefined;
  for (const candidate of controllerOutputs(
    next.binding,
    CONTROLLER_COMPLETION_V1,
  )) {
    const exit = controllerCaptainExitPlan(
      machine,
      next,
      candidate,
      refs,
      captains,
      hub,
      nextContext,
    );
    const distance =
      exit.outcome === 'planned' ? exit.following.length : Infinity;
    if (
      distance < shortest ||
      (chosen === undefined &&
        directTargetRef(machine, refs, next, candidate, nextContext) !==
          undefined)
    ) {
      shortest = distance;
      chosen = candidate;
    }
    if (distance === 0) break;
  }
  return chosen ?? null;
}

function passiveParkedLeaf(machine: MachineLike, ref: StateRef): boolean {
  const state = ref.state;
  return (
    tagsOf(state).includes('playbook.parked') &&
    state.states === undefined &&
    state.invoke === undefined &&
    !Object.hasOwn(state, 'always') &&
    !Object.hasOwn(state, 'after') &&
    !raisesEvent(machine, state.entry) &&
    !raisesEvent(machine, state.exit)
  );
}

/** DR-053 excludes only a last malformed-output arm shared with the error fallback. */
function defensiveControllerFallback(
  machine: MachineLike,
  captain: CaptainRef,
  refs: readonly StateRef[],
  index: number,
): boolean {
  const rawDoneArms = transitionArms(captain.invocation.onDone);
  const rawGuard = armGuard(rawDoneArms[index]);
  const target = rawArmTarget(rawDoneArms[index]);
  const targetRef =
    target === undefined
      ? undefined
      : stateRefForTarget(refs, target, captain.ref);
  return (
    isControllerDecisionResult(captain.binding.result) &&
    rawGuard === undefined &&
    index === rawDoneArms.length - 1 &&
    targetRef !== undefined &&
    passiveParkedLeaf(machine, targetRef) &&
    !rawDoneArms
      .slice(0, index)
      .some(
        (otherArm) =>
          stateRefForTarget(refs, rawArmTarget(otherArm) ?? '', captain.ref) ===
          targetRef,
      ) &&
    transitionArms(captain.invocation.onError).some(
      (errorArm, errorIndex, errorArms) =>
        errorIndex === errorArms.length - 1 &&
        armGuard(errorArm) === undefined &&
        stateRefForTarget(refs, rawArmTarget(errorArm) ?? '', captain.ref) ===
          targetRef,
    )
  );
}

interface ControllerRoute {
  machine: MachineLike;
  refs: readonly StateRef[];
  captains: readonly CaptainRef[];
  hub?: StateRef;
  shutdown?: StateRef;
  parkedLeaves: readonly StateRef[];
  observedArms: Map<CaptainRef, Set<number>>;
}

interface ControllerReplay {
  depth: number;
  continueWith(script: CaptainScript): void;
}

interface ControllerResultProof {
  used: number;
  arm?: number;
}

/** Credit only transitions taken on a completion supplied to that invocation. */
function makeControllerActor(
  route: ControllerRoute,
  script: CaptainScript,
  publicInput?: Record<string, unknown>,
  observeInputs?: (provided: MachineLike) => void,
): DrivenActor {
  const completed = new WeakMap<object, CaptainRef>();
  return makeActor(
    route.machine,
    async (input, id) => {
      const output = await script(input, id);
      if (output && !(output instanceof Error)) {
        const captain = controllerInvocation(route, input, id);
        if (captain) completed.set(output, captain);
      }
      return output;
    },
    undefined,
    ({ sourceId, armIndex, targetIds, event }) => {
      const output = event?.output;
      if (typeof output !== 'object' || output === null) return;
      const captain = completed.get(output);
      if (
        captain &&
        armIndex !== undefined &&
        armIndex >= 0 &&
        targetIds.length > 0 &&
        sourceId === resolvedStateNode(route.machine, captain.ref)?.id &&
        event?.type === invocationEvent(route.machine, captain, 'done').type
      ) {
        route.observedArms.get(captain)!.add(armIndex);
        completed.delete(output);
      }
    },
    publicInput,
    observeInputs,
  );
}

function declaresReportingInvocation(
  refs: readonly StateRef[],
  target: StateRef | undefined,
  captain: CaptainRef,
): boolean {
  const done = captain.binding.result.done;
  return (
    captain.binding.actor === 'captain' &&
    typeof done === 'string' &&
    requiredFields(done).length === 0 &&
    targetEntersRef(refs, target, captain.ref)
  );
}

/** Observe the decision's actual ordered transition and the end of this turn. */
async function driveControllerTurn(
  route: ControllerRoute,
  captain: CaptainRef,
  actor: DrivenActor,
  complete: (output: Record<string, unknown>) => void,
  replay: ControllerReplay,
  output: Record<string, unknown>,
  injected: boolean,
): Promise<{ arm?: number; problem?: string }> {
  const { machine, refs, captains, hub, shutdown, parkedLeaves } = route;
  const { maxInvocations } = coverageRuns.getStore()!.coverage;
  const exhausted = `unverified: exhausted ${maxInvocations}-invocation path depth`;
  let depth = replay.depth;
  if (depth > maxInvocations) return { problem: exhausted };
  const before = actor.coverageTransitions.length;
  const sourceId = resolvedStateNode(machine, captain.ref)?.id;
  const eventType = invocationEvent(machine, captain, 'done').type;
  const completion = () =>
    actor.coverageTransitions
      .slice(before)
      .find(
        (transition) =>
          transition.sourceId === sourceId &&
          transition.event?.type === eventType &&
          transition.event?.output === output,
      );
  const actionTarget = () => {
    const index = completion()?.armIndex;
    const name =
      index === undefined
        ? undefined
        : rawArmTarget(transitionArms(captain.invocation.onDone)[index]);
    return {
      name,
      ref:
        name === undefined
          ? undefined
          : stateRefForTarget(refs, name, captain.ref),
    };
  };
  let reports = 0;
  let report:
    { captain: CaptainRef; output: Record<string, unknown> } | undefined;
  replay.continueWith(async (input, actorId) => {
    if (++depth > maxInvocations) return null;
    const next = controllerInvocation(route, input, actorId);
    if (!next || input.parsedDecision !== undefined) return null;
    // XState publishes the selecting transition and its context before this resumes.
    await Promise.resolve();
    if (
      injected &&
      declaresReportingInvocation(refs, actionTarget().ref, next)
    ) {
      if (++reports !== 1) return null;
      const output = synthOutput(next.binding, 'done');
      report = { captain: next, output };
      return output;
    }
    return controllerExitOutput(
      machine,
      next,
      refs,
      captains,
      hub,
      actor.getSnapshot().context,
    );
  });
  const finishedTurn = (snapshot: Snapshot) =>
    (hub !== undefined && atState(hub)(snapshot)) ||
    (snapshot.status === 'done' &&
      shutdown !== undefined &&
      atState(shutdown)(snapshot));
  complete(output);
  await settle(
    actor,
    (snapshot) =>
      depth > maxInvocations ||
      reports > 1 ||
      snapshot.status === 'done' ||
      (completion() !== undefined &&
        (finishedTurn(snapshot) ||
          parkedLeaves.some((ref) => atState(ref)(snapshot)))),
  );
  const observed = completion();
  const arm = observed?.armIndex;
  if (
    arm === undefined ||
    arm < 0 ||
    defensiveControllerFallback(machine, captain, refs, arm)
  )
    return { problem: 'has no reachable accepting transition' };
  const { name: targetName, ref: target } = actionTarget();
  const targetId =
    target === undefined ? undefined : resolvedStateNode(machine, target)?.id;
  if (targetId === undefined || observed?.targetIds.includes(targetId) !== true)
    return {
      problem: `did not reach its declared direct action target ${targetName ?? '(none)'}`,
    };
  if (depth > maxInvocations) return { arm, problem: exhausted };
  if (!finishedTurn(actor.getSnapshot()))
    return {
      arm,
      problem: 'reached neither the session hub nor a shutdown final',
    };
  if (
    injected &&
    captains.some((next) => declaresReportingInvocation(refs, target, next))
  ) {
    const closing = report;
    const reported =
      reports === 1 &&
      closing !== undefined &&
      actor.coverageTransitions
        .slice(before)
        .some(
          (transition) =>
            transition.sourceId ===
              resolvedStateNode(machine, closing.captain.ref)?.id &&
            transition.event?.type ===
              invocationEvent(machine, closing.captain, 'done').type &&
            transition.event?.output === closing.output &&
            transition.targetIds.length > 0,
        );
    if (!reported)
      return {
        arm,
        problem:
          'did not complete exactly one reporting invocation before returning',
      };
  }
  return { arm };
}

/** Drive each ordinary completion through a reached, uninjected invocation. */
async function checkControllerResult(
  route: ControllerRoute,
  captain: CaptainRef,
  key: string,
  candidates: readonly unknown[],
  resultByArm: Map<number, string>,
  proof: ControllerResultProof,
): Promise<string[]> {
  const run = coverageRuns.getStore()!;
  const findings: string[] = [];
  for (const status of controllerSettlementStatuses(
    captain.binding,
    key,
    run.controllerCompletionContract,
  )) {
    const label = `state ${captain.binding.stateId}: controller result "${key}"${status === undefined ? '' : ` (settlement ${status})`}`;
    run.controllerCase = label;
    try {
      const reached = await searchCoverageEntry(
        route.machine,
        { kind: 'acting', value: captain },
        route.refs,
        route.captains,
        [],
        candidates,
        async (actor, pending, replay) => {
          const { arm, problem } = await driveControllerTurn(
            route,
            captain,
            actor,
            pending.complete,
            replay,
            synthOutput(captain.binding, key, status),
            false,
          );
          if (problem !== undefined) findings.push(`${label} ${problem}`);
          if (arm === undefined) return true;
          if (isControllerDecisionResult(captain.binding.result)) {
            const prior = resultByArm.get(arm);
            if (prior !== undefined && prior !== key)
              findings.push(
                `${label} selects direct arm ${arm}, already selected by result "${prior}"`,
              );
            else resultByArm.set(arm, key);
            if (proof.arm !== undefined && proof.arm !== arm)
              findings.push(
                `${label} selects direct arm ${arm}, expected ${proof.arm} for this result`,
              );
            proof.arm ??= arm;
          }
          return true;
        },
        { route, attempts: proof },
      );
      if (!reached.covered)
        findings.push(
          `${label} remains unverified: ${reached.limitation ?? reached.inputFailure ?? 'no reachable uninjected entry'}`,
        );
    } finally {
      delete run.controllerCase;
    }
  }
  return findings;
}

type ControllerProofs = Map<CaptainRef, Map<string, ControllerResultProof>>;

function isControllerInjection(event: Record<string, unknown>): boolean {
  return event.type === 'PARSED_ACTION' && Object.hasOwn(event, 'decision');
}

function* controllerInjections(
  witnesses: readonly CoverageWitness[],
): Generator<InjectedCase> {
  for (const [entry, witness] of witnesses.entries()) {
    // A witness with startup values is refused by witness validation.
    for (const [index, event] of witness.events.entries()) {
      if (isControllerInjection(event))
        yield {
          entry,
          events: witness.events,
          index,
          decision: event.decision,
        };
    }
  }
}

interface InjectedCase {
  entry: number;
  events: readonly Record<string, unknown>[];
  index: number;
  decision: unknown;
}

function controllerInvocation(
  route: ControllerRoute,
  input: Record<string, unknown>,
  id: string,
) {
  return route.captains.find(
    (captain) =>
      invocationActorId(route.machine, captain) === id &&
      captainPublicStateId(captain) === input.stateId,
  );
}

/** Start a new actor for this prefix and status. An entry on an earlier event cannot count. */
async function replayControllerInjection(
  route: ControllerRoute,
  proofs: ControllerProofs,
  witness: InjectedCase,
  key: string,
  status: ControllerSettlementStatus,
): Promise<{ proof?: ControllerResultProof; problem?: string }> {
  const { machine, refs, hub, captains } = route;
  const { maxInvocations, maxAttempts } = coverageRuns.getStore()!.coverage;
  const depthFinding = `unverified: exhausted ${maxInvocations}-invocation path depth`;
  if (witness.index + 1 > maxInvocations) return { problem: depthFinding };
  const machineInput = coverageMachineInput(machine);
  let depth = 0;
  let prefixEvent: Record<string, unknown> | undefined;
  let prefixProblem: string | undefined;
  let script: CaptainScript = async (input, id) => {
    if (++depth > maxInvocations) return null;
    const captain = controllerInvocation(route, input, id);
    if (!captain) return null;
    const selected =
      prefixEvent?.type === 'PARSED_ACTION' ? prefixEvent.decision : undefined;
    if (
      selected !== undefined &&
      isControllerDecisionResult(captain.binding.result)
    ) {
      const output = injectedControllerOutput(
        captain.binding,
        selected,
        'ok',
        machineInput,
      );
      if (
        !output ||
        !isDeepStrictEqual(
          output,
          injectedControllerOutput(
            captain.binding,
            input.parsedDecision,
            'ok',
            machineInput,
          ),
        )
      ) {
        prefixProblem =
          'did not preserve an earlier injected selection on the public prefix';
        return null;
      }
      return output;
    }
    if (input.parsedDecision !== undefined) return null;
    await Promise.resolve();
    return controllerExitOutput(
      machine,
      captain,
      refs,
      captains,
      hub,
      actor.getSnapshot().context,
    );
  };
  const actor = makeControllerActor(route, (input, id) => script(input, id));
  try {
    for (let i = 0; i < witness.index; i++) {
      prefixEvent = witness.events[i];
      actor.send(structuredClone(prefixEvent));
      await coverageYield(true);
      if (depth > maxInvocations) return { problem: depthFinding };
      if (prefixProblem) return { problem: prefixProblem };
    }
    let pending:
      | {
          captain: CaptainRef;
          input: Record<string, unknown>;
          complete(result: ScriptResult): void;
        }
      | undefined;
    script = (input, id) => {
      depth++;
      const captain = controllerInvocation(route, input, id);
      if (!captain || !proofs.has(captain)) return null;
      return new Promise<ScriptResult>((complete) => {
        pending = { captain, input, complete };
      });
    };
    const event = structuredClone(witness.events[witness.index]);
    const before = actor.coverageTransitions.length;
    actor.send(event);
    await coverageYield(true);
    if (depth > maxInvocations) return { problem: depthFinding };
    if (!pending || !atState(pending.captain.ref)(actor.getSnapshot()))
      return {
        problem: 'public PARSED_ACTION did not enter a decision invocation',
      };
    const { captain, input, complete } = pending;
    const proof = proofs.get(captain)?.get(key);
    // A compound target may enter the decision through its initial child.
    const entryTargets = refs
      .filter((ref) => targetEntersRef(refs, ref, captain.ref))
      .map((ref) => resolvedStateNode(machine, ref)?.id);
    const entered = actor.coverageTransitions
      .slice(before)
      .some(
        (transition) =>
          transition.event === event &&
          transition.targetIds.some((id) => entryTargets.includes(id)),
      );
    if (!entered)
      return {
        proof,
        problem:
          'did not observe the witnessed PARSED_ACTION entry into the decision invocation',
      };
    if (!proof)
      return { problem: 'is not declared by the reached decision invocation' };
    if (proof.used >= maxAttempts)
      return {
        proof,
        problem: `unverified: exhausted ${maxAttempts}-attempt path budget`,
      };
    const output = injectedControllerOutput(
      captain.binding,
      witness.decision,
      status,
      machineInput,
    );
    if (!output)
      return {
        proof,
        problem:
          'invalid or incomplete witnessed selection for the declared result',
      };
    if (
      !isDeepStrictEqual(
        output,
        injectedControllerOutput(
          captain.binding,
          input.parsedDecision,
          status,
          machineInput,
        ),
      )
    )
      return {
        proof,
        problem:
          'decision invocation did not receive the witnessed selection as parsedDecision',
      };
    const result = await driveControllerTurn(
      route,
      captain,
      actor,
      complete,
      {
        depth,
        continueWith(next) {
          script = next;
        },
      },
      output,
      true,
    );
    if (result.problem) return { proof, problem: result.problem };
    if (proof.arm === undefined || result.arm !== proof.arm)
      return {
        proof,
        problem: 'did not select the same ordered arm as the uninjected result',
      };
    return { proof };
  } finally {
    actor.stop();
  }
}

/** Every recorded injection is an obligation, including an ignored public event. */
async function checkControllerWitnesses(
  route: ControllerRoute,
  proofs: ControllerProofs,
): Promise<string[]> {
  const run = coverageRuns.getStore()!;
  const findings: string[] = [];
  for (const witness of controllerInjections(run.witnesses)) {
    const action = (witness.decision as { action?: unknown } | null)?.action;
    const key = typeof action === 'string' ? action : '';
    const label = `witness ${witness.entry + 1} event ${witness.index + 1}: injected controller result ${JSON.stringify(key)}`;
    const candidates = [...proofs.values()].flatMap(
      (results) => results.get(key) ?? [],
    );
    if (
      !Object.hasOwn(CONTROLLER_ACTING_PAYLOAD, key) ||
      candidates.length === 0
    ) {
      findings.push(`${label} is not a declared acting selection`);
      continue;
    }
    for (const status of ['ok', 'rejected', 'failed'] as const) {
      run.controllerCase = `${label} (settlement ${status})`;
      try {
        await coverageYield();
        if (
          candidates.every((proof) => proof.used >= run.coverage.maxAttempts)
        ) {
          findings.push(
            `${run.controllerCase} unverified: exhausted ${run.coverage.maxAttempts}-attempt path budget`,
          );
          continue;
        }
        const { proof, problem } = await replayControllerInjection(
          route,
          proofs,
          witness,
          key,
          status,
        );
        // Once the invocation is known, charge just its result. A missed
        // public entry spends an attempt to reach each possible target.
        for (const charged of proof ? [proof] : candidates) charged.used++;
        if (problem) findings.push(`${run.controllerCase} ${problem}`);
      } finally {
        delete run.controllerCase;
      }
    }
  }
  return findings;
}

interface CaptainProbe {
  actor: DrivenActor;
  event: Record<string, unknown>;
  /** False only when a controller Captain graph has no bounded hub/final exit. */
  controllerExitPlanned?: boolean;
  /** Targets selected by the probed controller result's actual transition. */
  controllerDirectTransitionTargets?: () => readonly string[] | undefined;
}

function controllerCaptainProbeActor(
  machine: MachineLike,
  captain: CaptainRef,
  result: Record<string, unknown> | Error,
  gate: ArmingGate,
  refs: readonly StateRef[],
  captains: readonly CaptainRef[],
  candidates: readonly unknown[],
  initialContext: Record<string, unknown>,
): CaptainProbe | undefined {
  const entry = controllerCaptainEntryPlan(
    machine,
    captain,
    refs,
    captains,
    candidates,
    initialContext,
  );
  if (entry === undefined) return undefined;
  const hub = initialActiveRefs(machine.config, refs).at(-1);
  const outcomes: Array<{
    captain: CaptainRef;
    output: Record<string, unknown> | Error;
  }> = [...entry.preceding, { captain, output: result }];
  let controllerExitPlanned: boolean | undefined;
  if (!(result instanceof Error)) {
    const exit = controllerCaptainExitPlan(
      machine,
      captain,
      result,
      refs,
      captains,
      hub,
      initialContext,
    );
    controllerExitPlanned =
      exit.outcome === 'runtime' ? undefined : exit.outcome === 'planned';
    outcomes.push(...exit.following);
  }

  const probedOccurrence = entry.preceding.length;
  let controllerResultConsumed = false;
  let controllerDirectTransitionTargets: readonly string[] | undefined;
  let occurrence = 0;
  const actor = makeActor(
    machine,
    (input) => {
      if (!gate.armed) return null;
      const planned = outcomes[occurrence];
      if (planned === undefined) return null;
      const stateId =
        typeof input.stateId === 'string' ? input.stateId : undefined;
      const sourceItem =
        typeof input.sourceItem === 'string' ? input.sourceItem : undefined;
      const matchesState =
        stateId === undefined ||
        stateId === captainPublicStateId(planned.captain);
      const matchesSource =
        sourceItem === undefined ||
        sourceItem === planned.captain.binding.sourceItem;
      if (
        (stateId === undefined && sourceItem === undefined) ||
        !matchesState ||
        !matchesSource
      ) {
        return null;
      }
      if (occurrence === probedOccurrence) {
        controllerResultConsumed = true;
      }
      occurrence += 1;
      return planned.output;
    },
    () => null,
    (transition) => {
      if (
        controllerResultConsumed &&
        controllerDirectTransitionTargets === undefined &&
        transition.sourceId === resolvedStateNode(machine, captain.ref)?.id
      ) {
        controllerDirectTransitionTargets = transition.targetIds;
      }
    },
  );
  return {
    actor,
    event: entry.drive.event,
    controllerDirectTransitionTargets: () => controllerDirectTransitionTargets,
    ...(controllerExitPlanned === undefined ? {} : { controllerExitPlanned }),
  };
}

function captainProbeActor(
  machine: MachineLike,
  captain: CaptainRef,
  result: Record<string, unknown> | Error,
  gate: ArmingGate,
  refs: readonly StateRef[],
  captains: readonly CaptainRef[],
  playbooks: readonly PlaybookRef[],
  interruptValues: readonly unknown[],
  controllerContext?: Record<string, unknown>,
): CaptainProbe | undefined {
  if (controllerContext !== undefined) {
    return controllerCaptainProbeActor(
      machine,
      captain,
      result,
      gate,
      refs,
      captains,
      interruptValues,
      controllerContext,
    );
  }
  const predecessor = captainPredecessorPlan(
    machine,
    captain,
    playbooks,
    refs,
    captains,
  );
  if (predecessor === undefined) {
    // A root BOSS_INTERRUPT makes the interrupt route PREFERRED, not exclusive.
    // A state legitimately outside the interrupt target set - every script
    // state, since a script state is not agent-invoking and so cannot receive a
    // Boss turn - is still entered by its own typed entry event. Falling back to
    // the entry drive keeps such a state auditable instead of reporting it
    // unreachable.
    const interruptDrive =
      transitionArms((machine.config.on ?? {})[INTERRUPT_EVENT]).length > 0
        ? interruptDriveForRef(
            machine,
            refs,
            captain.ref,
            captainInterruptTarget(captain),
            interruptValues,
          )
        : undefined;
    const drive =
      interruptDrive?.satisfiable === true
        ? interruptDrive
        : entryDriveForRef(machine, refs, captain.ref, interruptValues);
    if (drive === undefined || !drive.satisfiable) return undefined;
    return {
      actor: makeActor(
        machine,
        result instanceof Error
          ? throwingScript(captain.binding.sourceItem, gate)
          : onceScript(captain.binding.sourceItem, result, gate),
        () => null,
      ),
      event: drive.event,
    };
  }

  let entryUsed = false;
  let targetUsed = false;
  let childUsed = false;
  const actorId = invocationActorId(machine, predecessor.playbook);
  const dynamic = dynamicPlaybookFields(predecessor.playbook);
  const drive = captainPredecessorDrive(
    machine,
    predecessor,
    refs,
    interruptValues,
  );
  if (!drive.satisfiable) return undefined;
  const actor = makeActor(
    machine,
    (input) => {
      if (!gate.armed) return null;
      if (
        predecessor.entry !== undefined &&
        !entryUsed &&
        input.sourceItem === predecessor.entry.captain.binding.sourceItem
      ) {
        entryUsed = true;
        return predecessor.entry.output;
      }
      if (!targetUsed && input.sourceItem === captain.binding.sourceItem) {
        targetUsed = true;
        return result;
      }
      return null;
    },
    (input, invokedActorId) => {
      if (
        !gate.armed ||
        childUsed ||
        invokedActorId !== actorId ||
        input.stateId !== predecessor.playbook.ref.stableId ||
        (dynamic !== undefined &&
          (input.playbookId !== COVERAGE_PLAYBOOK_ID ||
            input.text !== COVERAGE_PLAYBOOK_INPUT))
      ) {
        return null;
      }
      childUsed = true;
      return predecessor.childOutput;
    },
  );
  return {
    actor,
    event: drive.event,
  };
}

/**
 * Drives one nested invocation outcome. Literal calls enter through their
 * public id; dynamic calls first take a valid Captain transition that writes
 * the target/text context. The one-shot child is selected by both its resolved
 * XState actor id and its `PlaybookInput.stateId`; every other child remains
 * parked until actor stop.
 */
async function probePlaybookOutcome(
  machine: MachineLike,
  playbook: PlaybookRef,
  refs: readonly StateRef[],
  captains: readonly CaptainRef[],
  outcome: PlaybookOutcome,
  interruptValues: readonly unknown[],
): Promise<string[]> {
  const rawArms = transitionArms(
    outcome === 'onDone'
      ? playbook.invocation.onDone
      : playbook.invocation.onError,
  );
  if (rawArms.length === 0) {
    return [
      `state ${playbook.ref.stableId} declares no nested playbook ${outcome} transition`,
    ];
  }

  const node: CoverageInvocation = { kind: 'child', value: playbook };
  const candidateValues = [
    ...interruptValues,
    ...refs.flatMap((ref) => [
      ref.key,
      ref.stableId,
      ...(ref.configId === undefined ? [] : [ref.configId]),
    ]),
  ];
  const findings: string[] = [];
  for (const [armIndex, arm] of rawArms.entries()) {
    await coverageYield();
    const rawGuard = armGuard(arm);
    if (
      rawGuard !== undefined &&
      resolveGuard(machine, rawGuard) === undefined
    ) {
      findings.push(
        `state ${playbook.ref.stableId}: nested playbook ${outcome} arm ${armIndex} names an unresolvable guard "${guardLabel(rawGuard)}"`,
      );
      continue;
    }
    const rawTarget = rawArmTarget(arm);
    const target =
      rawTarget === undefined
        ? undefined
        : stateRefForTarget(refs, rawTarget, playbook.ref);
    if (rawTarget === undefined || target === undefined) {
      findings.push(
        `state ${playbook.ref.stableId}: nested playbook ${outcome} arm ${armIndex} has no observable target`,
      );
      continue;
    }
    if (sameStateRef(target, playbook.ref)) {
      findings.push(
        `state ${playbook.ref.stableId}: nested playbook ${outcome} arm ${armIndex} does not leave the call state`,
      );
      continue;
    }
    let satisfiable = false;
    const result = await searchCoverageEntry(
      machine,
      node,
      refs,
      captains,
      playbookRefs(machine.config),
      candidateValues,
      async (actor, pending) => {
        const outputs = coverageArmResults(
          machine,
          node,
          outcome,
          armIndex,
          actor.getSnapshot().context,
          pending.input,
          candidateValues,
          undefined,
          undefined,
          false,
          true,
        );
        if (outputs.length === 0) return false;
        satisfiable = true;
        pending.complete(outputs[0]);
        return await settle(actor, atState(target), PARALLEL_SETTLE_MS);
      },
    );
    if (result.covered) continue;
    const label = `state ${playbook.ref.stableId}: nested playbook ${outcome} arm ${armIndex}`;
    if (result.inputFailure !== undefined && !result.entered)
      findings.push(
        `state ${playbook.ref.stableId}: nested playbook actor failed to start during ${outcome} coverage: ${result.inputFailure}`,
      );
    else if (!result.entered)
      findings.push(
        `${label} has no reachable entry under probing (dead or unsupported entry path)`,
      );
    else if (result.limitation === undefined && !satisfiable)
      findings.push(`${label} remains unverified after bounded probing`);
    else if (satisfiable)
      findings.push(`${label} did not reach ${target.stableId}`);
    if (result.limitation !== undefined)
      findings.push(`${label}: ${result.limitation}`);
  }
  return findings;
}

/** Inspect the machine-produced question, never an injected context sentinel. */
function reachedBossQuestionFinding(
  machine: MachineLike,
  captain: CaptainRef,
  actor: DrivenActor,
  output: Record<string, unknown> | Error | undefined,
): string | undefined {
  if (coverageRuns.getStore()?.artifactSchema !== 3) return undefined;
  const input = actor.coverageInputs.get(invocationActorId(machine, captain));
  const context = actor.getSnapshot().context;
  const keyed = usesKeyedBossQuestionContext(machine.config);
  const id = captainPublicStateId(captain);
  const records = context.pendingBossQuestions;
  const question = keyed
    ? typeof records === 'object' && records !== null && !Array.isArray(records)
      ? (records as Record<string, unknown>)[id]
      : undefined
    : context.pendingBossQuestion;
  const record = question as Record<string, unknown> | undefined;
  const asker = record?.asker as Record<string, unknown> | undefined;
  const expectedRole = input?.role;
  const askerMatches =
    typeof asker === 'object' &&
    asker !== null &&
    !Array.isArray(asker) &&
    (captain.binding.actor === 'captain'
      ? asker.kind === 'captain' && Object.keys(asker).length === 1
      : typeof expectedRole === 'string' &&
        asker.kind === 'role' &&
        asker.roleId === expectedRole &&
        Object.keys(asker).length === 2);
  const finding =
    typeof record === 'object' &&
    record !== null &&
    input?.stateId === id &&
    record.questionId === input.stateId &&
    record.resumeStateId === input.stateId &&
    typeof input.sourceItem === 'string' &&
    record.sourceItem === input.sourceItem &&
    askerMatches &&
    output !== undefined &&
    !(output instanceof Error) &&
    typeof output.question === 'string' &&
    record.question === output.question
      ? undefined
      : `state ${id}: reached ${NEEDS_BOSS_REPLY} wait has no matching canonical ${keyed ? 'keyed' : 'scalar'} pending Boss question`;
  if (finding !== undefined)
    coverageRuns.getStore()?.questionFindings.add(finding);
  return finding;
}

/** Audit outcomes and replies by completing the actual pending invocation. */
async function probeReachedActor(
  machine: MachineLike,
  captain: CaptainRef,
  refs: readonly StateRef[],
  captains: readonly CaptainRef[],
  playbooks: readonly PlaybookRef[],
  candidates: readonly unknown[],
  outcomes: readonly PlaybookOutcome[] = ['onDone', 'onError'],
): Promise<string[]> {
  const node: CoverageInvocation = { kind: 'acting', value: captain };
  const findings: string[] = [];
  const stateId = captainPublicStateId(captain);
  const label = `state ${stateId}`;
  const sourceId = resolvedStateNode(machine, captain.ref)?.id;
  function completeAtTarget(
    actor: DrivenActor,
    pending: PendingCoverageInvocation,
    output: Exclude<ScriptResult, null>,
    outcome: PlaybookOutcome,
    index: number,
    target: StateRef,
  ): Promise<boolean> {
    const before = actor.coverageTransitions.length;
    const targetId = resolvedStateNode(machine, target)?.id;
    const event = invocationEvent(
      machine,
      captain,
      outcome === 'onDone' ? 'done' : 'error',
    );
    const parallelFinal =
      target.state.type === 'final' && interruptTargetForRef(target, '') !== '';
    pending.complete(output);
    return settle(
      actor,
      (snapshot) =>
        actor.coverageTransitions
          .slice(before)
          .some(
            (transition) =>
              transition.sourceId === sourceId &&
              transition.event?.type === event.type &&
              transition.armIndex === index &&
              targetId !== undefined &&
              transition.targetIds.includes(targetId) &&
              (atState(target)(snapshot) ||
                (parallelFinal &&
                  transition.enteredFinalIds?.includes(targetId))) &&
              (!sameStateRef(target, captain.ref) || transition.reenter),
          ),
      PARALLEL_SETTLE_MS,
    );
  }
  const search = (
    check: (
      actor: DrivenActor,
      pending: PendingCoverageInvocation,
    ) => Promise<boolean>,
  ) =>
    searchCoverageEntry(
      machine,
      node,
      refs,
      captains,
      playbooks,
      candidates,
      check,
    );
  const detail = (result: CoverageSearchResult) =>
    result.limitation ??
    (result.inputFailure !== undefined
      ? `actor failed to start: ${result.inputFailure}`
      : result.entered
        ? 'no candidate completed at the declared target under reached-context probing'
        : 'no reachable entry under probing (dead or unsupported entry path)');

  for (const key of Object.keys(captain.binding.result)) {
    await coverageYield();
    let unknownReplyMovedBranch = false;
    const check = (blankReply: boolean) =>
      search(async (actor, pending) => {
        for (const [index, arm] of transitionArms(
          captain.invocation.onDone,
        ).entries()) {
          const outputs = coverageArmResults(
            machine,
            node,
            'onDone',
            index,
            actor.getSnapshot().context,
            pending.input,
            candidates,
            undefined,
            key,
            false,
            true,
          );
          if (outputs.length === 0) continue;
          const targetName = rawArmTarget(arm);
          const target =
            targetName === undefined
              ? undefined
              : stateRefForTarget(refs, targetName, captain.ref);
          if (
            target === undefined ||
            (sameStateRef(target, captain.ref) &&
              (typeof arm !== 'object' ||
                arm === null ||
                !('reenter' in arm) ||
                arm.reenter !== true))
          )
            return false;
          if (
            !(await completeAtTarget(
              actor,
              pending,
              outputs[0],
              'onDone',
              index,
              target,
            ))
          )
            return false;
          if (key !== NEEDS_BOSS_REPLY) return true;
          if (
            target.stableId !== AWAIT_BOSS_REPLY_STATE &&
            !tagsOf(target.state).includes('playbook.parked')
          )
            return false;
          const questionFinding = reachedBossQuestionFinding(
            machine,
            captain,
            actor,
            outputs[0],
          );
          if (questionFinding !== undefined) {
            if (!findings.includes(questionFinding))
              findings.push(questionFinding);
            return false;
          }
          if (!blankReply && target.stableId !== AWAIT_BOSS_REPLY_STATE) {
            actor.send({
              type: BOSS_REPLY_EVENT,
              questionId: 'coverage-unknown-question',
              answer: 'This answer belongs to no pending branch.',
            });
            await settleNoTransition();
            if (!atState(target)(actor.getSnapshot())) {
              unknownReplyMovedBranch = true;
              return false;
            }
          }
          actor.send({
            type: BOSS_REPLY_EVENT,
            questionId: stateId,
            answer: blankReply ? '   ' : 'Proceed as planned.',
          });
          if (blankReply) {
            await settleNoTransition();
            return !atState(captain.ref)(actor.getSnapshot());
          }
          return await settle(actor, atState(captain.ref), PARALLEL_SETTLE_MS);
        }
        return false;
      });
    const result = await check(false);
    if (!result.covered) {
      if (unknownReplyMovedBranch)
        findings.push(
          `${label}: an unknown ${BOSS_REPLY_EVENT} questionId moved the branch`,
        );
      findings.push(
        `${label}: result "${key}" remains unproved: ${detail(result)}`,
      );
    }
    if (key === NEEDS_BOSS_REPLY && result.covered) {
      const blank = await check(true);
      if (!blank.covered)
        findings.push(
          `${label}: a blank ${BOSS_REPLY_EVENT} answer must not resume the state (${detail(blank)})`,
        );
    }
  }
  for (const outcome of outcomes) {
    await coverageYield();
    const arms = transitionArms(captain.invocation[outcome]);
    if (outcome === 'onError' && arms.length === 0)
      findings.push(`${label} declares no onError transition`);
    for (const [index, arm] of arms.entries()) {
      await coverageYield();
      const rawGuard = armGuard(arm);
      if (outcome === 'onDone' && rawGuard === undefined) continue;
      if (
        rawGuard !== undefined &&
        resolveGuard(machine, rawGuard) === undefined
      ) {
        findings.push(
          `${label}: ${outcome} arm ${index} names an unresolvable guard "${guardLabel(rawGuard)}"`,
        );
        continue;
      }
      const targetName = rawArmTarget(arm);
      const target =
        targetName === undefined
          ? undefined
          : stateRefForTarget(refs, targetName, captain.ref);
      if (
        target === undefined ||
        (sameStateRef(target, captain.ref) &&
          (typeof arm !== 'object' ||
            arm === null ||
            !('reenter' in arm) ||
            arm.reenter !== true))
      ) {
        findings.push(
          `${label}: ${outcome} arm ${index} has no distinct observable target`,
        );
        continue;
      }
      const result = await search(async (actor, pending) => {
        const outputs = coverageArmResults(
          machine,
          node,
          outcome,
          index,
          actor.getSnapshot().context,
          pending.input,
          candidates,
          undefined,
          undefined,
          true,
          true,
        );
        if (outputs.length === 0) return false;
        return completeAtTarget(
          actor,
          pending,
          outputs[0],
          outcome,
          index,
          target,
        );
      });
      if (!result.covered)
        findings.push(
          `${label}: ${outcome} arm ${index} remains unproved: ${detail(result)}`,
        );
    }
  }
  return findings;
}

async function probePlaybookInvocation(
  machine: MachineLike,
  playbook: PlaybookRef,
  refs: readonly StateRef[],
  captains: readonly CaptainRef[],
  interruptValues: readonly unknown[],
): Promise<string[]> {
  return [
    ...(await probePlaybookOutcome(
      machine,
      playbook,
      refs,
      captains,
      'onDone',
      interruptValues,
    )),
    ...(await probePlaybookOutcome(
      machine,
      playbook,
      refs,
      captains,
      'onError',
      interruptValues,
    )),
  ];
}

async function probeParallelQuestions(
  machine: MachineLike,
  parallel: StateRef,
  refs: readonly StateRef[],
  captains: readonly CaptainRef[],
  interruptValues: readonly unknown[],
): Promise<string[]> {
  const branches = parallelBranchCaptains(parallel, refs, captains);
  const plans = branches.flatMap((captain) => {
    if (captain.binding.result[NEEDS_BOSS_REPLY] === undefined) return [];
    const output = synthOutput(captain.binding, NEEDS_BOSS_REPLY);
    const wait = directTargetRef(machine, refs, captain, output);
    if (
      wait === undefined ||
      (wait.stableId !== AWAIT_BOSS_REPLY_STATE &&
        !tagsOf(wait.state).includes('playbook.parked'))
    ) {
      return [];
    }
    return [{ captain, output, wait }];
  });
  if (plans.length < 2) return [];

  const drive = interruptDriveForRef(
    machine,
    refs,
    parallel,
    parallel.stableId,
    interruptValues,
  );
  const { script, calls } = scriptedOutputs(plans);
  const actor = makeActor(machine, script, () => null);
  actor.send(drive.event);
  const parked = await settle(
    actor,
    (snapshot) => plans.every(({ wait }) => atState(wait)(snapshot)),
    PARALLEL_QUESTION_SETTLE_MS,
  );
  if (!parked) {
    actor.stop();
    return [
      `parallel state ${parallel.stableId}: branch questions did not become simultaneously pending`,
    ];
  }

  const questionFindings = plans.flatMap(({ captain, output }) => {
    const finding = reachedBossQuestionFinding(machine, captain, actor, output);
    return finding === undefined ? [] : [finding];
  });
  if (questionFindings.length > 0) {
    actor.stop();
    return questionFindings;
  }
  const [selected, ...others] = plans;
  actor.send({
    type: BOSS_REPLY_EVENT,
    questionId: captainPublicStateId(selected.captain),
    answer: 'Continue only this branch.',
  });
  const isolated = await settle(
    actor,
    (snapshot) =>
      callCount(calls, selected.captain) >= 2 &&
      atState(selected.captain.ref)(snapshot) &&
      others.every(({ wait }) => atState(wait)(snapshot)),
    PARALLEL_QUESTION_SETTLE_MS,
  );
  actor.stop();
  return isolated
    ? []
    : [
        `parallel state ${parallel.stableId}: a keyed Boss reply did not resume exactly one pending branch`,
      ];
}

function parallelJoinPlans(
  machine: MachineLike,
  regions: readonly StateRef[],
  refs: readonly StateRef[],
  nodes: readonly CoverageInvocation[],
) {
  const invocations = nodes.flatMap((node) => {
    const region = regions.find(
      (ref) => node.value.ref === ref || isDescendantOf(node.value.ref, ref),
    );
    return region === undefined ? [] : [{ node, region }];
  });
  // The standalone audit historically covers acting parallel groups. Child
  // invocations in those groups can stage a sibling or complete the join.
  if (!invocations.some(({ node }) => node.kind === 'acting')) return [];
  return invocations.flatMap(({ node, region }) => {
    const actorId = invocationActorId(machine, node.value);
    const finals = (['onDone', 'onError'] as const).flatMap((outcome) => {
      const eventType = `xstate.${outcome === 'onDone' ? 'done' : 'error'}.actor.${actorId}`;
      return transitionArms(node.value.invocation[outcome]).flatMap(
        (arm, armIndex) => {
          const name = rawArmTarget(arm);
          const final =
            name === undefined
              ? undefined
              : stateRefForTarget(refs, name, node.value.ref);
          // A nested final can complete this region through a cascade of joins.
          return final?.state.type === 'final' && isDescendantOf(final, region)
            ? [{ final, outcome, completion: { armIndex, eventType } }]
            : [];
        },
      );
    });
    return finals.length === 0 ? [] : [{ node, region, finals }];
  });
}

async function probeParallelJoins(
  machine: MachineLike,
  parallel: StateRef,
  refs: readonly StateRef[],
  captains: readonly CaptainRef[],
  playbooks: readonly PlaybookRef[],
  candidates: readonly unknown[],
  canJump: boolean,
): Promise<string[]> {
  const arms = transitionArms(parallel.state.onDone);
  if (arms.length === 0) return [];
  const regions = refs.filter((ref) => ref.parent === parallel);
  const branchPlans = parallelJoinPlans(
    machine,
    regions,
    refs,
    coverageNodes(captains, playbooks),
  );
  const initialCaptains = parallelBranchCaptains(parallel, refs, captains);
  if (branchPlans.length === 0) {
    if (!canJump) return [];
    const reason =
      initialCaptains.length < 2
        ? 'one Captain leaf per branch'
        : 'a final-reaching branch result';
    return [
      `parallel state ${parallel.stableId}: onDone join remains unproved: coverage is unsupported without ${reason}`,
    ];
  }

  const { maxAttempts: attemptLimit } = coverageRuns.getStore()!.coverage;
  const findings: string[] = [];
  for (const [armIndex, arm] of arms.entries()) {
    await coverageYield();
    const rawTarget = rawArmTarget(arm);
    if (rawTarget === undefined) {
      findings.push(
        `parallel state ${parallel.stableId}: onDone join arm ${armIndex} remains unproved: target-less arm is unsupported`,
      );
      continue;
    }
    const target = stateRefForTarget(refs, rawTarget, parallel);
    if (target === undefined) {
      findings.push(
        `parallel state ${parallel.stableId}: onDone join arm ${armIndex} remains unproved: target is not uniquely observable`,
      );
      continue;
    }

    let exercised = false;
    const attempts = { used: 0 };
    const limitations = new Set<string>();
    const exhaustedAllocations: string[] = [];
    for (const [index, { node, region, finals }] of branchPlans.entries()) {
      if (attempts.used >= attemptLimit) break;
      // Reserve some of this arm's budget for each possible last completion.
      const allocation = Math.ceil(
        (attemptLimit - attempts.used) / (branchPlans.length - index),
      );
      const maxAttempts = attempts.used + allocation;
      const result = await searchCoverageEntry(
        machine,
        node,
        refs,
        captains,
        playbooks,
        candidates,
        async (actor, pending, replay) => {
          const context = actor.getSnapshot().context;
          const options = finals.flatMap(({ final, outcome, completion }) =>
            coverageArmResults(
              machine,
              pending.node,
              outcome,
              completion.armIndex,
              context,
              pending.input,
              candidates,
            ).flatMap((output) =>
              output instanceof Error || output?.guard !== NEEDS_BOSS_REPLY
                ? [{ output, final, completion }]
                : [],
            ),
          );
          let current = { actor, pending };
          for (const [
            index,
            { output, final, completion },
          ] of options.entries()) {
            if (index > 0) {
              const retry = await replay.retry();
              if (retry === undefined) return false;
              current = retry;
            }
            if (
              (await completeParallelJoin(
                machine,
                current.actor,
                current.pending,
                output,
                { parallel, final, target, armIndex, completion },
              )) &&
              atState(target)(current.actor.getSnapshot()) &&
              (!sameStateRef(target, parallel) ||
                (!regionFinished(parallel, refs, current.actor.getSnapshot()) &&
                  initialCaptains.every((branch) =>
                    atState(branch.ref)(current.actor.getSnapshot()),
                  )))
            )
              return true;
          }
          return false;
        },
        undefined,
        {
          attempts,
          maxAttempts,
          ready: (snapshot) =>
            regions.every(
              (other) =>
                other === region || regionFinished(other, refs, snapshot),
            ),
        },
      );
      if (result.covered) {
        exercised = true;
        break;
      }
      if (result.limitation !== undefined)
        for (const limitation of result.limitation.split('; '))
          limitations.add(limitation);
      if (attempts.used >= maxAttempts)
        exhaustedAllocations.push(
          `exhausted ${allocation}-attempt allocation for state ${node.value.ref.stableId}`,
        );
    }
    if (!exercised) {
      if (attempts.used >= attemptLimit)
        limitations.add(`exhausted ${attemptLimit}-attempt path budget`);
      else
        for (const exhausted of exhaustedAllocations)
          limitations.add(exhausted);
      const detail =
        limitations.size === 0 ? '' : `: ${[...limitations].join('; ')}`;
      findings.push(
        `parallel state ${parallel.stableId}: onDone join arm ${armIndex} remains unproved under bounded branch-result probing${detail}`,
      );
    }
  }
  return findings;
}

/**
 * Derives a conservative Vitest timeout from the same bounded work performed
 * by {@link checkFsmCoverage}. It includes every possible async settle window,
 * the bounded parallel-combination surface, an allowance for each worst-case
 * guard search, and a final scheduling margin. Generated tests use this instead
 * of Vitest's five-second default.
 */
export function fsmCoverageTestTimeout(
  fsmModule: unknown,
  coverage?: CoverageBudget,
  controllerCompletionContract?: ControllerCompletionContract,
): number {
  const budget = resolveCoverageBudget(coverage);
  const contract = resolveControllerCompletionContract(
    controllerCompletionContract,
  );
  const machine = findMachine(fsmModule);
  const config = machine.config;
  const refs = stateRefs(config);
  const captains = captainRefs(config);
  const playbooks = playbookRefs(config);
  const parallels = refs.filter((ref) => ref.state.type === 'parallel');
  const controller = isControllerMachine(config);

  const rootInterruptProbes = transitionArms(
    (config.on ?? {})[INTERRUPT_EVENT],
  ).length;
  const rootSettles = rootInterruptProbes * SETTLE_MS;
  const entryEvents = new Set([
    ...initialActiveRefs(config, refs).flatMap((ref) =>
      Object.keys(ref.state.on ?? {}),
    ),
    ...Object.keys(config.on ?? {}),
  ]);
  entryEvents.delete(INTERRUPT_EVENT);
  const entrySettles = entryEvents.size * SETTLE_MS;

  let captainSettles = 0;
  // Each ordinary dispatch may inspect two child-output seeds per predecessor
  // arm, then the selected legacy predecessor's required interrupt drive.
  let guardProbeCalls =
    rootInterruptProbes +
    (controller
      ? 0
      : captains.length *
        (1 +
          2 *
            playbooks.reduce(
              (n, p) => n + transitionArms(p.invocation.onDone).length,
              0,
            )));
  let pathSearches = controller
    ? 0
    : playbooks.reduce(
        (total, playbook) =>
          total +
          transitionArms(playbook.invocation.onDone).length +
          transitionArms(playbook.invocation.onError).length,
        0,
      );
  if (!controller) {
    for (const [index, arm] of transitionArms(
      (config.on ?? {})[INTERRUPT_EVENT],
    ).entries()) {
      const targetName = rawArmTarget(arm);
      const target =
        targetName === undefined
          ? undefined
          : stateRefForTarget(refs, targetName);
      const captain = captains.find(
        (candidate) =>
          target !== undefined && sameStateRef(candidate.ref, target),
      );
      if (
        captain !== undefined &&
        captain.binding.actor !== 'script' &&
        !interruptDriveForRef(
          machine,
          refs,
          captain.ref,
          captainPublicStateId(captain),
          [],
          index,
        ).satisfiable
      )
        pathSearches += 1;
    }
  }
  if (controller && contract === CONTROLLER_COMPLETION_V1) {
    // An invalid witness has no replay cost. The checker reports its refusal
    // before starting an actor, including in a generated test.
    let witnesses: readonly CoverageWitness[] = [];
    try {
      witnesses = readCoverageWitnesses(fsmModule);
    } catch {
      // Witness validation owns the diagnostic.
    }
    for (const injection of controllerInjections(witnesses)) {
      if (injection.index < budget.maxInvocations) pathSearches += 3;
    }
  }
  for (const captain of captains) {
    const resultKeys = Object.keys(captain.binding.result);
    const resultCaseCounts = resultKeys.map(
      (key) =>
        controllerSettlementStatuses(captain.binding, key, contract).length,
    );
    const resultCases = resultCaseCounts.reduce(
      (total, count) => total + count,
      0,
    );
    if (controller && contract === CONTROLLER_COMPLETION_V1) {
      // Each completion is driven from public entry, including when reaching a
      // prose invocation through a prior decision.
      pathSearches += resultCases + 1; // Include the reached onError drive.
    }
    const guardedDoneArms = transitionArms(captain.invocation.onDone).filter(
      (arm) => armGuard(arm) !== undefined,
    ).length;
    const errorArms = transitionArms(captain.invocation.onError).length;
    if (
      !controller &&
      requiresPathReplay(
        machine,
        captain,
        refs,
        captains,
        playbooks,
        rootInterruptProbes > 0,
      )
    ) {
      pathSearches +=
        resultKeys.length +
        (resultKeys.includes(NEEDS_BOSS_REPLY) ? 1 : 0) +
        guardedDoneArms +
        errorArms;
      continue;
    }
    if (!controller && needsDeclaredResultReplay(captain.binding)) {
      pathSearches +=
        resultCases +
        (resultKeys.includes(NEEDS_BOSS_REPLY) ? 1 : 0) +
        guardedDoneArms;
      captainSettles += SETTLE_MS;
      guardProbeCalls += errorArms + 1;
      continue;
    }
    if (
      !controller &&
      captain.binding.actor !== 'script' &&
      resultKeys.includes(NEEDS_BOSS_REPLY)
    ) {
      // An otherwise unproved arm uses the same bounded reached-context
      // search, including each actual canonical question/reply revisit.
      pathSearches += guardedDoneArms;
    }
    captainSettles +=
      resultKeys.reduce(
        (total, key, index) =>
          total +
          (key === NEEDS_BOSS_REPLY ? 4 : controller ? 2 : 1) *
            resultCaseCounts[index]!,
        0,
      ) * SETTLE_MS;
    // One directly selectable onError arm is driven.
    captainSettles += SETTLE_MS;

    // Acceptance includes ordered fallbacks. Script arm probes have one zero
    // status and a capped set of nonzero statuses; ordinary actors also probe
    // malformed bare outputs for defensive arms.
    const resultCandidates =
      captain.binding.actor === 'script'
        ? 1 + MAX_SCRIPT_EXIT_STATUSES
        : resultCases;
    guardProbeCalls +=
      resultCandidates * transitionArms(captain.invocation.onDone).length +
      guardedDoneArms *
        (captain.binding.actor === 'script'
          ? resultCandidates
          : resultCases * 2) +
      errorArms;
    // Every result, the blank Boss-reply check, and onError enter through an
    // independently context-probed interrupt plan.
    guardProbeCalls +=
      resultCases + (resultKeys.includes(NEEDS_BOSS_REPLY) ? 1 : 0) + 1;
  }
  const nodes = coverageNodes(captains, playbooks);
  const entryArmCount = [
    config.on ?? {},
    ...initialActiveRefs(config, refs).map((ref) => ref.state.on ?? {}),
  ].reduce(
    (total, events) =>
      total +
      Object.values(events).reduce<number>(
        (count, arms) => count + transitionArms(arms).length,
        0,
      ),
    0,
  );
  // Dispatching a script in an interrupt-capable workflow also checks whether
  // a typed public entry can drive it before selecting predecessor replay.
  if (!controller && rootInterruptProbes > 0)
    guardProbeCalls +=
      captains.filter((captain) => captain.binding.actor === 'script').length *
      entryArmCount;
  const maxNodeCandidates = Math.max(
    0,
    ...nodes.map((node) => {
      const done = transitionArms(node.value.invocation.onDone).length;
      const error = transitionArms(node.value.invocation.onError).length;
      if (node.kind === 'child') return 4 * done + 4 * error;
      const keys = Object.keys(node.value.binding.result);
      const candidates =
        node.value.binding.actor === 'script'
          ? keys.length * MAX_SCRIPT_EXIT_STATUSES
          : 2 *
            keys.reduce(
              (total, key) =>
                total +
                controllerSettlementStatuses(node.value.binding, key, contract)
                  .length,
              0,
            );
      // Target malformed-output probes and predecessor question revisits both
      // fit this allowance; real searches stop early on a satisfying target.
      return (
        done * (candidates + (keys.includes(NEEDS_BOSS_REPLY) ? 1 : 0)) + error
      );
    }),
  );
  const maxConcurrentInvocations = Math.max(
    0,
    ...nodes.map(
      (node) =>
        nodes.filter(
          (sibling) =>
            parallelSiblingRegion(
              machine,
              sibling.value.ref,
              node.value.ref,
            ) !== undefined,
        ).length,
    ),
  );
  guardProbeCalls +=
    pathSearches *
    (nodes.length * (1 + entryArmCount) +
      budget.maxAttempts * (2 + maxConcurrentInvocations) * maxNodeCandidates);
  // Account for the question helper's entry drive and each join's public
  // entries and ordered branch-candidate searches under the same limits.
  guardProbeCalls += parallels.length;
  let parallelSettles = 2 * PARALLEL_QUESTION_SETTLE_MS * parallels.length;
  for (const parallel of parallels) {
    const joins = transitionArms(parallel.state.onDone).length;
    if (joins === 0) continue;
    const regions = refs.filter((ref) => ref.parent === parallel);
    const branches = parallelJoinPlans(machine, regions, refs, nodes).length;
    if (branches === 0) continue;
    guardProbeCalls +=
      joins *
      (branches * nodes.length * (1 + entryArmCount) +
        budget.maxAttempts *
          (2 + maxConcurrentInvocations) *
          maxNodeCandidates);
    parallelSettles +=
      joins *
      budget.maxAttempts *
      2 *
      budget.maxInvocations *
      PARALLEL_SETTLE_MS;
  }
  // Each charged replay contains at most the selected invocation count and
  // one fewer parked question waits, plus two target/reply settles and
  // no-transition checks.
  const pathSettles =
    pathSearches *
    budget.maxAttempts *
    ((2 * budget.maxInvocations + 1) * PARALLEL_SETTLE_MS + 2 * 10);
  const guardAllowance =
    guardProbeCalls * Math.ceil(MAX_PROBES / PROBES_PER_TIMEOUT_MILLISECOND);

  return Math.min(
    budget.maxDurationMs,
    Math.max(
      MIN_COVERAGE_TEST_TIMEOUT_MS,
      rootSettles +
        entrySettles +
        captainSettles +
        pathSettles +
        parallelSettles +
        guardAllowance +
        COVERAGE_TIMEOUT_MARGIN_MS,
    ),
  );
}

/**
 * Checks transition coverage over a compiled `playbook` artifact's machine
 * (verification-6) and returns findings (empty when every declared transition is
 * reachable). Drives the machine through the `gears2fsm` surfaces it
 * declares; a workflow without pre-emption may omit the `BOSS_INTERRUPT`
 * surface entirely, in which case interrupt coverage is skipped.
 */
export async function checkFsmCoverage(
  fsmModule: unknown,
  opts: {
    artifactSchema?: 1 | 3;
    sourceText?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
    coverage?: CoverageBudget;
    controllerCompletionContract?: ControllerCompletionContract;
    machineInput?: Record<string, unknown>;
  } = {},
): Promise<string[]> {
  return fsmCoverage(fsmModule, opts);
}

/** Conformance suites replay only pending literal bindings; coverage stays separate. */
export async function checkGearsFsmConformanceAsync(
  gears: string,
  fsmModule: unknown,
  options: GearsFsmConformanceOptions & {
    sourceText?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
    coverage?: CoverageBudget;
    controllerCompletionContract?: ControllerCompletionContract;
    machineInput?: Record<string, unknown>;
  } = {},
): Promise<string[]> {
  options = {
    ...options,
    coverage: resolveCoverageBudget(options.coverage),
    controllerCompletionContract: resolveControllerCompletionContract(
      options.controllerCompletionContract,
    ),
  };
  if (options.machineInput !== undefined)
    options = {
      ...options,
      machineInput: snapshotCallerMachineInput(options.machineInput),
    };
  const { findings, literalChecks } = prepareGearsFsmConformance(
    gears,
    findMachine(fsmModule).config,
    { concurrentRoleSets: findConcurrentRoleSets(fsmModule), ...options },
  );
  options.signal?.throwIfAborted();
  if (findings.length > 0)
    return [...findings, ...literalChecks.findings(true)];
  return literalChecks.pending()
    ? fsmCoverage(fsmModule, options, literalChecks, true)
    : findings;
}

/** One bounded replay owns transition coverage and reached literal-child proof. */
export async function checkGearsFsmArtifact(
  gears: string,
  fsmModule: unknown,
  options: GearsFsmConformanceOptions & {
    sourceText?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
    coverage?: CoverageBudget;
    controllerCompletionContract?: ControllerCompletionContract;
    machineInput?: Record<string, unknown>;
  } = {},
): Promise<string[]> {
  options = {
    ...options,
    coverage: resolveCoverageBudget(options.coverage),
    controllerCompletionContract: resolveControllerCompletionContract(
      options.controllerCompletionContract,
    ),
  };
  if (options.machineInput !== undefined)
    options = {
      ...options,
      machineInput: snapshotCallerMachineInput(options.machineInput),
    };
  const { findings, literalChecks } = prepareGearsFsmConformance(
    gears,
    findMachine(fsmModule).config,
    {
      concurrentRoleSets: findConcurrentRoleSets(fsmModule),
      ...options,
    },
  );
  options.signal?.throwIfAborted();
  return findings.length > 0
    ? [...findings, ...literalChecks.findings(true)]
    : fsmCoverage(fsmModule, options, literalChecks);
}

async function fsmCoverage(
  fsmModule: unknown,
  opts: {
    /** Already resolved generation from the artifact's authoritative evidence. */
    artifactSchema?: 1 | 3;
    /** The artifact's source text, mined for routing-value candidates. */
    sourceText?: string;
    signal?: AbortSignal;
    /** A caller may shorten, never extend, the derived cooperative deadline. */
    timeoutMs?: number;
    coverage?: CoverageBudget;
    controllerCompletionContract?: ControllerCompletionContract;
    machineInput?: Record<string, unknown>;
  } = {},
  literalChecks?: ReachedLiteralChildChecks,
  literalOnly = false,
): Promise<string[]> {
  const coverage = resolveCoverageBudget(opts.coverage);
  const controllerCompletionContract = resolveControllerCompletionContract(
    opts.controllerCompletionContract,
  );
  const machineInput =
    opts.machineInput === undefined
      ? undefined
      : snapshotCallerMachineInput(opts.machineInput);
  opts.signal?.throwIfAborted();
  if (
    opts.timeoutMs !== undefined &&
    (!Number.isFinite(opts.timeoutMs) || opts.timeoutMs <= 0)
  )
    throw new RangeError(
      'FSM coverage timeout must be a positive finite number',
    );
  const started = performance.now();
  let witnesses: CoverageWitness[];
  try {
    const entries = readCoverageWitnesses(fsmModule);
    witnesses =
      controllerCompletionContract === CONTROLLER_COMPLETION_V1
        ? structuredClone(entries)
        : entries;
  } catch (error) {
    return [
      `${error instanceof Error && error.name === 'UnverifiedCoverageWitnessInput' ? 'unverified: public coverageWitnesses' : 'artifact: invalid public coverageWitnesses'}: ${error instanceof Error ? error.message : String(error)}`,
    ];
  }
  let durationMs = Math.min(opts.timeoutMs ?? Infinity, coverage.maxDurationMs);
  const config = findMachine(fsmModule).config;
  const sourceText = opts.sourceText ?? '';
  const sourceCandidates = [
    ...identifierLiterals(sourceText),
    ...absolutePathCandidates(sourceText),
    ...numericLiterals(sourceText),
  ];
  const run: CoverageRun = {
    ...(machineInput === undefined ? {} : { machineInput }),
    witnesses,
    coverage,
    controllerCompletionContract,
    literalChecks,
    signal: opts.signal,
    deadline: started + durationMs,
    lastYield: started,
    actors: new Set(),
    questionFindings: new Set(),
    declaredResultValues: [
      ...stateRefs(config).flatMap((ref) => [
        ref.key,
        ref.stableId,
        ...(ref.configId === undefined ? [] : [ref.configId]),
      ]),
      ...sourceCandidates,
    ],
    declaredMisses: new WeakMap(),
    machineInputs: new WeakMap(),
  };
  return coverageRuns.run(run, async () => {
    let completed = false;
    try {
      durationMs = Math.min(
        durationMs,
        fsmCoverageTestTimeout(
          fsmModule,
          coverage,
          controllerCompletionContract,
        ),
      );
      run.deadline = started + durationMs;
      await coverageYield(true);
      const schema = resolveArtifactSchemaForVerification({
        config,
        requireContinuationSchema: false,
        ...(opts.artifactSchema === undefined
          ? {}
          : { artifactSchema: opts.artifactSchema }),
      });
      run.artifactSchema = schema.artifactSchema;
      const findings = [
        ...schema.findings,
        ...(literalOnly
          ? await reachedLiteralContexts(
              fsmModule,
              sourceCandidates,
              literalChecks!,
            )
          : await runFsmCoverage(fsmModule, sourceCandidates)),
        ...run.questionFindings,
        ...(literalChecks?.findings() ?? []),
      ];
      await coverageYield(true);
      completed = true;
      return [...new Set(findings)];
    } catch (error) {
      if (
        error instanceof FsmCoverageDeadlineError &&
        literalChecks !== undefined
      ) {
        const outstanding = literalChecks.findings();
        if (outstanding.length > 0)
          error.message += ` (selected coverage duration ${durationMs} ms)\n${outstanding.join('\n')}`;
      }
      throw error;
    } finally {
      stopCoverageActors(run.actors, !completed);
    }
  });
}

/** A conformance-only suite uses one existing bounded search per pending call. */
async function reachedLiteralContexts(
  fsmModule: unknown,
  candidates: readonly unknown[],
  checks: ReachedLiteralChildChecks,
): Promise<string[]> {
  const machine = findMachine(fsmModule);
  const refs = stateRefs(machine.config),
    captains = captainRefs(machine.config),
    playbooks = playbookRefs(machine.config);
  coverageRuns.getStore()!.controllerMachine = isControllerMachine(
    machine.config,
  );
  for (const playbook of playbooks) {
    if (!checks.needs(playbook.invocation)) continue;
    await coverageYield();
    await searchCoverageEntry(
      machine,
      { kind: 'child', value: playbook },
      refs,
      captains,
      playbooks,
      candidates,
      async () => true,
    );
  }
  return [];
}

async function runFsmCoverage(
  fsmModule: unknown,
  sourceCandidates: readonly unknown[],
): Promise<string[]> {
  const findings: string[] = [];
  const machine = findMachine(fsmModule);
  const config = machine.config;
  const states = (config.states ?? {}) as Record<string, StateNodeLike>;
  const refs = stateRefs(config);
  const captains = captainRefs(config);
  const playbooks = playbookRefs(config);
  const captainByRef = new Map(
    captains.map((captain) => [stateRefKey(captain.ref), captain]),
  );
  const isController = isControllerMachine(config);
  coverageRuns.getStore()!.controllerMachine = isController;
  const controllerNearMisses = captains.flatMap((captain) => {
    if (
      captain.binding.actor !== 'captain' ||
      captain.binding.result[NEEDS_BOSS_REPLY] !== undefined
    ) {
      return [];
    }
    const nearMiss = controllerDecisionNearMiss(captain.binding.result);
    return nearMiss === undefined ? [] : [{ captain, nearMiss }];
  });
  const controllerContractCandidate =
    isController || controllerNearMisses.length > 0;
  const initialCoverageContext = initializedCoverageContext(machine);
  const controllerContext = isController ? initialCoverageContext : undefined;

  const parallelRefs = refs.filter((ref) => ref.state.type === 'parallel');
  findings.push(...repeatedParallelRoleFindings(refs, captains));
  for (const { captain, nearMiss } of controllerNearMisses) {
    await coverageYield();
    const detail =
      nearMiss.missing.length > 0
        ? `missing ${JSON.stringify(nearMiss.missing[0])}`
        : `extra ${JSON.stringify(nearMiss.extra[0])}`;
    findings.push(
      `state ${captain.binding.stateId}: controller decision contract near-miss (${detail}); the controller domain requires exactly ${nearMiss.domain.join(', ')}`,
    );
  }
  for (const ref of parallelRefs) {
    await coverageYield();
    if (!normalizeArms(ref.state.onDone).some((arm) => arm.target !== null)) {
      findings.push(`parallel state ${ref.stableId} declares no onDone join`);
    }
  }

  for (const ref of refs.filter(
    (candidate) =>
      candidate.key === 'failed' ||
      candidate.configId === 'failed' ||
      candidate.stableId === 'failed',
  )) {
    if (
      ref.state.meta?.playbook !== undefined &&
      !tagsOf(ref.state).includes('playbook.parked')
    ) {
      findings.push(
        `recoverable failure state ${ref.stableId} lacks playbook.parked tag`,
      );
    }
  }

  const finalStates = Object.entries(states).filter(
    ([, state]) => state.type === 'final',
  );
  if (finalStates.length === 0) {
    findings.push('machine declares no final state');
  }

  const controllerHasPlayer =
    isController &&
    captains.some((captain) => captain.binding.actor === 'player');
  const controllerHasPlaybook = isController && playbooks.length > 0;
  const controllerHasParallel = isController && parallelRefs.length > 0;
  if (controllerHasPlayer) {
    findings.push('controller machine declares delegated-player invocation');
  }
  if (controllerHasPlaybook) {
    findings.push('controller machine declares nested-playbook invocation');
  }
  if (controllerHasParallel) {
    findings.push('controller machine declares parallel state');
  }
  const unsupportedController =
    controllerHasPlayer || controllerHasPlaybook || controllerHasParallel;

  const rootArms = normalizeArms((config.on ?? {})[INTERRUPT_EVENT]);
  const canJump = rootArms.length > 0;
  // A workflow without pre-emption declares no interrupt surface at all
  // (gears2fsm.md "Boss entry events vs. BOSS_INTERRUPT"); only a machine
  // that handles the event somewhere but not at the root is malformed.
  // Prompt text merely mentioning the event name does not count.
  const handlesInterruptSomewhere = refs.some((ref) =>
    Object.hasOwn(ref.state.on ?? {}, INTERRUPT_EVENT),
  );
  if (!canJump && handlesInterruptSomewhere && !controllerContractCandidate) {
    findings.push(`machine declares no root ${INTERRUPT_EVENT} event`);
  }
  if (!isController) {
    for (const playbook of playbooks) {
      await coverageYield();
      findings.push(
        ...(await probePlaybookInvocation(
          machine,
          playbook,
          refs,
          captains,
          sourceCandidates,
        )),
      );
    }
    for (const parallel of parallelRefs) {
      await coverageYield();
      if (canJump)
        findings.push(
          ...(await probeParallelQuestions(
            machine,
            parallel,
            refs,
            captains,
            sourceCandidates,
          )),
        );
      findings.push(
        ...(await probeParallelJoins(
          machine,
          parallel,
          refs,
          captains,
          playbooks,
          sourceCandidates,
          canJump,
        )),
      );
    }
  }
  const waitStates = refs.filter(
    (ref) =>
      ref.stableId === AWAIT_BOSS_REPLY_STATE ||
      (tagsOf(ref.state).includes('playbook.parked') &&
        ref.state.on?.[BOSS_REPLY_EVENT] !== undefined),
  );
  if (isController && waitStates.length > 0) {
    findings.push('controller machine declares a Boss-reply wait state');
  } else if (!controllerContractCandidate && waitStates.length === 0) {
    findings.push(
      `machine declares no ${AWAIT_BOSS_REPLY_STATE} state or branch-local Boss-reply wait state`,
    );
  }

  // Every BOSS_INTERRUPT target is enterable (the captain hangs, so entering a
  // captain state parks in it).
  if (canJump) {
    for (const [armIndex, arm] of rootArms.entries()) {
      await coverageYield();
      if (arm.target === null) continue;
      const target = stateRefForTarget(refs, arm.target);
      const targetPlaybook = playbooks.find(
        (playbook) =>
          target !== undefined && sameStateRef(playbook.ref, target),
      );
      const targetCaptain =
        target === undefined
          ? undefined
          : captainByRef.get(stateRefKey(target));
      const targetId =
        targetCaptain === undefined
          ? (target?.stableId ?? arm.target)
          : captainPublicStateId(targetCaptain);
      if (target === undefined) {
        findings.push(
          `${INTERRUPT_EVENT} target ${arm.target} remains unverified after actual public interrupt replay`,
        );
        continue;
      }
      const drive = interruptDriveForRef(
        machine,
        refs,
        target,
        targetId,
        sourceCandidates,
        armIndex,
      );
      if (!drive.satisfiable) {
        if (
          !isController &&
          ((targetCaptain !== undefined &&
            targetCaptain.binding.actor !== 'script') ||
            targetPlaybook !== undefined)
        ) {
          const guard = orderedArmPredicate(
            machine,
            transitionArms((machine.config.on ?? {})[INTERRUPT_EVENT]),
            armIndex,
          );
          const reached = await searchCoverageEntry(
            machine,
            targetCaptain !== undefined
              ? { kind: 'acting', value: targetCaptain }
              : { kind: 'child', value: targetPlaybook! },
            refs,
            captains,
            playbooks,
            sourceCandidates,
            async (actor) => {
              try {
                if (
                  guard === undefined ||
                  !guard.run({
                    context: actor.getSnapshot().context,
                    event: drive.event,
                  })
                )
                  return false;
              } catch {
                coverageCheckpoint();
                return false;
              }
              const before = actor.coverageTransitions.length;
              actor.send(drive.event);
              const completed = await settle(actor, atState(target));
              return (
                completed &&
                actor.coverageTransitions
                  .slice(before)
                  .some(
                    (transition) =>
                      transition.root &&
                      transition.armIndex === armIndex &&
                      transition.event === drive.event &&
                      transition.targetIds.includes(
                        resolvedStateNode(machine, target)?.id ?? '',
                      ),
                  )
              );
            },
          );
          if (reached.covered) continue;
          if (reached.inputFailure !== undefined) {
            findings.push(
              `${INTERRUPT_EVENT} target ${arm.target}: ${reached.inputFailure}`,
            );
            continue;
          }
          if (reached.limitation !== undefined) {
            findings.push(
              `${INTERRUPT_EVENT} target ${arm.target}: ${reached.limitation}`,
            );
            continue;
          }
        }
        findings.push(
          `${INTERRUPT_EVENT} target ${arm.target} remains unverified after bounded context/event probing`,
        );
        continue;
      }

      const actor = makeActor(
        machine,
        () => null,
        () => null,
      );
      const before = actor.coverageTransitions.length;
      actor.send(drive.event);
      const entered = await settle(
        actor,
        (snapshot) =>
          atState(target)(snapshot) &&
          actor.coverageTransitions
            .slice(before)
            .some(
              (transition) =>
                transition.root &&
                transition.armIndex === armIndex &&
                transition.event === drive.event &&
                transition.targetIds.includes(
                  resolvedStateNode(machine, target)?.id ?? '',
                ),
            ),
      );
      if (
        !entered &&
        !(targetPlaybook !== undefined && actor.coverageErrors.length > 0)
      ) {
        findings.push(
          `${INTERRUPT_EVENT} target ${arm.target} remains unverified after actual public interrupt replay`,
        );
      }
      actor.stop();
    }
  }

  // Guard-free root entry events transition from the initial state.
  const initialPath = initialActiveRefs(config, refs);
  const initialRef = initialPath.at(-1);
  const entryArms: Record<string, unknown> = Object.assign(
    {},
    config.on ?? {},
    ...initialPath.map((ref) => ref.state.on ?? {}),
  );
  for (const [event, raw] of Object.entries(entryArms)) {
    await coverageYield();
    if (event === INTERRUPT_EVENT) continue;
    const arms = normalizeArms(raw);
    const free = arms.find(
      (arm) =>
        !arm.guarded &&
        arm.target !== null &&
        arm.target !== initialRef?.key &&
        arm.target !== initialRef?.stableId,
    );
    if (free === undefined) continue;
    const actor = makeActor(machine, () => null);
    actor.send({ type: event });
    if (
      initialRef === undefined ||
      !(await settle(actor, leftState(initialRef)))
    ) {
      findings.push(`root event ${event} fired no transition`);
    }
    actor.stop();
  }

  const { declaredResultValues: candidates } = coverageRuns.getStore()!;

  // Playbook 10 controllers are host decision loops. Player delegation,
  // nested playbook invocation, and parallel regions are invalid controller
  // surfaces, so their explicit findings above own the result; do not mask
  // them by trying the ordinary workflow drivers against an unsupported shape.
  if (unsupportedController) return findings;

  const finals = refs.filter(
    (ref) => ref.parent === undefined && ref.state.type === 'final',
  );
  const controllerRoute: ControllerRoute | undefined =
    isController &&
    coverageRuns.getStore()?.controllerCompletionContract ===
      CONTROLLER_COMPLETION_V1
      ? {
          machine,
          refs,
          captains,
          hub: initialRef,
          shutdown: finals.length === 1 ? finals[0] : undefined,
          parkedLeaves: refs.filter((ref) => passiveParkedLeaf(machine, ref)),
          observedArms: new Map(
            captains.map((captain) => [captain, new Set<number>()]),
          ),
        }
      : undefined;
  const controllerArmAudit: {
    captain: CaptainRef;
    index: number;
    finding: string;
  }[] = [];
  const decisionProofs = new Map<
    CaptainRef,
    Map<string, ControllerResultProof>
  >();
  for (const captain of captains) {
    await coverageYield();
    if (
      !isController &&
      requiresPathReplay(
        machine,
        captain,
        refs,
        captains,
        playbooks,
        canJump,
        sourceCandidates,
      )
    ) {
      findings.push(
        ...(await probeReachedActor(
          machine,
          captain,
          refs,
          captains,
          playbooks,
          candidates,
        )),
      );
      continue;
    }
    const state = captain.binding;
    const stateKey = state.stateId;
    const stateId = captainPublicStateId(captain);
    const replayDeclared = !isController && needsDeclaredResultReplay(state);
    if (replayDeclared) {
      findings.push(
        ...(await probeReachedActor(
          machine,
          captain,
          refs,
          captains,
          playbooks,
          candidates,
          ['onDone'],
        )),
      );
    }
    const doneEvent = invocationEvent(machine, captain, 'done');
    const errorEvent = invocationEvent(machine, captain, 'error');
    const rawDoneArms = replayDeclared
      ? []
      : transitionArms(captain.invocation.onDone);
    const onDoneArms = normalizeArms(captain.invocation.onDone);
    const proofs = new Map<string, ControllerResultProof>();
    if (
      controllerRoute &&
      state.actor === 'captain' &&
      isControllerDecisionResult(state.result)
    )
      decisionProofs.set(captain, proofs);
    const controllerResultByArm = new Map<number, string>();
    let validatedQuestion:
      { output: Record<string, unknown>; wait: StateRef } | undefined;

    // Every declared result needs an ordered arm accepting its valid output.
    // A fallback is reachable exactly when all preceding guards reject it.
    // Result names alone cannot distinguish authored failure from an orphan.
    for (const key of replayDeclared ? [] : Object.keys(state.result)) {
      await coverageYield();
      if (controllerRoute) {
        const proof: ControllerResultProof = { used: 0 };
        proofs.set(key, proof);
        findings.push(
          ...(await checkControllerResult(
            controllerRoute,
            captain,
            key,
            candidates,
            controllerResultByArm,
            proof,
          )),
        );
        continue;
      }
      const output = synthOutput(state, key);
      const accepting = new Map<number, ProbeAssignment | undefined>();
      const acceptedOutputs = new Map<string, Record<string, unknown>>();
      for (const [index, arm] of rawDoneArms.entries()) {
        await coverageYield();
        const target = onDoneArms[index]?.target ?? null;
        const rawGuard = armGuard(arm);
        if (
          target === null ||
          (rawGuard !== undefined &&
            resolveGuard(machine, rawGuard) === undefined)
        ) {
          continue;
        }
        if (
          rawGuard === undefined &&
          defensiveControllerFallback(machine, captain, refs, index)
        )
          continue;
        const guard = orderedArmPredicate(machine, rawDoneArms, index);
        if (guard === undefined) continue;
        if (isController) {
          const assignment = controllerDoneGuardAssignment(
            guard,
            doneEvent,
            output,
            candidates,
            initialCoverageContext,
          );
          if (assignment !== undefined) accepting.set(index, assignment);
        } else {
          const outputs = resultOutputCandidates(
            state,
            key,
            resolveGuard(machine, rawGuard),
            guard,
          );
          for (const candidate of outputs) {
            await coverageYield();
            if (
              doneGuardSatisfiable(
                guard,
                doneEvent,
                candidate,
                candidates,
                state.actor === 'script',
                initialCoverageContext,
              )
            ) {
              accepting.set(index, undefined);
              acceptedOutputs.set(JSON.stringify(candidate), candidate);
            }
          }
        }
      }

      if (accepting.size === 0) {
        findings.push(
          `state ${stateKey}: result "${key}" has no reachable accepting transition`,
        );
        continue;
      }

      let directArm: number | undefined;
      let drivenOutput = output;
      let drivenControllerContext = controllerContext;
      if (isController) {
        if (isControllerDecisionResult(state.result) && accepting.size !== 1) {
          findings.push(
            `state ${stateKey}: controller result "${key}" selects ${accepting.size} accepting action arms`,
          );
          continue;
        }
        const selected = accepting.entries().next().value as
          [number, ProbeAssignment | undefined] | undefined;
        directArm = selected?.[0];
        const assignment = selected?.[1];
        if (assignment !== undefined) {
          drivenOutput = assignedPayload(output, assignment, 'o:');
          drivenControllerContext = assignment.context;
        }
      } else {
        // Drive only when the first arm XState would inspect under the real
        // initial context is a known accepting arm. Encountering an unresolved
        // guard first makes driving unsafe: XState reports that error
        // asynchronously, so the arm audit below owns the finding (c887fc4).
        for (const candidate of acceptedOutputs.values()) {
          await coverageYield();
          const selected = directlySelectedArm(
            machine,
            captain,
            candidate,
            initialCoverageContext,
          );
          if (selected !== undefined && accepting.has(selected)) {
            directArm = selected;
            drivenOutput = candidate;
            break;
          }
        }
      }
      if (directArm === undefined) {
        continue;
      }

      let controllerDirectTarget: StateRef | undefined;
      let controllerDirectTargetNodeId: string | undefined;
      if (isController) {
        if (isControllerDecisionResult(state.result)) {
          const priorResult = controllerResultByArm.get(directArm);
          if (priorResult !== undefined) {
            findings.push(
              `state ${stateKey}: controller result "${key}" selects direct arm ${directArm}, already selected by result "${priorResult}"`,
            );
            continue;
          }
          controllerResultByArm.set(directArm, key);
        }

        const directTarget = rawArmTarget(rawDoneArms[directArm]);
        controllerDirectTarget =
          directTarget === undefined
            ? undefined
            : stateRefForTarget(refs, directTarget, captain.ref);
        controllerDirectTargetNodeId =
          controllerDirectTarget === undefined
            ? undefined
            : resolvedStateNode(machine, controllerDirectTarget)?.id;
        if (
          directTarget === undefined ||
          controllerDirectTarget === undefined ||
          controllerDirectTargetNodeId === undefined
        ) {
          findings.push(
            `state ${stateKey}: controller result "${key}" declares no resolvable direct action target`,
          );
          continue;
        }
      }

      const gate: ArmingGate = { armed: false };
      const probe = captainProbeActor(
        machine,
        captain,
        drivenOutput,
        gate,
        refs,
        captains,
        playbooks,
        sourceCandidates,
        drivenControllerContext,
      );
      if (probe === undefined) {
        const finding = `state ${stateKey} has no reachable entry transition`;
        if (!findings.includes(finding)) findings.push(finding);
        continue;
      }
      const actor = probe.actor;
      const transitionStart = actor.coverageTransitions.length;
      const sourceId = resolvedStateNode(machine, captain.ref)?.id;
      const observedCompletion = () =>
        actor.coverageTransitions
          .slice(transitionStart)
          .find(
            (transition) =>
              sourceId !== undefined &&
              transition.sourceId === sourceId &&
              transition.event?.type === doneEvent.type,
          );
      gate.armed = true;
      actor.send(probe.event);
      if (
        controllerDirectTarget !== undefined &&
        controllerDirectTargetNodeId !== undefined &&
        !(await settle(
          actor,
          () =>
            probe
              .controllerDirectTransitionTargets?.()
              ?.includes(controllerDirectTargetNodeId) === true,
        ))
      ) {
        findings.push(
          `state ${stateKey}: controller result "${key}" did not reach its declared direct action target ${controllerDirectTarget.stableId}`,
        );
        actor.stop();
        continue;
      }
      const transitioned =
        isController && probe.controllerExitPlanned === false
          ? false
          : await settle(
              actor,
              isController
                ? (snapshot) =>
                    snapshot.status === 'done' ||
                    (initialRef !== undefined && atState(initialRef)(snapshot))
                : key === NEEDS_BOSS_REPLY
                  ? (snapshot) =>
                      observedCompletion() !== undefined &&
                      leftState(captain.ref)(snapshot)
                  : (snapshot) => {
                      if (leftState(captain.ref)(snapshot)) return true;
                      const completion = observedCompletion();
                      return (
                        completion?.reenter === true &&
                        sourceId !== undefined &&
                        completion.targetIds.includes(sourceId)
                      );
                    },
            );
      if (!transitioned) {
        findings.push(
          isController
            ? `state ${stateKey}: controller result "${key}" reached neither the session hub nor a shutdown final`
            : `state ${stateKey}: result "${key}" fired no transition`,
        );
      } else if (key === NEEDS_BOSS_REPLY) {
        const completion = observedCompletion();
        const completedArm = completion?.armIndex;
        const waitTarget =
          completedArm === undefined
            ? undefined
            : (rawArmTarget(rawDoneArms[completedArm]) ??
              onDoneArms[completedArm]?.target);
        const waitRef =
          waitTarget === null || waitTarget === undefined
            ? undefined
            : stateRefForTarget(refs, waitTarget, captain.ref);
        const waitNodeId =
          waitRef === undefined
            ? undefined
            : resolvedStateNode(machine, waitRef)?.id;
        if (
          waitRef === undefined ||
          waitNodeId === undefined ||
          completion?.targetIds.includes(waitNodeId) !== true ||
          (waitRef.stableId !== AWAIT_BOSS_REPLY_STATE &&
            !tagsOf(waitRef.state).includes('playbook.parked')) ||
          !(await settle(actor, atState(waitRef)))
        ) {
          findings.push(
            `state ${stateKey}: ${NEEDS_BOSS_REPLY} did not suspend in ${AWAIT_BOSS_REPLY_STATE} or a branch-local Boss-reply wait state`,
          );
          actor.stop();
          continue;
        }

        const questionFinding = reachedBossQuestionFinding(
          machine,
          captain,
          actor,
          drivenOutput,
        );
        if (questionFinding !== undefined) {
          findings.push(questionFinding);
          actor.stop();
          continue;
        }
        if (waitRef.stableId !== AWAIT_BOSS_REPLY_STATE) {
          actor.send({
            type: BOSS_REPLY_EVENT,
            questionId: 'coverage-unknown-question',
            answer: 'This answer belongs to no pending branch.',
          });
          await settleNoTransition();
          if (!atState(waitRef)(actor.getSnapshot())) {
            findings.push(
              `state ${stateKey}: an unknown ${BOSS_REPLY_EVENT} questionId moved the branch`,
            );
            actor.stop();
            continue;
          }
        }

        // Boss-reply resume: BOSS_REPLY returns to the suspended state, and a
        // blank answer must not resume it.
        actor.send({
          type: BOSS_REPLY_EVENT,
          questionId: stateId,
          answer: 'Proceed as planned.',
        });
        if (!(await settle(actor, atState(captain.ref)))) {
          findings.push(
            `state ${stateKey}: ${BOSS_REPLY_EVENT} did not resume the suspended state`,
          );
        } else if (!isController && state.actor !== 'script') {
          validatedQuestion = { output: drivenOutput, wait: waitRef };
        }
        actor.stop();

        const blankGate: ArmingGate = { armed: false };
        const blankProbe = captainProbeActor(
          machine,
          captain,
          synthOutput(state, NEEDS_BOSS_REPLY),
          blankGate,
          refs,
          captains,
          playbooks,
          sourceCandidates,
          controllerContext,
        );
        if (blankProbe === undefined) {
          const finding = `state ${stateKey} has no reachable entry transition`;
          if (!findings.includes(finding)) findings.push(finding);
          continue;
        }
        const blank = blankProbe.actor;
        blankGate.armed = true;
        blank.send(blankProbe.event);
        if (await settle(blank, atState(waitRef))) {
          blank.send({
            type: BOSS_REPLY_EVENT,
            questionId: stateId,
            answer: '   ',
          });
          await settleNoTransition();
          if (atState(captain.ref)(blank.getSnapshot())) {
            findings.push(
              `state ${stateKey}: a blank ${BOSS_REPLY_EVENT} answer must not resume the state`,
            );
          }
        }
        blank.stop();
        continue;
      }
      actor.stop();
    }

    // Every onDone arm is satisfiable under the actual done-event identity.
    // Ordinary actors also probe bare malformed forms for authored defensive
    // arms. Scripts resolve only their exact runtime guard/exit-status pair;
    // invented payload fields or impossible statuses cannot cover an arm.
    for (const [index, arm] of rawDoneArms.entries()) {
      await coverageYield();
      const rawGuard = armGuard(arm);
      if (rawGuard === undefined) continue;
      const declaredGuard = resolveGuard(machine, rawGuard);
      if (declaredGuard === undefined) {
        findings.push(
          `state ${stateKey}: onDone arm ${index} names an unresolvable guard "${guardLabel(rawGuard)}"`,
        );
        continue;
      }
      const guard = orderedArmPredicate(machine, rawDoneArms, index);
      // A prior unresolvable arm already owns the actionable finding, and makes
      // ordered reachability of later arms unsafe to evaluate.
      if (guard === undefined) continue;
      const finding = `state ${stateKey}: onDone arm ${index} (target ${onDoneArms[index]?.target ?? 'none'}) remains unverified after bounded probing`;
      if (controllerRoute) {
        // An earlier or later decision, including a witness, can reach this arm.
        controllerArmAudit.push({ captain, index, finding });
        continue;
      }
      const anyOutput = Object.keys(state.result).some((key) => {
        const outputs = resultOutputCandidates(
          state,
          key,
          declaredGuard,
          guard,
        );
        return (
          outputs.some((candidate) =>
            doneGuardSatisfiable(
              guard,
              doneEvent,
              candidate,
              candidates,
              state.actor === 'script',
              initialCoverageContext,
            ),
          ) ||
          (state.actor !== 'script' &&
            doneGuardSatisfiable(
              guard,
              doneEvent,
              { guard: key },
              candidates,
              false,
              initialCoverageContext,
            ))
        );
      });
      if (!anyOutput) {
        const targetName = rawArmTarget(arm);
        const target =
          targetName === undefined
            ? undefined
            : stateRefForTarget(refs, targetName, captain.ref);
        const sourceId = resolvedStateNode(machine, captain.ref)?.id;
        const targetId =
          target === undefined
            ? undefined
            : resolvedStateNode(machine, target)?.id;
        if (
          validatedQuestion !== undefined &&
          target !== undefined &&
          sourceId !== undefined &&
          targetId !== undefined
        ) {
          const node: CoverageInvocation = { kind: 'acting', value: captain };
          let missedTarget = false;
          const reached = await searchCoverageEntry(
            machine,
            node,
            refs,
            captains,
            playbooks,
            candidates,
            async (actor, pending) => {
              const outputs = coverageArmResults(
                machine,
                node,
                'onDone',
                index,
                actor.getSnapshot().context,
                pending.input,
                candidates,
                undefined,
                undefined,
                true,
                true,
              );
              if (outputs.length === 0) return false;
              const before = actor.coverageTransitions.length;
              pending.complete(outputs[0]);
              const landed = await settle(
                actor,
                (snapshot) =>
                  atState(target)(snapshot) &&
                  actor.coverageTransitions
                    .slice(before)
                    .some(
                      (transition) =>
                        transition.sourceId === sourceId &&
                        transition.armIndex === index &&
                        transition.event?.type === doneEvent.type &&
                        transition.targetIds.includes(targetId),
                    ),
                PARALLEL_SETTLE_MS,
              );
              if (!landed) missedTarget = true;
              return landed;
            },
          );
          if (reached.covered) continue;
          if (missedTarget)
            findings.push(
              `state ${stateKey}: onDone arm ${index} did not reach ${target.stableId} after canonical Boss reply`,
            );
          if (reached.inputFailure !== undefined && !reached.entered)
            findings.push(
              `state ${stateKey}: onDone arm ${index} actor failed to start: ${reached.inputFailure}`,
            );
          if (reached.limitation !== undefined)
            findings.push(
              `state ${stateKey}: onDone arm ${index} remains unproved: ${reached.limitation}`,
            );
          if (
            missedTarget ||
            (reached.inputFailure !== undefined && !reached.entered) ||
            reached.limitation !== undefined
          )
            continue;
        }
        findings.push(finding);
      }
    }

    // Audit every onError arm under the real error-event identity. Guarded arms
    // are probed deterministically; one directly selected arm is also driven to
    // confirm XState lands on its declared target.
    const rawErrorArms = transitionArms(captain.invocation.onError);
    const onErrorArms = normalizeArms(captain.invocation.onError);
    if (onErrorArms.length === 0) {
      findings.push(`state ${stateKey} declares no onError transition`);
      continue;
    }
    const forcedError = new Error('coverage: forced captain failure');
    let hasUnresolvableErrorGuard = false;
    for (const [index, arm] of rawErrorArms.entries()) {
      await coverageYield();
      const rawGuard = armGuard(arm);
      if (rawGuard !== undefined) {
        const declaredGuard = resolveGuard(machine, rawGuard);
        if (declaredGuard === undefined) {
          hasUnresolvableErrorGuard = true;
          findings.push(
            `state ${stateKey}: onError arm ${index} names an unresolvable guard "${guardLabel(rawGuard)}"`,
          );
          continue;
        }
      }
      const guard = orderedArmPredicate(machine, rawErrorArms, index);
      if (guard === undefined) continue;
      if (
        !errorGuardSatisfiable(
          guard,
          errorEvent,
          forcedError,
          candidates,
          initialCoverageContext,
        )
      ) {
        findings.push(
          `state ${stateKey}: onError arm ${index} (target ${
            onErrorArms[index]?.target ?? 'none'
          }) remains unverified after bounded probing`,
        );
      }
    }

    if (hasUnresolvableErrorGuard) continue;
    if (controllerRoute) {
      // Reach the erroring invocation through the same legal predecessors as
      // its result cases, retaining all assignments made on that public path.
      const reached = await searchCoverageEntry(
        machine,
        { kind: 'acting', value: captain },
        refs,
        captains,
        [],
        candidates,
        async (actor, pending) => {
          const index = directlySelectedEventArm(
            machine,
            rawErrorArms,
            { ...errorEvent, error: forcedError },
            actor.getSnapshot().context,
          );
          if (index === undefined) return false;
          const name = rawArmTarget(rawErrorArms[index]);
          const target =
            name === undefined
              ? undefined
              : stateRefForTarget(refs, name, captain.ref);
          const before = actor.coverageTransitions.length;
          const sourceId = resolvedStateNode(machine, captain.ref)?.id;
          pending.complete(forcedError);
          return settle(
            actor,
            (snapshot) =>
              (target === undefined
                ? name === undefined && leftState(captain.ref)(snapshot)
                : atState(target)(snapshot)) &&
              actor.coverageTransitions
                .slice(before)
                .some(
                  (observed) =>
                    observed.sourceId === sourceId &&
                    observed.armIndex === index &&
                    observed.event?.type === errorEvent.type,
                ),
          );
        },
        { route: controllerRoute, attempts: { used: 0 } },
      );
      if (!reached.covered)
        findings.push(
          `state ${stateKey}: onError transition remains unverified: ${reached.limitation ?? reached.inputFailure ?? 'no reachable error target'}`,
        );
      continue;
    }
    let directErrorArm: number | undefined;
    let errorDriveSafe = true;
    for (const [index, arm] of rawErrorArms.entries()) {
      await coverageYield();
      const rawGuard = armGuard(arm);
      if (rawGuard === undefined) {
        directErrorArm = index;
        break;
      }
      const guard = resolveGuard(machine, rawGuard);
      if (guard === undefined) {
        errorDriveSafe = false;
        break;
      }
      try {
        if (
          guard.run({
            context: initialCoverageContext,
            event: { ...errorEvent, error: forcedError },
          })
        ) {
          directErrorArm = index;
          break;
        }
      } catch {
        coverageCheckpoint();
        errorDriveSafe = false;
        break;
      } finally {
        coverageCheckpoint();
      }
    }
    if (!errorDriveSafe || directErrorArm === undefined) continue;

    const target = onErrorArms[directErrorArm]?.target ?? null;
    const rawTarget = rawArmTarget(rawErrorArms[directErrorArm]) ?? target;
    const targetRef =
      rawTarget === null
        ? undefined
        : stateRefForTarget(refs, rawTarget, captain.ref);
    const gate: ArmingGate = { armed: false };
    const probe = captainProbeActor(
      machine,
      captain,
      forcedError,
      gate,
      refs,
      captains,
      playbooks,
      sourceCandidates,
      controllerContext,
    );
    if (probe === undefined) {
      const finding = `state ${stateKey} has no reachable entry transition`;
      if (!findings.includes(finding)) findings.push(finding);
      continue;
    }
    const actor = probe.actor;
    gate.armed = true;
    actor.send(probe.event);
    const landed = await settle(
      actor,
      target !== null && targetRef !== undefined
        ? atState(targetRef)
        : leftState(captain.ref),
    );
    if (!landed || (target !== null && targetRef === undefined)) {
      findings.push(
        `state ${stateKey}: onError arm ${directErrorArm} did not reach ${target ?? 'a quiescent state'}`,
      );
    }
    actor.stop();
  }

  if (controllerRoute) {
    findings.push(
      ...(await checkControllerWitnesses(controllerRoute, decisionProofs)),
    );
    for (const { captain, index, finding } of controllerArmAudit) {
      if (!controllerRoute.observedArms.get(captain)?.has(index))
        findings.push(finding);
    }
  }
  return findings;
}

/**
 * Builds a per-artifact vitest module running the transition-coverage check
 * beside the artifacts (verification-6).
 */
export function generateFsmCoverageTest(opts: {
  basename: string;
  /** NodeNext import specifier for the compiled FSM. */
  fsmModule: string;
  /** Physical TypeScript source path, relative to the generated test. */
  fsmSourceFile: string;
  verifyModule: string;
  artifactSchema?: 1 | 3;
  coverage?: CoverageBudget;
  controllerCompletionContract?: ControllerCompletionContract;
}): string {
  const coverage = resolveCoverageBudget(opts.coverage);
  const controllerCompletionContract = resolveControllerCompletionContract(
    opts.controllerCompletionContract,
  );
  const commentBasename = JSON.stringify(opts.basename)
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
  const fsmModule = JSON.stringify(opts.fsmModule);
  const fsmSourceFile = JSON.stringify(opts.fsmSourceFile);
  const verifyModule = JSON.stringify(opts.verifyModule);
  const suiteName = JSON.stringify(`${opts.basename}: FSM coverage`);
  return `// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// Generated by slc (DR-009): FSM transition coverage for ${commentBasename}.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { checkFsmCoverage, fsmCoverageTestTimeout } from ${verifyModule};
import * as fsm from ${fsmModule};

const coverage = ${JSON.stringify(coverage)};
const controllerCompletionContract = ${JSON.stringify(controllerCompletionContract)};

describe(${suiteName}, () => {
  it('reaches every declared transition', async () => {
    const sourceText = readFileSync(
      fileURLToPath(new URL(${fsmSourceFile}, import.meta.url)),
      'utf8',
    );
    expect(await checkFsmCoverage(fsm, { coverage, controllerCompletionContract, sourceText${opts.artifactSchema === undefined ? '' : `, artifactSchema: ${opts.artifactSchema}`} })).toEqual([]);
  }, fsmCoverageTestTimeout(fsm, coverage, controllerCompletionContract));
});
`;
}

/**
 * Emits the transition-coverage test beside a compiled `playbook` artifact
 * (verification-6): validates the produced `fsm` drives cleanly, then writes
 * `<basename>.fsm.coverage.test.ts` and returns its path with any coverage
 * findings as diagnostics.
 *
 * @throws when the `fsm` artifact cannot be imported or exports no machine.
 */
export async function emitFsmCoverageTest(opts: {
  artifactDir: string;
  basename: string;
  verifyModule?: string;
  artifactSchema?: 1 | 3;
  coverage?: CoverageBudget;
  controllerCompletionContract?: ControllerCompletionContract;
  write?: (path: string, content: string) => Promise<void>;
}): Promise<{ path: string; diagnostics: string[] }> {
  const coverage = resolveCoverageBudget(opts.coverage);
  const controllerCompletionContract = resolveControllerCompletionContract(
    opts.controllerCompletionContract,
  );
  const fsmPath = join(opts.artifactDir, `${opts.basename}.fsm.ts`);
  const module = await loadFsmModule(fsmPath);
  const schema = resolveArtifactSchemaForVerification({
    config: findMachine(module).config,
    requireContinuationSchema: false,
    ...(opts.artifactSchema === undefined
      ? {}
      : { artifactSchema: opts.artifactSchema }),
  });
  const artifactSchema = schema.artifactSchema;
  const findings = await checkFsmCoverage(module, {
    coverage,
    controllerCompletionContract,
    sourceText: await readFile(fsmPath, 'utf8'),
    ...(opts.artifactSchema === undefined
      ? {}
      : { artifactSchema: opts.artifactSchema }),
  });
  const content = generateFsmCoverageTest({
    coverage,
    controllerCompletionContract,
    basename: opts.basename,
    fsmModule: `./${opts.basename}.fsm.js`,
    fsmSourceFile: `./${opts.basename}.fsm.ts`,
    verifyModule: opts.verifyModule ?? VERIFY_MODULE,
    ...(artifactSchema === undefined ? {} : { artifactSchema }),
  });
  if (opts.write === undefined)
    await mkdir(opts.artifactDir, { recursive: true });
  const path = join(opts.artifactDir, `${opts.basename}.fsm.coverage.test.ts`);
  await (opts.write ?? writeFile)(path, content);
  return {
    path,
    diagnostics: findings.map((finding) => `fsm coverage: ${finding}`),
  };
}

/** Filesystem examples are public input candidates, never private state patches. */
function absolutePathCandidates(source: string): string[] {
  const quoted = source.match(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g) ?? [];
  return [
    ...new Set([
      process.platform === 'win32'
        ? 'C:\\slc-verification\\task.md'
        : '/tmp/slc-verification/task.md',
      '/tmp/task.md',
      '/workspace/task.md',
      ...quoted
        .map((item) => item.slice(1, -1))
        .filter(
          (item) => /^(?:\/|[A-Za-z]:[\\/])/.test(item) && item.length < 512,
        ),
    ]),
  ];
}

const RESERVED_MACHINE_INPUT_FIELDS = new Set([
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
]);

/** Caller-owned input is separate from an artifact's self-declared witnesses. */
function snapshotCallerMachineInput(value: unknown): Record<string, unknown> {
  let visits = 0;
  let bytes = 0;
  const active = new Set<object>();
  const fail = (): never => {
    throw new TypeError(
      'coverage.machineInput must be bounded plain JSON data without compiler-owned authority fields',
    );
  };
  const copy = (item: unknown, depth: number): unknown => {
    if (++visits > 4096 || depth > 32) return fail();
    if (typeof item === 'string') {
      bytes += Buffer.byteLength(item);
      if (bytes > 1048576) return fail();
      return item;
    }
    if (item === null || typeof item === 'boolean') return item;
    if (typeof item === 'number') return Number.isFinite(item) ? item : fail();
    if (typeof item !== 'object' || utilTypes.isProxy(item) || active.has(item))
      return fail();
    const array = Array.isArray(item);
    const prototype = Object.getPrototypeOf(item);
    if (
      array
        ? prototype !== Array.prototype
        : prototype !== Object.prototype && prototype !== null
    )
      return fail();
    const keys = Reflect.ownKeys(item);
    if (
      keys.length > 4096 ||
      (array &&
        ((item as unknown[]).length > 4095 ||
          keys.length !== (item as unknown[]).length + 1))
    )
      return fail();
    const result: object = array ? [] : (Object.create(prototype) as object);
    active.add(item);
    for (const key of keys) {
      if (array && key === 'length') continue;
      if (
        typeof key !== 'string' ||
        (depth === 0 && RESERVED_MACHINE_INPUT_FIELDS.has(key))
      )
        return fail();
      if (array) {
        const index = Number(key);
        if (
          !Number.isSafeInteger(index) ||
          index < 0 ||
          String(index) !== key ||
          index >= (item as unknown[]).length
        )
          return fail();
      }
      bytes += Buffer.byteLength(key);
      if (bytes > 1048576) return fail();
      const descriptor = Object.getOwnPropertyDescriptor(item, key);
      if (
        descriptor === undefined ||
        !('value' in descriptor) ||
        !descriptor.enumerable
      )
        return fail();
      Object.defineProperty(result, key, {
        value: copy(descriptor.value, depth + 1),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    active.delete(item);
    return result;
  };
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return fail();
  return copy(value, 0) as Record<string, unknown>;
}

function readCoverageWitnesses(module: unknown): CoverageWitness[] {
  if (
    !module ||
    typeof module !== 'object' ||
    !Object.hasOwn(module, 'coverageWitnesses')
  )
    return [];
  const raw = (module as Record<string, unknown>).coverageWitnesses;
  const plain = (value: unknown): value is Record<string, unknown> =>
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value));
  const jsonSafe = (value: unknown, seen = new Set<object>()): boolean => {
    if (
      value === null ||
      typeof value === 'string' ||
      typeof value === 'boolean'
    )
      return true;
    if (typeof value === 'number') return Number.isFinite(value);
    if (!value || typeof value !== 'object' || seen.has(value)) return false;
    if (!Array.isArray(value) && !plain(value)) return false;
    seen.add(value);
    const keys = Reflect.ownKeys(value);
    const array = Array.isArray(value);
    const valid =
      (!array || keys.length === value.length + 1) &&
      keys.every((key) => {
        if (array && key === 'length') return true;
        if (
          typeof key !== 'string' ||
          (array &&
            (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= value.length))
        )
          return false;
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        return (
          descriptor?.enumerable === true &&
          'value' in descriptor &&
          jsonSafe(descriptor.value, seen)
        );
      });
    seen.delete(value);
    return valid;
  };
  if (
    !plain(raw) ||
    !jsonSafe(raw) ||
    raw.schema !== 'sublang.slc.coverage-witnesses.v1' ||
    Object.keys(raw).some((key) => !['schema', 'entries'].includes(key)) ||
    !Array.isArray(raw.entries) ||
    raw.entries.length > 64
  )
    throw new Error('expected JSON schema and at most 64 entries');
  for (const entry of raw.entries) {
    if (
      plain(entry) &&
      plain(entry.input) &&
      Object.keys(entry.input).some((key) =>
        RESERVED_MACHINE_INPUT_FIELDS.has(key),
      )
    )
      throw new Error(
        'startup options must not override compiler-owned host authority or private runtime state',
      );
    if (
      !plain(entry) ||
      Object.keys(entry).some((key) => !['input', 'events'].includes(key)) ||
      (entry.input !== undefined && !plain(entry.input)) ||
      !Array.isArray(entry.events) ||
      entry.events.length > 64 ||
      entry.events.some(
        (event) =>
          !plain(event) ||
          typeof event.type !== 'string' ||
          !event.type ||
          event.type.startsWith('xstate.'),
      )
    )
      throw new Error(
        'only public input records and public event sequences are allowed',
      );
    if (plain(entry.input) && Object.keys(entry.input).length) {
      const error = new Error(
        'nonempty witness startup options require an independent Source-derived validation contract; public events-only replay remains available',
      );
      error.name = 'UnverifiedCoverageWitnessInput';
      throw error;
    }
  }
  return raw.entries as unknown as CoverageWitness[];
}
