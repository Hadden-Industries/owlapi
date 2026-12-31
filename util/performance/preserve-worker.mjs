/** One treatment in a fresh, admitted consumer. No standalone launch path. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setImmediate } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { observeMachineActivity } from "../benchmarkEnvironment.mjs";
import { SAMPLE_INTERVAL_MS } from "../benchmarkSampling.mjs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import { performanceWorkerReporter } from "../owlapi-reference/comparison-performance.mjs";
import { loadPublicApi } from "../owlapi-reference/comparison-public-api.mjs";
import { consumerEntryArgs } from "./consumer-entry.mjs";
import { prepareInMemoryOperation } from "./in-memory-load.mjs";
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

// A pure check for launch-contract tests. Only run supplies process facts.
export function assertPreserveWorker(input, runtime) {
  const { caseId, executionId, sampleId, attempt, source, node } = input;
  for (const id of [caseId, executionId, sampleId])
    assert.ok(typeof id === "string" && id.length > 0);
  assert.ok(Number.isSafeInteger(attempt) && attempt > 0);
  assert.ok(["signed-source", "npm", "archive"].includes(source));
  assert.equal(input.engine ?? "javascript", "javascript");
  assert.equal(input.protocol, "preserve-load/1");
  assert.equal(input.sourceTransport, "in-memory-string");
  assert.equal(input.entry, "root");
  assert.equal(input.retainProgress, true);
  assert.equal(input.control ?? false, false);
  assert.equal(input.untimed ?? false, false);
  assert.equal(input.clock, undefined);
  assert.equal(input.performance, undefined);
  assert.equal(input.nodeHeapMiB, 512);
  assert.equal(input.exposeGc, true);
  assert.equal(input.sampleIntervalMs, SAMPLE_INTERVAL_MS);
  assert.equal(SAMPLE_INTERVAL_MS, 5);
  assert.equal(input.warmups, 1);
  assert.equal(runtime.platform, "win32");
  assert.equal(runtime.arch, "x64");
  assert.equal(runtime.cwd, input.consumerDirectory);
  assert.equal(runtime.version, node);
  assert.equal(runtime.gc, true);
  assert.deepEqual(runtime.execArgv, [
    "--expose-gc",
    "--max-old-space-size=512",
    ...consumerEntryArgs(fileURLToPath(import.meta.url)).slice(0, -1),
  ]);
}

export async function run(resolveImport, consumerURL) {
  const path = process.argv[2];
  const input = JSON.parse(await readFile(path, "utf8"));
  assert.equal(comparisonIdentity(input), process.argv[3]);
  const { consumerDirectory, packageDirectory, attempt, entry } = input;
  const { flush } = performanceWorkerReporter(input);
  const send = (message) => flush({ attempt, ...message });
  const { stop, watchExit } = resolutionSignals(path, true);
  assert.ok(cacheDisabled());
  restrictWorkerEnvironment();
  disableCompileCache();
  const denied = installOfflineClients();
  const offline = () => cacheDisabled() && denied.length === 0;
  await reportPreserveLoad(input, {
    send,
    denied,
    offline,
    bind() {
      assertPreserveWorker(input, {
        platform: process.platform,
        arch: process.arch,
        cwd: process.cwd(),
        version: process.version,
        execArgv: process.execArgv,
        gc: typeof globalThis.gc === "function",
      });
      return loadPublicApi({
        entry,
        consumerDirectory,
        packageDirectory,
        resolveImport: guardRuntimeResolution(
          input,
          stop,
          consumerURL,
          resolveImport,
        ),
      });
    },
  });
  watchExit(offline);
}

// Keep the evidence boundary independent of process bootstrap. Tests can
// exercise it with a controlled host and sampler, without launching a trial.
export async function reportPreserveLoad(
  input,
  {
    send,
    denied,
    offline,
    bind,
    sample,
    activity = observeMachineActivity,
    observeQos = observeProcessQos,
  },
) {
  let ready = false;
  let reason = "binding";
  try {
    assert.equal(await observeQos(), input.qos);
    const api = await bind();
    assert.ok(offline());
    reason = "preflight";
    const host = await activity();
    assert.ok(offline());
    await send({ kind: "ready", module: "index.js", ...host });
    ready = true;
    reason = "prepare";
    const operate = await prepareInMemoryOperation(api, input, denied, sample);
    reason = "warmup";
    const result = await operate({
      warmed() {
        reason = "operation";
      },
      async measured(measurement) {
        reason = "verification";
        await send({ kind: "measurement", measurement });
      },
    });
    assert.ok(offline());
    const { inputs, acquisition, model, members, settings } = result;
    await send({
      kind: "observation",
      observation: { inputs, acquisition, model, members, settings },
    });
    reason = "postcondition";
    await setImmediate();
    assert.ok(offline());
    assert.equal(await observeQos(), input.qos);
  } catch {
    await send({
      kind: "sample",
      status: ready ? "failed" : "refused",
      reason,
    });
    return;
  }
  await send({ kind: "sample", status: "completed" });
}
