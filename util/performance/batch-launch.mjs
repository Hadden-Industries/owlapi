/** Prepare exactly one direct worker for a complete ordered suite. */
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { benchmarkFixtureSpec } from "../benchmark-owlapi-java-parity.mjs";
import {
  comparisonIdentity,
  sha256,
} from "../owlapi-reference/comparison-evidence.mjs";
import { javaWorkerObservation } from "../owlapi-reference/comparison-java-handoff.mjs";
import { comparisonNodeHeapFlag } from "../owlapi-reference/comparison-job.mjs";
import { admitBenchmarkReference } from "../owlapi-reference/comparison-oracle.mjs";
import { batchFixtures, batchJavaEnvironment } from "./batch-plan.mjs";
import { batchProgress } from "./batch-progress.mjs";
import { consumerEntryArgs } from "./consumer-entry.mjs";
import { verifiedRuntimeFiles, writeRuntimeIndex } from "./runtime-index.mjs";
import { resolutionMonitor } from "./runtime-resolution.mjs";
import { workerEnvironment } from "./worker-environment.mjs";

const worker = fileURLToPath(new URL("./batch-worker.mjs", import.meta.url));

export async function prepareBatch(request, payload, heapMiB, prepareSampler) {
  const { scratch, consumerDirectory, packageDirectory, runtimeEdges } =
    request;
  const { executionId, caseId, sampleId, row, subject } = payload;
  const { engine, workloadIds, runCount, warmupCount, timeoutMs, gc } =
    row.definition;
  const directory = join(scratch, executionId + "-batch-" + sampleId);
  await mkdir(directory);
  const fixtures = batchFixtures(request);
  function prepared(batch, stream, check) {
    const sample = prepareSampler({ batch });
    return {
      stream,
      check,
      launch: () => sample(payload, "warm", timeoutMs, stream),
    };
  }
  if (engine === "java") {
    const environment = await batchJavaEnvironment(request);
    const reference = await admitBenchmarkReference(environment, directory);
    assert.equal(comparisonIdentity(reference.oracle), subject.orderedIdentity);
    assert.equal(comparisonIdentity(reference.jdk), subject.jdkSha256);
    assert.equal(environment.javaHeapMiB ?? null, subject.maxHeapMiB);
    const observe = !!request.plan.comparisonMemory;
    const spec = {
      ...(observe && { javaObservation: true }),
      warmupCount,
      runCount,
      filterIds: workloadIds,
      ...benchmarkFixtureSpec(fixtures),
      timingProgress: { executionId, caseId, sampleId },
    };
    return reference.runTiming(spec, async (batch) => {
      assert.equal(batch.timeout, timeoutMs);
      const digest = sha256(await readFile(batch.argumentFile));
      const expected = comparisonIdentity(spec);
      const { argumentFile, requestPath } = batch;
      const stream = batchProgress(payload, reference.jdk.version, observe);
      const observer =
        observe &&
        javaWorkerObservation(requestPath, {
          ...spec.timingProgress,
          jdk: reference.jdk,
          javaVmName: reference.javaVmName,
          javaHeapMiB: environment.javaHeapMiB,
        });
      const result = prepared(
        observe ? { ...batch, onWorkerClose: observer.onWorkerClose } : batch,
        stream,
        async () => {
          assert.equal(sha256(await readFile(argumentFile)), digest);
          assert.equal(
            comparisonIdentity(JSON.parse(await readFile(requestPath, "utf8"))),
            expected,
          );
        },
      );
      if (observe) {
        result.takeJava = async (retain) => {
          return observer.take(async (pin, receipt) => {
            stream.checkHeap(receipt.runtimeMaxBytes);
            await retain(requestPath, pin);
          });
        };
      }
      return result;
    });
  }
  assert.equal(engine, "javascript");
  assert.equal(payload.nodeHeapMiB, heapMiB);
  const files = await verifiedRuntimeFiles(
    consumerDirectory,
    request.controlDigest,
  );
  assert.equal(comparisonIdentity(files), subject.installed);
  const runtimeIndex = await writeRuntimeIndex(
    join(directory, "runtime.json"),
    files,
    runtimeEdges,
  );
  const path = join(directory, "request.json");
  const input = {
    ...payload,
    consumerDirectory,
    packageDirectory,
    runtimeIndex,
    fixtures,
  };
  const digest = comparisonIdentity(input);
  await writeFile(path, JSON.stringify(input), { flag: "wx" });
  const stream = batchProgress(payload);
  stream.guard = resolutionMonitor(path);
  return prepared(
    {
      file: process.execPath,
      args: [
        ...(gc ? ["--expose-gc"] : []),
        comparisonNodeHeapFlag(heapMiB),
        ...consumerEntryArgs(worker, path, digest),
      ],
      options: {
        cwd: consumerDirectory,
        env: workerEnvironment(),
        killSignal: "SIGKILL",
      },
    },
    stream,
    async () => {
      assert.equal(
        comparisonIdentity(JSON.parse(await readFile(path, "utf8"))),
        digest,
      );
      assert.equal(
        sha256(await readFile(runtimeIndex.path)),
        runtimeIndex.sha256,
      );
    },
  );
}
