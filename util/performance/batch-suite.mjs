/** The performance command owns the lock, recovery and private scratch
 * through drain for both standalone and comparison suites. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_JAVA_BASELINE_OUTPUT } from "../benchmark-owlapi-java-parity.mjs";
import {
  benchmarkBinding,
  benchmarkMemoryTrials,
  memoryProtocol,
  runBenchmarkComparison,
} from "../owlapi-reference/comparison-benchmarks.mjs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import {
  admitBatchSources,
  batchJavaValues,
  batchMemoryKeys,
  batchMode,
  batchRoster,
  checkBatchSelection,
  planBatchTrial,
  validateBatchWitness,
} from "./batch-plan.mjs";
import {
  prepareBaseline,
  withBaselineLock,
  readFrozenBaseline,
} from "./batch-baseline.mjs";
import { reopenBatchJava, retainBatchLaunch } from "./batch-java.mjs";
import { readBatchSuite } from "./batch-reader.mjs";
import { workerClock } from "./pairing.mjs";
import {
  checkBatchMemorySize,
  commitPreparedRun,
  newRunId,
  planDigest,
  readRun,
  verifyBatchMemoryLinks,
  verifyPreparedRun,
} from "./records.mjs";
import {
  dispatchBatchStage,
  measureRun,
  requireMeasurementHost,
} from "./runner.mjs";

export async function runSealedBenchmarkComparison(
  request,
  environment,
  owner,
) {
  if (owner.javascript?.source === "comparison") {
    assert.deepEqual(owner.javascript, { source: "comparison" });
    return runComparisonSuite(request, environment, owner);
  }
  if (environment.campaignBinding !== undefined)
    throw Error("Standalone API observations cannot bind a campaign");
  assert.equal(environment.envelopeName ?? "standard", "standard");
  validateProtocol(environment, environment.benchmarkMode ?? "frozen");
  await checkBatchSelection(request, environment, false);
  return runWithSelection(request, environment, (update) =>
    runBenchmarkComparison(request, environment, (selection) =>
      acquire(selection, owner, undefined, update),
    ),
  );
}

function runWithSelection(request, environment, run) {
  if (!["refresh", "missing"].includes(environment.benchmarkMode)) return run();
  requireMeasurementHost();
  if (environment.benchmarkMode === "refresh" && request.input)
    throw Error("A baseline refresh requires the complete workload roster");
  return withBaselineLock(
    environment.javaBaselinePath ?? DEFAULT_JAVA_BASELINE_OUTPUT,
    environment.javaBaselinePath === undefined,
    run,
  );
}

// Accept only the unexpanded comparison request, before campaignEnvironment.
// The original comparison owners derive every identity and the consumer lock.
export function assertGroupedRequest(request) {
  assert.equal(request.action, "run");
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

async function runComparisonSuite(request, environment, owner) {
  requireMeasurementHost();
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
  const mode = batchMode(raw, true);
  validateProtocol(raw, mode);
  // Freeze intent before campaign expansion, installation or any default.
  const intent = await checkBatchSelection(request, raw, true);
  const view = await runExpandedComparison(
    request,
    raw,
    owner,
    campaign,
    intent,
  );
  return {
    ...view,
    memoryOptions: intent.options,
    comparisonMemory: intent.memory,
  };
}

function validateProtocol(raw, mode) {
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

async function runExpandedComparison(request, raw, owner, campaign, intent) {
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
  const repository = fileURLToPath(new URL("../../", import.meta.url));
  const { campaignEnvironment } =
    await import("../owlapi-reference/comparison-campaign.mjs");
  const { assertSourceQualificationOutputDirectory } =
    await import("../owlapi-reference/comparison-subject.mjs");
  const { benchmarkEnvironment, captureInstalledIdentity } = owner.owners;
  const { comparisonTrialPlanner } = await import("./batch-plan.mjs");
  const options = await campaignEnvironment(
    { ...request, suite: "api-benchmarks" },
    raw,
    repository,
  );
  assert.ok(isAbsolute(options.outputDirectory ?? ""));
  assertSourceQualificationOutputDirectory(repository, options.outputDirectory);
  return runWithSelection(request, options, (update) =>
    runBenchmarkComparison(request, options, async (selection) => {
      await mkdir(selection.output);
      const original = benchmarkEnvironment(options, true);
      const selected = await original.benchmarkSubject(true);
      const comparisonSubject = structuredClone(selected.identity);
      const plan = comparisonTrialPlanner(
        options,
        selected,
        captureInstalledIdentity,
        intent,
      );
      async function verify() {
        const current = await benchmarkEnvironment(
          options,
          true,
        ).benchmarkSubject();
        assert.equal(
          comparisonIdentity(current.identity),
          comparisonIdentity(comparisonSubject),
          "Changed comparison subject",
        );
      }
      return acquire(
        selection,
        owner,
        {
          comparisonSubject,
          plan,
          verify,
          intent,
          javaBuildCacheDirectory: options.javaBuildCacheDirectory,
        },
        update,
      );
    }),
  );
}

// Nothing in this object is a portable plan or a publication attachment.
function privateTrial({ plan, cases, requests, subject }) {
  const { consumerDirectory, packageDirectory, controlDigest, runtimeEdges } =
    subject;
  return {
    plan,
    cases,
    requests,
    scratch: requests[0].scratch,
    ...(plan.engine === "javascript" && {
      consumerDirectory,
      packageDirectory,
      controlDigest,
      runtimeEdges,
    }),
  };
}

function memoryPlan(plan) {
  return { ...plan, protocol: "api-memory/1" };
}

// Each receipt checks only its own subsequence. Check the global clock in
// dispatch order before publishing any role or reducing workers to samples.
function coldRotation(definitions, protocol, workers) {
  const advance = workerClock();
  const ordered = [];
  for (const { engine, input } of benchmarkMemoryTrials(
    definitions,
    protocol,
  )) {
    const worker = workers.get(engine).next().value;
    assert.equal(worker.status, "completed", "Incomplete cold API observation");
    assert.equal(worker.role, engine);
    assert.equal(worker.input, input);
    const issue = advance(worker);
    if (issue) throw Error(issue);
    ordered.push(worker);
  }
  return ordered;
}

/** Reduce only the verified rotation of reopened, sealed receipts. */
export function coldMemorySamples(definitions, protocol, workers) {
  const raw = new Map();
  for (const { input, role, sample } of coldRotation(
    definitions,
    protocol,
    workers,
  )) {
    if (!raw.has(input)) raw.set(input, Object.create(null));
    (raw.get(input)[role] ??= []).push(sample);
  }
  return raw;
}

async function acquire(
  {
    entries,
    mode,
    coldSamples,
    baselinePath,
    output,
    javaHome,
    javaSelection,
    classpathFile,
    mavenDirectory,
    limits,
  },
  { scratch, directory, lockPath, prompt, method, javascript },
  comparison,
  update,
) {
  requireMeasurementHost();
  for (const path of [scratch, directory]) assert.ok(isAbsolute(path));
  if (lockPath !== undefined) assert.ok(isAbsolute(lockPath));
  if (!comparison) assert.ok(["archive", "npm"].includes(javascript.source));
  const allowed = [
    "source",
    "package",
    javascript.source === "npm" ? "version" : "archive",
  ];
  assert.ok(Object.keys(javascript).every((key) => allowed.includes(key)));
  const live = mode === "live";
  const { warmupCount, runCount, syntaxCount, importClosureCount } =
    entries[0].definition;
  const { profiles, fixture, roles } = batchRoster(entries, live);
  const options = {
    test: "api.batch",
    fixture,
    "syntax-count": String(syntaxCount),
    "import-closure-count": String(importClosureCount),
    warmups: String(warmupCount),
    repetitions: String(runCount),
  };
  const tools = { javaHome, javaSelection, classpathFile, mavenDirectory };
  const trials = [];
  for (const [i, role] of roles.entries()) {
    const root = join(scratch, "role-" + i);
    await mkdir(root);
    const source =
      role === "java"
        ? batchJavaValues(tools)
        : { ...javascript, profile: [role] };
    const plan = comparison?.plan ?? planBatchTrial;
    const trial = await plan({ ...source, ...options }, root, method);
    assert.equal(trial.cases[0].definition.behaviorProfileId ?? "java", role);
    trials.push(trial);
  }
  const sources = trials.map(privateTrial);
  const witnessDirectory = join(output, "semantic-witness");
  const admission = {
    sources,
    witnessDirectory,
    ...(comparison && { comparisonSubject: comparison.comparisonSubject }),
  };
  async function recheck() {
    await comparison?.verify();
    for (const [i, trial] of trials.entries())
      await trial.subject.verify(sources[i]);
  }
  await recheck();
  const context = await admitBatchSources(admission);
  const { environment, selected, fixtureSha256, definitions, reference } =
    context;
  assert.deepEqual(
    definitions.map(({ caseId }) => caseId).sort(),
    entries.map(({ caseId }) => caseId).sort(),
    "Changed batch selection",
  );
  for (const [key, requested] of Object.entries(limits))
    if (requested !== undefined)
      assert.equal(environment[key], requested, "Different suite limit " + key);
  const shared = { directory, lockPath, prompt };
  const stage = async (batchStage, participants = []) => {
    const root = join(scratch, batchStage);
    await mkdir(root);
    return dispatchBatchStage({
      ...shared,
      request: {
        ...admission,
        // Only the semantic helper may reuse a compilation across runs.
        ...(batchStage === "witness" &&
          comparison && {
            javaBuildCacheDirectory: comparison.javaBuildCacheDirectory,
          }),
        directory,
        scratch: root,
        plan: sources[0].plan,
        batchStage,
        participants,
      },
    });
  };

  let javaSuite, javaBasis, witness, baseline;
  if (live) {
    const { oracle, jdk } = reference;
    javaBasis = { kind: "fresh-observation", oracle, jdk };
  } else {
    if (update) {
      assert.equal(update.path, baselinePath);
      ({ baseline, javaSuite } = await prepareBaseline(update, {
        mode,
        options,
        environment: { ...environment, ...tools },
        intent: comparison?.intent,
        fixtureSha256,
        scratch,
        method,
        shared,
      }));
    } else {
      ({ baseline, javaSuite } = await readFrozenBaseline({
        path: baselinePath,
        directory,
      }));
    }
    javaBasis = {
      kind: "historical-baseline",
      digest: baseline,
      runtime: javaSuite.javaVersion,
      owlapiVersion: javaSuite.owlapiVersion,
    };
  }
  const binding = benchmarkBinding(
    environment,
    selected,
    fixtureSha256,
    javaBasis,
    definitions,
  );
  const protocol = live
    ? memoryProtocol(coldSamples, binding, randomUUID())
    : null;
  let memoryHeader;
  if (live) {
    // Recheck every role with its admitted package and definition before
    // dispatch. The writer still checks the actual run and sealed links.
    memoryHeader = {
      metric: "cold-process-memory",
      unit: "bytes",
      profiles,
      protocol,
      javaVersion: reference.jdk.version,
    };
    for (const { plan, cases } of trials)
      checkBatchMemorySize(memoryPlan(plan), cases[0].definition, memoryHeader);
    if (!comparison) await mkdir(output);
    const pin = await stage("witness");
    await recheck();
    witness = await validateBatchWitness(context, "verify");
    assert.equal(comparisonIdentity(witness), pin);
  }
  const timed = [];
  const jsSuites = new Map();
  for (const [i, trial] of trials.entries()) {
    const { plan, cases } = trial;
    const digest = planDigest(plan, cases);
    const {
      path,
      run,
      sha256: seal,
      javaSha256,
    } = await measureRun({
      ...shared,
      ...trial,
      scratch: sources[i].scratch,
      batchReceipt: true,
    });
    const receipt = {
      run,
      digest,
      sha256: seal,
      ...(javaSha256 && { javaSha256 }),
    };
    const suite = await readBatchSuite(path, {
      ...receipt,
      jdk: reference?.jdk,
      javaVmName: reference?.javaVmName,
    });
    if (roles[i] === "java") javaSuite = suite;
    else jsSuites.set(roles[i], suite);
    timed.push({ path, receipt });
  }
  await recheck();
  const workers = new Map();
  const cold = [];
  if (live) {
    const participants = [];
    for (const { path, receipt } of timed) {
      const batch = await readRun(path);
      assert.equal(batch.run.run, receipt.run);
      assert.equal(batch.end.sha256, receipt.sha256);
      const plan = memoryPlan(batch.plan);
      const memory = {
        ...memoryHeader,
        batchSha256: receipt.sha256,
        witnessSha256: comparisonIdentity(witness),
      };
      const cases = [{ ...batch.cases[0], memory }];
      const run = {
        ...batch.run,
        run: newRunId(),
        plan: planDigest(plan, cases),
      };
      const header = { plan, cases, run };
      verifyBatchMemoryLinks(header, batch, witness, binding);
      participants.push({
        header,
        batchPath: path,
        ...(receipt.javaSha256 && { javaSha256: receipt.javaSha256 }),
      });
    }
    const prepared = await stage("memory", participants);
    await recheck();
    assert.deepEqual(await validateBatchWitness(context, "verify"), witness);
    assert.ok(
      Array.isArray(prepared) && prepared.length === participants.length,
    );
    // Verify every handoff against the original role, seal and witness
    // before renaming any of the cold observations.
    for (const [
      i,
      { header, batchPath, javaSha256: timedPin },
    ] of participants.entries()) {
      const { javaSha256, ...handoff } = prepared[i];
      const record = verifyPreparedRun(directory, header.run, handoff);
      if (record.plan.jvmProof && record.plan.engine === "java")
        await retainBatchLaunch(
          directory,
          record.run.run,
          reference,
          javaSha256,
        );
      await reopenBatchJava(directory, record, reference, javaSha256);
      const batch = await readRun(batchPath);
      verifyBatchMemoryLinks(record, batch, witness, binding);
      await reopenBatchJava(directory, batch, reference, timedPin);
      workers.set(roles[i], record.workers.values());
    }
    coldRotation(definitions, protocol, workers);
    for (const [i, { header }] of participants.entries()) {
      const { javaSha256, ...handoff } = prepared[i];
      const path = commitPreparedRun(directory, header.run, handoff);
      const record = await readRun(path);
      assert.equal(record.end.sha256, handoff.end.sha256);
      await reopenBatchJava(directory, record, reference, javaSha256);
      cold.push({
        run: header.run.run,
        digest: header.run.plan,
        ...(javaSha256 && { javaSha256 }),
        sha256: record.end.sha256,
      });
      workers.set(roles[i], record.workers.values());
    }
  } else if (!update)
    assert.deepEqual(
      await readFrozenBaseline({ path: baselinePath, directory }),
      { baseline, javaSuite },
    );
  for (const { path, receipt } of timed) {
    const batch = await readRun(path);
    assert.equal(batch.run.run, receipt.run);
    assert.equal(batch.end.sha256, receipt.sha256);
    await reopenBatchJava(directory, batch, reference, receipt.javaSha256);
  }
  if (comparison) await recheck();
  return {
    ...(comparison && live && { javaVmName: reference.javaVmName }),
    javaSuite,
    jsSuites,
    binding,
    witness,
    protocol,
    memory: {
      raw: live ? coldMemorySamples(definitions, protocol, workers) : new Map(),
    },
    receipts: { timed: timed.map(({ receipt }) => receipt), cold },
  };
}
