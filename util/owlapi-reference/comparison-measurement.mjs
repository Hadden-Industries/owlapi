import { comparisonIdentity } from "./comparison-evidence.mjs";

/** Freeze the sequence of independently launched processes before any case starts. */
export function plannedLoadWorkers(caseIds, coldSamples, enginesFor) {
  return caseIds.flatMap((caseId) => {
    const engines = enginesFor(caseId);
    const slots = Array.from({ length: coldSamples }, (_, index) => ({
      mode: "cold",
      index,
    }));
    slots.push({ mode: "warm", index: 0 });
    return slots.flatMap(({ mode, index }) =>
      engines.map((engine) => ({
        caseId,
        sampleId: `${engine}-${mode}-${index}`,
      })),
    );
  });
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

function completeTelemetry(event, classes) {
  const activity = event.producers?.activity;
  return (
    counter(event.availableRamBytes) &&
    counter(event.commitHeadroomBytes) &&
    percentage(event.cpu?.aggregatePercent) &&
    classes.every(({ efficiencyClass }) =>
      event.cpu?.byClass?.some(
        (sample) =>
          sample.efficiencyClass === efficiencyClass &&
          percentage(sample.percent),
      ),
    ) &&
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

function checkWindowsHost(plan, windows, host) {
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
  const processor = admission.processor;
  if (processor?.classification === "includes-efficiency")
    return "efficiency-core-affinity";
  if (
    admission.status !== "admitted" ||
    processor?.classification !== "performance-only" ||
    !declaresPerformanceAffinity(processor) ||
    !counter(processor.availableLogicalProcessors) ||
    processor.availableLogicalProcessors === 0 ||
    !counter(processor.totalLogicalProcessors) ||
    processor.availableLogicalProcessors > processor.totalLogicalProcessors ||
    !Array.isArray(processor.coreClasses) ||
    !processor.coreClasses.length
  )
    return "processor-class-unverified";
  if (
    events.some(({ producers }) =>
      producers?.activity?.some(({ active }) => active > 0),
    )
  )
    return "monitored-producer-overlap";
  if (!plan.reservedHost) return "host-window-unreserved";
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
export function assessCampaignMeasurement({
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
  const hostReason =
    plan.platform === "win32" && plan.protectedJob
      ? checkWindowsHost(
          plan,
          samples.map(({ workerWindow }) => workerWindow),
          original,
        )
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
  ];
  return {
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
    processor:
      original.observations.find(({ kind }) => kind === "admission")
        ?.processor ?? null,
  };
}
