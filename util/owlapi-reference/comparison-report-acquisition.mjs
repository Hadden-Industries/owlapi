import assert from "node:assert/strict";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { comparisonIdentity, sha256 } from "./comparison-evidence.mjs";
import {
  assertMeasurementEnvelope,
  assessCampaignMeasurement,
} from "./comparison-measurement.mjs";
import {
  projectApiWorkload,
  projectOntologyObservation,
  projectBalancedReportObservation,
  readReportFile,
} from "./comparison-report-evidence.mjs";

/** Read a worker JSON file using the filename and digest authenticated by its parent receipt. */
export async function readPinnedReportJson(directory, pin, name) {
  assert.ok(/^[a-z0-9][a-z0-9._-]*$/iu.test(name), "Unsafe receipt filename");
  assert.equal(pin.name, name);
  const file = join(directory, name);
  assert.ok(
    (await lstat(file)).isFile(),
    "Expected a regular comparison result",
  );
  const bytes = await readFile(file);
  assert.equal(bytes.length, pin.byteLength, name + " length changed");
  assert.equal(sha256(bytes), pin.sha256, name + " digest changed");
  return JSON.parse(bytes);
}

async function readPinnedCaseResult({ directory, attempt, cases }, caseId) {
  const row = cases.get(caseId);
  assert.ok(row, "Case absent from verified attempt");
  const result = await readPinnedReportJson(
    join(directory, caseId),
    row.receipt,
    "result.json",
  );
  assert.equal(result.caseId, caseId);
  assert.equal(result.executionId, attempt.executionId);
  assert.equal(result.status, row.status);
  assert.deepEqual(result.measures, row.measures);
  return result;
}

/** Recover old worker digests from the pinned case and its exact timing artifacts. */
function legacyReportSamples(run) {
  const performances = new Map();
  const natives = new Map();
  return async (caseId, sampleId) => {
    if (!performances.has(caseId)) {
      const result = await readPinnedCaseResult(run, caseId);
      assert.ok(
        result.performance,
        "Worker receipt has no pinned performance original",
      );
      const performance = await readPinnedReportJson(
        join(run.directory, caseId),
        result.performance,
        "performance.json",
      );
      assert.equal(performance.caseId, caseId);
      assert.equal(performance.executionId, run.attempt.executionId);
      performances.set(caseId, performance);
    }
    const performance = performances.get(caseId);
    let candidates;
    if (sampleId.startsWith("block-")) {
      candidates = performance.balanced?.samples;
    } else {
      const sourceClock = sampleId.startsWith("source-");
      const clock = sourceClock ? performance.sourceThroughLoad : performance;
      const engine = /^(?:source-)?(java|js)-(?:cold|warm)-\d+$/u.exec(
        sampleId,
      )?.[1];
      assert.ok(
        engine && clock,
        "Worker receipt has no matching clock original",
      );
      let series = clock.samples?.[engine];
      const baseline = clock.javaBaseline;
      if (engine === "java" && baseline) {
        assert.equal(
          baseline.caseId,
          caseId,
          "Native worker receipt differs from the original owner",
        );
        if (!natives.has(caseId)) {
          const native = await readPinnedReportJson(
            join(run.directory, caseId),
            baseline.artifact,
            "java-performance.json",
          );
          assert.equal(native.caseId, caseId);
          assert.equal(native.executionId, run.attempt.executionId);
          natives.set(caseId, { artifact: baseline.artifact, native });
        }
        const { artifact, native } = natives.get(caseId);
        assert.deepEqual(
          baseline.artifact,
          artifact,
          "Native worker clocks disagree on the pinned original",
        );
        const original = sourceClock ? native.sourceThroughLoad : native;
        assert.deepEqual(
          original?.protocol,
          clock.protocol,
          "Native worker clock differs from its pinned protocol",
        );
        series = original?.samples;
      }
      candidates = series && [...series.cold, series.warm];
    }
    const matching = candidates?.filter(
      (sample) => sample?.sampleId === sampleId,
    );
    assert.equal(
      matching?.length,
      1,
      "Worker receipt has no unique original sample",
    );
    return matching[0];
  };
}

/** Authenticate the full run/verify roster before admitting an individual observation. */
export async function readVerifiedReportAttempt(directory) {
  const [attempt, report, proof] = await Promise.all(
    ["attempt.json", "report.json", "independent-verification.json"].map(
      (name) => readReportFile(directory, name),
    ),
  );
  assert.equal(report.action, "run");
  assert.equal(proof.action, "verify");
  assert.equal(report.executionId, attempt.executionId);
  assert.equal(proof.executionId, attempt.executionId);
  const {
    candidate,
    oracle,
    node,
    protocols,
    attemptId,
    harnessSha256,
    measurements,
  } = attempt;
  assert.equal(
    comparisonIdentity({
      candidate,
      oracle,
      node,
      protocols,
      attemptId,
      harnessSha256,
      measurements,
    }),
    attempt.executionId,
    "Acquisition identity changed",
  );
  const verified = new Map(proof.cases.map((c) => [c.caseId, c])),
    cases = new Map(report.cases.map((c) => [c.caseId, c]));
  assert.equal(verified.size, proof.cases.length);
  assert.equal(cases.size, report.cases.length);
  assert.equal(cases.size, verified.size);
  assert.deepEqual(
    [...cases.keys()].sort(),
    [...attempt.required].sort(),
    "Incomplete attempt selection",
  );
  assertMeasurementEnvelope(protocols);
  if (proof.measurement) {
    assert.ok(
      protocols.measurement,
      "Host disposition has no attested measurement plan",
    );
    assert.equal(
      proof.measurement.hostEvidenceSha256,
      report.measurementHostSha256,
      "The verified host evidence differs from the original run",
    );
  }
  for (const entry of cases.values()) {
    const witness = verified.get(entry.caseId);
    assert.ok(witness, "Unverified report case");
    assert.equal(witness.input, entry.input);
    assert.equal(witness.status, entry.status);
    assert.deepEqual(witness.measures, entry.measures);
  }
  const balanced = proof.balanced;
  const peakWorkingSet = proof.peakWorkingSet;
  if (balanced) {
    assert.ok(
      cases.has(balanced.caseId),
      "Balanced analysis is outside the verified case roster",
    );
    assert.equal(balanced.mode, protocols.balanced?.plan?.mode);
  }
  if (peakWorkingSet !== undefined) {
    assert.ok(
      protocols.sourceThroughLoad &&
        peakWorkingSet &&
        !Array.isArray(peakWorkingSet) &&
        typeof peakWorkingSet === "object",
      "Peak working-set verdicts require an attested source-through-load attempt",
    );
    assert.ok(
      Object.keys(peakWorkingSet).every((caseId) => cases.has(caseId)),
      "A memory verdict is outside the verified case roster",
    );
  }
  let admissionBudgetMiB;
  let measurementEvidence;
  if (protocols.measurement) {
    const plan = protocols.measurement;
    const seal = await readReportFile(directory, "measurement-host.json");
    const samples = [];
    const recoverSample = legacyReportSamples({ directory, attempt, cases });
    for (const { caseId, sampleId } of plan.roster) {
      assert.match(caseId, /^[a-f0-9]{64}$/u);
      assert.match(sampleId, /^[a-z0-9-]+$/u);
      assert.ok(
        cases.has(caseId),
        "Measurement worker is outside the verified case roster",
      );
      let sample;
      try {
        sample = await readReportFile(
          join(directory, caseId),
          sampleId + "-observed.json",
        );
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        continue;
      }
      assert.equal(sample.caseId, caseId);
      assert.equal(sample.sampleId, sampleId);
      assert.equal(sample.executionId, attempt.executionId);
      const original = await recoverSample(caseId, sampleId);
      const digest = comparisonIdentity(original);
      assert.equal(
        digest,
        sample.sampleSha256,
        "Worker digest differs from the original timing evidence",
      );
      if (Object.hasOwn(sample, "sample"))
        assert.equal(
          comparisonIdentity(sample.sample),
          digest,
          "Embedded worker sample differs from the original timing evidence",
        );
      for (const field of [
        "caseId",
        "executionId",
        "sampleId",
        "status",
        "workerWindow",
      ])
        assert.deepEqual(
          sample[field],
          original[field],
          "Worker receipt differs from the attested sample",
        );
      const {
        caseId: workerCase,
        executionId,
        sampleId: workerSlot,
        status,
        workerWindow,
        sampleSha256,
      } = sample;
      samples.push({
        caseId: workerCase,
        executionId,
        sampleId: workerSlot,
        status,
        workerWindow,
        sampleSha256,
      });
    }
    const caseVerdicts = [...verified.values()].map(
      ({ caseId, status, measures }) => ({
        caseId,
        status,
        performance: measures?.performance ?? null,
      }),
    );
    const rebuilt = assessCampaignMeasurement({
      executionId: attempt.executionId,
      plan,
      seal,
      samples,
      pairedWork: [...verified.values()].every(
        ({ status, measures }) =>
          status === "passed" && measures.performance === "qualified",
      ),
    });
    assert.deepEqual(
      proof.measurement,
      rebuilt,
      "Host disposition differs from the original observations",
    );
    admissionBudgetMiB = seal.original.observations.find(
      ({ kind, status }) => kind === "admission" && status === "admitted",
    )?.budgetMiB;
    measurementEvidence = { seal, workers: samples, cases: caseVerdicts };
  }
  return {
    directory,
    attempt,
    cases,
    measurement: proof.measurement,
    measurementEvidence,
    balanced,
    peakWorkingSet,
    admissionBudgetMiB,
  };
}

/** Convert an already verified ontology attempt to observed facts. Source files stay in the attempt. */
export async function readOntologyReportObservation(
  run,
  caseId,
  subject,
  series,
  paired,
) {
  assert.match(caseId, /^[a-f0-9]{64}$/u);
  const row = run.cases.get(caseId);
  assert.ok(row, "Case absent from verified attempt");
  const directory = join(run.directory, caseId);
  const [definition, result] = await Promise.all([
    readReportFile(directory, "case.json"),
    readPinnedCaseResult(run, caseId),
  ]);
  const [js, native, performance] = await Promise.all([
    readPinnedReportJson(directory, result.js.evidence, "js-load.json"),
    readPinnedReportJson(directory, result.java.evidence, "native-result.json"),
    result.performance
      ? readPinnedReportJson(directory, result.performance, "performance.json")
      : null,
  ]);
  if (performance)
    assert.deepEqual(
      performance.sourceThroughLoad?.protocol,
      run.attempt.protocols.sourceThroughLoad,
      "Source-through-load protocol differs from the verified attempt",
    );
  assert.equal(definition.input.id, row.input);
  if (run.attempt.protocols.reportCampaign) {
    assert.ok(
      result.offline &&
        js.networkRequests?.length === 0 &&
        native.networkAttempts === 0,
      "Campaign observation did not establish offline execution",
    );
    for (const settings of [js.effectiveSettings, native.effectiveSettings]) {
      assert.equal(
        settings?.documentIRI,
        definition.input.documentIRI,
        "Campaign worker used a different document IRI",
      );
      assert.equal(
        settings?.syntax,
        definition.input.syntax,
        "Campaign worker used a different syntax",
      );
    }
    for (const [key, value] of Object.entries(definition.jsLoaderOptions ?? {}))
      assert.deepEqual(
        js.effectiveSettings[key],
        value,
        "Campaign worker used different loader settings",
      );
  }
  if (paired) {
    assert.equal(paired.caseId, caseId);
    assert.equal(paired.executionId, result.executionId);
  }
  const projected = projectOntologyObservation({
    definition,
    result,
    js,
    native,
    performance,
    qualification: paired?.comparison ?? performance?.comparison,
    subject,
    series,
  });
  const plan = run.attempt.protocols.balanced?.plan;
  if (plan?.kind === "js-java")
    projected.observation.balancedTiming = projectBalancedReportObservation({
      plan,
      samples: performance?.balanced?.samples ?? [],
      proof: run.balanced?.caseId === caseId ? run.balanced : null,
      protocol: run.attempt.protocols,
      measurement: run.measurement,
      observation: projected.observation,
      definition,
    });
  return projected;
}

/** Join actual API timing, memory and semantic observations by their independently verified identity. */
export async function readApiReportWorkloads(directory, subject) {
  const { readLinkedHeader, reopenLinkedComparison } =
    await import("../performance/batch-links.mjs");
  const header = await readLinkedHeader(directory);
  const [verified, semantic] = await Promise.all([
    readReportFile(directory, "independent-verification.json"),
    readReportFile(directory, "semantic-witness/api-semantics.json"),
  ]);
  let report, raw;
  if (header) {
    ({ report, raw } = await reopenLinkedComparison(header, semantic));
    assert.deepEqual(verified, {
      action: "verify",
      viewSha256: comparisonIdentity({ ...report, action: "verify" }),
    });
  } else {
    report = await readReportFile(directory, "benchmarks.json");
    const { action: verifiedAction, ...verifiedFacts } = verified;
    const { action: reportAction, ...reportedFacts } = report;
    assert.equal(verifiedAction, "verify");
    assert.equal(reportAction, "run");
    assert.deepEqual(verifiedFacts, reportedFacts, "API verification differs");
  }
  assert.equal(report.mode, "live");
  assert.equal(report.javaBasis.kind, "fresh-observation");
  assert.deepEqual(report.subject.candidate, semantic.subject.candidate);
  assert.equal(report.fixtureSha256, semantic.fixtureSha256);
  assert.equal(report.witnessSha256, comparisonIdentity(semantic));
  const definitions = new Map(report.definitions.map((c) => [c.caseId, c]));
  const witnesses = new Map(
    semantic.cases.map((c) => [c.groupId + "\0" + c.behaviorProfileId, c]),
  );
  assert.equal(witnesses.size, semantic.cases.length);
  const semantics = new Map(
    semantic.definitions.map(({ caseId, ...definition }) => [
      caseId,
      comparisonIdentity(definition),
    ]),
  );
  for (const c of witnesses.values())
    assert.equal(
      semantics.get(c.caseId),
      c.caseId,
      "API witness definition changed",
    );
  const pins = new Map(
      (header ? [] : report.memoryReceipts).map((p) => [p.name, p]),
    ),
    workloads = [];
  assert.equal(typeof report.memoryProtocol.supported, "boolean");
  if (!report.memoryProtocol.supported)
    assert.equal(
      pins.size,
      0,
      "Unexpected memory sample for unsupported sampler",
    );
  for (const [group, cases] of Map.groupBy(report.cases, (c) => c.input)) {
    const name = group + ".json",
      pin = pins.get(name);
    if (report.memoryProtocol.supported)
      assert.ok(header ? raw.has(group) : pin, "Missing API memory receipt");
    const memory = raw?.has(group)
      ? {
          input: group,
          executionId: report.memoryProtocol.executionId,
          samples: raw.get(group),
        }
      : pin
        ? await readPinnedReportJson(join(directory, "memory"), pin, name)
        : null;
    if (memory)
      assert.equal(memory.executionId, report.memoryProtocol.executionId);
    workloads.push(
      projectApiWorkload(cases, definitions, witnesses, memory, subject),
    );
  }
  const method = {
    timeHarness: report.subject.harnessSha256,
    behaviorHarness: semantic.subject.harnessSha256,
    semanticGenerator: semantic.evidence.harnessSha256,
    semanticSink: semantic.evidence.sinkSha256,
    memoryProtocol: report.memoryProtocol,
    limits: report.limits,
    ...(header && {
      comparisonMemory: report.comparisonMemory,
      budget: report.budget,
    }),
    javaBasis: report.javaBasis.kind,
    jdk: comparisonIdentity(report.javaBasis.jdk),
    javascript: report.javascript,
    fixtureGenerator: report.fixtureGeneratorSha256,
    fixture: report.fixtureSha256,
    semanticInputs: semantic.evidence.inputSha256,
  };
  const methodId = comparisonIdentity(method);
  for (const workload of workloads) {
    workload.javaMethod = methodId;
    for (const slot of workload.cases) slot.method = methodId;
  }
  return { report, semantic, workloads, method, methodId };
}
