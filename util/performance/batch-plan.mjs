/** Select a standalone native suite. No clocks, cross-engine pairing or verdicts. */
import assert from "node:assert/strict";
import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { canonicalJson, jsonEquals } from "../../scripts/canonical-json.mjs";
import { PACKAGE_NAME } from "../../scripts/package-identity.mjs";
import {
  BENCHMARK_DEFINITIONS,
  findMissingJavaBaselineIds,
  prepareSharedFixtureDirectory,
  sharedFixtureInputs,
} from "../benchmark-owlapi-java-parity.mjs";
import {
  benchmarkColdSamples,
  benchmarkComparisonCases,
  benchmarkFixtureDigest,
  checkBenchmarkRun,
  checkRefreshRoster,
  runBenchmarkApiSemanticsComparison,
} from "../owlapi-reference/comparison-benchmarks.mjs";
import {
  replayComparisonMemory,
  resolveComparisonMemory,
  selectComparisonEnvelope,
} from "../owlapi-reference/comparison-envelopes.mjs";
import {
  comparisonIdentity,
  sha256,
} from "../owlapi-reference/comparison-evidence.mjs";
import {
  benchmarkPolicy,
  checkHarness,
  count,
  javaIdentity,
  measurementMethod,
  releasedJavaIdentity,
} from "./plan.mjs";
import { admitBenchmarkReference } from "../owlapi-reference/comparison-oracle.mjs";
import { requireBenchmarkWitness } from "./block-observation.mjs";
import {
  checkBatchCounts,
  checkBatchMemorySize,
  checkBatchTimeSize,
  planDigest,
  verifyBatchPlan,
  verifyBatchSubject,
} from "./records.mjs";
import { verifiedRuntimeFiles } from "./runtime-index.mjs";
import { installSubject } from "./subject.mjs";

export const batchTimeoutMs = 120_000;

const counts = {
  "syntax-count": "syntaxCount",
  "import-closure-count": "importClosureCount",
  warmups: "warmupCount",
  repetitions: "runCount",
};

export function batchParameters(values) {
  const parameters = {};
  for (const [option, key] of Object.entries(counts)) {
    const raw = values[option];
    assert.ok(
      raw === undefined || typeof raw === "string",
      "Expected a single --" + option,
    );
    if (raw !== undefined)
      parameters[key] =
        option === "warmups" && raw === "0" ? 0 : count(option, raw);
  }
  return parameters;
}

// Keep the chosen locator in the private handoff. Never offer the worker
// a Maven fallback when the caller supplied an ordered classpath.
export function batchJavaValues({
  javaHome,
  javaSelection,
  classpathFile,
  mavenDirectory,
}) {
  const values = {
    source: "java-release",
    "java-home": javaHome,
    ...(javaSelection !== undefined && { "java-selection": javaSelection }),
    ...(classpathFile === undefined
      ? { "maven-directory": mavenDirectory }
      : { "classpath-file": resolve(classpathFile) }),
  };
  checkJavaValues(values);
  return values;
}

function checkJavaValues(values) {
  const file = values["classpath-file"];
  const maven = values["maven-directory"];
  assert.ok(
    isAbsolute(values["java-home"] ?? "") &&
      (file === undefined
        ? isAbsolute(maven ?? "")
        : maven === undefined && isAbsolute(file)),
    "Expected absolute --java-home and --maven-directory or --classpath-file",
  );
  if (values["java-selection"] !== undefined)
    assert.equal(typeof values["java-selection"], "string");
}

function select(values, comparison = false) {
  const {
    source = values.archive ? "archive" : undefined,
    fixture,
    profile,
  } = values;
  const java = source === "java-release";
  if (comparison && !java) assert.equal(source, "comparison");
  const allowed = new Set([
    "test",
    "source",
    "fixture",
    ...Object.keys(counts),
    ...(java
      ? ["java-home", "java-selection", "classpath-file", "maven-directory"]
      : comparison
        ? ["profile"]
        : ["profile", "package", source === "npm" ? "version" : "archive"]),
  ]);
  assert.ok(
    values.test === "api.batch" &&
      Array.isArray(fixture) &&
      Object.keys(values).every((key) => allowed.has(key)),
    "Expected api.batch options and --fixture",
  );
  if (java) {
    checkJavaValues(values);
  } else {
    assert.ok(
      comparison ||
        (source === "npm" && values.version) ||
        (source === "archive" && values.archive),
      "Expected --source npm --version VERSION or --archive FILE",
    );
    assert.ok(
      Array.isArray(profile) &&
        profile.length === 1 &&
        typeof profile[0] === "string" &&
        profile[0],
      "Expected one explicit --profile",
    );
  }
  const parameters = batchParameters(values);
  // The comparison selector validates duplicate and unknown IDs and supplies
  // protocol defaults. Its profile expansion is irrelevant to native Java.
  const entries = benchmarkComparisonCases(
    { input: fixture, profile: profile?.[0] },
    parameters,
  );
  const workloadIds = BENCHMARK_DEFINITIONS.map(({ id }) => id).filter((id) =>
    fixture.includes(id),
  );
  const definition = {
    engine: java ? "java" : "javascript",
    workloadIds,
    ...batchSelectionParameters(entries),
    timeoutMs: batchTimeoutMs,
    ...(java
      ? {}
      : {
          behaviorProfileId: profile[0],
          node: process.version,
          gc: typeof globalThis.gc === "function",
        }),
  };
  checkBatchCounts(definition);
  return definition;
}

const grouped = { suite: "api-benchmarks" };
const batchMemoryKeys = Object.freeze([
  "envelopeName",
  "memoryBudgetMiB",
  "javaHeapMiB",
  "nodeHeapMiB",
]);

// Store only original memory options in the private request. Never construct
// the request by reading the resolved fields from the supplied header.
async function envelope(values, definition, memory, memoryOptions) {
  const tools =
    definition.engine === "java"
      ? {
          javaHome: values["java-home"],
          ...(values["java-selection"] !== undefined && {
            javaSelection: values["java-selection"],
          }),
          ...(values["classpath-file"] !== undefined
            ? { classpathFile: values["classpath-file"] }
            : { mavenDirectory: values["maven-directory"] }),
        }
      : {};
  if (memory === undefined) {
    assert.equal(memoryOptions, undefined);
    return selectComparisonEnvelope(
      { ...tools, envelopeName: "standard" },
      definition.workloadIds,
    );
  }
  assert.ok(
    memoryOptions &&
      typeof memoryOptions === "object" &&
      !Array.isArray(memoryOptions),
  );
  for (const [key, value] of Object.entries(memoryOptions)) {
    assert.ok(batchMemoryKeys.includes(key));
    assert.notEqual(value, undefined);
  }
  const { limits, envelopeName } = await replayComparisonMemory(
    JSON.parse(canonicalJson(memory)),
    grouped,
    memoryOptions,
    definition.workloadIds,
  );
  return {
    ...tools,
    ...(envelopeName && { envelopeName }),
    memoryBudgetMiB: limits.windowsJobMiB,
    nodeHeapMiB: limits.nodeHeapMiB,
    ...(limits.javaHeapMiB !== null && { javaHeapMiB: limits.javaHeapMiB }),
  };
}

async function batchEnvironment({
  plan,
  requests: [{ values, memoryOptions }],
}) {
  const definition = select(values, !!plan.comparisonSubjectSha256);
  if (plan.comparisonSubjectSha256) assert.ok(plan.comparisonMemory);
  return envelope(values, definition, plan.comparisonMemory, memoryOptions);
}

export async function batchJavaEnvironment(request) {
  assert.equal(request.plan.engine, "java");
  return batchEnvironment(request);
}

// A stage uses the Java source's controller and the same intent as each
// timing request. Bind every cold header to its original timed plan.
export async function batchJobSettings(request) {
  const { plan, batchStage, sources, participants } = request;
  const first = batchStage ? sources[0] : request;
  assert.equal(plan.protocol, "api-batch/1");
  if (batchStage) {
    assert.deepEqual(plan, first.plan);
    assert.equal(plan.engine, "java");
    assert.equal(
      participants.length,
      batchStage === "memory" ? sources.length : 0,
    );
    for (const [i, source] of sources.entries()) {
      assert.deepEqual(source.plan.comparisonMemory, plan.comparisonMemory);
      if (batchStage === "memory")
        assert.ok(
          jsonEquals(participants[i].header.plan, {
            ...source.plan,
            protocol: "api-memory/1",
          }),
        );
    }
  }
  const settings = await batchEnvironment(first);
  if (!plan.comparisonMemory) {
    delete settings.javaHome;
    delete settings.javaSelection;
    delete settings.classpathFile;
    delete settings.mavenDirectory;
    return settings;
  }
  const { memoryBudgetMiB, nodeHeapMiB, javaHeapMiB, envelopeName } = settings;
  return { memoryBudgetMiB, nodeHeapMiB, javaHeapMiB, envelopeName };
}

export function batchFixtures({ plan, requests: [{ scratch, values }] }) {
  return sharedFixtureInputs(
    scratch,
    select(values, !!plan?.comparisonSubjectSha256),
  );
}

async function rows(
  method,
  identity,
  definition,
  fixtures,
  comparisonSubjectSha256,
  comparisonMemory,
) {
  const fixtureSha256 = await benchmarkFixtureDigest(fixtures);
  const plan = {
    t: "plan",
    schema: 3,
    ...batchLimits(comparisonMemory),
    mode: "standalone",
    engine: definition.engine,
    protocol: "api-batch/1",
    packages: [identity],
    ...(comparisonSubjectSha256 && { comparisonSubjectSha256 }),
    code: method.code,
    harness: method.harness,
    rounds: 1,
    shares: 1,
    ...(await benchmarkPolicy()),
  };
  return {
    plan,
    cases: [
      {
        t: "case",
        n: 1,
        share: 1,
        definition: { ...definition, fixtureSha256 },
      },
    ],
  };
}

// Bind private parent-only resolution evidence to the handoff without
// exposing local paths, inode identifiers or the dependency tree in cases.
function installedBinding({ identity, controlDigest, runtimeEdges }) {
  return comparisonIdentity({ identity, controlDigest, runtimeEdges });
}

export function planBatchTrial(values, scratch, invocation, intent) {
  if (intent) assert.equal(values.source, "java-release");
  return planTrial(values, scratch, invocation, undefined, undefined, intent);
}

export function originalMemoryOptions(options) {
  const raw = {};
  for (const key of batchMemoryKeys)
    if (options[key] !== undefined) raw[key] = options[key];
  return raw;
}

function batchLimits(comparisonMemory) {
  return comparisonMemory
    ? {
        envelope: comparisonMemory.envelopeName ?? "comparisonJob",
        comparisonMemory,
      }
    : { envelope: "standard", jvmProof: 1 };
}

export function batchRoster(entries, live) {
  const profiles = [
    ...new Set(entries.map(({ definition }) => definition.behaviorProfileId)),
  ];
  return {
    profiles,
    fixture: [...new Set(entries.map(({ definition }) => definition.input))],
    roles: live ? ["java", ...profiles] : profiles,
  };
}

export function batchMode(options, comparison) {
  return (
    options.benchmarkMode ??
    (comparison && (options.campaignDirectory || options.campaignAttempt)
      ? "live"
      : "frozen")
  );
}

export function validateProtocol(raw, mode) {
  for (const key of Object.keys(raw.performanceProtocol ?? {}))
    assert.ok(["warmups", "repetitions", "coldSamples"].includes(key));
  for (const [key, count] of [
    ["warmups", "warmupCount"],
    ["repetitions", "runCount"],
  ])
    if (raw.performanceProtocol?.[key] !== undefined)
      assert.equal(
        raw.performanceProtocol[key],
        raw.benchmarkParameters?.[count],
      );
  for (const key of Object.keys(raw.benchmarkParameters ?? {}))
    assert.ok(
      ["warmupCount", "runCount", "syntaxCount", "importClosureCount"].includes(
        key,
      ),
    );
  assert.ok(
    ["live", "frozen", "refresh", "missing"].includes(mode),
    "Unsupported benchmark basis",
  );
  if (mode === "live") assert.equal(raw.javaBaselinePath, undefined);
  else assert.equal(raw.performanceProtocol?.coldSamples, undefined);
}

// Read the effective counts after benchmarkComparisonCases applies defaults.
export function batchSelectionParameters(entries) {
  const { syntaxCount, importClosureCount, warmupCount, runCount } =
    entries[0].definition;
  return { syntaxCount, importClosureCount, warmupCount, runCount };
}

export function checkBatchParameters(entries, mode) {
  const parameters = batchSelectionParameters(entries);
  checkBatchCounts({
    ...parameters,
    engine: mode === "frozen" ? "javascript" : "java",
  });
  return parameters;
}

// Accept only the unexpanded comparison request, before campaignEnvironment.
// The original comparison owners derive every identity and the consumer lock.
export function assertGroupedRequest(request) {
  checkBenchmarkRun(request);
  for (const [key, value] of Object.entries(request))
    if (value !== undefined)
      assert.ok(
        [
          "action",
          "suite",
          "scenario",
          "input",
          "profile",
          "measurements",
        ].includes(key),
        "Unsupported benchmark selection " + key,
      );
  assert.equal(request.suite ?? request.scenario, "api-benchmarks");
  assert.ok(!request.scenario || request.scenario === "api-benchmarks");
}

function groupedOptions(request, environment) {
  assertGroupedRequest(request);
  const supplied = Object.fromEntries(
    Object.entries(environment).filter(([, value]) => value !== undefined),
  );
  // The comparison parser always supplies this map, even without --seed.
  if (supplied.localSeeds !== undefined) {
    assert.ok(supplied.localSeeds instanceof Map && !supplied.localSeeds.size);
    delete supplied.localSeeds;
  }
  for (const key of Object.keys(supplied))
    assert.ok(
      [
        "outputDirectory",
        "candidateDirectory",
        "consumerLock",
        "offline",
        "campaignDirectory",
        "campaignAttempt",
        "campaignRevision",
        "campaignPacked",
        "campaignLock",
        "benchmarkMode",
        "javaBaselinePath",
        "javaBuildCacheDirectory",
        "javaHome",
        "javaSelection",
        "classpathFile",
        "cacheDirectory",
        "mavenDirectory",
        "benchmarkParameters",
        "performanceProtocol",
        ...batchMemoryKeys,
      ].includes(key),
      "Unsupported benchmark option " + key,
    );
  const raw = structuredClone(supplied);
  const campaign = !!(raw.campaignDirectory || raw.campaignAttempt);
  const packed = !!(raw.candidateDirectory || raw.campaignPacked);
  if (raw.candidateDirectory !== undefined)
    assert.ok(
      isAbsolute(raw.candidateDirectory),
      "Expected absolute candidate",
    );
  if (raw.consumerLock !== undefined)
    assert.ok(
      raw.candidateDirectory && !campaign && raw.consumerLock?.packages,
    );
  if (raw.campaignLock !== undefined)
    assert.ok(campaign && packed && raw.campaignLock);
  return { raw, campaign };
}

// Check the same selection before the CLI lock and again at sealed acquisition,
// before campaign expansion or subject installation. A Java workload is shared
// by the profiles, but the JS profiles write separate records.
export async function checkBatchSelection(request, options, comparison) {
  const mode = batchMode(options, comparison);
  validateProtocol(options, mode);
  checkRefreshRoster(request, mode);
  const entries = benchmarkComparisonCases(
    request,
    options.benchmarkParameters,
  );
  const parameters = checkBatchParameters(entries, mode);
  const { fixture, profiles, roles } = batchRoster(entries, mode === "live");
  const intent = comparison
    ? await comparisonIntent(options, fixture)
    : undefined;
  const policy = await benchmarkPolicy();
  for (const role of mode === "refresh" ? ["java", ...roles] : roles)
    checkTimedSelection(
      {
        ...parameters,
        workloadIds: fixture,
        engine: role === "java" ? "java" : "javascript",
        ...(role !== "java" && { behaviorProfileId: role }),
      },
      intent,
      policy,
    );
  if (mode === "live") {
    const coldSamples = benchmarkColdSamples(options, mode);
    for (const role of roles)
      checkBatchMemorySize(
        {
          engine: role === "java" ? "java" : "javascript",
          protocol: "api-memory/1",
          ...batchLimits(intent?.memory),
          ...policy,
        },
        { workloadIds: fixture },
        { profiles, protocol: { coldSamples } },
      );
  }
  return {
    intent,
    entries,
    parameters,
    fixture,
    ...(comparison && groupedOptions(request, options)),
  };
}

export async function comparisonIntent(options, inputs) {
  // Validate the whole original request before retaining only replayable limits.
  const memory = await resolveComparisonMemory(
    grouped,
    options,
    [inputs].flat(),
  );
  return { options: originalMemoryOptions(options), memory };
}

function checkTimedSelection(definition, intent, policy) {
  checkBatchTimeSize(
    {
      engine: definition.engine,
      protocol: "api-batch/1",
      ...batchLimits(intent?.memory),
      ...policy,
    },
    definition,
  );
}

/** Only absent baseline groups produce a new Java record. */
export async function checkMissingBatchSize(
  javaSuite,
  fixture,
  parameters,
  intent,
) {
  const workloadIds = findMissingJavaBaselineIds(javaSuite, fixture);
  if (workloadIds.length)
    checkTimedSelection(
      { engine: "java", workloadIds, ...parameters },
      intent,
      await benchmarkPolicy(),
    );
}

/** Plan before CLI recovery and recheck at independent trial acquisition. */
export async function preflightBatchTrial(values, comparison = false, intent) {
  const definition = select(values, comparison);
  checkTimedSelection(definition, intent, await benchmarkPolicy());
  return definition;
}

// The command obtains the original comparison observation. A portable
// coordinate or a retained consumer alone cannot authorize a private slot.
export function comparisonTrialPlanner(options, selected, capture, intent) {
  const { identity } = selected;
  const digest = comparisonIdentity(identity);
  async function install(directory) {
    const { candidate, reportCampaign } = identity;
    if (candidate.mode === "SOURCE") {
      const { admitSignedSource, signedSourceCoordinate } =
        await import("./subject.mjs");
      const { checkSource } = await import("./block-subjects.mjs");
      const subject = await admitSignedSource(
        signedSourceCoordinate(candidate.head),
        directory,
      );
      checkSource(
        candidate,
        subject.identity,
        subject.evidence,
        !!reportCampaign,
      );
      return subject;
    }
    assert.equal(candidate.mode, "INSTALLED_CANDIDATE");
    const { admitBatchPacked } = await import("./block-packed.mjs");
    return admitBatchPacked(options, selected, directory, capture);
  }
  return async (values, scratch, method) => {
    const original =
      intent ?? (await comparisonIntent(options, values.fixture));
    const trial = await planTrial(
      values,
      scratch,
      method,
      digest,
      install,
      original,
    );
    verifyBatchSubject(trial.plan, identity);
    return trial;
  };
}

async function planTrial(
  values,
  scratch,
  invocation,
  digestPin,
  install,
  intent,
) {
  const definition = await preflightBatchTrial(values, !!digestPin, intent);
  const settings = await envelope(
    values,
    definition,
    intent?.memory,
    intent?.options,
  );
  const method = invocation ?? (await measurementMethod());
  if (invocation) await checkHarness(method);
  scratch = await realpath(scratch);
  const java = definition.engine === "java";
  const subject = java
    ? { identity: await javaIdentity(settings, scratch) }
    : install
      ? await install(scratch)
      : await installSubject(
          {
            source: values.source ?? "archive",
            name: values.package,
            archive: values.archive,
            version: values.version,
          },
          scratch,
        );
  const fixtures = prepareSharedFixtureDirectory(definition, scratch);
  const requests = [
    {
      scratch,
      values: structuredClone(values),
      ...(intent && { memoryOptions: structuredClone(intent.options) }),
      ...(java ? {} : { binding: installedBinding(subject) }),
    },
  ];
  const trial = {
    ...(await rows(
      method,
      subject.identity,
      definition,
      fixtures,
      digestPin,
      intent?.memory,
    )),
    requests,
  };
  await checkHarness(method);
  const digest = planDigest(trial.plan, trial.cases);
  const handoff = comparisonIdentity(requests);
  return {
    ...trial,
    subject: {
      ...subject,
      async verify(request = { ...trial, ...subject }) {
        const { plan, cases, requests } = request;
        assert.equal(planDigest(plan, cases), digest, "Batch plan changed");
        assert.equal(
          comparisonIdentity(requests),
          handoff,
          "Batch handoff changed",
        );
        if (!java)
          assert.equal(
            await subject.verify(),
            subject.identity.installed,
            "Batch installation changed",
          );
        return verifyBatchTrial(request);
      },
    },
  };
}

/** Re-admit without installing, executing a workload or replacing any input. */
export async function verifyBatchTrial(request) {
  const { requests, plan, cases } = request;
  planDigest(plan, cases);
  assert.equal(requests.length, 1, "Expected one batch request");
  const [{ values, scratch }] = requests;
  assert.equal(request.scratch ?? scratch, scratch, "Batch scratch changed");
  const definition = select(values, !!plan.comparisonSubjectSha256);
  const settings = await batchEnvironment(request);
  const original = plan.comparisonMemory
    ? { memoryOptions: requests[0].memoryOptions }
    : {};
  let identity;
  if (definition.engine === "java") {
    identity = await javaIdentity(settings, scratch);
    assert.ok(jsonEquals(requests, [{ scratch, values, ...original }]));
  } else {
    [identity] = plan.packages;
    const { consumerDirectory, packageDirectory, controlDigest, runtimeEdges } =
      request;
    assert.ok(
      jsonEquals(requests, [
        {
          scratch,
          values,
          ...original,
          binding: installedBinding({ identity, controlDigest, runtimeEdges }),
        },
      ]),
      "Batch installation binding changed",
    );
    if (!plan.comparisonSubjectSha256)
      assert.equal(identity.source, values.source ?? "archive");
    assert.equal(identity.name, PACKAGE_NAME);
    if (values.package !== undefined)
      assert.equal(values.package, identity.name);
    if (identity.source === "npm")
      assert.equal(identity.version, values.version);
    assert.ok(Array.isArray(identity.dependencies), "Missing dependency pins");
    assert.equal(consumerDirectory, join(scratch, "consumer"));
    assert.equal(
      packageDirectory,
      join(consumerDirectory, "node_modules", "owlapi"),
    );
    if (identity.source !== "signed-source")
      assert.equal(
        sha256(await readFile(join(scratch, "package.tgz"))),
        identity.archive,
        "Batch archive changed",
      );
    const files = await verifiedRuntimeFiles(consumerDirectory, controlDigest);
    assert.equal(
      comparisonIdentity(files),
      identity.installed,
      "Batch installation changed",
    );
  }
  const expected = await rows(
    await measurementMethod(),
    identity,
    definition,
    batchFixtures(request),
    plan.comparisonSubjectSha256,
    plan.comparisonMemory,
  );
  assert.ok(jsonEquals(plan, expected.plan), "Batch plan changed");
  assert.ok(jsonEquals(cases, expected.cases), "Batch inputs changed");
  return identity.installed ?? identity.orderedIdentity;
}

// Rebuild all runtime-only inputs on each side of the Job boundary. A
// serialized package directory or classpath never constitutes admission.
export async function admitBatchSources({
  sources,
  witnessDirectory,
  javaBuildCacheDirectory,
  comparisonSubject,
}) {
  assert.ok(
    sources.length &&
      new Set(sources.map(({ scratch }) => scratch)).size === sources.length,
    "Expected independent batch roots",
  );
  for (const source of sources) await verifyBatchTrial(source);
  const java = sources[0].plan.engine === "java" ? sources[0] : null;
  const js = sources.slice(java ? 1 : 0);
  assert.ok(
    js.length && js.every(({ plan }) => plan.engine === "javascript"),
    "Expected JavaScript profiles after optional Java",
  );
  const [first] = js;
  const { workloadIds, fixtureSha256 } = first.cases[0].definition;
  const profiles = js.map(({ cases }) => cases[0].definition.behaviorProfileId);
  const selection = {
    input: workloadIds,
    ...(profiles.length === 1 && { profile: profiles[0] }),
  };
  const benchmarkParameters = batchSelectionParameters(first.cases);
  const definitions = benchmarkComparisonCases(
    selection,
    benchmarkParameters,
  ).map(({ caseId, definition }) => ({ caseId, ...definition }));
  assert.deepEqual(profiles, [
    ...new Set(definitions.map(({ behaviorProfileId }) => behaviorProfileId)),
  ]);
  for (const source of sources) {
    const row = source.cases[0].definition;
    assert.deepEqual(row.workloadIds, workloadIds);
    assert.equal(row.fixtureSha256, fixtureSha256);
    for (const [key, count] of Object.entries(benchmarkParameters))
      assert.equal(row[key], count);
    verifyBatchPlan(source.plan, first.plan);
  }
  assert.equal(!!comparisonSubject, !!first.plan.comparisonSubjectSha256);
  if (comparisonSubject)
    for (const { plan } of sources) verifyBatchSubject(plan, comparisonSubject);
  const { packageDirectory, consumerDirectory } = first;
  const selected = {
    installation: first,
    packageDirectory,
    consumerDirectory,
    identity: comparisonSubject ?? first.plan.packages[0],
  };
  const fixtures = batchFixtures(java ?? first);
  const environment = {
    ...(await batchEnvironment(java ?? first)),
    outputDirectory: witnessDirectory,
    benchmarkParameters,
  };
  const reference = java
    ? await admitBenchmarkReference(environment, java.scratch)
    : null;
  if (java)
    assert.deepEqual(
      releasedJavaIdentity(environment, reference.oracle, reference.jdk),
      java.plan.packages[0],
    );
  return {
    selection,
    definitions,
    fixtures,
    fixtureSha256,
    selected,
    environment,
    javaBuildCacheDirectory,
    reference,
  };
}

export async function validateBatchWitness(context, action) {
  const {
    selection,
    environment,
    selected,
    fixtures,
    fixtureSha256,
    reference,
  } = context;
  if (action === "run") assert.ok(selected.installation);
  const report = await runBenchmarkApiSemanticsComparison(
    { ...selection, action },
    {
      ...environment,
      javaBuildCacheDirectory: context.javaBuildCacheDirectory,
      benchmarkSubject: async () => selected,
      benchmarkFixtures: fixtures,
    },
  );
  requireBenchmarkWitness(report, fixtureSha256, reference);
  return report;
}
