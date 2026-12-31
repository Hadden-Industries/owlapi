/** Fresh consumer process. The harness must be loaded before resolution
 * hooks restrict all subsequent imports to the installed runtime graph. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setImmediate } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  loadBenchmarkApi,
  runJsProfileBenchmarks,
} from "../benchmark-owlapi-java-parity.mjs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import { comparisonNodeHeapFlag } from "../owlapi-reference/comparison-job.mjs";
import { performanceWorkerReporter } from "../owlapi-reference/comparison-performance.mjs";
import { batchBinding } from "./batch-progress.mjs";
import { consumerEntryArgs } from "./consumer-entry.mjs";
import { observeProcessQos } from "./process-qos.mjs";
import {
  guardRuntimeResolution,
  resolutionSignals,
} from "./runtime-resolution.mjs";
import { restrictWorkerEnvironment } from "./worker-environment.mjs";
import {
  cacheDisabled,
  disableCompileCache,
  installOfflineClients,
} from "./worker-guards.mjs";

export async function run(resolveImport, consumerURL) {
  const path = process.argv[2];
  const input = JSON.parse(await readFile(path, "utf8"));
  assert.equal(comparisonIdentity(input), process.argv[3]);
  const { row, qos, fixtures, consumerDirectory, packageDirectory } = input;
  const { workloadIds, warmupCount, runCount, behaviorProfileId } =
    row.definition;
  const binding = batchBinding(input);
  const { flush } = performanceWorkerReporter(input);
  const { stop, watchExit } = resolutionSignals(path, true);
  assert.ok(cacheDisabled());
  restrictWorkerEnvironment();
  disableCompileCache();
  const denied = installOfflineClients();
  const offline = () => cacheDisabled() && denied.length === 0;
  let ready = false;
  try {
    assert.equal(process.platform, "win32");
    assert.equal(process.cwd(), consumerDirectory);
    assert.equal(process.version, binding.node);
    assert.equal(typeof globalThis.gc === "function", binding.gc);
    assert.deepEqual(process.execArgv, [
      ...(binding.gc ? ["--expose-gc"] : []),
      comparisonNodeHeapFlag(binding.nodeHeapMiB),
      ...consumerEntryArgs(fileURLToPath(import.meta.url)).slice(0, -1),
    ]);
    assert.equal(await observeProcessQos(), qos);
    const publicApi = await loadBenchmarkApi({
      consumerDirectory,
      packageDirectory,
      resolveImport: guardRuntimeResolution(
        input,
        stop,
        consumerURL,
        resolveImport,
      ),
    });
    assert.ok(offline());
    await flush({ kind: "ready", binding });
    ready = true;
    await runJsProfileBenchmarks(behaviorProfileId, {
      filterIds: workloadIds,
      warmupCount,
      runCount,
      sharedFixtures: fixtures,
      publicApi,
      observe(observation) {
        assert.ok(offline());
        return flush({ kind: "observation", observation });
      },
    });
  } catch {
    await flush({
      kind: "sample",
      status: ready ? "failed" : "refused",
      reason: ready ? "operation" : "binding",
    });
    return watchExit(offline);
  }
  // A postcondition failure is a failed exit after the final observation.
  // Do not contradict the complete prefix with an operation failure.
  await setImmediate();
  assert.ok(offline());
  assert.equal(await observeProcessQos(), qos);
  await flush({ kind: "sample", status: "completed" });
  watchExit(offline);
}
