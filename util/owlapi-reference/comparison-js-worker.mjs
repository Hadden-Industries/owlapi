/** Controlled comparison children only. Profilers and correctness probes
 * have independent startup contracts and do not receive this binding. */
import assert from "node:assert/strict";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  resolutionMonitor,
  resolutionSignals,
} from "../performance/runtime-resolution.mjs";
import {
  restrictWorkerEnvironment,
  workerEnvironment,
} from "../performance/worker-environment.mjs";

export function comparisonNodeHeapFlag(heap) {
  if (!Number.isSafeInteger(heap) || heap < 64)
    throw Error("Node heap must be an integer of at least 64 MiB");
  return "--max-old-space-size=" + heap;
}

function flags({ nodeHeapMiB, gc }, directory, performance) {
  assert.equal(typeof gc, "boolean");
  return [
    ...(gc ? ["--expose-gc"] : []),
    comparisonNodeHeapFlag(nodeHeapMiB),
    ...(performance?.allocationProfile
      ? [
          "--heap-prof",
          "--heap-prof-dir=" + directory,
          "--heap-prof-name=" + performance.sampleId + ".heapprofile",
        ]
      : []),
  ];
}

export function comparisonJsWorker(
  requestPath,
  resultPath,
  nodeHeapMiB,
  performance,
) {
  const cwd = dirname(requestPath);
  const binding = { nodeHeapMiB, gc: typeof globalThis.gc === "function" };
  return {
    file: process.execPath,
    args: [
      ...flags(binding, cwd, performance),
      fileURLToPath(new URL("./run-comparison-js.mjs", import.meta.url)),
      JSON.stringify(binding),
      requestPath,
      resultPath,
    ],
    options: { cwd, env: workerEnvironment() },
    guard: resolutionMonitor(requestPath),
  };
}

export async function protectComparisonJs(binding, requestPath, request) {
  const { cacheDisabled, disableCompileCache } =
    await import("../performance/worker-guards.mjs");
  const { watchExit } = resolutionSignals(requestPath, true);
  assert.ok(
    cacheDisabled(),
    "Unexpected comparison compile cache or Node options",
  );
  assert.deepEqual(
    process.execArgv,
    flags(binding, dirname(requestPath), request.performance),
  );
  assert.equal(typeof globalThis.gc === "function", binding.gc);
  restrictWorkerEnvironment();
  disableCompileCache();
  watchExit(cacheDisabled);
}
