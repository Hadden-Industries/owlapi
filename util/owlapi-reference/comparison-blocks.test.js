import {
  analyzeBalancedLoads,
  localBalancedAnalysis,
  balancedLoadPlan,
} from "./comparison-blocks.mjs";

test("pilot analysis requires the process count to match its frozen blocks", () => {
  const plan = balancedLoadPlan({
    kind: "js-js",
    mode: "pilot",
    blocks: 4,
    processes: 2,
    warmups: 0,
    repetitions: 8,
    delta: 0.03,
    maxBlocks: 20,
  });
  expect(() => analyzeBalancedLoads({ ...plan, processes: 3 }, [])).toThrow(
    "dimensions differ from the frozen worker roster",
  );
  expect(() => analyzeBalancedLoads({ ...plan, repetitions: 13 }, [])).toThrow(
    "dimensions differ from the frozen worker roster",
  );
  expect(() =>
    analyzeBalancedLoads(
      { ...plan, blocks: 5, roster: [...plan.roster, plan.roster[0]] },
      [],
    ),
  ).toThrow("dimensions differ from the frozen worker roster");
  const roster = structuredClone(plan.roster);
  roster[0][1] = roster[0][0];
  expect(() => analyzeBalancedLoads({ ...plan, roster }, [])).toThrow(
    "worker order differs from its A/B slots",
  );
});

const pilot = (kind = "js-js") =>
  balancedLoadPlan({
    kind,
    blocks: 4,
    mode: "pilot",
    processes: 2,
    repetitions: 12,
    warmups: 0,
    delta: 0.03,
    maxBlocks: 20,
  });

const samples = (plan, iterations) =>
  plan.roster.flat().map((slot) => ({
    sampleId: slot.sampleId,
    status: "completed",
    networkAttempts: 0,
    [plan.metric]: iterations(slot),
  }));

test("isolated pauses that leave medians unchanged do not consume the pilot's resolution", () => {
  const plan = pilot();
  const data = samples(plan, ({ block, variant }) => {
    const values = Array(plan.repetitions).fill(100_000);
    if (variant === (block % 2 ? "A" : "B")) values[3 + block] = 100_000_000;
    return values;
  });
  expect(analyzeBalancedLoads(plan, data).pilot).toMatchObject({
    status: "planned",
    blocks: 2,
    sigma: 0,
    components: { iteration: 0, process: 0, block: 0 },
  });
});

test("each variant must settle on the shared warmup count", () => {
  const plan = pilot("js-java");
  const data = samples(plan, ({ variant }) =>
    variant === "A"
      ? [300_000, 300_000, 300_000, ...Array(9).fill(100_000)]
      : [100_000, 100_000, ...Array(10).fill(300_000)],
  );
  expect(analyzeBalancedLoads(plan, data).pilot).toMatchObject({
    status: "planned",
    warmups: 3,
    warmupsByVariant: { A: 3, B: 2 },
    noiseByVariant: { A: 0, B: 0 },
  });
});

test("the larger first settling count can still leave the other variant unsettled", () => {
  const plan = pilot("js-java");
  const data = samples(plan, ({ variant }) =>
    variant === "A"
      ? [100_000, 100_000, 300_000, 300_000, ...Array(8).fill(100_000)]
      : [100_000, 100_000, ...Array(10).fill(300_000)],
  );
  expect(analyzeBalancedLoads(plan, data).pilot).toMatchObject({
    status: "planned",
    warmups: 4,
    warmupsByVariant: { A: 0, B: 2 },
  });
});

test("persistent variation of block medians still limits resolution", () => {
  const plan = pilot();
  const data = samples(plan, ({ block, variant }) =>
    Array(plan.repetitions).fill(
      variant === "A" ? 100_000 : 100_000 + block * 40_000,
    ),
  );
  expect(analyzeBalancedLoads(plan, data).pilot).toMatchObject({
    status: "below-resolution",
    components: { iteration: 0, process: 0 },
  });
});

test("verified equal installations preserve intervals and cannot earn speedup", () => {
  const plan = balancedLoadPlan({
    kind: "js-js",
    mode: "confirmation",
    blocks: 6,
    processes: 1,
    warmups: 0,
    repetitions: 4,
    delta: 0.03,
    maxBlocks: 20,
  });
  const data = samples(plan, ({ variant }) =>
    Array(plan.repetitions).fill(variant === "A" ? 100_000 : 80_000),
  );
  const ordinary = analyzeBalancedLoads(plan, data);
  for (const measurement of [undefined, { status: "diagnostic" }])
    expect(localBalancedAnalysis(ordinary, measurement)).toEqual({
      ...ordinary,
      status: "diagnostic",
    });
  expect(localBalancedAnalysis(ordinary, { status: "timing-review" })).toEqual(
    ordinary,
  );
  expect(ordinary).toMatchObject({
    status: "speedup",
    sign: { lower: 0.8, upper: 0.8, confidence: 0.96875, below: 6, equal: 0 },
  });
  expect(
    analyzeBalancedLoads(plan, data, { sameInstalledSubject: true }),
  ).toEqual({
    ...ordinary,
    status: "inconclusive",
  });
});
