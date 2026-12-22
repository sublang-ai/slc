// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// continuous-integration-6: audit the committed push/pull-request quality job,
// the full checks that must contain it, and the repository inputs that make its gates complete and reproducible.

import assert from 'node:assert/strict';
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, matchesGlob } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { parse } from 'yaml';

import { reviewArtifact } from './verify-artifacts.mjs';

const repoRoot = new URL('../', import.meta.url);
const readProjectFile = (path) => readFile(new URL(path, repoRoot), 'utf8');
const [
  workflowSource,
  fullChecksSource,
  manifestSource,
  lockSource,
  pinsSource,
  vitestSource,
  equivalenceSource,
  verificationSource,
  coverageSource,
  controllerCoverageSource,
  consumerSource,
  configSource,
  compiledExecutorSource,
] = await Promise.all([
  readProjectFile('.github/workflows/ci.yml'),
  readProjectFile('.github/workflows/full-checks.yml'),
  readProjectFile('package.json'),
  readProjectFile('package-lock.json'),
  readProjectFile('pipelines/playbook/slc.pins.json'),
  readProjectFile('vitest.config.ts'),
  readProjectFile('test/equivalence.acceptance.test.ts'),
  readProjectFile('test/verify.test.ts'),
  readProjectFile('test/verify-coverage.test.ts'),
  readProjectFile('test/captain-controller-cases.test.ts'),
  readProjectFile('test/schema-3-consumer.test.ts'),
  readProjectFile('test/config.test.ts'),
  readProjectFile('test/compiled-executor.test.ts'),
]);

const workflow = parse(workflowSource);
const fullChecks = parse(fullChecksSource);
const manifest = JSON.parse(manifestSource);
const lock = JSON.parse(lockSource);
const pins = JSON.parse(pinsSource);

assert.deepEqual(
  workflow.on.push,
  { branches: ['main'] },
  'CI must run on every push to main',
);
assert.equal(
  workflow.on.pull_request,
  null,
  'CI must run on every pull request',
);

// Both gates run every step unconditionally, in order, on one clean checkout,
// and fail on the first failing step.
const auditGate = (gateWorkflow, jobName, orderedSteps) => {
  assert.equal(
    gateWorkflow.defaults,
    undefined,
    `${jobName} commands must run from the repository root`,
  );
  assert.deepEqual(Object.keys(gateWorkflow.jobs), [jobName]);
  const job = gateWorkflow.jobs[jobName];
  for (const property of [
    'if',
    'needs',
    'strategy',
    'continue-on-error',
    'concurrency',
    'defaults',
  ]) {
    assert.equal(
      job[property],
      undefined,
      `${jobName} must run once and fail the workflow, without ${property}`,
    );
  }
  assert.equal(job['runs-on'], 'ubuntu-latest');
  assert.ok(
    Number.isInteger(job['timeout-minutes']) && job['timeout-minutes'] > 0,
    `${jobName} needs a positive timeout`,
  );
  assert.deepEqual(
    job.steps.map((candidate) => candidate.name),
    orderedSteps,
    `${jobName} has a missing, unaudited or misplaced step`,
  );
  for (const candidate of job.steps) {
    for (const property of [
      'if',
      'continue-on-error',
      'background',
      'shell',
      'working-directory',
    ]) {
      assert.equal(
        candidate[property],
        undefined,
        `${candidate.name} must run and fail plainly, without ${property}`,
      );
    }
  }
  return job.steps;
};
const commonSteps = [
  'Check out repository',
  'Set up Node.js',
  'Install locked dependencies',
];
const steps = auditGate(workflow, 'quality', [
  ...commonSteps,
  'Verify CI workflow',
  'Verify release workflow',
  'Check formatting',
  'Lint',
  'Build',
  'Test',
]);
const fullSteps = auditGate(fullChecks, 'full-checks', [
  ...commonSteps,
  'Run the full checks',
  'Record the checked package',
  'Upload the checked package',
]);
// A called workflow sharing its caller's concurrency group would deadlock.
assert.equal(fullChecks.concurrency, undefined);
assert.deepEqual(Object.keys(fullChecks.on), [
  'workflow_call',
  'workflow_dispatch',
]);
const step = (name) => steps.find((candidate) => candidate.name === name);
const fullStep = (name) =>
  fullSteps.find((candidate) => candidate.name === name);
for (const name of commonSteps) {
  assert.deepEqual(
    fullStep(name),
    step(name),
    `the full checks need the quality job's ${name} step`,
  );
}

const checkout = step('Check out repository');
assert.equal(checkout.uses, 'actions/checkout@v6');
assert.deepEqual(
  checkout.with,
  { 'fetch-depth': 0 },
  'CI must fetch full history without overriding the repository or ref',
);

const setup = step('Set up Node.js');
assert.equal(setup.uses, 'actions/setup-node@v6');
assert.deepEqual(setup.with, { 'node-version': '25.5.0', cache: 'npm' });
const minimumEngine = manifest.engines?.node?.match(
  /^>=(\d+)(?:\.(\d+))?(?:\.(\d+))?$/,
);
assert.ok(minimumEngine, 'package Node.js engine must be a simple minimum');
const configuredNode = String(setup.with['node-version']).match(
  /^(\d+)(?:\.(\d+))?(?:\.(\d+))?$/,
);
assert.ok(configuredNode, 'CI Node.js version must be numeric');
const configured = [
  Number(configuredNode[1]),
  Number(configuredNode[2] ?? 0),
  Number(configuredNode[3] ?? 0),
];
const minimum = [
  Number(minimumEngine[1]),
  Number(minimumEngine[2] ?? 0),
  Number(minimumEngine[3] ?? 0),
];
assert.ok(
  configured[0] > minimum[0] ||
    (configured[0] === minimum[0] &&
      (configured[1] > minimum[1] ||
        (configured[1] === minimum[1] && configured[2] >= minimum[2]))),
  'CI Node.js version does not satisfy the package engine',
);

const exactCommands = new Map([
  ['Install locked dependencies', 'npm ci'],
  ['Verify CI workflow', 'npm run verify:ci'],
  ['Verify release workflow', 'npm run verify:release'],
  ['Check formatting', 'npm run format:check'],
  ['Lint', 'npm run lint'],
  ['Build', 'npm run build'],
  ['Test', 'npm run test:fast'],
]);
for (const [name, command] of exactCommands) {
  assert.equal(step(name).run, command);
}
assert.equal(fullStep('Run the full checks').run, 'npm run release:check');

// The full checks run every command the quality job runs (continuous-integration-15):
// expand both through the package scripts, then compare the commands themselves.
assert.doesNotMatch(
  workflowSource,
  /^\s*env:/m,
  'an environment would make a quality command differ from the full one',
);
const commandsOf = (source) =>
  source
    .split(/&&|\n/)
    .map((command) => command.trim())
    .filter(Boolean)
    .flatMap((command) => {
      const name = command.match(/^npm (?:run )?([\w:-]+)$/)?.[1];
      const script = manifest.scripts[name];
      if (script === undefined) return [command];
      for (const hook of [`pre${name}`, `post${name}`])
        assert.equal(
          manifest.scripts[hook],
          undefined,
          `${hook} hides a command from this audit`,
        );
      return commandsOf(script);
    });
const runCommands = (gateSteps) =>
  gateSteps.flatMap((candidate) => commandsOf(candidate.run ?? ''));
const fullCommands = new Set(runCommands(fullSteps));
for (const command of runCommands(steps)) {
  // Leaving files out of the whole suite leaves a part of it.
  const contained = command.replace(
    /^(vitest run)(?: --exclude test\/[\w-]+\.test\.(?:ts|mjs))+$/,
    '$1',
  );
  assert.ok(
    fullCommands.has(contained),
    `the full checks do not run the quality job's "${command}"`,
  );
}

// Exercise the actual independent-review orchestration through observable
// inputs and outputs. This stays stable across formatting and implementation
// refactors while proving the schema, conformance, and actor-routing data flow.
const artifactReviewRoot = await mkdtemp(
  join(tmpdir(), 'slc-ci-artifact-review-'),
);
try {
  const artifactDir = join(artifactReviewRoot, 'synthetic.slc');
  await mkdir(artifactDir);
  await Promise.all([
    writeFile(join(artifactDir, 'synthetic.gears.md'), 'synthetic gears\n'),
    writeFile(join(artifactDir, 'synthetic.fsm.ts'), 'synthetic fsm\n'),
    writeFile(
      join(artifactDir, 'synthetic.playbook.ts'),
      'synthetic linked module\n',
    ),
    writeFile(
      join(artifactReviewRoot, 'synthetic.md'),
      'synthetic definition\n',
    ),
    writeFile(
      join(artifactReviewRoot, 'slc.pins.json'),
      JSON.stringify({
        pins: {
          unrelated: {
            definition: { path: 'unrelated.md' },
            linkTarget: {
              locator: 'engine/runtime.ts',
              provenance: '@sublang/playbook@4.0.0',
            },
          },
          synthetic: {
            definition: { path: 'synthetic.md' },
            linkTarget: {
              locator: 'engine/runtime.ts',
              provenance: '@sublang/playbook@10.0.0',
            },
          },
        },
      }),
    ),
  ]);

  const fsm = { synthetic: 'fsm module' };
  const config = { synthetic: 'FSM actor bindings' };
  const composeCaptainPrompt = () => 'captain prompt';
  const composePlayerPrompt = () => 'player prompt';
  const linked = {
    _internal: { composeCaptainPrompt, composePlayerPrompt },
  };
  const runtimeDeclaration = {
    provenance: '@sublang/playbook@10.0.0',
    packageRoot: join(artifactReviewRoot, 'engine'),
    runtimeAbi: 1,
    supportedArtifactSchemas: [3],
  };
  const observed = {
    artifactCalls: 0,
    composition: [],
    fidelity: [],
  };
  const logs = [];
  let actorKinds = ['captain', 'player'];
  const injectedFindings = {
    schema: ['synthetic schema disagreement'],
    conformance: [],
    composition: [],
    coverage: [],
    information: ['state synthetic: onDone fallback has open output'],
    fidelity: [],
  };
  let fidelityVerdict = () => ({
    applicable: true,
    findings: injectedFindings.fidelity,
    item: 'SYN-1',
  });
  // The DR-028 seams the review consults beside the verification module: the
  // link target's installed engine declaration and the deterministic
  // compiled-execution fidelity check.
  const contract = {
    readPlaybookRuntimeDeclaration: async (linkTarget) => {
      observed.declarationInput = linkTarget;
      return runtimeDeclaration;
    },
  };
  const fidelity = {
    checkCompiledExecutionFidelity: (definition, gears) => {
      observed.fidelity.push({ definition, gears });
      return fidelityVerdict();
    },
  };
  const verification = {
    loadFsmModule: async (path) => {
      observed.fsmPath = path;
      return fsm;
    },
    findMachineConfig: (value) => {
      observed.configInput = value;
      return config;
    },
    isControllerMachine: () => false,
    loadLinkedModuleForVerification: async (paths) => {
      observed.linkedPaths = paths;
      return linked;
    },
    resolveArtifactSchemaForVerification: (input) => {
      observed.schemaInput = input;
      return {
        artifactSchema: 3,
        findings: injectedFindings.schema,
      };
    },
    enumerateCaptainStates: () => actorKinds.map((actor) => ({ actor })),
    checkGearsFsmArtifact: async (gears, value, options) => {
      observed.artifactCalls++;
      const { onAdvisory, ...checkerOptions } = options;
      observed.artifact = { gears, fsm: value, options: checkerOptions };
      for (const finding of injectedFindings.information) onAdvisory(finding);
      return [...injectedFindings.conformance, ...injectedFindings.coverage];
    },
    pinIntrospection: () => ({
      captain: [],
      quiescent: [],
      initial: 'idle',
      rootOn: {},
      interruptTargets: [],
    }),
    capturePromptContract: () => [],
    checkPromptComposition: (input) => {
      observed.composition.push(input);
      return injectedFindings.composition;
    },
  };
  let pinVerdict = { status: 'current' };
  const pinning = {
    loadPinFile: async (pipelineDir) => {
      observed.pinPipelineDir = pipelineDir;
      return {
        file: JSON.parse(
          await readFile(join(pipelineDir, 'slc.pins.json'), 'utf8'),
        ),
      };
    },
    evaluatePinFile: async (pipelineDir, file) => {
      observed.pinEvaluation = { pipelineDir, file };
      return { synthetic: pinVerdict };
    },
  };
  const review = () =>
    reviewArtifact({
      dir: artifactDir,
      basename: 'synthetic',
      log: (line) => logs.push(line),
      verification,
      pinning,
      contract,
      fidelity,
    });
  const result = await review();

  const fsmPath = join(artifactDir, 'synthetic.fsm.ts');
  assert.equal(observed.fsmPath, fsmPath);
  assert.equal(observed.configInput, fsm);
  assert.deepEqual(observed.linkedPaths, {
    linkedPath: join(artifactDir, 'synthetic.playbook.ts'),
    fsmPath,
  });
  // The current pin's link target is read for its engine declaration, and
  // both the provenance and that declaration reach the schema decision.
  assert.equal(
    observed.declarationInput,
    join(artifactReviewRoot, 'engine', 'runtime.ts'),
  );
  assert.deepEqual(observed.schemaInput, {
    provenance: '@sublang/playbook@10.0.0',
    runtimeDeclaration,
    config,
    linked,
  });
  // Fidelity compares the pin's recorded definition with the bundle's GEARS.
  assert.deepEqual(observed.fidelity, [
    { definition: 'synthetic definition\n', gears: 'synthetic gears\n' },
  ]);
  assert.ok(
    logs.includes(
      "ok: SYN-1 preserves the definition's compiled-execution contract",
    ),
  );
  assert.equal(observed.pinPipelineDir, artifactReviewRoot);
  assert.equal(
    observed.pinEvaluation.file.pins.synthetic.linkTarget.provenance,
    '@sublang/playbook@10.0.0',
  );
  assert.equal(
    observed.pinEvaluation.file.pins.unrelated.linkTarget.provenance,
    '@sublang/playbook@4.0.0',
  );
  assert.equal(observed.artifactCalls, 1);
  assert.deepEqual(observed.artifact, {
    gears: 'synthetic gears\n',
    fsm,
    options: { sourceText: 'synthetic fsm\n', artifactSchema: 3 },
  });
  assert.deepEqual(observed.composition, [
    {
      config,
      compose: composeCaptainPrompt,
      actor: 'captain',
      artifactSchema: 3,
    },
    {
      config,
      compose: composePlayerPrompt,
      actor: 'player',
      artifactSchema: 3,
    },
  ]);
  assert.deepEqual(result, {
    findings: ['schema: synthetic schema disagreement'],
    passed: false,
  });
  assert.equal(logs.at(-1), 'FAIL: 1 finding(s)');
  const expectedInformation = JSON.stringify({
    information: injectedFindings.information,
  });
  assert.ok(logs.includes(expectedInformation));

  injectedFindings.schema = [];
  logs.length = 0;
  assert.deepEqual(await review(), { findings: [], passed: true });
  assert.ok(logs.includes(expectedInformation));
  for (const [kind, message, expected] of [
    ['conformance', 'synthetic conformance drift', 'conformance'],
    ['fidelity', 'synthetic compiled-execution drift', 'fidelity'],
    ['composition', 'synthetic prompt drift', 'composition'],
    // Both finding kinds now pass through the one combined artifact gate.
    [
      'coverage',
      'state synthetic: onDone arm 2 follows an unconditional arm',
      'conformance',
    ],
  ]) {
    if (kind === 'composition') actorKinds = ['captain'];
    injectedFindings[kind] = [message];
    logs.length = 0;
    const findingResult = await review();
    assert.ok(logs.includes(expectedInformation));
    assert.deepEqual(findingResult, {
      findings: [`${expected}: ${message}`],
      passed: false,
    });
    assert.equal(logs.at(-1), 'FAIL: 1 finding(s)');
    injectedFindings[kind] = [];
    actorKinds = ['captain', 'player'];
  }

  // A definition without a compiled-execution section is not applicable: no
  // finding, and the review says so.
  fidelityVerdict = () => ({
    applicable: false,
    reason: 'definition declares no "## Compiled execution" section',
  });
  const inapplicableResult = await review();
  assert.deepEqual(inapplicableResult, { findings: [], passed: true });
  assert.ok(
    logs.includes(
      'not applicable: definition declares no "## Compiled execution" section',
    ),
  );
  fidelityVerdict = () => ({
    applicable: true,
    findings: injectedFindings.fidelity,
    item: 'SYN-1',
  });

  delete linked._internal.composePlayerPrompt;
  const missingComposerResult = await review();
  assert.deepEqual(missingComposerResult, {
    findings: [
      'linked module exposes no _internal.composePlayerPrompt required by player states',
    ],
    passed: false,
  });

  actorKinds = ['captain'];
  const irrelevantComposerResult = await review();
  assert.deepEqual(irrelevantComposerResult, { findings: [], passed: true });
  actorKinds = ['captain', 'player'];
  linked._internal.composePlayerPrompt = composePlayerPrompt;

  const linkedPath = join(artifactDir, 'synthetic.playbook.ts');
  const hiddenLinkedPath = `${linkedPath}.missing`;
  actorKinds = [];
  await rename(linkedPath, hiddenLinkedPath);
  try {
    const missingLinkedResult = await review();
    assert.deepEqual(missingLinkedResult, {
      findings: ['no linked module beside the artifacts'],
      passed: false,
    });
  } finally {
    await rename(hiddenLinkedPath, linkedPath);
  }
  actorKinds = ['captain', 'player'];

  // A non-current pin lends neither its provenance nor its link target's
  // declaration to the schema decision, while fidelity still reviews the
  // recorded definition against the GEARS.
  observed.declarationInput = undefined;
  observed.fidelity = [];
  pinVerdict = { status: 'stale', reason: 'artifact bundle changed' };
  verification.resolveArtifactSchemaForVerification = (input) => {
    observed.staleSchemaInput = input;
    return { artifactSchema: 3, findings: [] };
  };
  const staleResult = await review();
  assert.deepEqual(observed.staleSchemaInput, { config, linked });
  assert.equal(observed.declarationInput, undefined);
  assert.deepEqual(observed.fidelity, [
    { definition: 'synthetic definition\n', gears: 'synthetic gears\n' },
  ]);
  assert.deepEqual(staleResult, { findings: [], passed: true });
  assert.ok(
    logs.includes(
      'ignoring stale pin provenance for synthetic: artifact bundle changed',
    ),
  );

  pinVerdict = {
    status: 'malformed',
    reason: 'pin index contains malformed phase "unrelated"',
  };
  verification.resolveArtifactSchemaForVerification = (input) => {
    observed.malformedSchemaInput = input;
    return { artifactSchema: 3, findings: [] };
  };
  const malformedResult = await review();
  assert.deepEqual(observed.malformedSchemaInput, { config, linked });
  assert.deepEqual(malformedResult, { findings: [], passed: true });
  assert.ok(
    logs.includes(
      'ignoring malformed pin provenance for synthetic: pin index contains malformed phase "unrelated"',
    ),
  );
} finally {
  await rm(artifactReviewRoot, { recursive: true, force: true });
}

const bundles = ['text2gears', 'gears2fsm', 'link'];
const exactScripts = new Map([
  ['format:check', 'prettier --check .'],
  ['lint', 'eslint .'],
  [
    'build',
    'rm -rf dist && node node_modules/@typescript/native/bin/tsc --project tsconfig.json && cp src/normalize.md src/slc.config.template.yaml dist/',
  ],
  ['test', 'vitest run'],
  ['verify:ci', 'node scripts/verify-ci-workflow.mjs'],
  ['verify:definitions', 'node scripts/verify-playbook-definitions.mjs'],
  ['verify:release', 'node scripts/verify-release-workflow.mjs'],
  [
    'verify:artifacts',
    bundles
      .map(
        (bundle) =>
          `node scripts/verify-artifacts.mjs pipelines/playbook/${bundle}.slc ${bundle}`,
      )
      .join(' && '),
  ],
  [
    'verify:pins',
    'node scripts/generate-pins.mjs && git diff --exit-code -- pipelines/playbook/slc.pins.json',
  ],
  [
    'verify:demo',
    'node demo/reference/check.mjs en && node demo/reference/check.mjs zh',
  ],
  ['test:package', 'node scripts/test-package.mjs'],
]);
for (const [name, command] of exactScripts) {
  assert.equal(manifest.scripts[name], command, `${name} is not the full gate`);
}

const generatedTestSuffixes = [
  'gears-fsm.test.ts',
  'fsm.introspect.test.ts',
  'prompt-contract.test.ts',
  'fsm.coverage.test.ts',
];
const generatedTests = bundles.flatMap((bundle) =>
  generatedTestSuffixes.map(
    (suffix) => `pipelines/playbook/${bundle}.slc/${bundle}.${suffix}`,
  ),
);
const handwrittenFixtureTests = [
  'test/equivalence.acceptance.test.ts',
  'test/verify.test.ts',
  'test/verify-coverage.test.ts',
  'test/captain-controller-cases.test.ts',
  'test/schema-3-consumer.test.ts',
  'test/config.test.ts',
  'test/compiled-executor.test.ts',
];
const requiredTestFiles = [...generatedTests, ...handwrittenFixtureTests];

const parseTypeScript = (source, filename) =>
  ts.createSourceFile(
    filename,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
const staticPropertyName = (property, label) => {
  assert.ok(
    ts.isPropertyAssignment(property),
    `${label} must use static property assignments`,
  );
  const name = property.name;
  assert.ok(
    ts.isIdentifier(name) ||
      ts.isStringLiteral(name) ||
      ts.isNoSubstitutionTemplateLiteral(name),
    `${label} has an unauditable property name`,
  );
  return name.text;
};
const staticProperties = (object, label) => {
  const entries = object.properties.map((property) => [
    staticPropertyName(property, label),
    property.initializer,
  ]);
  assert.equal(
    new Set(entries.map(([name]) => name)).size,
    entries.length,
    `${label} has a duplicate property`,
  );
  return new Map(entries);
};

const vitestSyntax = parseTypeScript(vitestSource, 'vitest.config.ts');
const defaultExports = vitestSyntax.statements.filter(ts.isExportAssignment);
assert.equal(
  defaultExports.length,
  1,
  'Vitest config needs one default export',
);
const configCall = defaultExports[0].expression;
assert.ok(
  ts.isCallExpression(configCall) &&
    ts.isIdentifier(configCall.expression) &&
    configCall.expression.text === 'defineConfig',
  'Vitest config must call defineConfig directly',
);
assert.equal(configCall.arguments.length, 1);
const configObject = configCall.arguments[0];
assert.ok(
  ts.isObjectLiteralExpression(configObject),
  'Vitest config must use an auditable object literal',
);
const configProperties = staticProperties(configObject, 'Vitest config');
assert.equal(
  configProperties.get('root'),
  undefined,
  'Vitest root must remain the repository root',
);
const testObject = configProperties.get('test');
assert.ok(
  testObject && ts.isObjectLiteralExpression(testObject),
  'Vitest test config must use an auditable object literal',
);
const testProperties = staticProperties(testObject, 'Vitest test config');
for (const property of [
  'root',
  'dir',
  'include',
  'namePattern',
  'testNamePattern',
  'projects',
  'shard',
  'tagsFilter',
]) {
  assert.equal(
    testProperties.get(property),
    undefined,
    `Vitest test.${property} must not narrow test discovery`,
  );
}
const excludeArray = testProperties.get('exclude');
assert.ok(
  !excludeArray || ts.isArrayLiteralExpression(excludeArray),
  'Vitest exclusions must be an auditable array literal',
);
const exclusions = (excludeArray?.elements ?? []).map((element) => {
  assert.ok(
    ts.isStringLiteral(element) || ts.isNoSubstitutionTemplateLiteral(element),
    'Vitest exclusions must be static string globs',
  );
  assert.doesNotMatch(
    element.text,
    /^!/,
    'Vitest exclusions must not use unauditable negation',
  );
  return element.text;
});
for (const requiredTestFile of requiredTestFiles) {
  const candidates = [
    requiredTestFile,
    `./${requiredTestFile}`,
    fileURLToPath(new URL(requiredTestFile, repoRoot)),
  ];
  const excludingGlob = exclusions.find((glob) =>
    candidates.some((candidate) => matchesGlob(candidate, glob)),
  );
  assert.equal(
    excludingGlob,
    undefined,
    `${requiredTestFile} is excluded from the full suite by ${String(excludingGlob)}`,
  );
}

const allowOnly = testProperties.get('allowOnly');
assert.ok(
  !allowOnly || allowOnly.kind === ts.SyntaxKind.FalseKeyword,
  'Vitest test.allowOnly must not permit focused tests in CI',
);

const generatedSources = await Promise.all(generatedTests.map(readProjectFile));
const disabledTest =
  /\b(?:describe|suite|it|test)\s*\.\s*(?:skip|skipIf|runIf|todo|only)\b|\b(?:skip|todo)\s*:\s*true/;
const requireActiveTests = (source, label) => {
  assert.doesNotMatch(source, disabledTest, `${label} disables required tests`);
};
const testCalls = (syntax) => {
  const matches = [];
  const collect = (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      ['it', 'test'].includes(node.expression.text)
    ) {
      matches.push(node);
    }
    ts.forEachChild(node, collect);
  };
  collect(syntax);
  return matches;
};
const conditionalRegistration = (node) =>
  ts.isIfStatement(node) ||
  ts.isConditionalExpression(node) ||
  ts.isForStatement(node) ||
  ts.isForInStatement(node) ||
  ts.isForOfStatement(node) ||
  ts.isWhileStatement(node) ||
  ts.isDoStatement(node) ||
  ts.isSwitchStatement(node) ||
  (ts.isBinaryExpression(node) &&
    [
      ts.SyntaxKind.AmpersandAmpersandToken,
      ts.SyntaxKind.BarBarToken,
      ts.SyntaxKind.QuestionQuestionToken,
    ].includes(node.operatorToken.kind));
const requireActiveTestCall = (testCall, label) => {
  assert.ok(
    [2, 3].includes(testCall.arguments.length),
    `${label} test must use an auditable callback`,
  );
  const title = testCall.arguments[0];
  assert.ok(
    ts.isStringLiteralLike(title),
    `${label} test needs a static title`,
  );
  const callback = testCall.arguments[1];
  assert.ok(
    ts.isArrowFunction(callback) || ts.isFunctionExpression(callback),
    `${label} test has no auditable implementation: ${title.text}`,
  );
  assert.equal(
    callback.parameters.length,
    0,
    `${label} test must not accept a runtime skip context: ${title.text}`,
  );

  let hasExpectation = false;
  const findExpectation = (node) => {
    if (
      node !== callback &&
      (ts.isFunctionLike(node) ||
        ts.isIfStatement(node) ||
        ts.isConditionalExpression(node) ||
        ts.isSwitchStatement(node) ||
        (ts.isBinaryExpression(node) &&
          [
            ts.SyntaxKind.AmpersandAmpersandToken,
            ts.SyntaxKind.BarBarToken,
            ts.SyntaxKind.QuestionQuestionToken,
          ].includes(node.operatorToken.kind)))
    ) {
      return;
    }
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'expect'
    ) {
      hasExpectation = true;
    }
    ts.forEachChild(node, findExpectation);
  };
  findExpectation(callback);
  assert.ok(hasExpectation, `${label} test has no expectation: ${title.text}`);

  for (let ancestor = testCall.parent; ancestor; ancestor = ancestor.parent) {
    assert.ok(
      !conditionalRegistration(ancestor),
      `${label} test is conditionally registered: ${title.text}`,
    );
    if (ts.isArrowFunction(ancestor) || ts.isFunctionExpression(ancestor)) {
      const suiteCall = ancestor.parent;
      assert.ok(
        ts.isCallExpression(suiteCall) &&
          ts.isIdentifier(suiteCall.expression) &&
          ['describe', 'suite'].includes(suiteCall.expression.text) &&
          suiteCall.arguments.length === 2 &&
          suiteCall.arguments[1] === ancestor &&
          ts.isStringLiteralLike(suiteCall.arguments[0]),
        `${label} test must belong to an active static suite: ${title.text}`,
      );
    }
  }
};
for (let index = 0; index < generatedSources.length; index += 1) {
  const label = generatedTests[index];
  const source = generatedSources[index];
  requireActiveTests(source, label);
  const calls = testCalls(parseTypeScript(source, label));
  assert.ok(calls.length > 0, `${label} has no executable assertion`);
  for (const call of calls) requireActiveTestCall(call, label);
}

const requireTestCase = (source, label, title) => {
  const syntax = parseTypeScript(source, label);
  const matches = testCalls(syntax).filter(
    (testCall) =>
      ts.isStringLiteralLike(testCall.arguments[0]) &&
      testCall.arguments[0].text === title,
  );
  assert.equal(matches.length, 1, `${label} must retain active test: ${title}`);
  requireActiveTestCall(matches[0], label);
};
for (const title of [
  'accepts each matching exact runtime contract profile',
  'distinguishes unmarked legacy and session-v1 init boundaries',
  'supplies the exact six-port composed-v2 probe boundary',
  'recognizes shared and bespoke composed-v3 registries',
  'initializes but does not drive a role-bearing composed-v3 registry',
  'compares matching nonempty validated schema-3 option slices',
]) {
  requireTestCase(equivalenceSource, 'runtime-profile fixture', title);
}
for (const title of [
  'maps nested parallel captain work and a playbook actor',
  'adds recursive topology and playbook bindings only for a structured machine',
  'captures prompt contracts from nested parallel leaves',
  'validates schema-3 Roles and concurrent role sets',
  'accepts a controller decision state without needsBossReply',
  'resolves schema-3 prompt identity through the canonical role',
]) {
  requireTestCase(verificationSource, 'structured-verification fixture', title);
}
for (const title of [
  'leaves a context-dependent join unresolved',
  'rejects a repeated canonical role in a parallel group',
  'accepts a declared result via fallback and detects its absence',
]) {
  requireTestCase(coverageSource, 'local coverage fixture', title);
}
requireTestCase(
  controllerCoverageSource,
  'controller coverage fixture',
  'keeps a defensive controller fallback open to malformed completions',
);
for (const title of [
  'exposes schema-3 roles, concurrency, immutable compat, and empty options (release-22)',
  'initializes and disposes one causal root against exact live capabilities without governed effects (release-22)',
  'plans Playbook 10 configured-registry slash-command invocation without positional or removed run inputs (DR-024, DR-027)',
]) {
  requireTestCase(consumerSource, 'schema-3 consumer fixture', title);
}
requireTestCase(
  configSource,
  'provenance-selection fixture',
  'binds compiled execution to the pin-recorded runtime contract',
);
requireTestCase(
  compiledExecutorSource,
  'composed-v3 phase-host fixture',
  'constructs and drives the exact roleless composed-v3 phase-host boundary',
);

// One locked Playbook set (continuous-integration-4): the exact release the
// lock resolves is the exact development release, the published peer declares
// its caret range, and every recorded provenance names it — so a routine adoption
// changes the manifest, lock, definitions, and pins, never this audit (DR-028).
const lockedPlaybook = lock.packages?.['node_modules/@sublang/playbook'];
const lockedPlaybookVersion = lockedPlaybook?.version;
const coordinatedCandidate =
  /^\d+\.\d+\.\d+-rc\.(?:0|[1-9]\d*)$/.test(manifest.version) &&
  /^\d+\.\d+\.\d+-rc\.(?:0|[1-9]\d*)$/.test(lockedPlaybookVersion ?? '');
assert.match(
  String(lockedPlaybookVersion),
  coordinatedCandidate
    ? /^\d+\.\d+\.\d+-rc\.(?:0|[1-9]\d*)$/
    : /^\d+\.\d+\.\d+$/,
  'Playbook lock must resolve one exact release or coordinated candidate',
);
assert.equal(
  manifest.devDependencies?.['@sublang/playbook'],
  lockedPlaybookVersion,
);
assert.equal(
  manifest.peerDependencies?.['@sublang/playbook'],
  coordinatedCandidate ? lockedPlaybookVersion : `^${lockedPlaybookVersion}`,
);
assert.equal(manifest.dependencies?.['@sublang/playbook'], undefined);
assert.equal(manifest.optionalDependencies?.['@sublang/playbook'], undefined);
assert.notEqual(
  manifest.peerDependenciesMeta?.['@sublang/playbook']?.optional,
  true,
);
assert.equal(
  lockedPlaybook.link,
  undefined,
  'Playbook must be a registry package, not a linked sibling',
);
const playbookArchive = new URL(lockedPlaybook.resolved);
assert.equal(playbookArchive.protocol, 'https:');
assert.ok(
  playbookArchive.pathname.endsWith(`/playbook-${lockedPlaybookVersion}.tgz`),
  `Playbook lock does not resolve the ${lockedPlaybookVersion} registry archive`,
);
assert.match(
  lockedPlaybook.integrity,
  /^sha512-[A-Za-z0-9+/]+={0,2}$/,
  'Playbook registry archive has no SHA-512 integrity',
);
const lockedProvenance = `@sublang/playbook@${lockedPlaybookVersion}`;
assert.deepEqual(Object.keys(pins.pins).sort(), bundles.slice().sort());
for (const bundle of bundles) {
  const pin = pins.pins[bundle];
  assert.equal(pin.linkTarget?.provenance, lockedProvenance);
  assert.ok(
    pin.runtimeDependencies?.some(
      (dependency) => dependency.provenance === lockedProvenance,
    ),
    `${bundle} pin is missing ${lockedProvenance} runtime provenance`,
  );
}

console.log(
  'CI repository contract preserves every required merge and full check',
);
