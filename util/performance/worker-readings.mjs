import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import { hasMemoryCheckpoints } from "../owlapi-reference/comparison-performance.mjs";

// A process may die between checkpoints. Never infer a missing reading.
function observedPeaks({ checkpoints }) {
  const phases = ["before", "after"];
  const peak = [];
  for (const [i, phase] of phases.entries()) {
    const point = checkpoints?.[i];
    if (
      !hasMemoryCheckpoints({ checkpoints: [point] }, [phase], "js") ||
      point.peakRssBytes < peak[0]
    )
      break;
    peak.push(point.peakRssBytes);
  }
  return peak.length ? { peak } : {};
}

/** Preserve the sampler's failure origin. Never classify stderr from a package. */
export function workerFailure(error) {
  if (error.code === "ERR_WORKING_SET_OBSERVATION")
    return { ...observedPeaks(error), status: "lost", reason: "sampler" };
  if (error.code === "ABORT_ERR")
    return { ...observedPeaks(error), status: "timeout", reason: "deadline" };
  return { ...observedPeaks(error), status: "crashed", reason: "process" };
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

function qosEvidence(sample, expected) {
  if (!sample || expected === undefined || sample.qos === expected) return {};
  return { qosIssue: sample.qos ? "changed" : "missing" };
}

// An observed change is evidence of drift, not a lost instrument reading.
function qosStatus(issue) {
  return issue === "missing" ? "lost" : "mismatch";
}

function observation({ settings, importCounts, axioms, imports }) {
  return { settings, importCounts, axioms, imports };
}

/** Preserve a package verdict even when the process settings cannot be verified. */
export function precheckOutcome(number, sample, failure, qos) {
  const evidence = qosEvidence(sample, qos);
  const row = {
    t: "outcome",
    case: number,
    module: sample?.module ?? null,
    outcome: sample?.outcome ?? comparisonIdentity(failure),
    ...evidence,
  };
  if (sample?.status === "completed") {
    const observed = observation(sample);
    return evidence.qosIssue
      ? {
          ...row,
          status: qosStatus(evidence.qosIssue),
          observations: [observed],
        }
      : { ...row, status: "loaded", ...observed };
  }
  const status =
    failure?.status ??
    (["unsupported", "refused", "mismatch"].includes(sample.status)
      ? sample.status
      : "crashed");
  return {
    ...row,
    status,
    ...(sample?.observations && { observations: sample.observations }),
  };
}

function positive(value) {
  return Number.isSafeInteger(value) && value > 0;
}

// Keep only the valid prefix. A refusal is separate from completed load clocks.
function clocks(sample) {
  const load = [],
    manager = [];
  for (const i of [0, 1]) {
    const ns = sample.load?.[i],
      wall = sample.manager?.[i];
    if (!positive(ns) || !positive(wall) || wall > ns) break;
    load.push(ns);
    manager.push(wall);
  }
  const result = load.length ? { load, manager } : {};
  if (positive(sample.refusalLoad)) {
    result.refusalLoad = sample.refusalLoad;
    if (
      positive(sample.refusalManager) &&
      sample.refusalManager <= sample.refusalLoad
    )
      result.refusalManager = sample.refusalManager;
  }
  return result;
}

/** Preserve observed evidence on excluded attempts without promoting a partial pair. */
export function workerReading(sample, expected, metric, qos) {
  const timed = metric !== "process.peak-working-set";
  const evidence = {
    ...observedPeaks(sample),
    ...qosEvidence(sample, qos),
    ...(timed && clocks(sample)),
    ...(sample.outcome && { outcome: sample.outcome }),
    ...(sample.phase && { phase: sample.phase, attempt: sample.attempt }),
  };
  if (sample.status === "refused")
    return { ...evidence, status: "refused", reason: "public-load" };
  if (sample.status === "unsupported")
    return { ...evidence, status: "refused", reason: "prepare" };
  if (sample.status === "mismatch")
    return {
      ...evidence,
      status: "mismatch",
      reason: sample.reason ?? "public-load",
      ...(sample.observations && { observations: sample.observations }),
    };
  if (sample.status !== "completed")
    return { ...evidence, status: "crashed", reason: "process" };
  const reason = loadDifference(sample, expected);
  if (reason) {
    const observed = observation(sample);
    return {
      ...evidence,
      status: "mismatch",
      reason,
      observations: timed ? [observed, observed] : [observed],
    };
  }
  if (evidence.peak?.length !== 2)
    return { ...evidence, status: "crashed", reason: "process" };
  if (
    timed &&
    (evidence.load?.length !== 2 ||
      sample.load.length !== 2 ||
      sample.manager.length !== 2)
  )
    return { ...evidence, status: "mismatch", reason: "public-load" };
  if (evidence.qosIssue)
    return { ...evidence, status: qosStatus(evidence.qosIssue), reason: "qos" };
  return { ...evidence, status: "loaded" };
}
