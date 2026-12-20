import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import process from "node:process";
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
/** Upper middle for even sample counts, without mutating the observations. */
export const median = (values) => {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)];
};

/** Preserved sampling mode used by benchmark-owlapi-dl.mjs, benchmark-owlapi-functional.mjs, benchmark-owlapi-krss1.mjs, benchmark-owlapi-krss2.mjs, benchmark-owlapi-manchester.mjs, benchmark-owlapi-owlxml.mjs, benchmark-owlapi-rdf-to-owl.mjs. */
export const sampleHeap = async (operation) => {
  globalThis.gc?.();
  const startHeapBytes = process.memoryUsage().heapUsed;
  let peakHeapBytes = startHeapBytes;
  const sampler = setInterval(() => {
    peakHeapBytes = Math.max(peakHeapBytes, process.memoryUsage().heapUsed);
  }, SAMPLE_INTERVAL_MS);
  const startedAt = performance.now();
  try {
    await operation();
  } finally {
    clearInterval(sampler);
  }
  const wallMs = performance.now() - startedAt;
  const endHeapBytes = process.memoryUsage().heapUsed;
  peakHeapBytes = Math.max(peakHeapBytes, endHeapBytes);
  return {
    wallMs,
    peakHeapBytes,
    peakHeapDeltaBytes: Math.max(0, peakHeapBytes - startHeapBytes),
    retainedHeapDeltaBytes: endHeapBytes - startHeapBytes,
  };
};

// Preserve the final turn for delay and peak sampling. Capture the operation
// boundary first so timer scheduling cannot be mistaken for parser work.
const sampleWithFinalTurn = async (operation, wallAfterHeap) => {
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
  try {
    await operation();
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

export const sampleJsonLdEventLoop = (operation) =>
  sampleWithFinalTurn(operation, true);
export const sampleEventLoop = (operation) =>
  sampleWithFinalTurn(operation, false);

export const medianEventLoopTimes = (measurements) => ({
  wallMs: median(measurements.map(({ wallMs }) => wallMs)),
  operationMs: median(measurements.map(({ operationMs }) => operationMs)),
  postOperationMs: median(
    measurements.map(({ postOperationMs }) => postOperationMs),
  ),
});

/** Preserved sampling mode used by benchmark-owlapi-owl-to-rdf.mjs. */
export const sampleObservedHeap = async (operation) => {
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
  return {
    outputQuads,
    wallMs,
    peakHeapBytes,
    peakHeapDeltaBytes: Math.max(0, peakHeapBytes - startHeapBytes),
    retainedHeapDeltaBytes: endHeapBytes - startHeapBytes,
  };
};

/** Preserved sampling mode used by benchmark-owlapi-rdfxml.mjs. */
export const sampleHeapWallLast = async (operation) => {
  globalThis.gc?.();
  const startHeapBytes = process.memoryUsage().heapUsed;
  let peakHeapBytes = startHeapBytes;
  const sampler = setInterval(() => {
    peakHeapBytes = Math.max(peakHeapBytes, process.memoryUsage().heapUsed);
  }, SAMPLE_INTERVAL_MS);
  const startedAt = performance.now();
  try {
    await operation();
  } finally {
    clearInterval(sampler);
  }
  const wallMs = performance.now() - startedAt;
  const endHeapBytes = process.memoryUsage().heapUsed;
  peakHeapBytes = Math.max(peakHeapBytes, endHeapBytes);
  return {
    peakHeapBytes,
    peakHeapDeltaBytes: Math.max(0, peakHeapBytes - startHeapBytes),
    retainedHeapDeltaBytes: endHeapBytes - startHeapBytes,
    wallMs,
  };
};
