import assert from "node:assert/strict";
import { lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { median } from "./comparison-statistics.mjs";
import { readControllerBlob } from "../../scripts/release-controller-blob.mjs";
import { analyzeBalancedLoads } from "./comparison-blocks.mjs";
import {
  measurementEnvelopePass,
  admitsFixedReserve,
  assessCampaignHost,
  declaresPerformanceAffinity,
  normalizeBackgroundCpuLimit,
} from "./comparison-measurement.mjs";
import { comparisonIdentity, sha256 } from "./comparison-evidence.mjs";
import { readJavaScriptComparison } from "./comparison-report-versions.mjs";
import { reportGit } from "./comparison-report-git.mjs";
import {
  editionIndex,
  reportDirectoryPath,
  reportFile,
  editionRecord,
  readEdition,
  selectionFile,
  buildSelection,
} from "./comparison-report-edition.mjs";
import { resolveComparisonCatalogue } from "./comparison-fixtures.mjs";
import {
  readSourceLoadTrial,
  reportSourceLoadSummary,
  sourceThroughLoadClock,
} from "./comparison-performance.mjs";
import {
  ontologyTimePosition,
  peakWorkingSetVerdict,
} from "./comparison-verdicts.mjs";
export { reportSourceLoadSummary };
import {
  assertPublicReportText,
  reportAxiomArrays,
  reviewedReportSourceTexts,
} from "./comparison-report-source-text.mjs";

export const reportRepository = fileURLToPath(
  new URL("../../", import.meta.url),
);
export const defaultReportDirectory = join(
  reportRepository,
  reportDirectoryPath,
);
const hexDigest = /^[0-9a-f]{64}$/u;
const gitCommit = /^[0-9a-f]{40}$/u;
export function measuredBudgetPath(commit, repository) {
  assert.match(commit, gitCommit);
  const path = "docs/performance/java-js-memory-budgets.json";
  return reportGit(repository, [
    "ls-tree",
    "--name-only",
    commit,
    "--",
    path,
  ]).trim() === path
    ? path
    : "docs/performance/java-comparison-budgets.json";
}

const admittedPerformanceCores = (measurement) =>
  measurement?.processor?.classification === "performance-only" &&
  declaresPerformanceAffinity(measurement.processor);

/** Recover the exact named envelope and its limit from the measured Git revision. */
export function reportPeakBudget(envelope, commit, repository) {
  if (!envelope) return null;
  assert.match(commit, gitCommit);
  const { name, budgetSha256, ...limits } = envelope;
  const bytes = readControllerBlob(
    commit,
    measuredBudgetPath(commit, repository),
    repository,
  );
  assert.equal(
    sha256(bytes),
    budgetSha256,
    "The working-set budget differs from its measured Git object",
  );
  const budget = JSON.parse(bytes);
  assert.equal(budget.schemaVersion, 1);
  assert.deepEqual(
    limits,
    budget.envelopes[name],
    "The measured envelope differs from the original budget",
  );
  const { maximumJsToJavaRatio } = budget.javaPeakWorkingSetComparison;
  assert.ok(Number.isFinite(maximumJsToJavaRatio) && maximumJsToJavaRatio > 0);
  return { commit, budgetSha256, maximumJsToJavaRatio };
}

/** Bind the original balanced worker arrays to their independently verified case and plan. */
export function projectBalancedReportObservation({
  plan,
  samples,
  proof,
  protocol,
  measurement,
  observation,
  definition,
}) {
  assert.equal(plan.kind, "js-java");
  assert.equal(
    comparisonIdentity(plan),
    comparisonIdentity(protocol.balanced.plan),
  );
  const slots = new Map(
    plan.roster.flat().map((slot) => [slot.sampleId, slot]),
  );
  for (const sample of samples) {
    assert.equal(
      sample.caseId,
      observation.caseId,
      "Balanced worker belongs to a different case",
    );
    assert.equal(
      sample.executionId,
      observation.executionId,
      "Balanced worker belongs to a different execution",
    );
    const slot = slots.get(sample.sampleId);
    assert.ok(slot, "Balanced worker is outside the frozen roster");
    const engine = slot.variant === "A" ? "java" : "js";
    if (sample.status === "completed") {
      const count =
        engine === "java"
          ? observation.native?.javaLoad?.ontology?.counts?.axioms
          : observation.js?.load?.axioms;
      assert.ok(
        Number.isSafeInteger(count) &&
          count === sample.axioms &&
          sample.networkAttempts === 0,
        "Balanced worker differs from its verified load",
      );
    }
    if (plan.metric === "sourceToLoadNanos") {
      const trial = readSourceLoadTrial(sample, definition, engine, {
        sampleId: slot.sampleId,
        count: plan.repetitions,
      });
      const transport = protocol.balanced.transport;
      if (trial && engine === "js" && transport) {
        assert.ok(
          trial.transport.root === transport &&
            trial.transport.imports.every(
              (item) => item.transport === transport,
            ),
          "Balanced worker used a different timed transport",
        );
      }
    }
  }
  const analysis = analyzeBalancedLoads(plan, samples);
  const hostEligible = measurement?.status === "timing-review";
  const timePosition = proof
    ? ontologyTimePosition(plan, analysis, hostEligible)
    : { status: "missing" };
  if (proof) {
    assert.equal(proof.caseId, observation.caseId);
    assert.equal(proof.mode, plan.mode);
    assert.equal(
      proof.status,
      hostEligible ? analysis.status : "diagnostic",
      "Balanced verification status differs from its original worker roster",
    );
    assert.equal(
      comparisonIdentity(proof.analysis),
      comparisonIdentity(analysis),
      "Balanced analysis differs from its original worker arrays",
    );
    assert.equal(
      comparisonIdentity(proof.timePosition),
      comparisonIdentity(timePosition),
      "Balanced timing position differs from its plan or host disposition",
    );
  }
  return {
    plan,
    samples,
    verified: Boolean(proof),
    analysis,
    timePosition,
    envelope: protocol.envelope ?? null,
  };
}

/** Independently rebuild the exact, unrounded cold working-set verdict. */
export function projectPeakReportObservation(options) {
  return peakReportProjector(options.envelope, options.observations)(options);
}

/** Bind one unchanged acquisition's envelope and native history to its rows. */
export function peakReportProjector(envelope, observations) {
  const fixedReserve = admitsFixedReserve(envelope, observations);
  return ({ hostTrialsAvailable = true, ...options }) =>
    projectPeak({
      ...options,
      envelope,
      hostTrialsAvailable: fixedReserve && hostTrialsAvailable,
    });
}

function projectPeak({
  verdict,
  envelope,
  policy,
  protocol,
  observation,
  definition,
  javaSeries,
  measurement,
  hostTrialsAvailable,
}) {
  const source = observation.sourceThroughLoad;
  const java = javaSeries
    ? {
        caseId: javaSeries.caseId,
        executionId: javaSeries.executionId,
        cold: javaSeries.cold,
      }
    : null;
  const coldSamples = protocol.sourceThroughLoad?.coldSamples;
  const coldComplete = source?.work.coldComplete;
  const matchingColdWork = (trials, engine, expectedAxioms) =>
    Number.isSafeInteger(expectedAxioms) &&
    Array.isArray(trials) &&
    trials.length === coldSamples &&
    trials.every((trial, i) => {
      const observed = readSourceLoadTrial(trial, definition, engine, {
        sampleId: `source-${engine}-cold-${i}`,
        count: 1,
        isCold: true,
      });
      return (
        observed?.complete &&
        observed.outcome === "load" &&
        trial.networkAttempts === 0 &&
        trial.axioms === expectedAxioms
      );
    });
  if (java) {
    assert.match(java.caseId, hexDigest);
    assert.equal(
      java.executionId,
      observation.executionId,
      "Peak working-set comparison mixes native executions",
    );
    assert.equal(
      java.cold.length,
      coldSamples,
      "Peak working-set comparison changed the native cold roster",
    );
    for (const [i, trial] of java.cold.entries())
      readSourceLoadTrial(trial, definition, "java", {
        sampleId: "source-java-cold-" + i,
        count: 1,
        isCold: true,
      });
  }
  const rebuilt = peakWorkingSetVerdict({
    js: source?.trials,
    java,
    comparable:
      hostTrialsAvailable &&
      (coldComplete ?? source?.work.status === "qualified") &&
      admittedPerformanceCores(measurement) &&
      matchingColdWork(
        source.trials.cold,
        "js",
        observation.js?.load?.axioms,
      ) &&
      matchingColdWork(
        java?.cold,
        "java",
        observation.native?.javaLoad?.ontology?.counts?.axioms,
      ) &&
      policy?.budget &&
      protocol.measurement?.protectedJob === true &&
      policy.admissionBudgetMiB === envelope?.windowsJobMiB,
    budget: policy?.budget,
    envelope,
  });
  const expected =
    coldComplete === undefined && !admittedPerformanceCores(measurement)
      ? { status: "unassessed" }
      : verdict;
  assert.equal(
    comparisonIdentity(expected),
    comparisonIdentity(rebuilt),
    "Peak working-set verdict differs from its unrounded fresh-process evidence",
  );
  return {
    verdict: rebuilt,
    envelope: envelope ?? null,
    java: java
      ? {
          caseId: java.caseId,
          executionId: java.executionId,
          sha256: comparisonIdentity(javaSeries),
        }
      : null,
  };
}

/** Use the actual native load, including its import mapping and interpretation, for a cross-run series. */
export function nativeReportBasis(definition, native) {
  const ontology = native.javaLoad.ontology;
  return comparisonIdentity({
    input: definition.input,
    mapping: definition.imports
      .map((x) => [x.ontologyIRI, x.documentIRI, x.sha256])
      .sort(),
    javaXml: definition.javaXml ?? null,
    javaTurtle: definition.javaTurtle ?? null,
    settings: native.effectiveSettings,
    status: native.javaLoad.status,
    identity: ontology?.identity ?? null,
    counts: ontology?.counts ?? null,
    declaredImports: [...(ontology?.imports ?? [])].sort(),
    closure: (ontology?.closure ?? []).map((x) => comparisonIdentity(x)).sort(),
  });
}

export function nativeSourceReportBasis(definition, native, series, transport) {
  return comparisonIdentity({
    native: nativeReportBasis(definition, native),
    clock: sourceThroughLoadClock,
    protocol: series.protocol,
    transport,
  });
}

/** Preserve the independently verified host disposition of a newer run. */
export function reportMeasurement(measurement) {
  if (!measurement) return null;
  const {
    status,
    reasons,
    plannedWorkers,
    observedWorkers,
    completedWorkers,
    hostEvidenceSha256,
    processor,
    backgroundActivity,
  } = measurement;
  assert.ok(
    ["unavailable", "partial", "diagnostic", "timing-review"].includes(status),
    "Invalid host measurement disposition",
  );
  assert.ok(
    Array.isArray(reasons) &&
      reasons.every((value) => /^[a-z0-9-]+$/u.test(value)),
  );
  assert.ok(
    [plannedWorkers, observedWorkers, completedWorkers].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) &&
      plannedWorkers >= observedWorkers &&
      observedWorkers >= completedWorkers,
    "Invalid verified measurement counts",
  );
  assert.match(hostEvidenceSha256, hexDigest);
  if (status === "timing-review")
    assert.ok(
      !reasons.length &&
        plannedWorkers > 0 &&
        plannedWorkers === completedWorkers &&
        processor?.classification === "performance-only",
      "Incomplete timing-review evidence",
    );
  if (backgroundActivity) {
    const {
      limit,
      intervals,
      coveredIntervals,
      complete,
      meanCorePercent,
      peakCorePercent,
    } = backgroundActivity;
    assert.ok(
      normalizeBackgroundCpuLimit(limit) === limit &&
        Number.isSafeInteger(intervals) &&
        Number.isSafeInteger(coveredIntervals) &&
        intervals >= coveredIntervals &&
        coveredIntervals >= 0 &&
        typeof complete === "boolean" &&
        (!complete || (intervals > 0 && intervals === coveredIntervals)) &&
        [meanCorePercent, peakCorePercent].every((value) =>
          coveredIntervals
            ? Number.isFinite(value) && value >= 0
            : value === null,
        ),
      "Invalid verified background CPU activity",
    );
  }
  return {
    status,
    reasons,
    plannedWorkers,
    observedWorkers,
    completedWorkers,
    hostEvidenceSha256,
    processor: processor ?? null,
    ...(backgroundActivity ? { backgroundActivity } : {}),
  };
}

/** Old timing claims remain readable but require retained host originals for qualification. */
export function reportTimingDisposition(execution) {
  const measurement = execution?.measurement;
  return measurement?.status === "timing-review" &&
    !execution.measurementEvidence
    ? { ...measurement, status: "diagnostic" }
    : measurement;
}

/** Index authenticated worker slots once per execution for a single replay. */
export function reportTrialVerifier(index) {
  const executions = new Map();
  const workerKey = ({ caseId, sampleId }) =>
    JSON.stringify([caseId, sampleId]);
  return (caseId, executionId, trials, { compact = false } = {}) => {
    const run = index.executions[executionId];
    if (!run?.measurementEvidence || !trials.length) return false;
    if (!executions.has(executionId)) {
      const roster = index.protocols[run.protocol]?.measurement?.roster ?? [];
      const workers = run.measurementEvidence.workers;
      const slots = new Set(roster.map(workerKey));
      const receipts = new Map(
        workers.map((worker) => [workerKey(worker), worker]),
      );
      assert.ok(
        slots.size === roster.length && receipts.size === workers.length,
        "Duplicate attested worker slot",
      );
      executions.set(executionId, { slots, receipts });
    }
    const { slots, receipts } = executions.get(executionId);
    for (const trial of trials) {
      const raw = compact
        ? { kind: "sample", ...trial, caseId, executionId }
        : trial;
      assert.equal(
        raw.caseId,
        caseId,
        "Portable trial has a different case identity",
      );
      assert.equal(
        raw.executionId,
        executionId,
        "Portable trial has a different execution identity",
      );
      const key = workerKey(raw);
      const receipt = receipts.get(key);
      assert.ok(
        slots.has(key) && receipt,
        "Portable trial has no attested worker slot",
      );
      assert.equal(
        receipt.sampleSha256,
        comparisonIdentity(raw),
        "Portable trial digest differs from its attested worker sample",
      );
      assert.equal(
        receipt.status,
        raw.status,
        "Portable trial status differs from its attested worker sample",
      );
      assert.equal(
        comparisonIdentity(receipt.workerWindow ?? null),
        comparisonIdentity(raw.workerWindow ?? null),
        "Portable trial window differs from its attested worker sample",
      );
    }
    return true;
  };
}

function assertPortableHost(executionId, run, protocol, assertProtocol) {
  const plan = protocol?.measurement;
  assertProtocol(protocol);
  if (Object.hasOwn(plan ?? {}, "backgroundCpuLimit")) {
    const pilot = protocol.balanced?.pilot;
    assert.ok(
      pilot
        ? typeof pilot.timingEligible === "boolean" &&
            plan.pilotTimingEligible === pilot.timingEligible
        : plan.pilotTimingEligible === undefined,
      "Portable measurement timing eligibility differs from the retained pilot",
    );
  }
  const original = run.measurementEvidence;
  if (!original) return Object.freeze({ fixedReserve: false });
  assert.ok(
    plan && run.measurement,
    "Host evidence has no frozen measurement protocol",
  );
  const { seal, workers, cases } = original;
  const plannedCases = [
    ...new Set(plan.roster.map(({ caseId }) => caseId)),
  ].sort();
  assert.deepEqual(
    cases.map(({ caseId }) => caseId).sort(),
    plannedCases,
    "Host evidence differs from the frozen case roster",
  );
  for (const { sampleSha256 } of workers) assert.match(sampleSha256, hexDigest);
  const { measurement, fixedReserve } = assessCampaignHost({
    executionId,
    plan,
    seal,
    samples: workers,
    pairedWork: cases.every(
      ({ status, performance }) =>
        status === "passed" && performance === "qualified",
    ),
  });
  assert.deepEqual(
    reportMeasurement(run.measurement),
    reportMeasurement(measurement),
    "Portable host disposition differs from the retained originals",
  );
  const admission = seal.original.observations.find(
    ({ kind, status }) => kind === "admission" && status === "admitted",
  );
  return Object.freeze({
    fixedReserve,
    budgetMiB: admission?.budgetMiB,
    performanceCores: admittedPerformanceCores(admission),
  });
}

function assertAttestedCase(index, observation) {
  const attestation =
    index.executions[observation.executionId]?.measurementEvidence;
  const performance = observation.measures?.performance;
  if (!attestation || performance === undefined) return;
  const original = attestation.cases.find(
    ({ caseId }) => caseId === observation.caseId,
  );
  assert.ok(original, "Portable case has no attested work disposition");
  assert.equal(
    performance,
    original.performance,
    "Portable case work differs from its verified disposition",
  );
  if (observation.status !== undefined)
    assert.equal(
      observation.status,
      original.status,
      "Portable case status differs from its verified disposition",
    );
}

/** Generate the same safe, case-insensitive-filesystem-friendly path for a workload on every host. */
export function reportShardPath(family, id) {
  assert.ok(
    ["ontologies", "api"].includes(family) &&
      typeof id === "string" &&
      id.length,
    "Invalid report workload",
  );
  const slug = id
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .slice(0, 64);
  return (
    "evidence/" + family + "/" + slug + "-" + sha256(id).slice(0, 16) + ".json"
  );
}

/** The measured installation and its recovery revision both contribute to the subject identity. */
export function reportSubject(measured, commit) {
  assert.match(commit, gitCommit);
  assert.match(measured.contentSha256, hexDigest);
  let subject;
  if (measured.mode === "INSTALLED_CANDIDATE") {
    const {
      tarballSha256,
      contentSha256,
      dependencyGraphSha256,
      importMapSha256,
    } = measured;
    for (const value of [tarballSha256, dependencyGraphSha256, importMapSha256])
      assert.match(value, hexDigest);
    const { package: pkg, tarball } = measured.candidate;
    assert.equal(tarball.sha256, tarballSha256);
    subject = {
      kind: measured.mode,
      commit,
      package: pkg,
      tarballSha256,
      bytes: tarball.bytes,
      contentSha256,
      dependencyGraphSha256,
      importMapSha256,
    };
  } else {
    assert.equal(measured.mode, "SOURCE");
    assert.match(measured.head, gitCommit);
    subject = {
      kind: "SOURCE",
      commit,
      acquiredHead: measured.head,
      contentSha256: measured.contentSha256,
    };
    if (measured.dependencyGraphSha256)
      subject.dependencyGraphSha256 = measured.dependencyGraphSha256;
    if (measured.runtimeContentSha256)
      subject.runtimeContentSha256 = measured.runtimeContentSha256;
    if (measured.sourceLockSha256)
      subject.sourceLockSha256 = measured.sourceLockSha256;
  }
  return { id: comparisonIdentity(subject), ...subject };
}

/** Project a load series without repeating its case and execution IDs on each trial. */
export function captureReportSeries(
  samples,
  caseId,
  executionId,
  allowMissing = false,
) {
  assert.match(caseId, hexDigest);
  assert.match(executionId, hexDigest);
  function trial({
    caseId: measuredCase,
    executionId: measuredExecution,
    kind,
    ...observation
  }) {
    assert.equal(measuredCase, caseId);
    assert.equal(measuredExecution, executionId);
    if (allowMissing && kind === "worker-error")
      return { kind, ...observation };
    assert.equal(kind, "sample");
    return observation;
  }
  return {
    caseId,
    executionId,
    cold: samples.cold.map(trial),
    warm: trial(samples.warm),
  };
}

/** Project the second native clock independently of the legacy load receipt. */
export function captureSourceReportSeries(
  samples,
  protocol,
  caseId,
  executionId,
  definition,
  engine,
) {
  const series = {
    ...captureReportSeries(samples, caseId, executionId, true),
    protocol,
  };
  reportSourceLoadSummary(series, definition, engine);
  return series;
}

/** Verify the native comparison, JS load and timing receipts describe the selected case. */
export function projectOntologyObservation({
  definition,
  js,
  native,
  performance,
  result,
  qualification,
  subject,
  series,
}) {
  const { caseId, ...fullDefinition } = definition;
  assert.equal(
    comparisonIdentity(fullDefinition),
    caseId,
    "Incorrect case definition or input pin",
  );
  assert.equal(result.caseId, caseId);
  for (const record of [js, native, performance].filter(Boolean)) {
    assert.equal(record.caseId, caseId);
    assert.equal(record.executionId, result.executionId);
  }
  const {
    input,
    imports,
    scenario,
    scenarioVersion,
    schemaVersion,
    importPolicy,
    observationPoint,
    ...settings
  } = fullDefinition;
  const base = {
    schemaVersion,
    scenario,
    scenarioVersion,
    input,
    imports,
    importPolicy,
    observationPoint,
  };
  const observation = {
    caseId,
    executionId: result.executionId,
    subject,
    settings,
    status: result.status,
    measures: result.measures,
    offline: result.offline,
  };
  if (js) {
    const {
      effectiveSettings,
      operation,
      load,
      importRequests,
      networkRequests,
    } = js;
    assert.equal(
      effectiveSettings.behaviorProfileId,
      settings.behaviorProfileId,
    );
    assert.equal(effectiveSettings.parsingMode, settings.parsingMode);
    observation.js = {
      effectiveSettings,
      operation,
      load,
      importRequests,
      networkRequests,
    };
    if (js.documentModels)
      observation.js.documentStages = js.documentModels.map(
        ({ artifact, ...stage }) => stage,
      );
  }
  if (native) {
    const observed = { ...native };
    for (const key of [
      "caseId",
      "executionId",
      "schemaVersion",
      "oracleVersion",
      "javaModel",
    ])
      delete observed[key];
    observation.native = observed;
  }
  if (performance?.samples?.js) {
    const trials = captureReportSeries(
      performance.samples.js,
      caseId,
      result.executionId,
      true,
    );
    observation.jsTrials = { cold: trials.cold, warm: trials.warm };
  }
  if (performance?.sourceThroughLoad?.samples?.js) {
    const measured = performance.sourceThroughLoad;
    const { cold, warm } = captureSourceReportSeries(
      measured.samples.js,
      measured.protocol,
      caseId,
      result.executionId,
      fullDefinition,
      "js",
    );
    observation.sourceThroughLoad = {
      protocol: measured.protocol,
      trials: { cold, warm },
      work: {
        status: measured.comparison.status,
        ...(typeof measured.comparison.equivalentLoad === "boolean"
          ? { equivalentLoad: measured.comparison.equivalentLoad }
          : {}),
        ...(typeof measured.comparison.completedSamples === "boolean"
          ? { completedSamples: measured.comparison.completedSamples }
          : {}),
        ...(typeof measured.comparison.coldComplete === "boolean"
          ? { coldComplete: measured.comparison.coldComplete }
          : {}),
        ...(measured.comparison.reason
          ? { reason: measured.comparison.reason }
          : {}),
      },
    };
  }
  if (qualification) {
    observation.work = { status: qualification.status };
    if (typeof qualification.equivalentLoad === "boolean")
      observation.work.equivalentLoad = qualification.equivalentLoad;
    if (typeof qualification.completedSamples === "boolean")
      observation.work.completedSamples = qualification.completedSamples;
    if (qualification.reason) observation.work.reason = qualification.reason;
    if (series)
      observation.javaSeries = {
        caseId: series.caseId,
        executionId: series.executionId,
      };
  }
  return { base, observation };
}

/** Keep each independent API run and derive its medians from the original measured values. */
export function projectApiWorkload(
  cases,
  definitions,
  witnesses,
  memory,
  subject,
) {
  const id = cases[0].input;
  if (memory) assert.equal(memory.input, id);
  const { executionId, samples } = memory ?? { samples: {} };
  const compactSamples = {};
  for (const [engine, trials] of Object.entries(samples)) {
    compactSamples[engine] = trials.map(
      ({ input, executionId: origin, kind, ...trial }) => {
        assert.equal(input, id);
        assert.equal(origin, executionId);
        assert.equal(kind, "sample");
        return trial;
      },
    );
  }
  const shard = {
    id,
    ...(memory ? { memoryExecution: executionId, memory: compactSamples } : {}),
    cases: [],
  };
  function runtime({ id: workload, median: derived, ...observed }) {
    assert.equal(workload, id);
    return observed;
  }
  for (const raw of cases) {
    assert.equal(raw.input, id);
    const definition = definitions.get(raw.caseId);
    assert.ok(definition, "Missing API case definition");
    const { caseId: timingCase, ...timingDefinition } = definition;
    assert.equal(comparisonIdentity(timingDefinition), timingCase);
    const witness = witnesses.get(id + "\0" + raw.behaviorProfileId);
    assert.ok(witness, "Missing independently identified API behavior");
    if (raw.witnessCaseId) assert.equal(raw.witnessCaseId, witness.caseId);
    const { groupId, behaviorProfileId, ...semantic } = witness;
    assert.equal(groupId, id);
    assert.equal(behaviorProfileId, raw.behaviorProfileId);
    const java = runtime(raw.java);
    if (shard.javaTime) assert.deepEqual(shard.javaTime, java);
    else shard.javaTime = java;
    const {
      input,
      behaviorProfileId: profile,
      ...operation
    } = timingDefinition;
    assert.equal(input, id);
    assert.equal(profile, behaviorProfileId);
    shard.cases.push({
      caseId: raw.caseId,
      profile,
      subject,
      operation,
      admission: raw.status,
      ...(raw.reason &&
      (raw.reason !== raw.memory.reason || raw.status !== raw.memory.status)
        ? { timingReason: raw.reason }
        : {}),
      memoryStatus: raw.memory.status,
      ...(raw.memory.reason ? { memoryReason: raw.memory.reason } : {}),
      witness: semantic,
      jsTime: runtime(raw.js),
    });
  }
  return shard;
}

/** Summarize only complete series. Failed loads retain their measured refusal times. */
export function reportLoadSummary(series) {
  if (!series) return null;
  const { cold, warm } = series;
  assert.ok(cold.length && warm);
  if ([...cold, warm].some(({ kind }) => kind === "worker-error")) return null;
  const field = warm.status === "completed" ? "wallNanos" : "refusalNanos";
  const times = warm[field];
  assert.ok(
    times?.length && times.every((n) => Number.isFinite(n) && n > 0),
    "Invalid warm load trials",
  );
  const coldTrials = cold.map((t) => {
    assert.equal(t.status, warm.status);
    assert.ok(
      t[field]?.length === 1 && Number.isFinite(t[field][0]) && t[field][0] > 0,
      "Invalid cold load",
    );
    const [before, after] = t.checkpoints;
    assert.equal(before?.phase, "before");
    assert.equal(after?.phase, "after");
    assert.ok(
      Number.isSafeInteger(after.peakRssBytes) && after.peakRssBytes > 0,
      "Invalid native memory checkpoint",
    );
    return { ns: t[field][0], before, after };
  });
  return {
    cold: coldTrials,
    warm: times,
    outcome: warm.status === "completed" ? "load" : "refusal",
    coldNs: median(coldTrials.map((t) => t.ns)),
    warmNs: median(times),
    peak: median(coldTrials.map((t) => t.after.peakRssBytes)),
  };
}

/** Cross-execution denominators require the same recorded activity policy. */
export function matchingReportBackgroundCpuPolicy(
  index,
  jsExecution,
  javaExecution,
) {
  if (jsExecution === javaExecution) return true;
  const policy = (execution) => {
    const measurement =
      index.protocols?.[index.executions[execution]?.protocol]?.measurement;
    return [
      measurement?.backgroundCpuLimit ?? null,
      measurement?.backgroundCpuProtocol ?? null,
    ];
  };
  return (
    comparisonIdentity(policy(jsExecution)) ===
    comparisonIdentity(policy(javaExecution))
  );
}

/** Historical manager loads can predate envelope recording on either arm. */
export function managerLoadPairIssue(
  index,
  jsExecution,
  javaExecution,
  envelopeId = measurementEnvelopePass().envelopeId,
) {
  if (!matchingReportBackgroundCpuPolicy(index, jsExecution, javaExecution))
    return "Java series uses a different background CPU policy.";
  const envelope = (id) =>
    index.protocols?.[index.executions[id]?.protocol]?.envelope ?? null;
  const js = envelope(jsExecution);
  const java = envelope(javaExecution);
  if (
    (js?.name === "javaRdfLoad" || java?.name === "javaRdfLoad") &&
    envelopeId(js) !== envelopeId(java)
  )
    return "Java series uses a different memory envelope.";
  return null;
}

// Resource settings are stable for a pass. Trial receipts and pairing eligibility
// still depend on each observation.
function sourceResourceIdentity(index, envelopeId) {
  const identities = new Map();
  function fingerprint({
    node,
    jdk,
    oracle,
    workers,
    host,
    protocol,
    harness,
    measurement,
  }) {
    const method = index.protocols[protocol];
    return comparisonIdentity({
      node: node ?? null,
      jdk: jdk ?? null,
      oracle: oracle ?? null,
      workers: workers ?? null,
      host: host ?? null,
      harness: harness ?? null,
      processor: measurement.processor ?? null,
      comparison: method?.comparison ?? null,
      case: method?.case ?? null,
      worker: method?.worker ?? null,
      performance: method?.performance ?? null,
      sourceThroughLoad: method?.sourceThroughLoad ?? null,
      envelope: envelopeId(method?.envelope),
      javaHeapMiB: method?.javaHeapMiB ?? null,
      nodeHeapMiB: method?.nodeHeapMiB ?? null,
      windowsJobMemoryMiB: method?.windowsJobMemoryMiB ?? null,
      toolchain: method?.measurement?.toolchain ?? null,
    });
  }
  return (run) => {
    if (!identities.has(run)) identities.set(run, fingerprint(run));
    return identities.get(run);
  };
}

export function reportPairingPass(index) {
  const envelopes = measurementEnvelopePass();
  const resourceId = sourceResourceIdentity(index, envelopes.envelopeId);
  const trialsAttested = reportTrialVerifier(index);
  return {
    ...envelopes,
    trialsAttested,
    sourcePairIssue(shard, observed, { recordedClaim = false } = {}) {
      return checkSourcePair(
        index,
        shard,
        observed,
        recordedClaim,
        trialsAttested,
        resourceId,
      );
    },
  };
}

/** A source-through-load pair can only use a verified Java series for that clock. */
export function sourceLoadPairIssue(
  index,
  shard,
  observed,
  { recordedClaim = false, trialsAttested = reportTrialVerifier(index) } = {},
) {
  return checkSourcePair(
    index,
    shard,
    observed,
    recordedClaim,
    trialsAttested,
    sourceResourceIdentity(index, measurementEnvelopePass().envelopeId),
  );
}

function checkSourcePair(
  index,
  shard,
  observed,
  recordedClaim,
  trialsAttested,
  resourceId,
) {
  const source = observed.sourceThroughLoad;
  const series = shard.javaSourceThroughLoad;
  if (!series || !observed.native)
    return "No verified Java source-through-load series.";
  const definition = { ...shard.definition, ...observed.settings };
  const js = reportSourceLoadSummary(
    { ...source.trials, protocol: source.protocol },
    definition,
    "js",
  );
  const java = reportSourceLoadSummary(series, definition, "java");
  if (
    comparisonIdentity(source.protocol) !==
      comparisonIdentity(series.protocol) ||
    nativeSourceReportBasis(
      definition,
      observed.native,
      series,
      java.transport,
    ) !== series.basis
  )
    return "The Java source-through-load method or input differs.";
  const { work } = source;
  const { structure, behavior, performance } = observed.measures ?? {};
  const jsOnly =
    work.status === "js-only" &&
    work.equivalentLoad === true &&
    work.completedSamples === true;
  const measuredWork =
    performance === "qualified" || (jsOnly && performance === "js-only");
  const semanticWork = structure === "match" && behavior === "observed";
  if (
    (work.status !== "qualified" && !jsOnly) ||
    observed.offline !== true ||
    (structure !== undefined && structure !== "match") ||
    (behavior !== undefined && behavior !== "observed") ||
    (!semanticWork && !measuredWork) ||
    observed.native.structure?.status !== "match" ||
    observed.native.javaLoad?.status !== "completed" ||
    observed.native.networkAttempts !== 0 ||
    observed.native.javaLoad.ontology?.unparsedRdf?.length !== 0 ||
    observed.js?.load?.status !== "completed" ||
    observed.js.networkRequests?.length !== 0 ||
    !js.complete ||
    !java.complete ||
    js.outcome !== "load" ||
    java.outcome !== "load"
  )
    return (
      source.work.reason ??
      "Equivalent successful source-through-load trials are unavailable."
    );
  const sameLoad = (trials, axioms) =>
    Number.isSafeInteger(axioms) &&
    [...trials.cold, trials.warm].every(
      (sample) => sample.axioms === axioms && sample.networkAttempts === 0,
    );
  if (
    !sameLoad(source.trials, observed.js?.load?.axioms) ||
    !sameLoad(series, observed.native.javaLoad.ontology?.counts?.axioms)
  )
    return "A source-through-load trial differs from its verified model.";

  const jsRun = index.executions[observed.executionId];
  const javaRun = index.executions[series.executionId];
  const jsHost = recordedClaim
    ? jsRun?.measurement
    : reportTimingDisposition(jsRun);
  const javaHost = recordedClaim
    ? javaRun?.measurement
    : reportTimingDisposition(javaRun);
  const pendingJava =
    jsOnly &&
    (recordedClaim || jsRun?.measurementEvidence) &&
    jsHost?.status === "diagnostic" &&
    jsHost.reasons?.length === 1 &&
    jsHost.reasons[0] === "comparable-work-unverified" &&
    jsHost.plannedWorkers > 0 &&
    jsHost.plannedWorkers === jsHost.completedWorkers &&
    jsHost.completedWorkers === jsHost.observedWorkers &&
    jsHost.processor?.classification === "performance-only";
  if (
    (jsHost?.status !== "timing-review" && !pendingJava) ||
    javaHost?.status !== "timing-review"
  )
    return "The host measurement was diagnostic or unavailable.";
  const jsAttested = trialsAttested(
    observed.caseId,
    observed.executionId,
    [...source.trials.cold, source.trials.warm],
    { compact: true },
  );
  const javaAttested = trialsAttested(
    series.caseId,
    series.executionId,
    [...series.cold, series.warm],
    { compact: true },
  );
  if (!recordedClaim && (!jsAttested || !javaAttested))
    return "The successful trials have no retained host receipts.";
  if (observed.executionId !== series.executionId) {
    if (
      !matchingReportBackgroundCpuPolicy(
        index,
        observed.executionId,
        series.executionId,
      )
    )
      return "The Java source-through-load background CPU policy differs.";
    if (
      !index.hosts[jsRun.host]?.cohort ||
      resourceId(jsRun) !== resourceId(javaRun)
    )
      return "The Java source-through-load host or resource protocol differs.";
  }
  return null;
}

export function reportApiTiming(raw) {
  if (!raw) return null;
  assert.ok(
    raw.measurements?.length && Number.isFinite(raw.firstUseWallMs),
    "Missing API time measurements",
  );
  const middle = {};
  for (const key of Object.keys(raw.measurements[0])) {
    const values = raw.measurements.map((m) => m[key]);
    assert.ok(values.every(Number.isFinite), "Invalid API sample");
    middle[key] = median(values);
  }
  return { ...raw, median: middle };
}

/** Resolve relative evidence under its declared root without following directory or file links. */
export async function readReportBytes(root, relative) {
  const parts = relative.split("/");
  assert.ok(
    parts.length &&
      parts.every(
        (k) => /^[a-z0-9][a-z0-9._-]*$/iu.test(k) && !k.endsWith("."),
      ),
    "Invalid report evidence path",
  );
  const first = resolve(root);
  assert.equal(
    await realpath(first),
    first,
    "Report root must be a real directory",
  );
  let target = first;
  for (const part of parts) {
    target = join(target, part);
    const st = await lstat(target);
    assert.ok(!st.isSymbolicLink(), "Unexpected link in report evidence");
  }
  assert.ok((await lstat(target)).isFile(), "Expected a report evidence file");
  return readFile(target);
}

export async function readReportFile(root, relative) {
  return JSON.parse(await readReportBytes(root, relative));
}

/** Share only verified host results within one immutable report replay. */
export function reportBenchmarkVerifier(index) {
  const hosts = new Map();
  const pairing = reportPairingPass(index);
  const { assertProtocol, trialsAttested } = pairing;
  function verifyHost(executionId) {
    if (!hosts.has(executionId)) {
      const run = index.executions[executionId];
      hosts.set(
        executionId,
        assertPortableHost(
          executionId,
          run,
          index.protocols?.[run.protocol],
          assertProtocol,
        ),
      );
    }
    return hosts.get(executionId);
  }
  return {
    ...pairing,
    verifyHost,
    verifyBenchmark: assertPortableBenchmark.bind(
      null,
      index,
      trialsAttested,
      verifyHost,
    ),
  };
}

function assertPortableBenchmark(
  index,
  trialsAttested,
  verifyHost,
  c,
  base,
  nativeSeries,
) {
  if (!c.balancedTiming && !c.peakWorkingSet) return;
  const execution = index.executions[c.executionId];
  assert.ok(execution, "Unknown benchmark verdict execution");
  const protocol = index.protocols[execution.protocol];
  const definition = { ...base, ...c.settings };
  if (c.balancedTiming) {
    const { plan, samples, verified, analysis, timePosition } =
      c.balancedTiming;
    const proof = verified
      ? {
          caseId: c.caseId,
          mode: plan.mode,
          analysis,
          timePosition,
          status:
            execution.measurement?.status === "timing-review"
              ? analysis.status
              : "diagnostic",
        }
      : null;
    const rebuilt = projectBalancedReportObservation({
      plan,
      samples,
      proof,
      protocol,
      measurement: execution.measurement,
      observation: c,
      definition,
    });
    trialsAttested(c.caseId, c.executionId, samples);
    assert.equal(
      comparisonIdentity(c.balancedTiming),
      comparisonIdentity(rebuilt),
      "Portable balanced evidence differs from its originals",
    );
  }
  if (c.peakWorkingSet) {
    assert.ok(
      execution.peakWorkingSetPolicy,
      "Peak working-set verdict has no captured policy",
    );
    const ref = c.peakWorkingSet.java;
    const embedded = ref && Array.isArray(ref.cold);
    const javaSeries =
      ref && nativeSeries.get(ref.caseId + "/" + ref.executionId);
    if (embedded && !javaSeries) {
      assert.deepEqual(
        c.peakWorkingSet.envelope,
        protocol.envelope ?? null,
        "Portable peak working-set envelope differs from its originals",
      );
      trialsAttested(
        c.caseId,
        c.executionId,
        c.sourceThroughLoad?.trials.cold ?? [],
        { compact: true },
      );
      c.peakWorkingSet = projectPeak({
        verdict: { status: "unassessed" },
        envelope: protocol.envelope,
        protocol,
        policy: execution.peakWorkingSetPolicy,
        observation: c,
        definition,
        javaSeries: null,
        measurement: execution.measurement,
        hostTrialsAvailable: false,
      });
      return;
    }
    if (ref) {
      assert.ok(
        javaSeries,
        "Peak working-set comparison has no retained native owner",
      );
      if (embedded)
        assert.deepEqual(
          ref.cold,
          javaSeries.cold,
          "Embedded cold trials differ from the original native series",
        );
      else
        assert.equal(
          ref.sha256,
          comparisonIdentity(javaSeries),
          "Peak working-set comparison differs from its original native series",
        );
      assert.deepEqual(
        javaSeries.protocol,
        protocol.sourceThroughLoad,
        "Peak working-set native clock differs from its attempt protocol",
      );
      reportSourceLoadSummary(javaSeries, definition, "java");
    }
    const { budgetMiB, performanceCores, fixedReserve } = verifyHost(
      c.executionId,
    );
    const hostTrialsAvailable =
      fixedReserve &&
      performanceCores &&
      budgetMiB === protocol.envelope?.windowsJobMiB &&
      trialsAttested(
        c.caseId,
        c.executionId,
        c.sourceThroughLoad?.trials.cold ?? [],
        { compact: true },
      ) &&
      trialsAttested(
        javaSeries?.caseId,
        javaSeries?.executionId,
        javaSeries?.cold ?? [],
        { compact: true },
      );
    const downgrade =
      !hostTrialsAvailable ||
      (!admittedPerformanceCores(execution.measurement) &&
        (embedded ||
          c.sourceThroughLoad?.work.coldComplete === undefined ||
          !execution.measurementEvidence));
    const rebuilt = projectPeak({
      verdict: downgrade ? { status: "unassessed" } : c.peakWorkingSet.verdict,
      envelope: protocol.envelope,
      protocol,
      policy: execution.peakWorkingSetPolicy,
      observation: c,
      definition,
      javaSeries,
      measurement: execution.measurement,
      hostTrialsAvailable,
    });
    if (embedded || downgrade) {
      assert.deepEqual(
        c.peakWorkingSet.envelope,
        rebuilt.envelope,
        "Portable peak working-set envelope differs from its originals",
      );
      c.peakWorkingSet = rebuilt;
      return;
    }
    assert.equal(
      comparisonIdentity(c.peakWorkingSet),
      comparisonIdentity(rebuilt),
      "Portable peak working-set envelope differs from its originals",
    );
  }
}

function assertReportDefinition(definition, id, catalogue) {
  assert.equal(definition.input.id, id);
  const fixture = catalogue.get(id);
  assert.ok(
    fixture?.sha256 && definition.input.sha256 === fixture.sha256,
    "Pinned ontology differs from catalogue",
  );
  for (const imported of definition.imports)
    assert.equal(
      imported.sha256,
      catalogue.get(imported.id)?.sha256,
      "Pinned import differs from catalogue",
    );
}

/** Load the portable selection; a clean clone needs Git objects but no JVM, npm tarball or benchmark cache. */
export async function readComparisonReport(directory, repository) {
  const { snapshot } = await readComparisonReportForProjection(
    directory,
    repository,
  );
  return snapshot;
}

export async function readComparisonReportForProjection(
  directory = defaultReportDirectory,
  repository = reportRepository,
) {
  const flat = await lstat(join(directory, selectionFile)).then(
    () => true,
    (error) => {
      if (
        error.code === "ENOENT" &&
        resolve(directory) !== defaultReportDirectory
      )
        return false;
      throw error;
    },
  );
  const sourceBytes = await readReportBytes(
    directory,
    flat ? selectionFile : editionIndex,
  );
  // Pin the bytes we parse, including layout. External archives keep their own editions.
  if (resolve(directory) === defaultReportDirectory)
    assert.equal(
      sha256(sourceBytes),
      "85929400f85fd7256d162064e2d18131b39e943f86f58b5ef63ff9a687574153",
      "Frozen report selection changed",
    );
  const source = JSON.parse(sourceBytes);
  if (flat)
    assert.equal(
      source.schemaVersion,
      2,
      "Expected a compact report selection",
    );
  const selection = source.schemaVersion === 2 ? source : undefined;
  const base = selection && readEdition(repository, selection.baseCommit);
  const index = base ? editionRecord(base, selection, editionIndex) : source;
  if (selection?.javascriptComparison)
    index.javascriptComparison = {
      commit: selection.baseCommit,
      ...selection.javascriptComparison,
    };
  const {
    sourcePairIssue,
    trialsAttested,
    envelopeId,
    verifyHost,
    verifyBenchmark,
  } = reportBenchmarkVerifier(index);
  const policies = reviewedReportSourceTexts(repository);
  assertPublicReportText(index, policies);
  assert.equal(index.schemaVersion, 1);
  assert.ok(
    Number.isFinite(Date.parse(index.measuredAt)),
    "Invalid report measurement cutoff",
  );
  for (const [executionId, run] of Object.entries(index.executions)) {
    if (run.measurement) reportMeasurement(run.measurement);
    const { budgetMiB } = verifyHost(executionId);
    if (run.peakWorkingSetPolicy) {
      const { budget, admissionBudgetMiB } = run.peakWorkingSetPolicy;
      const policy = reportPeakBudget(
        index.protocols[run.protocol]?.envelope,
        index.methods[run.harness]?.base,
        repository,
      );
      assert.deepEqual(
        budget,
        policy,
        "Peak working-set policy differs from the original budget",
      );
      assert.ok(
        admissionBudgetMiB === null ||
          (Number.isSafeInteger(admissionBudgetMiB) && admissionBudgetMiB > 0),
      );
      if (run.measurementEvidence) {
        assert.equal(
          admissionBudgetMiB,
          budgetMiB ?? null,
          "Peak working-set admission differs from the retained native observation",
        );
      }
    }
  }
  const { commit, path } = index.catalogue;
  const oracle = readControllerBlob(
    index.javaOracle.commit,
    index.javaOracle.path,
    repository,
  );
  assert.equal(
    sha256(oracle),
    index.javaOracle.sha256,
    "Released Java oracle lock differs from the selected Git object",
  );
  const catalogue = resolveComparisonCatalogue(
    JSON.parse(readControllerBlob(commit, path, repository)),
  );
  const byId = new Map(catalogue.fixtures.map((f) => [f.id, f]));
  const revisions = new Map([[commit, byId]]);
  const catalogueRevisions = new Map([[commit, catalogue]]);
  const catalogueAt = (revision) => {
    if (!revisions.has(revision)) {
      assert.match(revision, gitCommit);
      const pinned = resolveComparisonCatalogue(
        JSON.parse(readControllerBlob(revision, path, repository)),
      );
      catalogueRevisions.set(revision, pinned);
      revisions.set(revision, new Map(pinned.fixtures.map((f) => [f.id, f])));
    }
    return revisions.get(revision);
  };
  const loaded = {
    index,
    htmlFile: flat ? reportFile : "index.html",
    selection,
    gitRecords: new Map(),
    javascriptComparison:
      index.javascriptComparison &&
      readJavaScriptComparison(index.javascriptComparison, repository),
    catalogue,
    catalogueRevisions,
    ontologies: [],
    api: [],
    attachments: new Map(),
    sourceTexts: {},
  };
  for (const method of Object.values(index.methods ?? {})) {
    if (!method.patch || loaded.attachments.has(method.patch)) continue;
    assert.match(method.patch, /^evidence\/methods\/[a-z0-9-]+\.patch$/u);
    const bytes = base
      ? base.get(method.patch)
      : await readReportBytes(directory, method.patch);
    assert.ok(bytes, "Missing measured source patch");
    assert.equal(
      sha256(bytes),
      method.patchSha256,
      "Measured harness patch changed",
    );
    loaded.attachments.set(method.patch, bytes);
  }
  for (const family of ["ontologies", "api"]) {
    const ids = index[family],
      names = new Set();
    assert.ok(Array.isArray(ids), "Missing " + family + " selection");
    for (const id of ids) {
      const file = reportShardPath(family, id);
      assert.ok(!names.has(file), "Duplicate report workload");
      names.add(file);
      const row = base
        ? editionRecord(base, selection, file)
        : await readReportFile(directory, file);
      if (base && !selection.changes?.[file]) {
        const bytes = base.get(file);
        loaded.gitRecords.set(file, {
          id,
          sha256: sha256(bytes),
          bytes: bytes.length,
        });
      }
      assert.equal(row.id, id);
      assertPublicReportText(row, policies);
      let selectedCatalogue = byId;
      if (family === "ontologies" && row.catalogueCommit) {
        selectedCatalogue = catalogueAt(row.catalogueCommit);
        for (const key of [
          row.id,
          ...(row.definition?.imports ?? []).map((x) => x.id),
        ]) {
          const fixture = selectedCatalogue.get(key);
          assert.ok(
            fixture,
            "Missing selected fixture in its acquisition catalogue",
          );
          loaded.selectedFixtures ??= new Map();
          loaded.selectedFixtures.set(key, fixture);
        }
      }
      const caseIds = new Set();
      const nativeSeries = new Map();
      if (family === "ontologies") {
        assertReportDefinition(row.definition, id, selectedCatalogue);
        assert.ok(
          !row.benchmarkHistory,
          "Superseded attempts belong in Git history",
        );
        const referenced = new Set(
          row.cases.flatMap((c) =>
            c.peakWorkingSet?.java
              ? [
                  c.peakWorkingSet.java.caseId +
                    "/" +
                    c.peakWorkingSet.java.executionId,
                ]
              : [],
          ),
        );
        for (const owner of [
          ...(row.benchmarkNativeSeries ?? []),
          ...(row.javaSourceThroughLoad ? [row.javaSourceThroughLoad] : []),
        ]) {
          const key = owner.caseId + "/" + owner.executionId;
          assert.ok(
            !nativeSeries.has(key),
            "Duplicate retained native benchmark owner",
          );
          if (owner !== row.javaSourceThroughLoad)
            assert.ok(
              referenced.has(key),
              "Unreferenced retained native benchmark owner",
            );
          nativeSeries.set(key, owner);
        }
        if (row.nativeObservation) {
          assert.match(row.nativeObservation.caseId, hexDigest);
          assert.ok(
            index.executions[row.nativeObservation.executionId] &&
              row.nativeObservation.javaLoad?.status,
            "Missing independent native observation",
          );
        }
        if (row.javaSourceThroughLoad) {
          const series = row.javaSourceThroughLoad;
          assert.match(series.caseId, hexDigest);
          assert.match(series.basis, hexDigest);
          const execution = index.executions[series.executionId];
          assert.ok(execution, "Unknown Java source-through-load execution");
          assert.deepEqual(
            index.protocols[execution.protocol]?.sourceThroughLoad,
            series.protocol,
            "Unpinned Java source-through-load protocol",
          );
          reportSourceLoadSummary(series, row.definition, "java");
        }
        for (const source of reportAxiomArrays(row)) {
          for (const statement of [...source.javaOnly, ...source.jsOnly]) {
            if (typeof statement === "string") continue;
            const policy = policies[statement?.sourceLiterals];
            assert.ok(
              policy &&
                [row.definition.input, ...row.definition.imports].some(
                  (pin) => pin.sha256 === policy.sha256,
                ),
              "Unpinned source-backed statement",
            );
            loaded.sourceTexts[statement.sourceLiterals] = policy;
            assert.ok(
              ["AnnotationAssertion", "DataPropertyAssertion"].includes(
                statement.axiom,
              ) &&
                Number.isSafeInteger(statement.start) &&
                statement.start >= 0 &&
                Number.isSafeInteger(statement.count) &&
                statement.count > 0 &&
                statement.start + statement.count <= policy.count,
              "Invalid source-backed statement range",
            );
            assert.match(statement.sha256, hexDigest);
          }
        }
      }
      for (const c of row.cases) {
        assert.match(c.caseId, hexDigest);
        assert.ok(!caseIds.has(c.caseId), "Duplicate report case");
        caseIds.add(c.caseId);
        if (c.subject)
          assert.ok(
            Object.hasOwn(index.subjects, c.subject),
            "Unknown measured subject",
          );
        if (family === "ontologies") {
          assert.equal(
            comparisonIdentity({ ...row.definition, ...c.settings }),
            c.caseId,
            "Report case pin or settings changed",
          );
          if (c.javaSeries) {
            assert.ok(
              row.javaSeries && c.native,
              "An asserted pair needs a measured native basis",
            );
            assert.equal(c.javaSeries.caseId, row.javaSeries.caseId);
            assert.equal(c.javaSeries.executionId, row.javaSeries.executionId);
            const issue = managerLoadPairIssue(
              index,
              c.executionId,
              row.javaSeries.executionId,
              envelopeId,
            );
            assert.ok(!issue, issue);
            assert.equal(
              nativeReportBasis({ ...row.definition, ...c.settings }, c.native),
              row.javaSeries.basis,
              "Java series differs from the case input or native model facts",
            );
          }
          if (c.sourceThroughLoad) {
            const source = c.sourceThroughLoad;
            const execution = index.executions[c.executionId];
            assert.ok(execution, "Unknown JS source-through-load execution");
            assert.deepEqual(
              index.protocols[execution.protocol]?.sourceThroughLoad,
              source.protocol,
              "Unpinned JS source-through-load protocol",
            );
            assert.ok(
              typeof source.work?.status === "string",
              "Missing verified source-through-load work disposition",
            );
            reportSourceLoadSummary(
              { ...source.trials, protocol: source.protocol },
              row.definition,
              "js",
            );
            if (source.javaSeries) {
              assert.equal(
                sourcePairIssue(row, c, {
                  recordedClaim: true,
                }),
                null,
                "Unqualified Java source-through-load pair",
              );
              assert.equal(
                source.javaSeries.caseId,
                row.javaSourceThroughLoad.caseId,
              );
              assert.equal(
                source.javaSeries.executionId,
                row.javaSourceThroughLoad.executionId,
              );
            }
          }
          verifyBenchmark(c, row.definition, nativeSeries);
          assertAttestedCase(index, c);
        } else {
          assert.ok(
            Object.hasOwn(index.apiMethods, c.method) &&
              Object.hasOwn(index.apiMethods, row.javaMethod),
            "Missing API method identity",
          );
          assert.equal(
            comparisonIdentity({
              ...c.operation,
              input: id,
              behaviorProfileId: c.profile,
            }),
            c.caseId,
            "API operation differs from case ID",
          );
        }
      }
      loaded[family].push(row);
    }
  }
  if (selection?.changes) {
    const selected = new Set([
      editionIndex,
      ...["ontologies", "api"].flatMap((family) =>
        index[family].map((id) => reportShardPath(family, id)),
      ),
    ]);
    for (const file of Object.keys(selection.changes))
      assert.ok(selected.has(file), "Unselected evidence in report changes");
  }
  for (const [id, subject] of Object.entries(index.subjects)) {
    assert.equal(comparisonIdentity(subject), id, "Subject identity changed");
    assert.match(subject.commit, gitCommit);
  }
  return { snapshot: loaded, envelopeId, sourcePairIssue, trialsAttested };
}

/** Replay compact edition changes in memory without publishing a selection. */
export function replaySelection(snapshot, repository = reportRepository) {
  const { javascriptComparison, ...index } = snapshot.index;
  const records = new Map([[editionIndex, index]]);
  for (const family of ["ontologies", "api"]) {
    assert.deepEqual(
      index[family],
      snapshot[family].map((r) => r.id),
    );
    for (const row of snapshot[family])
      records.set(reportShardPath(family, row.id), row);
  }
  return buildSelection(
    repository,
    snapshot.selection.baseCommit,
    records,
    javascriptComparison,
  );
}

/** Export a standalone selection with local links. Write the index last. */
export async function stageComparisonReport(
  directory,
  { index, ontologies, api, attachments = new Map() },
  { repository = reportRepository } = {},
) {
  const policies = reviewedReportSourceTexts(repository);
  assertPublicReportText(index, policies);
  for (const [family, shards] of [
    ["ontologies", ontologies],
    ["api", api],
  ]) {
    assert.deepEqual(
      index[family],
      shards.map((s) => s.id),
      "Selection and shard order differ",
    );
    await mkdir(join(directory, "evidence", family), { recursive: true });
    for (const shard of shards) {
      const target = join(directory, reportShardPath(family, shard.id));
      assertPublicReportText(shard, policies);
      await writeFile(target, JSON.stringify(shard, null, 2) + "\n", {
        flag: "wx",
      });
    }
  }
  for (const [path, bytes] of attachments) {
    assert.match(path, /^evidence\/methods\/[a-z0-9-]+\.patch$/u);
    const destination = join(directory, path);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, bytes, { flag: "wx" });
  }
  await writeFile(
    join(directory, editionIndex),
    JSON.stringify(index, null, 2) + "\n",
    { flag: "wx" },
  );
}
