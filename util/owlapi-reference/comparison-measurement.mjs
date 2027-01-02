import { comparisonIdentity } from "./comparison-evidence.mjs";
export {
  observeLoadWorkers,
  plannedLoadWorkers,
} from "../performance/pairing.mjs";

/** Resolve the same Job limits for launch and checkout study replay. */
export function comparisonJobMemory(environment) {
  const budgetMiB = environment.memoryBudgetMiB ?? 3072;
  if (
    !Number.isSafeInteger(budgetMiB) ||
    budgetMiB < 256 ||
    budgetMiB > 65_536
  ) {
    throw new Error("Comparison memory budget must be 256 to 65536 MiB");
  }
  const nodeHeapMiB = environment.nodeHeapMiB ?? Math.floor(budgetMiB / 2);
  if (
    !Number.isSafeInteger(nodeHeapMiB) ||
    nodeHeapMiB < 64 ||
    nodeHeapMiB >= budgetMiB
  ) {
    throw new Error(
      "Node heap must be at least 64 MiB and smaller than the comparison job budget",
    );
  }
  return { budgetMiB, nodeHeapMiB };
}

/** Shared by the Windows controller and replay. Ordinary Java stays ergonomic. */
export function comparisonJobJavaHeap(loadOnly, budgetMiB, requested) {
  const heapMiB =
    requested ?? (loadOnly ? Math.floor(budgetMiB / 2) : undefined);
  if (loadOnly && !validJavaHeap(heapMiB, budgetMiB))
    throw new Error("Java heap must fit within the isolated load memory job");
  return heapMiB;
}

function validJavaHeap(heapMiB, budgetMiB) {
  return (
    Number.isSafeInteger(heapMiB) &&
    heapMiB >= 64 &&
    (!budgetMiB || heapMiB < budgetMiB)
  );
}

export function assertComparisonJavaHeap(heapMiB, budgetMiB) {
  if (heapMiB !== undefined && !validJavaHeap(heapMiB, budgetMiB))
    throw new Error("Java heap must fit within the selected comparison job");
}

/** Seal native originals to the process launch and the already frozen measurement plan. */
export function sealMeasurementHost(executionId, plan, observations, launch) {
  const original = {
    executionId,
    planSha256: comparisonIdentity(plan),
    observations,
    launch,
  };
  return { schemaVersion: 1, original, sha256: comparisonIdentity(original) };
}

const time = (event) => Date.parse(event?.timestamp);
const counter = (value) => Number.isSafeInteger(value) && value >= 0;
const percentage = (value) =>
  Number.isFinite(value) && value >= 0 && value <= 100;
const workerKey = ({ caseId, sampleId }) => `${caseId}/${sampleId}`;
const monitoredProducers = new Set([
  "codex",
  "git",
  "java",
  "javac",
  "msbuild",
  "node",
  "rg",
  "searchindexer",
]);

// Protocol 4 uses a lower bound for elapsed CPU accounting time.
export const backgroundCpuProtocol = 4;

/** CLI text and the frozen attempt share one canonical activity policy. */
export function normalizeBackgroundCpuLimit(value = "off") {
  if (value === "off" || value === "strict") return value;
  const limit =
    typeof value === "string" && /^(?:\d+(?:\.\d+)?|\.\d+)$/u.test(value)
      ? Number(value)
      : value;
  if (!Number.isFinite(limit) || limit < 0)
    throw Error(
      'Background CPU limit must be "off", "strict" or a nonnegative percentage',
    );
  return limit === 0 ? 0 : limit;
}

export function declaresPerformanceAffinity(processor) {
  const { appliedMask, coreClasses } = processor ?? {};
  const validMask = (mask) => /^0x[0-9a-f]{1,16}$/iu.test(mask ?? "");
  if (
    !validMask(appliedMask) ||
    !Array.isArray(coreClasses) ||
    !coreClasses.length
  )
    return false;
  if (
    !coreClasses.every(
      ({ efficiencyClass, mask }) =>
        counter(efficiencyClass) && validMask(mask),
    )
  )
    return false;
  const fastest = Math.max(
    ...coreClasses.map(({ efficiencyClass }) => efficiencyClass),
  );
  const performanceMask = coreClasses
    .filter(({ efficiencyClass }) => efficiencyClass === fastest)
    // The Windows API records logical processors as unsigned 64-bit masks.
    // eslint-disable-next-line no-bitwise
    .reduce((mask, { mask: member }) => mask | BigInt(member), 0n);
  const applied = BigInt(appliedMask);
  // eslint-disable-next-line no-bitwise
  return applied !== 0n && (applied & performanceMask) === applied;
}

function completeHostCounters(event, classes) {
  return (
    counter(event.availableRamBytes) &&
    counter(event.commitHeadroomBytes) &&
    percentage(event.cpu?.aggregatePercent) &&
    Array.isArray(event.cpu.byClass) &&
    classes.every(({ efficiencyClass }) =>
      event.cpu.byClass.some(
        (sample) =>
          sample.efficiencyClass === efficiencyClass &&
          percentage(sample.percent),
      ),
    )
  );
}

function completeTelemetry(event, classes) {
  const activity = event.producers?.activity;
  return (
    completeHostCounters(event, classes) &&
    event.producers?.coverage === "known" &&
    Array.isArray(activity) &&
    activity.length === monitoredProducers.size &&
    new Set(activity.map(({ name }) => name)).size ===
      monitoredProducers.size &&
    activity.every(
      ({ name, unknown, active, present }) =>
        monitoredProducers.has(name) &&
        unknown === 0 &&
        counter(active) &&
        counter(present),
    )
  );
}

function validCpuAccounting(activity, mask) {
  return (
    activity &&
    mask &&
    typeof activity.mask === "string" &&
    activity.mask.toLowerCase() === mask &&
    counter(activity.elapsed100ns) &&
    activity.elapsed100ns > 0 &&
    counter(activity.busy100ns) &&
    counter(activity.jobLower100ns) &&
    counter(activity.jobUpper100ns) &&
    activity.jobLower100ns <= activity.jobUpper100ns &&
    activity.jobLower100ns <= activity.busy100ns
  );
}

function accountingBounds(point, protocol) {
  if (protocol === undefined) {
    const stamp = time(point);
    return { start: stamp, end: stamp };
  }
  const {
    accountingSampleStartedAtMs: start,
    accountingSampleFinishedAtMs: end,
  } = point?.cpu ?? {};
  return counter(start) && counter(end) && end >= start
    ? { start, end }
    : { start: NaN, end: NaN };
}

/** Rebuild outside-job CPU coverage and estimates from ordered accounting
 * events and worker windows. Count full intervals touching any worker.
 * Reject noncanonical limits and unknown protocol versions. */
export function backgroundActivity(limit, events, windows, protocol) {
  if (normalizeBackgroundCpuLimit(limit) !== limit)
    throw Error(
      "The measurement plan does not contain a canonical background CPU limit",
    );
  if (![undefined, 2, 3, backgroundCpuProtocol].includes(protocol))
    throw Error("Unknown background CPU accounting protocol");
  // Date.now() records an integer millisecond. Include the rest of that tick.
  const finishBound = ({ finishedAtMs }) =>
    protocol >= 3 ? finishedAtMs + 1 : finishedAtMs;
  const [start, admission] = events;
  const points = events.slice(1);
  const final = points.at(-1);
  const processor = admission?.processor;
  const mask = declaresPerformanceAffinity(processor)
    ? processor.appliedMask.toLowerCase()
    : null;
  const bounds = points.map((point) => accountingBounds(point, protocol));
  const ordered = bounds.every(
    ({ start, end }, i) =>
      Number.isFinite(start) &&
      Number.isFinite(end) &&
      (i === 0 || (start > bounds[i - 1].start && end > bounds[i - 1].end)),
  );
  const coveredWindow =
    start?.kind === "start" &&
    start.intervalMs === 1000 &&
    start.schemaVersion === 1 &&
    Number.isFinite(time(start)) &&
    time(start) <= time(admission) &&
    admission?.kind === "admission" &&
    final?.kind === "final" &&
    points.slice(1, -1).every((point) => point?.kind === "periodic") &&
    windows.length > 0 &&
    windows.every(
      (window) =>
        window.startedAtMs >= bounds[0]?.end &&
        finishBound(window) <= bounds.at(-1)?.start,
    );
  let intervals = 0;
  let coveredIntervals = 0;
  let elapsed = 0;
  let outsideJob = 0;
  let peakCorePercent = null;
  let firstWorker = 0;
  if (ordered) {
    for (let i = 1; i < points.length; i++) {
      // Include a worker that overlaps either uncertainty bound of the read.
      const before = bounds[i - 1].start;
      const after = bounds[i].end;
      while (
        firstWorker < windows.length &&
        finishBound(windows[firstWorker]) <= before
      )
        firstWorker++;
      if (firstWorker === windows.length) break;
      if (windows[firstWorker].startedAtMs >= after) continue;
      intervals++;
      const observation = points[i];
      const activity = observation.cpu?.performanceCoreActivity;
      if (
        observation.schemaVersion !== 1 ||
        start?.intervalMs !== 1000 ||
        after - before > 2 * start.intervalMs ||
        !validCpuAccounting(activity, mask) ||
        !completeHostCounters(observation, processor.coreClasses)
      )
        continue;
      // The lower Job delta gives the upper outside-Job estimate for the poll.
      const outside = activity.busy100ns - activity.jobLower100ns;
      coveredIntervals++;
      elapsed += activity.elapsed100ns;
      outsideJob += outside;
      peakCorePercent = Math.max(
        peakCorePercent ?? 0,
        (100 * outside) / activity.elapsed100ns,
      );
    }
  }
  return {
    limit,
    intervals,
    coveredIntervals,
    complete: Boolean(
      coveredWindow &&
      ordered &&
      intervals > 0 &&
      intervals === coveredIntervals,
    ),
    meanCorePercent: elapsed ? (100 * outsideJob) / elapsed : null,
    peakCorePercent,
  };
}

/** Bind the retained Job to its protocol, including when a guarded plan was stripped or relabelled. */
export function assertMeasurementEnvelope(
  protocol,
  selected = protocol?.envelope,
) {
  checkMeasurementEnvelope(protocol, selected, comparisonIdentity);
}

/** Share canonical identities only within one pass over unchanged report data. */
export function measurementEnvelopePass() {
  const ids = new Map();
  function envelopeId(envelope) {
    if (envelope === null || envelope === undefined) return null;
    if (!ids.has(envelope)) ids.set(envelope, comparisonIdentity(envelope));
    return ids.get(envelope);
  }
  return {
    envelopeId,
    assertProtocol(protocol) {
      checkMeasurementEnvelope(protocol, protocol?.envelope, envelopeId);
    },
  };
}

function checkMeasurementEnvelope(protocol, selected, identity) {
  const plan = protocol?.measurement;
  if (
    ![selected, protocol?.envelope, plan?.envelope].some(
      (e) => e?.name === "javaRdfLoad",
    )
  )
    return;
  if (
    selected?.name !== "javaRdfLoad" ||
    plan?.platform !== "win32" ||
    plan.protectedJob !== true ||
    plan.balancedSha256 !==
      (protocol.balanced ? comparisonIdentity(protocol.balanced) : undefined) ||
    identity(selected) !== identity(protocol.envelope ?? null) ||
    identity(selected) !== identity(plan.envelope ?? null)
  )
    throw Error("javaRdfLoad requires a matching protected measurement plan");
}

export function coversMemoryReserve(event, reserve) {
  return (
    counter(event.availableRamBytes) &&
    event.availableRamBytes >= reserve &&
    counter(event.commitHeadroomBytes) &&
    event.commitHeadroomBytes >= reserve
  );
}

/** Only javaRdfLoad requires a fixed reserve attested by the native launcher. */
export function admitsFixedReserve(envelope, observations) {
  if (envelope?.name !== "javaRdfLoad") return true;
  if (!Array.isArray(observations)) return false;
  const [start, admission] = observations;
  const final = observations.at(-1);
  return (
    start?.kind === "start" &&
    admission?.kind === "admission" &&
    admission.status === "admitted" &&
    envelope.windowsJobMiB === 2048 &&
    envelope.windowsReserveMiB === 1024 &&
    admission.budgetMiB === envelope.windowsJobMiB &&
    admission.reserveBytes === envelope.windowsReserveMiB * 1024 ** 2 &&
    final?.kind === "final" &&
    final.status === "exited" &&
    final.exitCode === 0 &&
    // The start snapshot precedes admission. The launcher retains the Job through final.
    observations.every(
      (event, index) =>
        index === 0 ||
        ((index === 1 ||
          index === observations.length - 1 ||
          event?.kind === "periodic") &&
          coversMemoryReserve(event, admission.reserveBytes)),
    )
  );
}

export function admitsPerformanceProcessor(processor) {
  return (
    processor?.classification === "performance-only" &&
    declaresPerformanceAffinity(processor) &&
    counter(processor.availableLogicalProcessors) &&
    processor.availableLogicalProcessors > 0 &&
    counter(processor.totalLogicalProcessors) &&
    processor.availableLogicalProcessors <= processor.totalLogicalProcessors
  );
}

// The native launcher can apply one 64-bit group mask. Keep only the
// processor facts required to verify that mask after the Job drains.
export function verifiedPilotProcessor(processor) {
  const {
    classification,
    appliedMask,
    availableLogicalProcessors,
    totalLogicalProcessors,
    coreClasses,
  } = processor ?? {};
  if (
    typeof appliedMask !== "string" ||
    !Number.isSafeInteger(totalLogicalProcessors) ||
    totalLogicalProcessors > 64 ||
    !Array.isArray(coreClasses) ||
    coreClasses.length > totalLogicalProcessors ||
    !coreClasses.every(
      (core) =>
        typeof core?.mask === "string" &&
        Number.isSafeInteger(core.efficiencyClass) &&
        core.efficiencyClass <= 255,
    ) ||
    !admitsPerformanceProcessor(processor)
  )
    throw Error("Unverified pilot processor");
  return {
    classification,
    appliedMask,
    availableLogicalProcessors,
    totalLogicalProcessors,
    coreClasses: coreClasses.map(({ efficiencyClass, mask }) => ({
      efficiencyClass,
      mask,
    })),
  };
}

function checkWindowsHost(plan, windows, host, activity, fixedReserve) {
  const events = host.observations;
  const [start, admission] = events;
  const final = events.at(-1);
  if (start?.kind !== "start" || admission?.kind !== "admission")
    return "host-observation-unavailable";
  if (admission.status === "refused")
    return admission.reason ?? "native-refusal";
  if (final?.kind !== "final") return "launcher-did-not-settle";
  if (final.status !== "exited" || final.exitCode !== 0)
    return final.reason ?? "launcher-did-not-settle";
  if (!fixedReserve) return "memory-envelope-mismatch";
  const processor = admission.processor;
  if (processor?.classification === "includes-efficiency")
    return "efficiency-core-affinity";
  if (admission.status !== "admitted" || !admitsPerformanceProcessor(processor))
    return "processor-class-unverified";
  const strict = !activity || activity.limit === "strict";
  if (
    strict &&
    events.some(({ producers }) =>
      producers?.activity?.some(({ active }) => active > 0),
    )
  )
    return "monitored-producer-overlap";
  if (!plan.reservedHost) return "host-window-unreserved";
  if (!strict) {
    if (!activity.complete) return "host-accounting-incomplete";
    return typeof activity.limit === "number" &&
      activity.peakCorePercent > activity.limit
      ? "background-cpu-limit-exceeded"
      : null;
  }
  const points = events.slice(2);
  if (points.some(({ producers }) => producers?.coverage === "snapshot"))
    return "process-event-coverage-unavailable";
  if (
    points.length < 2 ||
    start.intervalMs !== 1000 ||
    !points.slice(0, -1).every(({ kind }) => kind === "periodic") ||
    events.some(
      (event, index) =>
        event?.schemaVersion !== 1 ||
        !Number.isFinite(time(event)) ||
        (index > 0 && time(event) < time(events[index - 1])),
    ) ||
    !points.every(
      (event, index) =>
        completeTelemetry(event, processor.coreClasses) &&
        (index === 0 ||
          time(event) - time(points[index - 1]) <= 2 * start.intervalMs),
    ) ||
    windows.some(
      ({ startedAtMs, finishedAtMs }) =>
        startedAtMs < time(points[0]) || finishedAtMs > time(final),
    )
  )
    return "host-telemetry-incomplete";
  return null;
}

/** Rebuild the attempt disposition from retained worker results and native observation. */
export function assessCampaignMeasurement(options) {
  return assessCampaignHost(options).measurement;
}

/** Retain the reserve check for peak projections without changing sealed evidence. */
export function assessCampaignHost({
  executionId,
  plan,
  seal,
  samples,
  pairedWork,
}) {
  const original = seal?.original;
  if (
    seal?.schemaVersion !== 1 ||
    original?.executionId !== executionId ||
    original.planSha256 !== comparisonIdentity(plan) ||
    seal.sha256 !== comparisonIdentity(original) ||
    !Array.isArray(original.observations)
  )
    throw Error("Measurement host evidence differs from the original attempt");
  const planned = plan.roster.map(workerKey);
  const positions = new Map(planned.map((key, index) => [key, index]));
  if (positions.size !== planned.length)
    throw Error("Duplicate planned measurement worker");
  const seen = new Map();
  let previous = -1;
  let lastFinish = -1;
  for (const sample of samples) {
    const key = workerKey(sample);
    const index = positions.get(key) ?? -1;
    const { startedAtMs, finishedAtMs } = sample.workerWindow ?? {};
    if (
      index <= previous ||
      sample.executionId !== executionId ||
      !counter(startedAtMs) ||
      !counter(finishedAtMs) ||
      startedAtMs < lastFinish ||
      finishedAtMs < startedAtMs ||
      !["completed", "failed"].includes(sample.status)
    )
      throw Error("Measurement worker roster or recorded window changed");
    seen.set(key, sample);
    previous = index;
    lastFinish = finishedAtMs;
  }
  const missing = plan.roster.filter((slot) => !seen.has(workerKey(slot)));
  const finished = samples.filter(({ status }) => status === "completed");
  const windows = samples.map(({ workerWindow }) => workerWindow);
  const activity =
    plan.backgroundCpuLimit === undefined
      ? undefined
      : backgroundActivity(
          plan.backgroundCpuLimit,
          original.observations,
          windows,
          plan.backgroundCpuProtocol,
        );
  const fixedReserve = admitsFixedReserve(plan.envelope, original.observations);
  const hostReason =
    plan.platform === "win32" && plan.protectedJob
      ? checkWindowsHost(plan, windows, original, activity, fixedReserve)
      : "exclusive-runner-unattested";
  const reasons = [
    ...(hostReason ? [hostReason] : []),
    ...(original.launch !== "exited" ? ["launcher-incomplete"] : []),
    ...(missing.length ? ["missing-workers"] : []),
    ...(samples.length !== finished.length
      ? ["refused-or-failed-workers"]
      : []),
    ...(!pairedWork ? ["comparable-work-unverified"] : []),
    ...(!plan.packed ? ["source-subject"] : []),
    ...(plan.pilotTimingEligible === false ? ["pilot-timing-unverified"] : []),
  ];
  const measurement = {
    status: !samples.length
      ? "unavailable"
      : missing.length
        ? "partial"
        : reasons.length
          ? "diagnostic"
          : "timing-review",
    reasons,
    plannedWorkers: planned.length,
    observedWorkers: samples.length,
    completedWorkers: finished.length,
    missing,
    hostEvidenceSha256: seal.sha256,
    ...(activity ? { backgroundActivity: activity } : {}),
    processor:
      original.observations.find(({ kind }) => kind === "admission")
        ?.processor ?? null,
  };
  return { measurement, fixedReserve };
}
