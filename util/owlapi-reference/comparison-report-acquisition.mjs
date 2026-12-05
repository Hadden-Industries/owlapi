import assert from "node:assert/strict";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { comparisonIdentity, sha256 } from "./comparison-evidence.mjs";
import { assessCampaignMeasurement } from "./comparison-measurement.mjs";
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
  if (protocols.measurement) {
    const plan = protocols.measurement;
    const seal = await readReportFile(directory, "measurement-host.json");
    const samples = [];
    for (const { caseId, sampleId } of plan.roster) {
      assert.match(caseId, /^[a-f0-9]{64}$/u);
      assert.match(sampleId, /^[a-z0-9-]+$/u);
      assert.ok(
        cases.has(caseId),
        "Measurement worker is outside the verified case roster",
      );
      try {
        const sample = await readReportFile(
          join(directory, caseId),
          sampleId + "-observed.json",
        );
        assert.equal(sample.caseId, caseId);
        assert.equal(sample.sampleId, sampleId);
        if (protocols.sourceThroughLoad)
          assert.ok(
            sample.sample,
            "Source-through-load measurement has no attested worker sample",
          );
        if (sample.sample) {
          assert.equal(comparisonIdentity(sample.sample), sample.sampleSha256);
          for (const field of [
            "caseId",
            "executionId",
            "sampleId",
            "status",
            "workerWindow",
          ])
            assert.deepEqual(
              sample[field],
              sample.sample[field],
              "Worker receipt differs from the attested sample",
            );
        }
        samples.push(sample);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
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
  }
  return {
    directory,
    attempt,
    cases,
    measurement: proof.measurement,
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
    readPinnedReportJson(directory, row.receipt, "result.json"),
  ]);
  assert.equal(result.executionId, run.attempt.executionId);
  assert.equal(result.status, row.status);
  assert.deepEqual(result.measures, row.measures);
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
  const [report, verified, semantic] = await Promise.all(
    [
      "benchmarks.json",
      "independent-verification.json",
      "semantic-witness/api-semantics.json",
    ].map((name) => readReportFile(directory, name)),
  );
  const { action: verifiedAction, ...verifiedFacts } = verified;
  const { action: reportAction, ...reportedFacts } = report;
  assert.equal(verifiedAction, "verify");
  assert.equal(reportAction, "run");
  assert.deepEqual(verifiedFacts, reportedFacts, "API verification differs");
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
  const pins = new Map(report.memoryReceipts.map((p) => [p.name, p])),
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
      assert.ok(pin, "Missing API memory receipt");
    const memory = pin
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
