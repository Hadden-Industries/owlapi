/** Controlled comparison children only. Direct correctness probes
 * have independent startup contracts and do not receive this binding. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { comparisonIdentity, sha256 } from "./comparison-evidence.mjs";
import { consumerEntryArgs } from "../performance/consumer-entry.mjs";
import {
  guardRuntimeResolution,
  RuntimeResolutionError,
  resolutionMonitor,
  resolutionSignals,
} from "../performance/runtime-resolution.mjs";
import {
  restrictWorkerEnvironment,
  workerEnvironment,
} from "../performance/worker-environment.mjs";

async function checked(operation) {
  try {
    return await operation();
  } catch (cause) {
    throw new RuntimeResolutionError("Cannot verify comparison runtime", {
      cause,
    });
  }
}

/** Bind the physical occurrence even when the report describes a comparison
 * subject. Only the index pin and consumer paths cross the worker boundary. */
export function prepareComparisonRuntime(
  installation,
  path = join(
    dirname(installation.consumerDirectory),
    "comparison-runtime.json",
  ),
) {
  return checked(async () => {
    const { verifiedRuntimeFiles, writeRuntimeIndex } =
      await import("../performance/runtime-index.mjs");
    const { consumerDirectory, packageDirectory, controlDigest, runtimeEdges } =
      installation;
    const identity = installation.plan?.packages[0] ?? installation.identity;
    assert.equal(
      packageDirectory,
      join(consumerDirectory, "node_modules", "owlapi"),
    );
    async function inventory() {
      const files = await verifiedRuntimeFiles(
        consumerDirectory,
        controlDigest,
      );
      assert.equal(
        comparisonIdentity(files),
        identity.installed,
        "Changed comparison installation",
      );
      return files;
    }
    const runtimeIndex = await writeRuntimeIndex(
      path,
      await inventory(),
      runtimeEdges,
    );
    return {
      consumerDirectory,
      packageDirectory,
      runtimeIndex,
      check: () =>
        checked(async () => {
          assert.equal(sha256(await readFile(path)), runtimeIndex.sha256);
          await inventory();
        }),
    };
  });
}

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
  { consumerDirectory, packageDirectory, runtimeIndex },
  v8Profile,
) {
  const binding = {
    nodeHeapMiB,
    gc: v8Profile ? false : typeof globalThis.gc === "function",
    v8Profile,
    consumerDirectory,
    packageDirectory,
    runtimeIndex,
  };
  return {
    file: process.execPath,
    args: [
      ...flags(binding, dirname(requestPath), performance),
      ...consumerEntryArgs(
        fileURLToPath(new URL("./run-comparison-js.mjs", import.meta.url)),
        JSON.stringify(binding),
        requestPath,
        resultPath,
      ),
    ],
    options: { cwd: consumerDirectory, env: workerEnvironment() },
    guard: resolutionMonitor(requestPath),
  };
}

export async function protectComparisonJs(
  binding,
  requestPath,
  request,
  resolveImport,
  consumerURL,
) {
  const { cacheDisabled, disableCompileCache, installOfflineClients } =
    await import("../performance/worker-guards.mjs");
  const { stop, watchExit } = resolutionSignals(requestPath, true);
  assert.ok(
    cacheDisabled(),
    "Unexpected comparison compile cache or Node options",
  );
  assert.deepEqual(process.execArgv, [
    ...flags(binding, dirname(requestPath), request.performance),
    ...consumerEntryArgs(process.argv[1]).slice(0, -1),
  ]);
  assert.equal(typeof globalThis.gc === "function", binding.gc);
  restrictWorkerEnvironment();
  disableCompileCache();
  const attempts = installOfflineClients();
  watchExit(() => cacheDisabled() && attempts.length === 0);
  try {
    assert.equal(process.cwd(), binding.consumerDirectory);
    assert.equal(request.consumerDirectory, binding.consumerDirectory);
    assert.equal(request.packageDirectory, binding.packageDirectory);
    assert.equal(typeof resolveImport, "function");
    return {
      attempts,
      resolveImport: guardRuntimeResolution(
        binding,
        stop,
        consumerURL,
        resolveImport,
        (!request.performance &&
          request.functionalWitnessLimit !== undefined) ||
          binding.v8Profile?.witnessOutputBytes !== undefined,
        Boolean(binding.v8Profile),
      ),
    };
  } catch {
    stop();
  }
}
