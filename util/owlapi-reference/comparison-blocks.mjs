import { median } from "./comparison-performance.mjs";

const mean = (values) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;
const variance = (values) => {
  if (values.length < 2) return 0;
  const average = mean(values);
  return (
    values.reduce((sum, value) => sum + (value - average) ** 2, 0) /
    (values.length - 1)
  );
};
const positiveSample = (value) => Number.isSafeInteger(value) && value > 0;

/** Freeze the alternating pair order, each distinct process and the analysis before measuring. */
export function balancedLoadPlan({
  kind,
  blocks,
  processes,
  warmups,
  repetitions,
  mode,
  delta,
  maxBlocks,
  metric = "wallNanos",
}) {
  if (
    !["js-js", "js-java"].includes(kind) ||
    !["pilot", "confirmation", "control"].includes(mode) ||
    ![blocks, processes, warmups, repetitions, maxBlocks].every(
      Number.isSafeInteger,
    ) ||
    blocks < (mode === "pilot" ? 4 : 2) ||
    blocks > maxBlocks ||
    processes < 1 ||
    warmups < 0 ||
    repetitions < 1 ||
    (mode === "pilot" && (processes < 2 || warmups !== 0 || repetitions < 6)) ||
    !(Number.isFinite(delta) && delta > 0) ||
    !["wallNanos", "sourceToLoadNanos"].includes(metric)
  )
    throw Error("Invalid balanced comparison plan");
  const order = ["AB", "BA", "BA", "AB"];
  const roster = Array.from({ length: blocks }, (_, block) =>
    Array.from({ length: processes }, (_, process) =>
      [...order[block % order.length]].map((variant) => ({
        block,
        process,
        variant,
        sampleId: `block-${block}-${variant.toLowerCase()}-${process}`,
      })),
    ).flat(),
  );
  return {
    schemaVersion: 1,
    kind,
    mode,
    metric,
    blocks,
    processes,
    warmups,
    repetitions,
    maxBlocks,
    delta,
    alpha: 0.05,
    estimator: "paired-log-ratio",
    roster,
  };
}

/** Normal-approximation planning rule with two reserved degrees for small samples. */
export function plannedBlockCount(sigma, delta, maximum) {
  const blocks = Math.ceil(7.85 * (sigma / delta) ** 2) + 2;
  return { blocks, status: blocks > maximum ? "below-resolution" : "planned" };
}

// Two-sided 95% Student critical values for 1 through 30 degrees of freedom.
const tCritical = [
  12.706204736, 4.30265273, 3.182446305, 2.776445105, 2.570581836, 2.446911851,
  2.364624252, 2.306004135, 2.262157163, 2.228138852, 2.20098516, 2.17881283,
  2.160368656, 2.144786688, 2.131449546, 2.119905299, 2.109815578, 2.10092204,
  2.093024054, 2.085963447, 2.079613845, 2.073873068, 2.06865761, 2.063898562,
  2.059538553, 2.055529439, 2.051830516, 2.048407142, 2.045229642, 2.042272456,
];

function studentCritical(degrees) {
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

function signInterval(values, alpha) {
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

const ratioBlock = ([a, b]) => ({
  a,
  b,
  ratio: b / a,
  logRatio: Math.log(b / a),
  differenceMs: (b - a) / 1e6,
});

/** Analyze only the frozen block roster. A failed process never supplies a successful pair. */
export function analyzeBalancedLoads(plan, samples) {
  const slots = plan.roster.flat();
  const positions = new Map(slots.map((slot, index) => [slot.sampleId, index]));
  const byId = new Map();
  let prior = -1;
  for (const sample of samples) {
    const position = positions.get(sample.sampleId) ?? -1;
    if (position <= prior)
      throw Error("Balanced worker repeated or outside the frozen roster");
    byId.set(sample.sampleId, sample);
    prior = position;
  }
  const complete = (sample) =>
    sample?.status === "completed" &&
    sample.networkAttempts === 0 &&
    Array.isArray(sample[plan.metric]) &&
    sample[plan.metric].length === plan.repetitions &&
    sample[plan.metric].every(positiveSample);
  const blocks = plan.roster.map((slots, block) => {
    const missing = slots
      .filter(({ sampleId }) => !complete(byId.get(sampleId)))
      .map(({ sampleId }) => sampleId);
    if (missing.length) return { block, status: "incomplete", missing };
    const medians = ["A", "B"].map((variant) =>
      median(
        slots
          .filter((slot) => slot.variant === variant)
          .map(({ sampleId }) => median(byId.get(sampleId)[plan.metric])),
      ),
    );
    return { block, status: "completed", ...ratioBlock(medians) };
  });
  if (blocks.some(({ status }) => status !== "completed"))
    return { status: "incomplete", blocks };
  if (plan.mode === "pilot")
    return { status: "pilot", blocks, pilot: analyzePilot(plan, byId) };
  const log = blocks.map(({ logRatio }) => logRatio);
  const estimate = mean(log);
  const margin =
    studentCritical(blocks.length - 1) *
    Math.sqrt(variance(log) / blocks.length);
  const interval = {
    estimate: Math.exp(estimate),
    lower: Math.exp(estimate - margin),
    upper: Math.exp(estimate + margin),
  };
  const sign = signInterval(
    blocks.map(({ ratio }) => ratio),
    plan.alpha,
  );
  return {
    status:
      plan.mode === "confirmation" &&
      plan.kind === "js-js" &&
      interval.upper < 1 &&
      !(sign.lower > 1)
        ? "speedup"
        : "inconclusive",
    blocks,
    interval,
    sign,
  };
}

function analyzePilot(plan, samples) {
  const trials = [...samples.values()].map((sample) => sample[plan.metric]);
  const logTrials = trials.map((values) => values.map(Math.log));
  const tail = logTrials.map((values) => median(values.slice(-2)));
  const noise = Math.sqrt(
    mean(logTrials.map((values) => variance(values.slice(-4)))),
  );
  const warmups = Array.from(
    { length: plan.repetitions - 3 },
    (_, index) => index,
  ).find(
    (index) =>
      Math.abs(
        median(
          logTrials.map(
            (values, i) => median(values.slice(index, index + 2)) - tail[i],
          ),
        ),
      ) <= noise,
  );
  if (warmups === undefined) return { status: "warmup-unsettled", noise };
  const live = (id) =>
    samples.get(id)[plan.metric].slice(warmups).map(Math.log);
  const iteration = mean([...samples.keys()].map((id) => variance(live(id))));
  const differences = [];
  const processes = [];
  for (const slots of plan.roster) {
    const [a, b] = ["A", "B"].map((variant) =>
      slots
        .filter((slot) => slot.variant === variant)
        .map(({ sampleId }) => mean(live(sampleId))),
    );
    processes.push(variance(a), variance(b));
    differences.push(mean(b) - mean(a));
  }
  const available = plan.repetitions - warmups;
  const process = Math.max(0, mean(processes) - iteration / available);
  const block = Math.max(
    0,
    variance(differences) -
      (2 * (process + iteration / available)) / plan.processes,
  );
  const durations = [...samples.values()].map((sample) =>
    Math.max(
      0,
      ((sample.workerWindow?.finishedAtMs ?? 0) -
        (sample.workerWindow?.startedAtMs ?? 0)) *
        1e6 -
        sample[plan.metric].reduce((sum, value) => sum + value, 0),
    ),
  );
  const startup = median(durations);
  const costPerIteration = median(trials.flat());
  let preferred;
  for (let repetitions = 4; repetitions <= available; repetitions++) {
    for (let processes = 1; processes <= plan.processes; processes++) {
      const sigma = Math.sqrt(
        block + (2 * (process + iteration / repetitions)) / processes,
      );
      const cost =
        2 * processes * (startup + (warmups + repetitions) * costPerIteration);
      const score = sigma ** 2 * cost;
      if (!preferred || score < preferred.score)
        preferred = { repetitions, processes, sigma, score };
    }
  }
  return {
    ...plannedBlockCount(preferred.sigma, plan.delta, plan.maxBlocks),
    warmups,
    repetitions: preferred.repetitions,
    processes: preferred.processes,
    sigma: preferred.sigma,
    components: { iteration, process, block },
    noise,
  };
}
