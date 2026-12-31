import { hasMemoryCheckpoints } from "../owlapi-reference/comparison-performance.mjs";

/** Preserve the sampler's failure origin. Never classify stderr from a package. */
export function workerFailure(error) {
  if (error.code === "ERR_WORKING_SET_OBSERVATION")
    return { status: "lost", reason: "sampler" };
  if (error.code === "ABORT_ERR")
    return { status: "timeout", reason: "deadline" };
  return { status: "crashed", reason: "process" };
}

/** Use the same comparison across processes and between first load and reload. */
export function loadDifference(sample, expected) {
  if (sample.settings !== expected.settings) return "settings";
  if (
    sample.axioms !== expected.axioms ||
    sample.imports !== expected.imports ||
    sample.importCounts !== expected.importCounts
  )
    return "counts";
  return null;
}

/** Keep only the selected readings for the same work as the untimed load. */
export function workerReading(sample, expected, metric) {
  if (sample.status === "refused" || sample.status === "unsupported")
    return { status: "refused", reason: "public-load" };
  if (sample.status === "mismatch" && sample.observations)
    return {
      status: "mismatch",
      reason: sample.reason,
      observations: sample.observations,
    };
  if (sample.status === "mismatch")
    return { status: "mismatch", reason: "public-load" };
  if (sample.status !== "completed")
    return { status: "crashed", reason: "process" };
  const reason = loadDifference(sample, expected);
  if (reason) {
    const { settings, importCounts, axioms, imports } = sample;
    const observed = { settings, importCounts, axioms, imports };
    return {
      status: "mismatch",
      reason,
      observations: sample.load ? [observed, observed] : [observed],
    };
  }
  if (!hasMemoryCheckpoints(sample, ["before", "after"], "js"))
    return { status: "crashed", reason: "process" };
  const peak = sample.checkpoints.map((point) => point.peakRssBytes);
  const reading = { status: "loaded", peak };
  if (metric === "process.peak-working-set") return reading;
  const { load, manager } = sample;
  if (
    ![load, manager].every(
      (values) =>
        Array.isArray(values) &&
        values.length === 2 &&
        values.every((ns) => Number.isSafeInteger(ns) && ns > 0),
    ) ||
    load.some((ns, index) => ns < manager[index])
  )
    return { status: "mismatch", reason: "public-load" };
  return { ...reading, load, manager };
}
