import { median } from "./comparison-performance.mjs";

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

// Lanczos approximation used to normalize the incomplete beta distribution.
const lanczosCoefficients = [
  676.5203681218851, -1259.1392167224028, 771.3234287776531, -176.6150291621406,
  12.507343278686905, -0.13857109526572012, 9.984369578019572e-6,
  1.5056327351493116e-7,
];

function logGamma(value) {
  const z = value - 1;
  const sum = lanczosCoefficients.reduce(
    (total, coefficient, index) => total + coefficient / (z + index + 1),
    0.9999999999998099,
  );
  const t = z + 7.5;
  return (
    0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(sum)
  );
}

function betaFraction(a, b, x) {
  const tiny = 1e-300;
  const safe = (value) => (Math.abs(value) < tiny ? tiny : value);
  let c = 1;
  let d = 1 / safe(1 - ((a + b) * x) / (a + 1));
  let value = d;
  for (let k = 1; k <= 200; k++) {
    const twice = 2 * k;
    const advance = (numerator) => {
      d = 1 / safe(1 + numerator * d);
      c = safe(1 + numerator / c);
      return c * d;
    };
    value *= advance((k * (b - k) * x) / ((a + twice - 1) * (a + twice)));
    const step = advance(
      -((a + k) * (a + b + k) * x) / ((a + twice) * (a + twice + 1)),
    );
    value *= step;
    if (Math.abs(step - 1) <= 3e-14) return value;
  }
  throw Error("Student t tail did not converge");
}

function incompleteBeta(a, b, x) {
  if (x <= 0 || x >= 1) return x <= 0 ? 0 : 1;
  if (x > (a + 1) / (a + b + 2)) return 1 - incompleteBeta(b, a, 1 - x);
  const scale = Math.exp(
    logGamma(a + b) -
      logGamma(a) -
      logGamma(b) +
      a * Math.log(x) +
      b * Math.log1p(-x),
  );
  return (scale * betaFraction(a, b, x)) / a;
}

function tProbabilityWithin(logs, target) {
  const mean = logs.reduce((sum, value) => sum + value, 0) / logs.length;
  const df = logs.length - 1;
  const squared = logs.reduce((sum, value) => sum + (value - mean) ** 2, 0);
  if (squared === 0) return mean < target ? 0 : 1;
  const t = (mean - target) / Math.sqrt(squared / (df * logs.length));
  const tail = incompleteBeta(df / 2, 0.5, df / (df + t * t)) / 2;
  return t < 0 ? tail : 1 - tail;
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
