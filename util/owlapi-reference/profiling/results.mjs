// Keep CPU attribution and actual application opens. Uninstrumented trials belong to the shared corpus report.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { jsonFormatOptions } from "@hadden-industries/json-quality";
import { format } from "prettier";
import {
  defaultReportDirectory,
  readComparisonReport,
  reportShardPath,
} from "../comparison-report-evidence.mjs";
const [input, output] = process.argv.slice(2);
if (!input || !output)
  throw Error("Usage: node results.mjs <run directory> <new JSON file>");
const read = (name) =>
  readFile(join(input, name + ".json"), "utf8").then(JSON.parse);
const [cpu, application, report] = await Promise.all([
  read("cpu"),
  read("web-source"),
  readComparisonReport(defaultReportDirectory),
]);
assert.equal(cpu.part, "profile");
assert.equal(application.part, "application-source");
for (const key of ["source", "webvowl", "node", "host"])
  assert.deepEqual(cpu[key], application[key], key);
assert.equal(cpu.javaLock, report.index.javaOracle.sha256);
assert.ok(cpu.jdk?.runtime && cpu.host?.cpu);
const named = {
  H1: "universal-ontology/iso11179-3",
  H2: "universal-ontology/reference-data",
  H3: "universal-ontology/core",
  H4: "universal-ontology/extended",
  O1: "foaf",
  O2: "goodrelations",
  O3: "muto",
  O4: "ontovibe",
  O5: "personasonto",
  O6: "sioc",
};
const profiles = ["java-owlapi-5.5.1", "normative-v1"];
assert.deepEqual(Object.keys(cpu.rows).sort(), Object.keys(named).sort());
assert.deepEqual(
  Object.keys(application.rows).sort(),
  Object.keys(named).filter((id) => id.startsWith("H")),
);
const { cpu: processor, ...hostBasis } = cpu.host;
assert.ok(processor);
function checkExecution({ executionId }) {
  const execution = report.index.executions[executionId];
  assert.equal(execution.node, cpu.node);
  assert.equal(execution.oracle, cpu.javaLock);
  assert.deepEqual(report.index.jdks[execution.jdk], cpu.jdk);
  const measuredHost = report.index.hosts[execution.host];
  for (const [key, value] of Object.entries(hostBasis))
    assert.equal(measuredHost[key], value, key);
  assert.equal(measuredHost.cpuModel, processor);
  const protocol = report.index.protocols[execution.protocol];
  assert.equal(protocol.javaHeapMiB, 2048);
  assert.equal(protocol.nodeHeapMiB, 2048);
}
function cpuSummary(profile) {
  const { iterations, ...stats } = profile;
  assert.equal(
    Object.values(stats.families).reduce((a, b) => a + b, 0),
    stats.totalSamples,
  );
  if (!iterations) return stats;
  const phases = [
    ...new Set(iterations.flatMap((it) => Object.keys(it.phaseMs))),
  ].sort();
  const documents = [
    ...new Set(iterations.flatMap((it) => Object.keys(it.documentMs))),
  ].sort();
  for (const it of iterations) {
    assert.ok(
      Math.abs(
        Object.values(it.phaseMs).reduce((a, b) => a + b, 0) - it.totalMs,
      ) < 0.1,
    );
  }
  return {
    ...stats,
    phases,
    documents,
    iterations: iterations.map((it) => ({
      totalMs: it.totalMs,
      phaseMs: phases.map((key) => it.phaseMs[key] ?? null),
      phaseCalls: phases.map((key) => it.phaseCalls[key] ?? null),
      documentMs: documents.map((key) => it.documentMs[key] ?? null),
    })),
  };
}

const cases = {};
for (const [id, name] of Object.entries(named)) {
  const row = cpu.rows[id];
  const shard = report.ontologies.find((s) => s.id === name);
  assert.equal(row.name, name);
  assert.deepEqual(row.document, shard.definition.input);
  assert.deepEqual(row.imports, shard.definition.imports);
  assert.deepEqual(
    Object.keys(row.engines).sort(),
    ["java", ...profiles].sort(),
  );
  const compatible = profiles.map((profile) =>
    shard.cases.find(
      (c) =>
        c.settings.parsingMode === "compatible" &&
        c.settings.behaviorProfileId === profile,
    ),
  );
  assert.ok(compatible.every(Boolean));
  assert.equal(compatible[0].subject, compatible[1].subject);
  const reference = ({ caseId, executionId }) => ({ caseId, executionId });
  assert.deepEqual(row.series, {
    java: reference(shard.javaSeries),
    ...Object.fromEntries(
      compatible.map((c) => [c.settings.behaviorProfileId, reference(c)]),
    ),
  });
  for (const series of Object.values(row.series)) checkExecution(series);
  const engines = {};
  for (const [engine, profile] of Object.entries(row.engines)) {
    assert.equal(profile.warmups, 2);
    assert.ok(profile.repetitions >= 4 && profile.totalSamples > 0);
    const series =
      engine === "java"
        ? shard.javaSeries
        : compatible[profiles.indexOf(engine)].jsTrials;
    assert.equal(profile.axioms, series.warm.axioms);
    assert.equal(
      (profile.iterations ?? profile.windowsMs).length,
      profile.repetitions,
    );
    engines[engine] = cpuSummary(profile);
  }
  cases[id] = {
    id: name,
    evidence: reportShardPath("ontologies", name),
    series: row.series,
    profile: engines,
  };
  if (application.rows[id]) {
    const app = application.rows[id];
    assert.equal(app.name, name);
    assert.deepEqual(app.document, row.document);
    assert.deepEqual(app.imports, row.imports);
    assert.deepEqual(Object.keys(app.engines).sort(), ["locked", "source"]);
    for (const [key, observed] of Object.entries(app.engines)) {
      assert.equal(observed.operation, "open-owl-model");
      assert.equal(observed.runs.length, 4);
      assert.ok(
        key === "source"
          ? observed.owlapi === "SOURCE"
          : /^\d+\.\d+\.\d+/u.test(observed.owlapi),
      );
      assert.equal(observed.inputBytes, row.document.byteLength);
      assert.ok(
        observed.runs.every(
          (r) =>
            r.totalMs > 0 &&
            r.previewMs > 0 &&
            r.occurrences > 0 &&
            /^[a-f0-9]{64}$/u.test(r.viewSha256) &&
            !r.error,
        ),
      );
    }
    const fingerprints = Object.fromEntries(
      Object.entries(app.engines).map(([engine, samples]) => {
        const hashes = new Set(samples.runs.map((r) => r.viewSha256));
        return [engine, hashes];
      }),
    );
    const stable = Object.values(fingerprints).every((s) => s.size === 1);
    cases[id].inspection = !stable
      ? "varied-between-opens"
      : [...fingerprints.locked][0] === [...fingerprints.source][0]
        ? "match"
        : "different";
    cases[id].application = app.engines;
  }
}
const evidence = {
  schemaVersion: 2,
  observedOn: cpu.observedOn,
  subjects: {
    owlapiSource: cpu.source,
    webvowl: cpu.webvowl,
    node: cpu.node,
    jdk: cpu.jdk,
    javaClasspathLockSha256: cpu.javaLock,
  },
  host: cpu.host,
  protocol: {
    mode: "compatible",
    javaMaxHeapMiB: 2048,
    nodeMaxOldSpaceMiB: 2048,
    v8SamplingIntervalUs: 500,
    jfrExecutionSamplePeriodMs: 2,
    applicationOpensPerWorker: 4,
  },
  cases,
};
const formatted = await format(
  JSON.stringify(evidence),
  await jsonFormatOptions(),
);
assert.deepEqual(JSON.parse(formatted), evidence);
await writeFile(output, formatted, { flag: "wx" });
