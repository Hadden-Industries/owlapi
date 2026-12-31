import {
  mean,
  studentCritical,
  tProbabilityWithin,
  variance,
} from "../owlapi-reference/comparison-statistics.mjs";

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
