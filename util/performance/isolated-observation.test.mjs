import assert from "node:assert/strict";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import {
  isolatedObservation,
  readIsolatedObservation,
} from "./isolated-observation.mjs";

function pin(name, hex) {
  return { name, sha256: hex.repeat(64), byteLength: 123 };
}

function example(engine) {
  const definition = { scenario: "direct-load", imports: [] };
  const caseId = comparisonIdentity(definition);
  const executionId = "1".repeat(64);
  const sampleId = engine + "-cold-0";
  const js = engine === "js";
  const verifiedProfiles = js
    ? [
        pin(sampleId + "-load.heapprofile", "a"),
        pin(sampleId + ".heapprofile", "b"),
      ]
    : [];
  const slot = {
    engine,
    caseId,
    sampleId,
    clock: "manager-load",
    mode: "cold",
    protocol: { warmups: 2, repetitions: 4, coldSamples: 3 },
  };
  return {
    context: {
      slot,
      definition,
      executionId,
      verifiedProfiles,
      position: 0,
      attempt: 1,
      previousFinishMs: 99,
      isolatedLoad: {
        engines: [engine],
        sourceTransport: "auto",
        allocationProfile: js,
        materializeAxioms: true,
      },
    },
    sample: {
      caseId,
      executionId,
      sampleId,
      kind: "sample",
      status: "completed",
      workerWindow: { startedAtMs: 100, finishedAtMs: 101 },
      checkpoints: ["before", "after", "materialized"].map((phase, i) => ({
        phase,
        rssBytes: 11,
        peakRssBytes: 12 + i,
        heapUsedBytes: 6,
        heapTotalBytes: 8,
        ...(js && { externalBytes: 3, arrayBufferBytes: 1 }),
      })),
      networkAttempts: 0,
      axioms: 3,
      wallNanos: [17],
      witness: {
        identity: { ontologyIRI: "urn:private", versionIRI: null },
        axioms: 3,
        ontologyAnnotations: 1,
        imports: [],
      },
      ...(js && {
        sourceTransport: "stream",
        allocationProfile: verifiedProfiles[0],
      }),
    },
  };
}

test("isolated cold loads retain the native clock and distinct peak", () => {
  for (const engine of ["js", "java"]) {
    const { sample, context } = example(engine);
    const row = isolatedObservation(sample, context);
    assert.deepEqual(row.sample.wallNanos, [17]);
    assert.equal(row.sample.checkpoints[1].peakRssBytes, 13);
    assert.equal(row.isolated.materialized.peakRssBytes, 14);
    const json = JSON.stringify(row);
    assert.doesNotMatch(json, /private|heapprofile/u);
    assert.deepEqual(
      readIsolatedObservation(JSON.parse(json), context, sample.witness),
      sample,
    );
    assert.throws(() =>
      readIsolatedObservation(row, context, {
        ...sample.witness,
        imports: ["urn:other"],
      }),
    );
    row.isolated.materialized.peakRssBytes = 12;
    assert.throws(() => readIsolatedObservation(row, context, sample.witness));
    context.isolatedLoad.materializeAxioms = false;
    assert.throws(() => isolatedObservation(sample, context));
    sample.checkpoints.pop();
    assert.equal(
      isolatedObservation(sample, context).isolated.materialized,
      undefined,
    );
  }
});

test("profile roles and private witnesses cannot be replaced by arbitrary fields", () => {
  const { sample, context } = example("js");
  const row = isolatedObservation(sample, context);
  assert.deepEqual(
    row.isolated.profiles.map((profile) => profile.kind),
    ["live", "exit"],
  );
  for (const change of [
    { witness: { ...sample.witness, note: "private" } },
    { networkAttempts: 1 },
    { allocationProfile: context.verifiedProfiles[1] },
    { sourceTransport: "file-stream" },
  ])
    assert.throws(() => isolatedObservation({ ...sample, ...change }, context));
  row.isolated.profiles[1].path = "private";
  assert.throws(() => readIsolatedObservation(row, context, sample.witness));
  context.verifiedProfiles.reverse();
  assert.throws(() => isolatedObservation(sample, context));
});

test("a failed materialization retains Java's witness and checkpoint prefix", () => {
  const { sample, context } = example("java");
  delete sample.axioms;
  delete sample.networkAttempts;
  Object.assign(sample, {
    status: "failed",
    phase: "public-load",
    category: "IllegalStateException",
    message: "private",
    wallNanos: [],
  });
  const row = isolatedObservation(sample, context);
  assert.doesNotMatch(JSON.stringify(row), /private/u);
  const raw = readIsolatedObservation(row, context, sample.witness);
  assert.equal(raw.status, "failed");
  assert.deepEqual(raw.witness, sample.witness);
  assert.deepEqual(raw.wallNanos, []);
  delete sample.witness;
  delete sample.phase;
  delete sample.wallNanos;
  sample.kind = "worker-error";
  sample.checkpoints.length = 1;
  const prefix = isolatedObservation(sample, context);
  assert.deepEqual(
    readIsolatedObservation(prefix, context).checkpoints,
    sample.checkpoints,
  );
  sample.checkpoints[0].phase = "after";
  assert.throws(() => isolatedObservation(sample, context));
});
