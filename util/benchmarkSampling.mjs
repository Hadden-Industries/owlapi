import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { cpus, release, totalmem } from "node:os";
import { performance } from "node:perf_hooks";
import process from "node:process";
import {
  groupedMedian,
  parserGateExitCode,
  summarizeParserProgram,
} from "./owlapi-reference/comparison-statistics.mjs";
import { assertQuiescentMachine } from "./benchmarkEnvironment.mjs";

const benchmarkPolicy = JSON.parse(
  readFileSync(
    new URL(
      "../docs/performance/parser-benchmark-policy.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
export const RUN_COUNT = benchmarkPolicy.measuredRuns;
export const WARMUP_COUNT = benchmarkPolicy.warmupRuns;
export const SAMPLE_INTERVAL_MS = 5;
export {
  parserMedian as median,
  medianEventLoopTimes,
} from "./owlapi-reference/comparison-statistics.mjs";

// A group is one batch. Its consumption count verifies the work, never a
// denominator for converting the measured wall time into per-call timings.
export async function sampleGroupedBatch({
  id,
  category,
  behaviorProfileId,
  operation,
  warmupCount,
  runCount,
  observe,
}) {
  const record = (phase, index, count, measurement) =>
    observe({
      id,
      behaviorProfileId,
      phase,
      index,
      consumed: { unit: "verification-count", count },
      measurement,
    });

  if (typeof globalThis.gc === "function") globalThis.gc();
  const firstUseStarted = performance.now();
  const verificationCount = await operation();
  const firstUseWallMs = performance.now() - firstUseStarted;
  if (observe)
    await record("first-use", 0, verificationCount, { wallMs: firstUseWallMs });

  for (let index = 0; index < warmupCount; index += 1) {
    const count = await operation();
    if (observe) await record("warmup", index, count, null);
  }

  const measurements = [];
  for (let index = 0; index < runCount; index += 1) {
    if (typeof globalThis.gc === "function") globalThis.gc();
    const beforeHeap = process.memoryUsage().heapUsed;
    const start = performance.now();
    const count = await operation();
    const wallMs = performance.now() - start;
    const afterHeap = process.memoryUsage().heapUsed;
    if (count !== verificationCount) {
      throw new Error(
        `Non-deterministic verification count for ${id} (${behaviorProfileId}): ${count} !== ${verificationCount}`,
      );
    }
    const sampledHeapDeltaBytes = afterHeap - beforeHeap;
    measurements.push({ wallMs, sampledHeapDeltaBytes });
    if (observe)
      await record("measured", index, count, { wallMs, sampledHeapDeltaBytes });
  }

  return {
    id,
    category,
    verificationCount,
    firstUseWallMs,
    measurements,
    median: groupedMedian("js", measurements, runCount),
  };
}

/** Preserved sampling mode used by benchmark-owlapi-dl.mjs, benchmark-owlapi-functional.mjs, benchmark-owlapi-krss1.mjs, benchmark-owlapi-krss2.mjs, benchmark-owlapi-manchester.mjs, benchmark-owlapi-owlxml.mjs, benchmark-owlapi-rdf-to-owl.mjs. */
export const sampleHeap = async (operation, consume) => {
  globalThis.gc?.();
  const startHeapBytes = process.memoryUsage().heapUsed;
  let peakHeapBytes = startHeapBytes;
  const sampler = setInterval(() => {
    peakHeapBytes = Math.max(peakHeapBytes, process.memoryUsage().heapUsed);
  }, SAMPLE_INTERVAL_MS);
  const startedAt = performance.now();
  let output;
  try {
    output = await operation();
  } finally {
    clearInterval(sampler);
  }
  const wallMs = performance.now() - startedAt;
  const endHeapBytes = process.memoryUsage().heapUsed;
  peakHeapBytes = Math.max(peakHeapBytes, endHeapBytes);
  consume?.(output);
  return {
    wallMs,
    peakHeapBytes,
    peakHeapDeltaBytes: Math.max(0, peakHeapBytes - startHeapBytes),
    retainedHeapDeltaBytes: endHeapBytes - startHeapBytes,
  };
};

// Preserve the final turn for delay and peak sampling. Capture the operation
// boundary first so timer scheduling cannot be mistaken for parser work.
const sampleWithFinalTurn = async (operation, wallAfterHeap, consume) => {
  globalThis.gc?.();
  const startHeapBytes = process.memoryUsage().heapUsed;
  let peakHeapBytes = startHeapBytes;
  let maxEventLoopDelayMs = 0;
  let expectedSampleAt = performance.now() + SAMPLE_INTERVAL_MS;
  const sampler = setInterval(() => {
    const now = performance.now();
    maxEventLoopDelayMs = Math.max(maxEventLoopDelayMs, now - expectedSampleAt);
    expectedSampleAt = now + SAMPLE_INTERVAL_MS;
    peakHeapBytes = Math.max(peakHeapBytes, process.memoryUsage().heapUsed);
  }, SAMPLE_INTERVAL_MS);
  const startedAt = performance.now();
  let operationMs;
  let output;
  try {
    output = await operation();
    operationMs = performance.now() - startedAt;
    await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    clearInterval(sampler);
  }
  // The established JSON-LD wall clock includes the last heap observation.
  let wallMs = wallAfterHeap ? undefined : performance.now() - startedAt;
  const endHeapBytes = process.memoryUsage().heapUsed;
  peakHeapBytes = Math.max(peakHeapBytes, endHeapBytes);
  wallMs ??= performance.now() - startedAt;
  consume?.(output);
  return {
    maxEventLoopDelayMs,
    peakHeapBytes,
    peakHeapDeltaBytes: Math.max(0, peakHeapBytes - startHeapBytes),
    retainedHeapDeltaBytes: endHeapBytes - startHeapBytes,
    wallMs,
    operationMs,
    postOperationMs: wallMs - operationMs,
  };
};

export const sampleJsonLdEventLoop = (operation, consume) =>
  sampleWithFinalTurn(operation, true, consume);
export const sampleEventLoop = (operation, consume) =>
  sampleWithFinalTurn(operation, false, consume);

/** Preserved sampling mode used by benchmark-owlapi-owl-to-rdf.mjs. */
export const sampleObservedHeap = async (operation, consume) => {
  globalThis.gc?.();
  const startHeapBytes = process.memoryUsage().heapUsed;
  let peakHeapBytes = startHeapBytes;
  const observeHeap = () => {
    peakHeapBytes = Math.max(peakHeapBytes, process.memoryUsage().heapUsed);
  };
  const startedAt = performance.now();
  const outputQuads = await operation(observeHeap);
  const wallMs = performance.now() - startedAt;
  const endHeapBytes = process.memoryUsage().heapUsed;
  peakHeapBytes = Math.max(peakHeapBytes, endHeapBytes);
  consume?.(outputQuads);
  return {
    outputQuads,
    wallMs,
    peakHeapBytes,
    peakHeapDeltaBytes: Math.max(0, peakHeapBytes - startHeapBytes),
    retainedHeapDeltaBytes: endHeapBytes - startHeapBytes,
  };
};

/** Preserved sampling mode used by benchmark-owlapi-rdfxml.mjs. */
export const sampleHeapWallLast = async (operation, consume) => {
  const { wallMs, ...heap } = await sampleHeap(operation, consume);
  return { ...heap, wallMs };
};

const parserSamplers = new Map([
  ["heap-wall-last", sampleHeapWallLast],
  ["heap", sampleHeap],
  ["observed-heap", sampleObservedHeap],
  ["event-loop", sampleEventLoop],
  ["jsonld-event-loop", sampleJsonLdEventLoop],
]);

// Retain first use and warmups for the common record path, without adding
// another await to the operation or including projection in its clock.
export async function runParserProgram(
  setup,
  {
    check = assertQuiescentMachine,
    samplers = parserSamplers,
    observe,
    reportProof,
  } = {},
) {
  await check();
  const program = setup();
  const { sampling, fixture, protocol, inputSha256, firstUse, workloads } =
    program;
  const sample = samplers.get(sampling);
  if (!sample) throw new Error("Unsupported parser sampling protocol");
  const observations = [];
  const take = async (
    { id, operation, unit, chunkSize, inputBytes, shape },
    phase,
    index,
  ) => {
    let count;
    const measurement = await sample(operation, (value) => {
      // Count input only after successful reconstruction, without retaining
      // the translated ontology through the final heap observation.
      count = unit === "input-quads" ? shape.quads : value;
    });
    if (!Number.isSafeInteger(count) || count <= 0)
      throw new Error("Missing parser consumption evidence");
    const observation = {
      ...(shape === undefined ? {} : { shape }),
      ...(phase === "first-use" || inputBytes === undefined
        ? {}
        : { inputBytes }),
      ...(chunkSize === undefined ? {} : { chunkSize }),
      id,
      phase,
      index,
      measurement,
      consumed: { unit, count },
    };
    if (observe) await observe(observation);
    observations.push(observation);
  };
  if (firstUse) await take(firstUse, "first-use", 0);
  if (program.prepareWorkloads) await program.prepareWorkloads(reportProof);
  for (const workload of workloads) {
    for (let index = 0; index < WARMUP_COUNT; index += 1)
      await take(workload, "warmup", index);
    for (let index = 0; index < RUN_COUNT; index += 1)
      await take(workload, "measured", index);
    if (sampling === "observed-heap") {
      // Keep every sample of the offending group before refusing it.
      const measured = observations.slice(-RUN_COUNT);
      if (
        measured.some(
          ({ measurement }) =>
            measurement.outputQuads !== measured[0].measurement.outputQuads,
        )
      )
        throw new Error(`${workload.id} produced inconsistent dataset sizes`);
    }
  }
  return {
    sampling,
    fixture,
    protocol,
    inputSha256,
    firstUse: firstUse && {
      inputBytes: firstUse.inputBytes,
      measurement: observations[0].measurement,
      path: firstUse.path,
    },
    observations,
  };
}

function parserEnvironment() {
  const packageLock = readFileSync(
    new URL("../package-lock.json", import.meta.url),
  );
  return {
    architecture: process.arch,
    cpu: cpus()[0]?.model,
    logicalCpuCount: cpus().length,
    node: process.version,
    nodeArguments: process.execArgv,
    os: `${process.platform} ${release()}`,
    packageLockSha256: createHash("sha256").update(packageLock).digest("hex"),
    totalMemoryBytes: totalmem(),
  };
}

// Transitional projection for the existing comparison-format reader.
export function parserReport(run) {
  const { fixture, protocol, firstUse } = run;
  const { results, gates } = summarizeParserProgram(run, RUN_COUNT);
  return {
    environment: parserEnvironment(),
    firstUse,
    ...(gates && { gates }),
    measuredOn: new Date().toISOString(),
    protocol: {
      ...protocol,
      aggregation: benchmarkPolicy.aggregation,
      fixture,
      garbageCollectionRequestedBeforeEachRun:
        typeof globalThis.gc === "function",
      ...(run.sampling === "observed-heap"
        ? {}
        : { heapSamplingIntervalMs: SAMPLE_INTERVAL_MS }),
      measuredRuns: RUN_COUNT,
      warmups: WARMUP_COUNT,
    },
    results,
    schemaVersion: 1,
  };
}

export async function printParserProgram(setup) {
  const run = await runParserProgram(setup);
  const report = parserReport(run);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  const exitCode = parserGateExitCode(report);
  if (exitCode !== undefined) process.exitCode = exitCode;
}
