// Pack the observed samples by input and subject. The normal comparison report has its own selection.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { jsonFormatOptions } from "@hadden-industries/json-quality";
import { format } from "prettier";

const [input, output] = process.argv.slice(2);
if (!input || !output)
  throw Error("Usage: node results.mjs <run directory> <new JSON file>");
const names = [
  "baseline",
  "semantics",
  "cpu",
  "application",
  "app-cpu",
  "web-source",
  "reopen",
  "experiments",
  "combined",
  "candidate-cpu",
];
const files = Object.fromEntries(
  await Promise.all(
    names.map(async (name) => [
      name,
      JSON.parse(await readFile(join(input, name + ".json"), "utf8")),
    ]),
  ),
);
const baseline = files.baseline;
const all = Object.keys(baseline.rows);
const uo = all.filter(
  (id) => files.application.rows[id].application.operation === "open-owl-model",
);
const others = all.filter(
  (id) =>
    files.application.rows[id].application.operation === "open-canonical-model",
);
assert.equal(all.length, 10);
assert.equal(uo.length, 4);
const required = {
  experiments: [...uo, "O2", "O3"],
  combined: uo,
  "candidate-cpu": uo,
  "web-source": uo,
  reopen: others,
};
for (const [name, part] of Object.entries(files)) {
  assert.equal(part.source, baseline.source);
  assert.equal(part.webvowl, baseline.webvowl);
  assert.equal(part.node, baseline.node);
  if (part.javaLock) assert.equal(part.javaLock, baseline.javaLock);
  assert.deepEqual(
    Object.keys(part.rows).sort(),
    (required[name] ?? all).toSorted(),
  );
  for (const [id, r] of Object.entries(part.rows)) {
    assert.deepEqual(r.document, baseline.rows[id].document);
    assert.deepEqual(r.imports, baseline.rows[id].imports);
  }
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

function perEngine(entries, fn) {
  return Object.fromEntries(
    Object.entries(entries).map(([key, value]) => [key, fn(value)]),
  );
}

const docs = {},
  cases = {};
function inputReference(doc) {
  const { ontologyIRI, ...identity } = doc;
  const key = doc.sha256;
  if (docs[key]) assert.deepEqual(identity, docs[key]);
  else docs[key] = identity;
  return ontologyIRI ? { ontologyIRI, sha256: key } : key;
}
for (const id of all) {
  const row = baseline.rows[id];
  for (const series of Object.values(row.engines)) {
    assert.equal(series.warm.length, 1);
    assert.equal(series.warm[0].ms.length, 5);
    assert.equal(series.cold.length, 3);
    assert.ok(
      series.cold.every(
        (s) =>
          s.ms.length === 1 &&
          s.peakBytes > 0 &&
          s.axioms === series.warm[0].axioms,
      ),
    );
  }
  const c = {
    name: row.name,
    root: inputReference(row.document),
    imports: row.imports.map(inputReference),
    load: row.engines,
    structure: files.semantics.rows[id].engines,
    profile: perEngine(files.cpu.rows[id].engines, cpuSummary),
    application: files.application.rows[id].application,
    applicationCpu: cpuSummary(files["app-cpu"].rows[id].application.cpu),
  };
  for (const name of ["experiments", "combined", "web-source"]) {
    if (files[name].rows[id]) c[name] = files[name].rows[id].engines;
  }
  const candidate = files["candidate-cpu"].rows[id];
  if (candidate) c.candidateProfile = perEngine(candidate.engines, cpuSummary);
  if (files.reopen.rows[id]) c.reopen = files.reopen.rows[id].application;
  cases[id] = c;
}
const subjects = {
  owlapiSource: baseline.source,
  webvowl: baseline.webvowl,
  node: baseline.node,
  jdk: baseline.jdk,
  javaClasspathLockSha256: baseline.javaLock,
};
const evidence = {
  schemaVersion: 1,
  observedOn: baseline.observedOn,
  subjects,
  host: baseline.host,
  protocol: {
    scenario: "direct-load",
    mode: "compatible",
    mappedImportsOnly: true,
    heapMiB: 2048,
    warmups: 2,
    warmSamples: 5,
    coldProcesses: 3,
    workingSetUnit: "bytes",
    timeUnit: "ms",
    variantProcessBlocks: 3,
    v8SamplingIntervalUs: 500,
    jfrExecutionSamplePeriodMs: 2,
    applicationRuntime: "Node worker operation",
  },
  documents: docs,
  cases,
};
assert.ok(
  baseline.host?.cpu && /^\d{4}-\d{2}-\d{2}$/u.test(baseline.observedOn),
);
const formatted = await format(
  JSON.stringify(evidence),
  await jsonFormatOptions(),
);
assert.deepEqual(JSON.parse(formatted), evidence);
await writeFile(output, formatted, { flag: "wx" });
