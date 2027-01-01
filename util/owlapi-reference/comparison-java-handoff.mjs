/** Keep direct JVM identity private until the caller closes its timing window. */
import { isDeepStrictEqual } from "node:util";
import { sha256 } from "./comparison-evidence.mjs";
import {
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
  if (!isDeepStrictEqual(privatePin(receipt), pin))
    throw Error("Changed private JVM observation");
  return observedJavaSettings(receipt, expected);
}

/** Allocate one per direct launch, even when reusing the cold request path. */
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
