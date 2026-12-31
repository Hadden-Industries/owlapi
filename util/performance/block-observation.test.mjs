import assert from "node:assert/strict";
import {
  comparisonIdentity,
  comparisonStageFailure,
} from "../owlapi-reference/comparison-evidence.mjs";
import { reportSourceLoadSummary } from "../owlapi-reference/comparison-performance.mjs";
import { plannedLoadWorkers } from "./pairing.mjs";
import {
  blockObservation,
  readBlockObservation,
} from "./block-observation.mjs";

function example(scenario = "direct-load") {
  const definition = {
    scenario,
    imports: [{ documentIRI: "urn:private" }],
  };
  const caseId = comparisonIdentity(definition);
  const executionId = "1".repeat(64);
  const sampleId = "js-warm-0";
  const slot = {
    caseId,
    sampleId,
    engine: "js",
    mode: "warm",
    clock: "manager-load",
    protocol: { warmups: 1, repetitions: 2 },
  };
  return {
    context: {
      slot,
      definition,
      executionId,
      position: 2,
      attempt: 1,
      previousFinishMs: 99,
    },
    sample: {
      kind: "sample",
      status: "completed",
      executionId,
      caseId,
      sampleId,
      workerWindow: { startedAtMs: 100, finishedAtMs: 101 },
      checkpoints: [],
      networkAttempts: 0,
      wallNanos: [12, 14],
      axioms: 3,
    },
  };
}

test("bind a warm series to one dispatch and preserve its raw ordered readings", () => {
  const { sample, context } = example();
  const row = blockObservation(sample, context);
  assert.deepEqual(
    readBlockObservation(JSON.parse(JSON.stringify(row)), context),
    sample,
  );
  sample.wallNanos.reverse();
  assert.deepEqual(row.sample.wallNanos, [12, 14]);
  for (const change of [
    { position: 1 },
    { attempt: 2 },
    { unit: "ms" },
    { warmups: 2 },
    { repetitions: 1 },
    { sample: { ...row.sample, message: "private" } },
  ])
    assert.throws(() => readBlockObservation({ ...row, ...change }, context));
  for (const change of [
    { executionId: "2".repeat(64) },
    { caseId: undefined },
    { sampleId: "java-warm-0" },
    { attempt: 2 },
    { wallNanos: [1] },
    { wallNanos: [1, 0] },
    { wallNanos: [1, 1.5] },
    { wallNanos: [1000000, 1000001] },
    { workerWindow: { startedAtMs: 98, finishedAtMs: 101 } },
    { workerWindow: { startedAtMs: 102, finishedAtMs: 101 } },
    { loadSequences: [] },
  ])
    assert.throws(() => blockObservation({ ...sample, ...change }, context));
});

test("native source slots preserve the historical clock and Java series reader", () => {
  const { sample, context } = example();
  const performanceProtocol = { coldSamples: 1, warmups: 1, repetitions: 2 };
  const protocol = {
    ...performanceProtocol,
    clock: "source-through-load",
    javaTransport: "file-stream",
    jsTransport: "auto",
  };
  const { groups } = plannedLoadWorkers(sample.caseId, {
    performanceProtocol,
    sourceTiming: protocol,
  });
  const point = {
    phase: "before",
    rssBytes: 2,
    peakRssBytes: 4,
    heapUsedBytes: 1,
    heapTotalBytes: 2,
  };
  const [cold, warm] = groups.slice(2).map(({ positions }, index) => {
    const slot = positions[1];
    const cursor = { ...context, slot, position: 5 + 2 * index };
    const native = {
      ...sample,
      sampleId: slot.sampleId,
      checkpoints: index ? [] : [point, { ...point, phase: "after" }],
      clock: protocol.clock,
      clockSource: "System.nanoTime",
      sourceTransport: {
        root: "file-stream",
        imports: [{ documentIRI: "urn:private", transport: "file-stream" }],
      },
      wallNanos: index ? [500000, 700000] : [500000],
      sourceToLoadNanos: index ? [600000, 800000] : [600000],
      sourceToLoadRefusalNanos: [],
    };
    const row = blockObservation(native, cursor);
    assert.throws(() =>
      blockObservation(
        { ...native, clockSource: "process.hrtime.bigint" },
        cursor,
      ),
    );
    assert.throws(() =>
      blockObservation(
        {
          ...native,
          sourceToLoadNanos: index ? [1000000, 1000001] : [2000001],
        },
        cursor,
      ),
    );
    return readBlockObservation(JSON.parse(JSON.stringify(row)), cursor);
  });
  const summary = reportSourceLoadSummary(
    { cold: [cold], warm, protocol },
    context.definition,
    "java",
  );
  assert.equal(summary.complete, true);
  assert.equal(summary.warmNs, 700000);
  assert.equal(summary.warmManagerNs, 600000);
});

test("manager refusals retain pinned limits and transport without private failure text", () => {
  const { sample, context } = example();
  context.definition.jsLoaderOptions = { maxInputBytes: 6 };
  sample.caseId = context.slot.caseId = comparisonIdentity(context.definition);
  context.transport = "stream";
  delete sample.axioms;
  Object.assign(
    sample,
    comparisonStageFailure("public-load", Error("private")),
    {
      sourceTransport: "stream",
      documentLimits: { maxInputBytes: 6 },
      refusalNanos: [1, 2],
      wallNanos: [],
    },
  );
  const row = blockObservation(sample, context);
  assert.ok(!JSON.stringify(row).includes("private"));
  assert.deepEqual(readBlockObservation(row, context).refusalNanos, [1, 2]);
  for (const change of [
    { sourceTransport: undefined },
    { sourceTransport: "string" },
    { documentLimits: { maxInputBytes: 7 } },
    { allocationProfile: {} },
    { witness: {} },
  ])
    assert.throws(() => blockObservation({ ...sample, ...change }, context));
  for (const flag of ["loadOnly", "materializeAxioms", "allocationProfile"]) {
    const protocol = { ...context.slot.protocol, [flag]: true };
    assert.throws(() =>
      blockObservation(sample, {
        ...context,
        slot: { ...context.slot, protocol },
      }),
    );
  }
});

test("cold Java retains the OS prefix on worker failure without timing a refusal", () => {
  const { sample, context } = example();
  Object.assign(context.slot, {
    engine: "java",
    mode: "cold",
    sampleId: "java-cold-0",
  });
  const point = {
    phase: "before",
    rssBytes: 2,
    peakRssBytes: 4,
    heapUsedBytes: 1,
    heapTotalBytes: 2,
  };
  sample.sampleId = context.slot.sampleId;
  sample.wallNanos = [10];
  sample.checkpoints = [point, { ...point, phase: "after" }];
  const row = blockObservation(sample, context);
  assert.equal(row.warmups, 0);
  assert.equal(row.repetitions, 1);
  assert.deepEqual(readBlockObservation(row, context), sample);
  sample.checkpoints[1].peakRssBytes = 3;
  assert.throws(() => blockObservation(sample, context));
  sample.checkpoints.pop();
  assert.throws(() => blockObservation(sample, context));
  delete sample.axioms;
  delete sample.networkAttempts;
  delete sample.wallNanos;
  Object.assign(sample, {
    kind: "worker-error",
    status: "failed",
    category: "ABORT_ERR",
    message: "private",
  });
  const partial = blockObservation(sample, context);
  assert.ok(!JSON.stringify(partial).includes("private"));
  const retained = readBlockObservation(partial, context);
  assert.deepEqual(retained.checkpoints, [point]);
  assert.equal(retained.wallNanos, undefined);
  assert.throws(() => blockObservation({ ...sample, wallNanos: [] }, context));
});

test("source block reads its nested clock and mapped imports in the frozen slot", () => {
  const { sample, context } = example();
  const clock = "source-through-load";
  const sampleId = "block-1-b-0";
  context.transport = "eager-string";
  Object.assign(context.slot, {
    clock,
    sampleId,
    block: 1,
    variant: "B",
    process: 0,
    protocol: { warmups: 0, repetitions: 2, clock },
  });
  Object.assign(sample, {
    clock,
    sampleId,
    clockSource: "process.hrtime.bigint",
    sourceTransport: {
      root: "eager-string",
      imports: [{ documentIRI: "urn:private", transport: "eager-string" }],
    },
    sourceToLoadNanos: [13, 16],
    sourceToLoadRefusalNanos: [],
  });
  const row = blockObservation(sample, context);
  assert.ok(!JSON.stringify(row).includes("private"));
  assert.deepEqual(readBlockObservation(row, context), sample);
  assert.throws(() => readBlockObservation({ ...row, variant: "A" }, context));
  for (const change of [
    { clockSource: "System.nanoTime" },
    { sourceToLoadNanos: [13, 13] },
    { sourceTransport: { ...sample.sourceTransport, imports: [] } },
  ])
    assert.throws(() => blockObservation({ ...sample, ...change }, context));
  delete sample.axioms;
  Object.assign(sample, {
    status: "failed",
    phase: "root-acquisition",
    category: "Error",
    message: "private",
    wallNanos: [],
    refusalNanos: [],
    sourceToLoadNanos: [],
    sourceToLoadRefusalNanos: [12, 14],
  });
  context.expectedRefusal = "Error";
  const refusal = blockObservation(sample, context);
  assert.ok(!JSON.stringify(refusal).includes("private"));
  assert.equal(readBlockObservation(refusal, context).category, "Error");
  sample.refusalNanos = [1, 2];
  assert.throws(() => blockObservation(sample, context));
});

test("only a witnessed strict refusal can precede a compatible retry", () => {
  const { sample, context } = example("strict-first");
  const failed = {
    parsingMode: "strict",
    status: "failed",
    phase: "load",
    category: "OWL_SYNTAX_ERROR",
    message: "private",
  };
  sample.loadSequences = [
    [{ parsingMode: "strict", status: "completed" }],
    [failed, { parsingMode: "compatible", status: "completed" }],
  ];
  const row = blockObservation(sample, context);
  assert.ok(!JSON.stringify(row).includes("private"));
  const retained = readBlockObservation(row, context);
  assert.equal(retained.loadSequences[1][0].category, failed.category);
  failed.category = "Error";
  assert.throws(() => blockObservation(sample, context));
  row.sample.loadSequences[1].reverse();
  assert.throws(() => readBlockObservation(row, context));
});
