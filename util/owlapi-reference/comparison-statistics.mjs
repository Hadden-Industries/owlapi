/** Numeric kernels shared by comparison replay and browser readers.
 * Callers supply finite samples and validate their experiment design. */

/** Median of a nonempty sample, leaving the input order untouched. */
export const median = (values) => {
  const sorted = [...values].sort((left, right) => left - right);
  const center = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[center]
    : (sorted[center - 1] + sorted[center]) / 2;
};

/**
 * Aggregate whole API workload readings. Java rounds each elapsed time to
 * 0.001 ms in the JVM and rounds the midpoint again for an even sample.
 * The JS clock retains its precision and its heap delta can be negative.
 */
export function groupedMedian(engine, measurements, runCount) {
  if (engine !== "java" && engine !== "js")
    throw Error("Unknown grouped benchmark engine");
  const java = engine === "java";
  const heap = java ? "retainedHeapDeltaBytes" : "sampledHeapDeltaBytes";
  if (
    !Number.isSafeInteger(runCount) ||
    runCount < 1 ||
    !Array.isArray(measurements) ||
    measurements.length !== runCount
  )
    throw Error("Invalid timing samples: wrong group size");
  const walls = [];
  const deltas = [];
  for (const sample of measurements) {
    if (
      !Number.isFinite(sample?.wallMs) ||
      sample.wallMs < 0 ||
      !Number.isSafeInteger(sample[heap]) ||
      (java && sample[heap] < 0)
    )
      throw Error("Invalid timing samples: bad group reading");
    walls.push(sample.wallMs);
    deltas.push(sample[heap]);
  }
  const wall = median(walls);
  return {
    wallMs: java && runCount % 2 === 0 ? Math.round(wall * 1000) / 1000 : wall,
    [heap]: Math.round(median(deltas)),
  };
}

/** Arithmetic mean of a nonempty sample. */
export const mean = (values) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

/** Sample variance about a shifted origin, or zero below two samples. */
export const variance = (values) => {
  if (values.length < 2) return 0;
  const origin = values[0];
  const average = mean(values.map((value) => value - origin));
  return (
    values.reduce((sum, value) => sum + (value - origin - average) ** 2, 0) /
    (values.length - 1)
  );
};

// Two-sided 95% Student critical values for 1 through 30 degrees of freedom.
const tCritical = [
  12.706204736, 4.30265273, 3.182446305, 2.776445105, 2.570581836, 2.446911851,
  2.364624252, 2.306004135, 2.262157163, 2.228138852, 2.20098516, 2.17881283,
  2.160368656, 2.144786688, 2.131449546, 2.119905299, 2.109815578, 2.10092204,
  2.093024054, 2.085963447, 2.079613845, 2.073873068, 2.06865761, 2.063898562,
  2.059538553, 2.055529439, 2.051830516, 2.048407142, 2.045229642, 2.042272456,
];

/** Two-sided 95% Student critical value for positive integral degrees of freedom. */
export function studentCritical(degrees) {
  if (degrees <= tCritical.length) return tCritical[degrees - 1];
  // Cornish-Fisher expansion through order df^-4 beyond the tabulated range.
  const z = 1.959963984540054;
  return (
    z +
    (z ** 3 + z) / (4 * degrees) +
    (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * degrees ** 2) +
    (3 * z ** 7 + 19 * z ** 5 + 17 * z ** 3 - 15 * z) / (384 * degrees ** 3) +
    (79 * z ** 9 + 776 * z ** 7 + 1482 * z ** 5 - 1920 * z ** 3 - 945 * z) /
      (92160 * degrees ** 4)
  );
}

/** Exact two-sided sign interval and counts relative to one for paired ratios.
 * Unbounded endpoints are null when the sample cannot support the requested alpha. */
export function signInterval(values, alpha) {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  // Accumulate the binomial tail in log space so large rosters do not start at zero.
  let logProbability = -n * Math.LN2;
  let tail = 0;
  let excluded = 0;
  for (let i = 0; i < Math.ceil(n / 2); i++) {
    const next = tail + Math.exp(logProbability);
    if (next > alpha / 2) break;
    tail = next;
    excluded = i + 1;
    logProbability += Math.log(n - i) - Math.log(i + 1);
  }
  return {
    lower: excluded ? sorted[excluded - 1] : null,
    upper: excluded ? sorted[n - excluded] : null,
    confidence: 1 - 2 * tail,
    below: sorted.filter((value) => value < 1).length,
    equal: sorted.filter((value) => value === 1).length,
    above: sorted.filter((value) => value > 1).length,
  };
}

// Lanczos approximation used to normalize the incomplete beta distribution.
const lanczosCoefficients = [
  676.5203681218851, -1259.1392167224028, 771.3234287776531, -176.6150291621406,
  12.507343278686905, -0.13857109526572012, 9.984369578019572e-6,
  1.5056327351493116e-7,
];

/** Log gamma for positive arguments used in the Student tail. */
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

/** Evaluate the continued fraction or reject nonconvergence. */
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

/** Regularized incomplete beta for positive shape parameters and x in [0,1]. */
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

/** One-sided Student probability for paired log ratios against a log target.
 * Constant samples must beat the target strictly. Nonconvergent tails throw. */
export function tProbabilityWithin(logs, target) {
  const average = mean(logs);
  const df = logs.length - 1;
  const squared = logs.reduce((sum, value) => sum + (value - average) ** 2, 0);
  if (squared === 0) return average < target ? 0 : 1;
  const t = (average - target) / Math.sqrt(squared / (df * logs.length));
  const tail = incompleteBeta(df / 2, 0.5, df / (df + t * t)) / 2;
  return t < 0 ? tail : 1 - tail;
}

/** Upper middle for even sample counts, without mutating the observations. */
export const parserMedian = (values) => {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)];
};

function parserMedians(measurements, keys) {
  return Object.fromEntries(
    keys.map((key) => [
      key,
      parserMedian(measurements.map((entry) => entry[key])),
    ]),
  );
}

export const medianEventLoopTimes = (measurements) =>
  parserMedians(measurements, ["wallMs", "operationMs", "postOperationMs"]);

const DEFAULT_MAX_REGRESSION_FRACTION = 0.2;
const DEFAULT_MAX_BOUNDED_DETECTION_HEAP_BYTES = 64 * 1024;

const relativeChange = (baseline, candidate) =>
  baseline === 0
    ? candidate === 0
      ? 0
      : Number.POSITIVE_INFINITY
    : candidate / baseline - 1;

const requireNonNegativeFiniteNumber = (value, name) => {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new TypeError(`${name} must be a non-negative finite number`);
  }
  return value;
};

export const evaluateBoundedDetectionGate = ({
  baseline,
  candidate,
  maxAbsolutePeakHeapDeltaBytes = DEFAULT_MAX_BOUNDED_DETECTION_HEAP_BYTES,
  maxRelativeRegression = DEFAULT_MAX_REGRESSION_FRACTION,
  scaleSamples,
}) => {
  const baselineWallMs = requireNonNegativeFiniteNumber(
    baseline.wallMs,
    "baseline.wallMs",
  );
  const candidateWallMs = requireNonNegativeFiniteNumber(
    candidate.wallMs,
    "candidate.wallMs",
  );
  const baselinePeakHeapDeltaBytes = requireNonNegativeFiniteNumber(
    baseline.peakHeapDeltaBytes,
    "baseline.peakHeapDeltaBytes",
  );
  const candidatePeakHeapDeltaBytes = requireNonNegativeFiniteNumber(
    candidate.peakHeapDeltaBytes,
    "candidate.peakHeapDeltaBytes",
  );
  requireNonNegativeFiniteNumber(
    maxAbsolutePeakHeapDeltaBytes,
    "maxAbsolutePeakHeapDeltaBytes",
  );
  requireNonNegativeFiniteNumber(
    maxRelativeRegression,
    "maxRelativeRegression",
  );

  const wallChange = relativeChange(baselineWallMs, candidateWallMs);
  const peakHeapDeltaChange = relativeChange(
    baselinePeakHeapDeltaBytes,
    candidatePeakHeapDeltaBytes,
  );
  const withinWallLimit = wallChange <= maxRelativeRegression;
  const withinRelativeHeapLimit = peakHeapDeltaChange <= maxRelativeRegression;
  const withinAbsoluteHeapCeiling =
    candidatePeakHeapDeltaBytes <= maxAbsolutePeakHeapDeltaBytes;
  const usesAbsoluteHeapAlternative =
    !withinRelativeHeapLimit && withinAbsoluteHeapCeiling;
  const scale =
    scaleSamples === undefined
      ? undefined
      : evaluateBoundedDetectionScale({
          maxAbsolutePeakHeapDeltaBytes,
          samples: scaleSamples,
        });
  const scalePass =
    scale === undefined ? !usesAbsoluteHeapAlternative : scale.pass;

  // Large parser workloads retain the relative heap gate. The absolute branch
  // is only for designated mismatch signals, where allocator-sized changes can
  // dominate a tiny denominator. That branch is unavailable without scaling
  // evidence proving rejection did not copy or parse progressively larger input.
  return Object.freeze({
    maxAbsolutePeakHeapDeltaBytes,
    maxRelativeRegression,
    pass:
      withinWallLimit &&
      (withinRelativeHeapLimit || usesAbsoluteHeapAlternative) &&
      scalePass,
    peakHeapDeltaChange,
    ...(scale === undefined ? {} : { scale }),
    usesAbsoluteHeapAlternative,
    wallChange,
    withinAbsoluteHeapCeiling,
    withinRelativeHeapLimit,
    withinWallLimit,
  });
};

export function evaluateBoundedDetectionScale({
  maxAbsolutePeakHeapDeltaBytes = DEFAULT_MAX_BOUNDED_DETECTION_HEAP_BYTES,
  samples,
}) {
  if (!Array.isArray(samples) || samples.length < 3) {
    throw new TypeError(
      "bounded detection scaling requires at least three samples",
    );
  }
  let previousInputBytes = 0;
  const peakHeapDeltas = samples.map(
    ({ inputBytes, peakHeapDeltaBytes }, index) => {
      const normalizedInputBytes = requireNonNegativeFiniteNumber(
        inputBytes,
        `samples[${index}].inputBytes`,
      );
      if (
        normalizedInputBytes === 0 ||
        normalizedInputBytes <= previousInputBytes
      ) {
        throw new TypeError(
          "bounded detection sample sizes must be positive and strictly increasing",
        );
      }
      previousInputBytes = normalizedInputBytes;
      return requireNonNegativeFiniteNumber(
        peakHeapDeltaBytes,
        `samples[${index}].peakHeapDeltaBytes`,
      );
    },
  );
  requireNonNegativeFiniteNumber(
    maxAbsolutePeakHeapDeltaBytes,
    "maxAbsolutePeakHeapDeltaBytes",
  );

  return Object.freeze({
    maxAbsolutePeakHeapDeltaBytes,
    maxObservedPeakHeapDeltaBytes: Math.max(...peakHeapDeltas),
    pass: peakHeapDeltas.every(
      (peakHeapDeltaBytes) =>
        peakHeapDeltaBytes <= maxAbsolutePeakHeapDeltaBytes,
    ),
  });
}

// The same-run Phase 14 control is diagnostic. The accepted measurements
// remain the denominator, even when that control is faster or slower.
const ACCEPTED_PHASE14_MISMATCH = Object.freeze({
  peakHeapDeltaBytes: 42_816,
  wallMs: 13.34,
});

function boundedDetection(rows) {
  const samples = [
    "generated-mismatch-1m-phase15-scale",
    "generated-mismatch-4m-phase15-scale",
    "generated-mismatch-large-phase15",
  ].map((id) => {
    const row = rows.get(id);
    if (!row) throw Error("Missing bounded detection sample");
    const { inputBytes, median } = row;
    return {
      inputBytes,
      peakHeapDeltaBytes: median.peakHeapDeltaBytes,
      wallMs: median.wallMs,
    };
  });
  const { scale, ...pair } = evaluateBoundedDetectionGate({
    baseline: ACCEPTED_PHASE14_MISMATCH,
    candidate: samples.at(-1),
    scaleSamples: samples,
  });
  return Object.freeze({
    baseline: Object.freeze({
      ...ACCEPTED_PHASE14_MISMATCH,
      id: "phase14.accepted.generated-mismatch-large",
    }),
    pair: Object.freeze(pair),
    pass: pair.pass,
    scale: Object.freeze({ ...scale, samples: Object.freeze(samples) }),
  });
}

// Preserve any prior exit status unless the original JSON-LD gate failed.
export function parserGateExitCode(summary) {
  return summary.gates?.boundedDetection.pass === false ? 1 : undefined;
}

// Only completed, validated runs enter this projection. Keep the samples in
// native order. Output size describes the work, never a clock or divisor.
export function summarizeParserProgram(
  { sampling, observations },
  measuredRuns,
) {
  const rows = new Map();
  for (const {
    id,
    phase,
    measurement,
    index,
    chunkSize,
    inputBytes,
    shape,
  } of observations) {
    if (phase !== "measured") continue;
    if (!rows.has(id))
      rows.set(id, {
        ...(chunkSize === undefined ? {} : { chunkSize }),
        id,
        ...(inputBytes === undefined ? {} : { inputBytes }),
        ...(shape === undefined ? {} : { shape }),
        ...(sampling === "observed-heap"
          ? { outputQuads: measurement.outputQuads }
          : {}),
        measurements: [],
      });
    const row = rows.get(id);
    if (index !== row.measurements.length)
      throw Error("Unexpected parser sample order");
    row.measurements.push(measurement);
  }
  if (!rows.size) throw Error("Missing measured parser workloads");
  for (const row of rows.values()) {
    const { measurements } = row;
    if (measurements.length !== measuredRuns)
      throw Error("Incomplete measured parser workload");
    row.median = parserMedians(
      measurements,
      Object.keys(measurements[0]).filter((key) => key !== "outputQuads"),
    );
  }
  return {
    results: Array.from(rows.values()),
    ...(sampling === "jsonld-event-loop"
      ? { gates: { boundedDetection: boundedDetection(rows) } }
      : {}),
  };
}

// The v3 reader validates the worker, definition and matching contract first.
// A fully flushed failed worker is still evidence only, never a result.
export function summarizeParserWorker(
  contract,
  { warmups, measuredRuns },
  { status, phases },
) {
  if (status !== "completed") throw Error("Incomplete parser worker");
  const groups = phases.slice(contract.firstUse ? 1 : 0);
  if (groups.length !== contract.phases.length)
    throw Error("Incomplete parser schedule");
  const observations = groups.flatMap(({ id, samples }, position) => {
    const workload = contract.phases[position];
    if (workload.id !== id) throw Error("Unexpected parser workload");
    return samples.slice(warmups).map((sample, index) => {
      const measurement = { ...sample };
      delete measurement.consumed;
      return { ...workload, phase: "measured", index, measurement };
    });
  });
  return summarizeParserProgram(
    { sampling: contract.sampling, observations },
    measuredRuns,
  );
}
