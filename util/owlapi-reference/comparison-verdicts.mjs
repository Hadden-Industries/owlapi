import { median, tProbabilityWithin } from "./comparison-statistics.mjs";

/** Rebuild the cold peak-working-set verdict from matched fresh processes. */
export function peakWorkingSetVerdict({
  js,
  java,
  comparable,
  budget,
  envelope,
}) {
  const peaks = (series) =>
    series?.cold?.map(({ checkpoints, status }) => {
      const point = checkpoints?.at(-1);
      return status === "completed" && point?.phase === "after"
        ? point.peakRssBytes
        : null;
    });
  const allowed = (values) =>
    values?.length > 0 &&
    values.every((value) => Number.isSafeInteger(value) && value > 0);
  const left = peaks(js);
  const right = peaks(java);
  if (
    !comparable ||
    !envelope ||
    !allowed(left) ||
    !allowed(right) ||
    left.length !== right.length
  )
    return { status: "unassessed" };
  const jsPeakBytes = median(left);
  const javaPeakBytes = median(right);
  const ratio = jsPeakBytes / javaPeakBytes;
  return {
    status:
      ratio <= budget.maximumJsToJavaRatio ? "within-budget" : "above-budget",
    maximumRatio: budget.maximumJsToJavaRatio,
    jsPeakBytes,
    javaPeakBytes,
    ratio,
    envelope: envelope.name,
    budgetSha256: envelope.budgetSha256,
  };
}

/** Classify the prespecified JS/JVM interval, keeping unavailable work visible. */
export function ontologyTimePosition(plan, analysis, eligible, aim = 2) {
  if (!analysis || analysis.status === "incomplete")
    return { status: "missing" };
  if (
    !eligible ||
    plan?.kind !== "js-java" ||
    plan.mode !== "confirmation" ||
    plan.metric !== "sourceToLoadNanos" ||
    !analysis.interval
  )
    return { status: "diagnostic" };
  const { interval } = analysis;
  return {
    status:
      interval.upper <= aim
        ? "within-aim"
        : interval.lower > aim
          ? "above-aim"
          : "uncertain",
    interval,
    oneSidedP: tProbabilityWithin(
      analysis.blocks.map(({ logRatio }) => logRatio),
      Math.log(aim),
    ),
  };
}

/** Adjust one-sided within-aim tests across the requested configuration roster. */
export function holmWithinAim(rows, alpha = 0.05) {
  const ordered = [...rows].sort((a, b) => a.oneSidedP - b.oneSidedP);
  const adjusted = new Map();
  let prior = 0;
  for (const [index, { key, oneSidedP }] of ordered.entries()) {
    if (
      !Number.isFinite(oneSidedP) ||
      oneSidedP < 0 ||
      oneSidedP > 1 ||
      adjusted.has(key)
    )
      throw Error("Invalid configuration or probability for Holm adjustment");
    const p = Math.max(
      prior,
      Math.min(1, oneSidedP * (ordered.length - index)),
    );
    adjusted.set(key, { adjustedP: p, withinAim: p <= alpha });
    prior = p;
  }
  return adjusted;
}
