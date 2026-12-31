import assert from "node:assert/strict";
import {
  comparisonIdentity as digest,
  comparisonStageFailure,
} from "../owlapi-reference/comparison-evidence.mjs";
import { blockObservation } from "./block-observation.mjs";
import { privateBlockReceipt, restoreBlockSample } from "./block-receipts.mjs";

function example(scenario = "direct-load") {
  const definition = { scenario, imports: [{ documentIRI: "urn:original" }] };
  const caseId = digest(definition);
  const executionId = digest("execution");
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
      caseId,
      executionId,
      sampleId,
      kind: "sample",
      status: "completed",
      workerWindow: { startedAtMs: 100, finishedAtMs: 101 },
      checkpoints: [],
      networkAttempts: 0,
      wallNanos: [12, 14],
      axioms: 3,
    },
  };
}

const wire = (value) => JSON.parse(JSON.stringify(value));

function roundTrip({ sample, context }) {
  const pins = {
    dispatchSha256: digest("dispatch"),
    sampleSha256: digest(sample),
  };
  const row = wire(blockObservation(sample, context));
  const receipt = wire(privateBlockReceipt(sample, row, context, pins));
  const replay = (delta = {}, changed = pins) =>
    restoreBlockSample(row, context, { ...receipt, ...delta }, changed);
  const original = replay();
  assert.deepEqual(original, sample);
  assert.deepEqual(blockObservation(original, context), row);
  assert.equal(digest(original), pins.sampleSha256);
  assert.throws(() => replay({ unknown: true }));
  assert.throws(() => replay({}, { ...pins, dispatchSha256: digest("other") }));
  assert.throws(() => replay({}, { ...pins, sampleSha256: digest("other") }));
  return { pins, receipt, row, replay };
}

test("manager and balanced source observations retain no second readings", () => {
  for (const engine of ["js", "java"]) {
    const input = example();
    const { context, sample } = input;
    const { slot } = context;
    slot.engine = engine;
    sample.sampleId = slot.sampleId = engine + "-warm-0";
    const { receipt, row, replay, pins } = roundTrip(input);
    assert.deepEqual(Object.keys(receipt).sort(), [
      "sampleSha256",
      "scopeSha256",
    ]);
    row.sample.wallNanos.reverse();
    const scopeSha256 = digest({ dispatchSha256: pins.dispatchSha256, row });
    assert.throws(() => replay({ scopeSha256 }));
    const clock = "source-through-load";
    const transport = engine === "java" ? "file-stream" : "eager-string";
    context.transport = transport;
    sample.sampleId = slot.sampleId = "block-1-b-0";
    Object.assign(slot, {
      clock,
      block: 1,
      variant: "B",
      process: 0,
      protocol: { ...slot.protocol, clock },
    });
    Object.assign(sample, {
      clock,
      clockSource:
        engine === "java" ? "System.nanoTime" : "process.hrtime.bigint",
      sourceTransport: {
        root: transport,
        imports: [{ documentIRI: "urn:original", transport }],
      },
      sourceToLoadNanos: [13, 16],
      sourceToLoadRefusalNanos: [],
    });
    assert.deepEqual(Object.keys(roundTrip(input).receipt).sort(), [
      "sampleSha256",
      "scopeSha256",
    ]);
  }
});

test("checkpoint absence and an empty worker prefix are distinct", () => {
  const input = example();
  const { sample } = input;
  delete sample.axioms;
  delete sample.networkAttempts;
  delete sample.wallNanos;
  Object.assign(sample, {
    kind: "worker-error",
    status: "failed",
    category: 123,
    message: "private",
  });
  const empty = roundTrip(input);
  assert.throws(() => empty.replay({ absentCheckpoints: true }));
  delete sample.checkpoints;
  const absent = roundTrip(input);
  assert.deepEqual(empty.row, absent.row);
  assert.equal(absent.receipt.absentCheckpoints, true);
  assert.throws(() => absent.replay({ absentCheckpoints: false }));
});

test("a terminal refusal cannot override a reading or borrow a guessed category", () => {
  const input = example();
  const { sample, context } = input;
  delete sample.axioms;
  context.expectedRefusal = "Error";
  const cause = Object.assign(Error("private"), { iri: "x".repeat(4097) });
  Object.assign(
    sample,
    comparisonStageFailure(
      "public-load",
      Error("private".repeat(900), { cause }),
    ),
    { wallNanos: [], refusalNanos: [5, 6] },
  );
  const { receipt, replay, row } = roundTrip(input);
  assert.ok(!JSON.stringify(row).includes("private"));
  const { failure } = receipt;
  for (const delta of [
    { category: undefined },
    { message: "changed" },
    { refusalNanos: [5, 6] },
    { details: { wallNanos: 4 } },
    { causes: [{ ...failure.causes[0], unexpected: true }] },
  ])
    assert.throws(() => replay({ failure: { ...failure, ...delta } }));
  sample.workerWindow.extra = 1;
  assert.throws(() => roundTrip(input));
});

test("retry parser categories stay public, terminal diagnostics stay private", () => {
  const input = example("strict-first");
  const { sample } = input;
  const errors = ["OWL_SYNTAX_ERROR", "RESOURCE_LIMIT_EXCEEDED"].map((code) =>
    Object.assign(Error("private " + code), { code }),
  );
  const error = Object.assign(new AggregateError(errors, "private"), {
    code: "UNPARSABLE_ONTOLOGY",
  });
  const retry = {
    parsingMode: "strict",
    ...comparisonStageFailure("load", error),
  };
  const terminal = {
    parsingMode: "compatible",
    ...comparisonStageFailure("load", error),
  };
  delete sample.axioms;
  delete sample.networkAttempts;
  Object.assign(sample, comparisonStageFailure("public-load", error), {
    wallNanos: [12],
    loadSequences: [
      [retry, { parsingMode: "compatible", status: "completed" }],
      [retry, terminal],
    ],
  });
  const { receipt, row, replay } = roundTrip(input);
  assert.ok(!JSON.stringify(row).includes("private"));
  assert.equal(receipt.steps.length, 3);
  assert.ok(!Object.hasOwn(receipt.steps[0][2], "category"));
  assert.ok(!Object.hasOwn(receipt.steps[0][2].parserFailures[0], "category"));
  assert.deepEqual(receipt.steps[2][2].parserFailures, terminal.parserFailures);
  assert.throws(() => replay({ steps: receipt.steps.slice(1) }));
  assert.throws(() => replay({ steps: [...receipt.steps].reverse() }));
  const steps = wire(receipt.steps);
  steps[0][2].parserFailures[0].category = errors[0].code;
  assert.throws(() => replay({ steps }));
  retry.parserFailures[0].unknown = "private";
  assert.throws(() => roundTrip(input));
});
