/** Private native receipt, read only after the direct JVM has closed. */
import { lstat, open } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";

const MiB = 1024 ** 2;
const positive = (n) => Number.isSafeInteger(n) && n > 0;
const digest = (id) => typeof id === "string" && /^[a-f0-9]{64}$/u.test(id);

// A normal worker can time a refusal without loading an ontology. A source
// acquisition refusal may have no nested manager interval. Authenticate both
// clocks before use. Interval validity and report eligibility remain separate.
export function javaLoadReceipt(sample) {
  const timedRefusal =
    sample.kind === "sample" &&
    sample.status === "failed" &&
    [sample.refusalNanos, sample.sourceToLoadRefusalNanos].some(
      (times) => Array.isArray(times) && times.length > 0,
    );
  if (sample.status !== "completed" && !timedRefusal) return undefined;
  return sample.kind === "sample" && sample.networkAttempts === 0
    ? "settings"
    : "pin";
}

// Only a clean return from the validated stream owns a receipt. A memory
// refusal ends at its first sample, after both OS observations, without clocks.
export function needsStreamJvm({ status, reason, levels, checkpoints }) {
  if (reason) return false;
  if (status === "completed") return true;
  const last = levels?.at(-1);
  if (status !== "failed" || last?.status !== "failed") return false;
  if (last.metric !== "process.peak-working-set")
    return javaLoadReceipt(last) === "settings";
  return (
    last.protocol === "ontology-load/1" &&
    last.kind === "sample" &&
    last.networkAttempts === 0 &&
    levels.length === 1 &&
    last.attempt === 1 &&
    checkpoints?.length === 2 &&
    checkpoints[0].phase === "before" &&
    checkpoints[1].phase === "after"
  );
}

function requireObservation(ok) {
  if (!ok) throw Error("Invalid comparison JVM observation");
}

/** Apply the same effective-settings checks to the private receipt and portable replay. */
export function validateJavaSettings(settings, expected) {
  const { javaHeapMiB, javaInitialHeapMiB, javaCollector } = expected;
  const { maxHeapBytes, initialHeapBytes, collector, regionBytes } = settings;
  requireObservation(
    isDeepStrictEqual(settings, {
      maxHeapBytes,
      initialHeapBytes,
      collector,
      regionBytes,
      disableExplicitGC: false,
      explicitGCInvokesConcurrent: false,
    }) &&
      positive(initialHeapBytes) &&
      positive(maxHeapBytes) &&
      initialHeapBytes <= maxHeapBytes &&
      (javaCollector === undefined ||
        (javaCollector === "G1" && collector === "G1")) &&
      ((collector === "Serial" && regionBytes === 0) ||
        (collector === "G1" &&
          positive(regionBytes) &&
          regionBytes >= MiB &&
          regionBytes <= 32 * MiB &&
          Number.isInteger(Math.log2(regionBytes)))),
  );
  // On the qualified Windows HotSpot both collectors align heap flags to a
  // card-table page (4096 cards of 512 bytes). G1 also aligns to its region.
  const alignment = Math.max(2 * MiB, regionBytes);
  function heap(requested, effective) {
    requireObservation(effective % alignment === 0);
    if (requested === undefined) return;
    requireObservation(
      positive(requested) &&
        requested >= 64 &&
        Math.ceil((requested * MiB) / alignment) * alignment === effective,
    );
  }
  heap(javaHeapMiB, maxHeapBytes);
  requireObservation(
    javaInitialHeapMiB === undefined || javaInitialHeapMiB <= javaHeapMiB,
  );
  heap(javaInitialHeapMiB, initialHeapBytes);
  return settings;
}

/** Project only the portable settings of an authenticated worker. */
export function observedJavaSettings(receipt, expected) {
  const {
    maxHeapBytes,
    initialHeapBytes,
    collector,
    regionBytes,
    disableExplicitGC,
    explicitGCInvokesConcurrent,
  } = receipt;
  return validateJavaSettings(
    {
      maxHeapBytes,
      initialHeapBytes,
      collector,
      regionBytes,
      disableExplicitGC,
      explicitGCInvokesConcurrent,
    },
    expected,
  );
}

// The only allowed resource arguments are those of comparisonJavaTools.
// In particular, omitted limits stay omitted even if defaults happen to match.
export function validateJavaObservation(receipt, expected) {
  const {
    caseId,
    executionId,
    sampleId,
    pid,
    jdk,
    javaVmName,
    javaHeapMiB,
    javaInitialHeapMiB,
    javaCollector,
  } = expected;
  requireObservation(
    digest(caseId) &&
      (digest(executionId) ||
        (typeof executionId === "string" &&
          /^[0-9]{8}T[0-9]{6}Z-[a-f0-9]{8}$/u.test(executionId))) &&
      positive(pid) &&
      typeof sampleId === "string" &&
      /^[a-zA-Z0-9_-]{1,128}$/u.test(sampleId) &&
      [jdk.vendor, jdk.version, jdk.runtime, javaVmName].every(
        (s) => typeof s === "string" && /^[a-zA-Z0-9+_. ()-]{1,128}$/u.test(s),
      ),
  );
  const settings = observedJavaSettings(receipt, expected);
  // Serial excludes a survivor space from the capacity reported at readiness.
  // Keep that observation private and distinct from the aligned heap flags.
  const { runtimeMaxBytes } = receipt;
  requireObservation(
    positive(runtimeMaxBytes) &&
      (settings.collector === "Serial"
        ? runtimeMaxBytes < settings.maxHeapBytes
        : runtimeMaxBytes === settings.maxHeapBytes),
  );
  const options = [];
  if (javaHeapMiB !== undefined) options.push(`-Xmx${javaHeapMiB}m`);
  if (javaInitialHeapMiB !== undefined)
    options.push(`-Xms${javaInitialHeapMiB}m`);
  if (javaCollector) options.push("-XX:+UseG1GC");
  requireObservation(
    isDeepStrictEqual(receipt, {
      caseId,
      executionId,
      sampleId,
      pid,
      vendor: jdk.vendor,
      version: jdk.version,
      runtime: jdk.runtime,
      vmVersion: jdk.runtime,
      javaVmName,
      ...settings,
      runtimeMaxBytes,
      options,
    }),
  );
  return receipt;
}

export function decodeJavaObservation(bytes, expected) {
  requireObservation(Buffer.isBuffer(bytes) && bytes.length <= 4096);
  const receipt = JSON.parse(bytes.toString("utf8"));
  // The native writer emits a single compact object. Reject duplicate keys,
  // lossy decoding, ambiguous numbers and trailing data.
  requireObservation(bytes.equals(Buffer.from(JSON.stringify(receipt))));
  return validateJavaObservation(receipt, expected);
}

export async function readJavaObservation(requestPath, expected) {
  requireObservation(positive(expected.pid));
  const path = `${requestPath}.${expected.pid}.jvm.json`;
  const source = await lstat(path, { bigint: true });
  requireObservation(
    source.isFile() && source.nlink === 1n && source.size <= 4096n,
  );
  const file = await open(path, "r");
  try {
    const stat = await file.stat({ bigint: true });
    requireObservation(
      stat.dev === source.dev &&
        stat.ino === source.ino &&
        stat.nlink === 1n &&
        stat.size === source.size,
    );
    return decodeJavaObservation(await file.readFile(), expected);
  } finally {
    await file.close();
  }
}
