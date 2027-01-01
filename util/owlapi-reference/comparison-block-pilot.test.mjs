import {
  balancedConfirmation,
  resolveBalancedSchedule,
} from "./comparison-job.mjs";
import {
  analyzeBalancedLoads,
  balancedLoadPlan,
  balancedPilotDesign,
} from "./comparison-blocks.mjs";

const plan = balancedLoadPlan({
  ...balancedPilotDesign,
  mode: "pilot",
  kind: "js-js",
  metric: "sourceToLoadNanos",
  warmups: 0,
  maxBlocks: 20,
  delta: 0.03,
});
const performanceProtocol = { coldSamples: 3, warmups: 2, repetitions: 5 };
const attempt = {
  required: ["case"],
  executionId: "original",
  candidate: { mode: "INSTALLED_CANDIDATE" },
  oracle: { jdk: { version: "pinned" } },
  protocols: {
    performance: performanceProtocol,
    sourceThroughLoad: {
      ...performanceProtocol,
      clock: "source-through-load",
      jsTransport: "lazy-stream",
      javaTransport: "file-stream",
    },
    measurement: { toolchain: { node: process.version } },
    balanced: { plan, transport: "lazy-stream" },
    reportCampaign: { host: { cohort: "original" } },
  },
};
const decision = {
  status: "planned",
  blocks: 6,
  processes: 2,
  warmups: 2,
  repetitions: 10,
};
const measurement = {
  status: "timing-review",
  processor: { appliedMask: "1" },
};

it("retains the original pilot subject, clock, transport and selection", () => {
  const { balanced } = balancedConfirmation(
    attempt,
    measurement,
    decision,
    true,
  );
  expect(balanced.transport).toBe("lazy-stream");
  expect(balanced.plan).toMatchObject({
    mode: "confirmation",
    metric: "sourceToLoadNanos",
    processes: 2,
    blocks: 6,
    warmups: 2,
    repetitions: 10,
  });
  expect(balanced.baseline).toEqual(attempt.candidate);
  expect(balanced.pilot).toMatchObject({
    timingEligible: true,
    executionId: "original",
    host: { cohort: "original" },
    processor: measurement.processor,
  });
  for (const change of [{ warmups: 3 }, { processes: 3 }, { blocks: 21 }])
    expect(() =>
      balancedConfirmation(
        attempt,
        measurement,
        { ...decision, ...change },
        true,
      ),
    ).toThrow();
});

// Of 244 candidate slots, reserve four per clock (three cold and one
// warm). Vary the observed block spread to cross the remaining budget.
it.each([
  ["wallNanos", 4544, 240],
  ["sourceToLoadNanos", 4504, 236],
])("bounds confirmation derived from a %s pilot", (metric, spread, last) => {
  const source = structuredClone(attempt);
  if (metric === "wallNanos") delete source.protocols.sourceThroughLoad;
  const pilotPlan = balancedLoadPlan({
    ...plan,
    metric,
    delta: 0.01,
    maxBlocks: 300,
  });
  source.protocols.balanced.plan = pilotPlan;
  const derive = (step) =>
    analyzeBalancedLoads(
      pilotPlan,
      pilotPlan.roster.flat().map(({ sampleId, block, variant }) => ({
        sampleId,
        status: "completed",
        networkAttempts: 0,
        [metric]: Array(pilotPlan.repetitions).fill(
          100_000 + (variant === "A" ? 0 : block * step),
        ),
      })),
    ).pilot;
  const fits = derive(spread);
  const exceeds = derive(spread + 10);
  expect(fits).toMatchObject({ status: "planned", processes: 1, blocks: last });
  expect(exceeds).toMatchObject({
    status: "planned",
    processes: 1,
    blocks: last + 1,
  });
  expect(
    balancedConfirmation(source, measurement, fits, true).balanced.plan.roster,
  ).toHaveLength(last);
  expect(() =>
    balancedConfirmation(source, measurement, exceeds, true),
  ).toThrow("Comparison roster exceeds size limit");
});

it("retains diagnostic and closed pilots without granting timing credit", () => {
  const noHost = structuredClone(attempt);
  noHost.protocols.reportCampaign.host = {};
  for (const [source, facts, controls] of [
    [noHost, measurement, true],
    [attempt, measurement, false],
    [attempt, { ...measurement, status: "diagnostic" }, true],
  ])
    expect(
      balancedConfirmation(source, facts, decision, controls).balanced.pilot
        .timingEligible,
    ).toBe(false);
  for (const status of ["below-resolution", "warmup-unsettled"])
    expect(
      balancedConfirmation(attempt, measurement, { status }, false),
    ).toEqual({
      pilotClosure: {
        caseId: "case",
        executionId: "original",
        pilot: { status },
      },
    });
});

it("does not turn a completion pin into an implicit pilot attempt", async () => {
  await expect(
    resolveBalancedSchedule({ blockPilot: {} }, { caseId: "case" }),
  ).rejects.toThrow(/explicit pilot attempt/);
});
