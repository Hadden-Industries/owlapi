import {
  mean,
  median,
  studentCritical,
  tProbabilityWithin,
  variance,
} from "../owlapi-reference/comparison-statistics.mjs";
import { correctionLoads } from "./pairing.mjs";

// Invert the shared one-sided Student tail at 0.5%. A centered sample with
// standard error one makes the target the critical value itself, avoiding
// cancellation for nearly constant readings. For df >= 5 the value is < 5.
function controlCritical(count) {
  const standardized = Array(count).fill(0);
  standardized[0] = Math.sqrt((count * (count - 1)) / 2);
  standardized[1] = -standardized[0];
  let low = 0;
  let high = 5;
  for (let step = 0; step < 53; step++) {
    const middle = (low + high) / 2;
    if (tProbabilityWithin(standardized, middle) > 0.005) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

/**
 * Estimate right / left from one positive finite ratio per complete paired
 * round, in observation order. The caller establishes pairing and eligibility.
 * Range and Student intervals use ratio units, spread uses natural logarithms
 * (null for one pair), and percentDelta measures change from the left.
 * Below six pairs both intervals, the direction and the control are null.
 * For a self-comparison control99 tests whether its 99% interval contains one.
 */
export function pairedEstimate(ratios) {
  if (!Array.isArray(ratios) || !ratios.length)
    throw TypeError("Expected paired ratios");
  const observed = [...ratios];
  let lower = Infinity;
  let upper = 0;
  const logs = observed.map((ratio) => {
    if (!Number.isFinite(ratio) || ratio <= 0)
      throw TypeError("Expected a positive finite ratio");
    lower = Math.min(lower, ratio);
    upper = Math.max(upper, ratio);
    return Math.log(ratio);
  });
  const count = logs.length;
  const center = mean(logs);
  const constant = lower === upper;
  const spread = Math.sqrt(variance(logs));
  const estimate = {
    ratios: observed,
    geometricMean: constant ? lower : Math.exp(center),
    percentDelta: 100 * (constant ? lower - 1 : Math.expm1(center)),
    logStandardDeviation: count > 1 ? spread : null,
    range: { lower, upper },
    indicationOnly: count < 6,
    interval95: null,
    interval99: null,
    direction: null,
    control99: null,
  };
  if (estimate.indicationOnly) return estimate;

  const error = spread / Math.sqrt(count);
  function interval(critical) {
    if (constant) return { lower, upper };
    const margin = error * critical;
    return {
      lower: Math.exp(center - margin),
      upper: Math.exp(center + margin),
    };
  }
  const interval95 = interval(studentCritical(count - 1));
  const interval99 = interval(constant ? 0 : controlCritical(count));
  return {
    ...estimate,
    interval95,
    interval99,
    direction:
      interval95.upper < 1
        ? "faster"
        : interval95.lower > 1
          ? "slower"
          : "no-clear-difference",
    control99: interval99.lower <= 1 && interval99.upper >= 1 ? "pass" : "fail",
  };
}

/** Replay one case in observed order. The reader establishes campaign,
 * subject, attempt, model and input equivalence, control outcome and
 * quiet activity before supplying internal proof states. No digest joins. */
function correctionOrders(expected, n, metric, readings) {
  const rows = Array.isArray(readings) ? readings : [];
  function order(series) {
    const samples = [[], []];
    let eligible = rows.length === expected.length;
    for (const [i, slot] of expected.entries()) {
      if (slot.series !== series) continue;
      const row = rows[i];
      if (
        row?.case !== slot.case ||
        row.series !== series ||
        row.round !== slot.round ||
        row.package !== slot.package
      ) {
        // A missing or displaced slot invalidates the order. Preserve only
        // intact case medians as context, never reconstruct a shifted pair.
        if (slot.case === n)
          return { series, baseline: null, candidate: null, excess: null };
        eligible = false;
        continue;
      }
      if (slot.case !== n) continue;
      if (
        row.proven !== true ||
        row.quiet !== true ||
        row.controlOutcome !== "pass"
      )
        eligible = false;
      samples[slot.package - 1].push(row[metric]);
    }
    const [baseline, candidate] = samples.map((values) =>
      values.every(
        (value) =>
          Number.isFinite(value) &&
          value >= 0 &&
          (metric !== "peakHeapBytes" || Number.isSafeInteger(value)),
      )
        ? median(values)
        : null,
    );
    const excess =
      eligible && baseline > 0 && candidate !== null
        ? candidate > 1.2 * baseline
        : null;
    return { series, baseline, candidate, excess };
  }
  return [order("main"), order("reverse")];
}

/** Advisory only. A single eligible crossing requests both orders for
 * this metric alone. A confirmation needs independently verified linkage
 * to the original case and metric. Never pool orders or retry to agreement. */
export function correctionEstimate(n, metric, readings, confirmation) {
  if (metric !== "wallMs" && metric !== "peakHeapBytes")
    throw Error("Unknown correction metric");
  if (n === undefined) throw Error("Expected correction case");
  const repeat = [...correctionLoads(n)];
  const orders = correctionOrders([...correctionLoads()], n, metric, readings);
  const crossing = orders.some(({ excess }) => excess === true);
  const result = {
    case: n,
    metric,
    orders,
    confirmation: null,
    request: null,
    indication: "inconclusive",
  };
  if (!crossing) {
    if (
      confirmation === undefined &&
      orders.every(({ excess }) => excess === false)
    )
      result.indication = "within-limit";
  } else if (confirmation === undefined) {
    result.request = { case: n, metric };
  } else if (
    confirmation?.linked === true &&
    confirmation.case === n &&
    confirmation.metric === metric
  ) {
    result.confirmation = correctionOrders(
      repeat,
      n,
      metric,
      confirmation.rows,
    );
    if (
      [...orders, ...result.confirmation].every(({ excess }) => excess === true)
    )
      result.indication = "confirmed-excess";
  }
  return result;
}
