import { median } from "./comparison-performance.mjs";

const mean = (values) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;
const variance = (values) => {
  if (values.length < 2) return 0;
  const origin = values[0];
  const average = mean(values.map((value) => value - origin));
  return (
    values.reduce((sum, value) => sum + (value - origin - average) ** 2, 0) /
    (values.length - 1)
  );
};
const positiveSample = (value) => Number.isSafeInteger(value) && value > 0;
const blockOrder = ["AB", "BA", "BA", "AB"];
export const balancedPilotDesign = Object.freeze({
  blocks: 4,
  processes: 2,
  repetitions: 12,
});

function supportedPilot(processes, warmups, repetitions) {
  return (
    processes === balancedPilotDesign.processes &&
    warmups === 0 &&
    repetitions >= 6 &&
    repetitions <= balancedPilotDesign.repetitions
  );
}

function workerSlot(block, process, variant) {
  return {
    block,
    process,
    variant,
    sampleId: `block-${block}-${variant.toLowerCase()}-${process}`,
  };
}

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
    blocks < 2 ||
    blocks > maxBlocks ||
    processes < 1 ||
    warmups < 0 ||
    repetitions < 1 ||
    (mode === "pilot" &&
      (blocks !== balancedPilotDesign.blocks ||
        !supportedPilot(processes, warmups, repetitions))) ||
    !(Number.isFinite(delta) && delta > 0) ||
    !["wallNanos", "sourceToLoadNanos"].includes(metric)
  )
    throw Error("Invalid balanced comparison plan");
  const roster = Array.from({ length: blocks }, (_, block) =>
    Array.from({ length: processes }, (_, process) =>
      [...blockOrder[block % blockOrder.length]].map((variant) =>
        workerSlot(block, process, variant),
      ),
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

/** Validate dimensions before allocating or executing any caller-supplied schedule. */
export function assertBalancedRoster(plan) {
  if (
    !Array.isArray(plan.roster) ||
    plan.blocks < 2 ||
    plan.roster.length !== plan.blocks ||
    !Number.isSafeInteger(plan.processes) ||
    plan.processes < 1 ||
    !Number.isSafeInteger(plan.repetitions) ||
    plan.repetitions < 1 ||
    (plan.mode === "pilot" &&
      (plan.blocks !== balancedPilotDesign.blocks ||
        !supportedPilot(plan.processes, plan.warmups, plan.repetitions))) ||
    plan.roster.some(
      (block) => !Array.isArray(block) || block.length / 2 !== plan.processes,
    )
  )
    throw Error(
      "Balanced plan dimensions differ from the frozen worker roster",
    );
  for (const [block, positions] of plan.roster.entries()) {
    const order = blockOrder[block % blockOrder.length];
    if (
      !positions.every((slot, position) => {
        const expected = workerSlot(
          block,
          Math.floor(position / 2),
          order[position % 2],
        );
        return (
          slot?.sampleId === expected.sampleId &&
          slot.variant === expected.variant &&
          slot.block === expected.block &&
          slot.process === expected.process
        );
      })
    )
      throw Error("Balanced plan worker order differs from its A/B slots");
  }
}

/** Analyze only the frozen block roster. A failed process never supplies a successful pair. */
export function analyzeBalancedLoads(
  plan,
  samples,
  { sameInstalledSubject = false } = {},
) {
  assertBalancedRoster(plan);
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
      !sameInstalledSubject &&
      interval.upper < 1 &&
      !(sign.lower > 1)
        ? "speedup"
        : "inconclusive",
    blocks,
    interval,
    sign,
  };
}

function settleWarmups(trials, repetitions) {
  const tail = trials.map((values) => Math.log(median(values.slice(-2))));
  const noise = Math.sqrt(
    mean(trials.map((values) => variance(values.slice(-4).map(Math.log)))),
  );
  const settled = Array.from(
    { length: repetitions - 3 },
    (_, index) => index,
  ).filter(
    (index) =>
      median(
        trials.map((values, i) =>
          Math.abs(Math.log(median(values.slice(index, index + 2))) - tail[i]),
        ),
      ) <= noise,
  );
  return { settled, noise };
}

function medianDesignVariance(trials, available, repetitions, processes) {
  const iterationMeans = [];
  const processVariances = [];
  const blockVariances = [];
  // Every aligned iteration window and process group yields the same statistic
  // as confirmation. Only between-block observations form a replicate series.
  for (let iteration = 0; iteration <= available - repetitions; iteration++) {
    const processMedians = trials.map((variants) =>
      variants.map((values) =>
        values.map((runs) =>
          median(runs.slice(iteration, iteration + repetitions)),
        ),
      ),
    );
    const processMeans = [];
    for (
      let process = 0;
      process <= trials[0][0].length - processes;
      process++
    ) {
      const differences = processMedians.map(([a, b]) =>
        Math.log(
          median(b.slice(process, process + processes)) /
            median(a.slice(process, process + processes)),
        ),
      );
      processMeans.push(mean(differences));
      blockVariances.push(variance(differences));
    }
    iterationMeans.push(mean(processMeans));
    processVariances.push(variance(processMeans));
  }
  return {
    iteration: variance(iterationMeans),
    process: mean(processVariances),
    block: mean(blockVariances),
  };
}

function analyzePilot(plan, samples) {
  const trials = plan.roster.map((slots) =>
    ["A", "B"].map((variant) =>
      slots
        .filter((slot) => slot.variant === variant)
        .map(({ sampleId }) => samples.get(sampleId)[plan.metric]),
    ),
  );
  const perVariant = [0, 1].map((variant) =>
    settleWarmups(
      trials.flatMap((block) => block[variant]),
      plan.repetitions,
    ),
  );
  const [a, b] = perVariant;
  const warmupsByVariant = { A: a.settled[0] ?? null, B: b.settled[0] ?? null };
  const noiseByVariant = { A: a.noise, B: b.noise };
  const noise = Math.max(a.noise, b.noise);
  // Existing protocols use one count. Require both variants to settle there.
  const warmups = a.settled.find((count) => b.settled.includes(count));
  if (warmups === undefined)
    return {
      status: "warmup-unsettled",
      warmupsByVariant,
      noiseByVariant,
      noise,
    };
  const available = plan.repetitions - warmups;
  const warmed = trials.map((variants) =>
    variants.map((values) => values.map((runs) => runs.slice(warmups))),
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
  const costPerIteration = median(warmed.flat(3));
  let preferred;
  for (let repetitions = 4; repetitions <= available; repetitions++) {
    for (let processes = 1; processes <= plan.processes; processes++) {
      const components = medianDesignVariance(
        warmed,
        available,
        repetitions,
        processes,
      );
      const sigma = Math.sqrt(
        components.block + components.process + components.iteration,
      );
      const cost =
        2 * processes * (startup + (warmups + repetitions) * costPerIteration);
      const score = sigma ** 2 * cost;
      if (!preferred || score < preferred.score)
        preferred = { repetitions, processes, sigma, score, components };
    }
  }
  return {
    ...plannedBlockCount(preferred.sigma, plan.delta, plan.maxBlocks),
    warmups,
    warmupsByVariant,
    repetitions: preferred.repetitions,
    processes: preferred.processes,
    sigma: preferred.sigma,
    components: preferred.components,
    noise,
    noiseByVariant,
  };
}
