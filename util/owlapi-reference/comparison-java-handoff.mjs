/** Keep direct JVM identity private until the caller closes its timing window. */
import assert from "node:assert/strict";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { jsonEquals } from "../../scripts/canonical-json.mjs";
import { sha256 } from "./comparison-evidence.mjs";
import {
  javaLoadReceipt,
  observedJavaSettings,
  readJavaObservation,
} from "./comparison-java-observation.mjs";

function privatePin(receipt) {
  const { caseId, executionId, sampleId, pid } = receipt;
  // readJavaObservation verifies byte equality with this exact serialization.
  const digest = sha256(JSON.stringify(receipt));
  return { caseId, executionId, sampleId, pid, sha256: digest };
}

/** Replay against the independently retained launch pin and original request. */
export async function readPinnedJavaSettings(requestPath, expected, pin) {
  const receipt = await readJavaObservation(requestPath, {
    ...expected,
    pid: pin.pid,
  });
  return pinnedJavaSettings(receipt, expected, pin);
}

// Both the file reader and private trace replay supply a validated receipt.
export function pinnedJavaSettings(receipt, expected, pin) {
  if (!isDeepStrictEqual(privatePin(receipt), pin))
    throw Error("Changed private JVM observation");
  return observedJavaSettings(receipt, expected);
}

/** Allocate one per direct launch, even when the OS reuses a PID. */
export function javaWorkerObservation(requestPath, expected) {
  const original = structuredClone(expected);
  let pid;
  let consumed = false;
  return {
    onWorkerClose(value) {
      if (
        consumed ||
        pid !== undefined ||
        !Number.isSafeInteger(value) ||
        value <= 0
      ) {
        consumed = true;
        throw Error("Invalid or repeated JVM completion");
      }
      pid = value;
    },
    // Read only after measuring the worker window, before credit or publication.
    async take(retainPrivatePin) {
      if (consumed || pid === undefined)
        throw Error("Missing or consumed JVM completion");
      consumed = true;
      const receipt = await readJavaObservation(requestPath, {
        ...original,
        pid,
      });
      const settings = observedJavaSettings(receipt, original);
      if (retainPrivatePin !== undefined)
        await retainPrivatePin(privatePin(receipt), structuredClone(receipt));
      return settings;
    },
  };
}

// Neither an omitted flag nor its effective value supplies a requested flag.
export function javaLoadExpected(slot, executionId, memory, jdk, javaVmName) {
  const { javaHeapMiB, javaInitialHeapMiB, javaCollector } = memory.limits;
  return {
    caseId: slot.caseId,
    sampleId: slot.sampleId,
    executionId,
    jdk,
    javaVmName,
    javaHeapMiB: javaHeapMiB ?? undefined,
    javaInitialHeapMiB: javaInitialHeapMiB ?? undefined,
    javaCollector: javaCollector ?? undefined,
  };
}

// Read in the independently reconstructed dispatch order. Never use a path
// or a slot supplied by the private receipt. No new JDK probe during replay.
export async function reopenLoadJvms(output, turns, samples, memory, evidence) {
  if (!memory || !turns.some(({ slot }) => slot.engine === "java")) {
    assert.equal(evidence, undefined);
    return [];
  }
  const { jdk, javaVmName, pins } = evidence;
  assert.ok(Array.isArray(pins));
  assert.equal(samples.length, turns.length);
  let index = 0;
  const settings = [];
  for (const [i, { slot }] of turns.entries()) {
    const sample = samples[i];
    const receipt = slot.engine === "java" && javaLoadReceipt(sample);
    if (!receipt) continue;
    const { caseId, sampleId } = slot;
    assert.match(caseId, /^[a-f0-9]{64}$/u);
    assert.match(sampleId, /^[a-zA-Z0-9_-]{1,128}$/u);
    assert.equal(sample.caseId, caseId);
    assert.equal(sample.sampleId, sampleId);
    const path = join(output, caseId, sampleId + "-request.json");
    const retained = pins[index++];
    const original = join(output, caseId, sampleId + "-jvm-pin.json");
    for (const file of [original, path]) {
      const info = await lstat(file);
      assert.ok(info.isFile() && info.nlink === 1);
    }
    const saved = JSON.parse(await readFile(original, "utf8"));
    if (!jsonEquals(saved, retained)) throw Error("Changed JVM pin");
    const { pin, requestSha256 } = saved;
    const bytes = await readFile(path);
    assert.equal(sha256(bytes), requestSha256, "Changed JVM request");
    const request = JSON.parse(bytes.toString("utf8"));
    assert.equal(request.javaObservation, true);
    assert.equal(request.caseId, caseId);
    assert.equal(request.executionId, sample.executionId);
    assert.equal(request.performance.sampleId, sampleId);
    const expected = javaLoadExpected(
      slot,
      sample.executionId,
      memory,
      jdk,
      javaVmName,
    );
    const value = await readPinnedJavaSettings(path, expected, pin);
    if (receipt === "settings") settings[i] = value;
  }
  assert.equal(index, pins.length, "Unexpected private JVM pins");
  return settings;
}
