/** Keep a run's direct Java launches outside disposable worker scratch. */
import assert from "node:assert/strict";
import { constants } from "node:fs";
import { copyFile, lstat, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import { readPinnedJavaSettings } from "../owlapi-reference/comparison-java-handoff.mjs";
import {
  batchMemoryDispatch,
  nativeDispatch,
  programWorkerIdentity,
  workerJvmLimits,
} from "./records.mjs";

function stem(directory, run, n) {
  assert.match(run, /^\d{8}T\d{6}Z-[a-f0-9]{8}$/);
  assert.ok(Number.isSafeInteger(n) && n > 0);
  return join(directory, run + ".java-" + n);
}

export async function retainBatchJava(directory, run, n, requestPath, pin) {
  const path = stem(directory, run, n);
  const suffix = "." + pin.pid + ".jvm.json";
  await copyFile(requestPath + suffix, path + suffix, constants.COPYFILE_EXCL);
  await writeFile(path + ".pin", JSON.stringify(pin), { flag: "wx" });
  return pin;
}

// Carry one bounded digest across the Job, separately from the sealed run.
// The controller computes this from launch callbacks, never from a directory scan.
export function batchHandoff(prepared, pins) {
  return pins.length
    ? { ...prepared, javaSha256: comparisonIdentity(pins) }
    : prepared;
}

function launchFile(directory, run) {
  assert.match(run, /^\d{8}T\d{6}Z-[a-f0-9]{8}$/);
  return join(directory, run + ".java-launch");
}

// Standalone runs have no comparison header to retain the admitted VM.
// Keep it alongside the worker pins, never in the portable observation.
export async function retainBatchLaunch(directory, run, reference, javaSha256) {
  const { jdk, javaVmName } = reference;
  assert.match(javaSha256, /^[a-f0-9]{64}$/);
  await writeFile(
    launchFile(directory, run),
    JSON.stringify({ jdk, javaVmName, javaSha256 }),
    { flag: "wx" },
  );
}

export async function reopenBatchJava(
  directory,
  record,
  reference,
  javaSha256,
) {
  const { plan, cases, run, workers } = record;
  const limits = workerJvmLimits(plan);
  if (!limits || plan.engine !== "java") {
    assert.equal(javaSha256, undefined);
    return;
  }
  const timed = plan.protocol === "api-batch/1";
  const native = plan.protocol === "ontology-load/1";
  assert.ok(native || timed || plan.protocol === "api-memory/1");
  // A failed native attempt may precede a later successful launch.
  const rows = native
    ? workers.filter((worker) => worker.status === "loaded")
    : workers;
  if (
    (native && !rows.length) ||
    (timed && workers[0].status !== "completed")
  ) {
    assert.equal(javaSha256, undefined);
    return;
  }
  assert.match(javaSha256, /^[a-f0-9]{64}$/);
  const { jdk, javaVmName } = reference;
  assert.equal(comparisonIdentity(jdk), plan.packages[0].jdkSha256);
  const turns = native
    ? rows.map((worker) => ({
        identity: nativeDispatch(run, cases[worker.case - 1], worker.round),
      }))
    : timed
      ? [
          {
            identity: programWorkerIdentity(
              cases[0],
              run.run,
              workers[0].idleRetries,
            ),
          },
        ]
      : [...batchMemoryDispatch(record)];
  assert.equal(rows.length, turns.length);
  const pins = [];
  for (const [i, worker] of rows.entries()) {
    if (!native) {
      assert.equal(worker.n, i + 1);
      assert.equal(worker.status, "completed");
    }
    const path = stem(directory, run.run, worker.n);
    const file = path + ".pin";
    const stat = await lstat(file);
    assert.ok(stat.isFile() && stat.nlink === 1 && stat.size <= 1024);
    const bytes = await readFile(file);
    const pin = JSON.parse(bytes.toString("utf8"));
    assert.ok(bytes.equals(Buffer.from(JSON.stringify(pin))));
    const expected = {
      ...turns[i].identity,
      jdk,
      javaVmName,
      javaHeapMiB: limits.javaHeapMiB ?? undefined,
      javaInitialHeapMiB: limits.javaInitialHeapMiB ?? undefined,
      javaCollector: limits.javaCollector ?? undefined,
    };
    const settings = await readPinnedJavaSettings(path, expected, pin);
    assert.deepEqual(worker.jvm, settings);
    pins.push(pin);
  }
  assert.equal(comparisonIdentity(pins), javaSha256, "Changed JVM launch pins");
  if (plan.jvmProof) {
    const file = launchFile(directory, run.run);
    const stat = await lstat(file);
    assert.ok(stat.isFile() && stat.nlink === 1 && stat.size <= 4096);
    const bytes = await readFile(file);
    const launch = JSON.parse(bytes.toString("utf8"));
    assert.deepEqual(launch, { jdk, javaVmName, javaSha256 });
    assert.ok(bytes.equals(Buffer.from(JSON.stringify(launch))));
  }
}
