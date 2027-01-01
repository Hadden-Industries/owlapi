/** Stand-in for a direct, completed native worker. The real launcher and
 * reader must independently check the expected flags, PID and request. */
import {
  comparisonIdentity,
  sha256,
} from "../util/owlapi-reference/comparison-evidence.mjs";
import { writeFile } from "node:fs/promises";

export const jdk = { vendor: "Vendor", version: "21", runtime: "21+1" };
export const javaVmName = "OpenJDK 64-Bit Server VM";

// Independent compact launch and original for the diagnostic profile tests.
export function profileJvmFiles(binding, settings) {
  const identity = {
    caseId: binding.program,
    executionId: comparisonIdentity(binding),
    sampleId: "profile",
    pid: 1234,
  };
  const jvm = Buffer.from(
    JSON.stringify({
      ...identity,
      ...jdk,
      vmVersion: jdk.runtime,
      javaVmName,
      ...settings,
      runtimeMaxBytes: settings.maxHeapBytes,
      options: ["-Xmx2048m"],
    }),
  );
  const pin = { ...identity, sha256: sha256(jvm) };
  return {
    jvm,
    "jvm-launch": Buffer.from(JSON.stringify({ jdk, javaVmName, pin })),
  };
}

export async function completeJvm(
  file,
  { caseId, executionId, sampleId },
  onWorkerClose,
  pid,
  maximum,
  initial,
) {
  const jvm = {
    maxHeapBytes: (maximum ?? 768) * 1024 ** 2,
    initialHeapBytes: (initial ?? 128) * 1024 ** 2,
    collector: "G1",
    regionBytes: 1024 ** 2,
    disableExplicitGC: false,
    explicitGCInvokesConcurrent: false,
  };
  const receipt = {
    caseId,
    executionId,
    sampleId,
    pid,
    ...jdk,
    vmVersion: jdk.runtime,
    javaVmName,
    ...jvm,
    runtimeMaxBytes: jvm.maxHeapBytes,
    options: [
      ...(maximum === undefined ? [] : [`-Xmx${maximum}m`]),
      ...(initial ? [`-Xms${initial}m`, "-XX:+UseG1GC"] : []),
    ],
  };
  await writeFile(file + "." + pid + ".jvm.json", JSON.stringify(receipt));
  onWorkerClose(pid);
  return jvm;
}
