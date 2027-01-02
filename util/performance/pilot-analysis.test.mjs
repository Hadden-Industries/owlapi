/** Sealed synthetic studies. All durations are independent integer ns. */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCampaign } from "../../test/performance-campaign.mjs";
import { summarizeStudy } from "./pilot-analysis.mjs";

const delay = () => [1300000, 650000];

async function study(contrast, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), "owlapi-pilot-"));
  try {
    const { records, paths } = await makeCampaign(directory, {
      pilot: true,
      ...options,
    });
    const originals = await Promise.all(paths.map((path) => readFile(path)));
    const before = structuredClone(records);
    const result = await summarizeStudy(records, contrast);
    expect(records).toEqual(before);
    for (const [i, path] of paths.entries())
      expect((await readFile(path)).equals(originals[i])).toBe(true);
    return result;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("four delayed cases detect despite an unchanged peak", async () => {
  const result = await study("delay", { rightLoad: delay });
  expect(result).toMatchObject({
    complete: true,
    control: "pass",
    detected: true,
    falseFailure: null,
    slower: null,
    losses: 0,
  });
  expect(result.cases.map(({ n, fixture }) => [n, fixture])).toEqual([
    [1, "sosa"],
    [2, "wine"],
    [3, "geonames"],
    [4, "universal-ontology/extended"],
  ]);
  for (const row of result.cases) {
    expect(row.detected).toBe(true);
    expect(row.series).toHaveLength(3);
    for (const metric of ["cold", "reload", "peak"]) {
      const reading = row.series.find((item) => item.metric === metric);
      const ratio = metric === "peak" ? 1 : 1.3;
      expect(reading).toMatchObject({
        eligibility: "comparable",
        ratio,
        interval95: { lower: ratio, upper: ratio },
        reasons: [],
      });
      expect(reading.spread).toBeCloseTo(0, 12);
    }
  }
});

test("one unchanged reload defeats detection", async () => {
  const result = await study("delay", {
    rightLoad: (n) => (n === 4 ? [1300000, 500000] : delay()),
  });
  expect(result.complete).toBe(true);
  expect(result.detected).toBe(false);
  expect(result.cases.map((row) => row.detected)).toEqual([
    true,
    true,
    true,
    false,
  ]);
});

test("detection requires the lower bound above one", async () => {
  const result = await study("delay", {
    rightLoad: (_, round) => [round % 2 ? 800000 : 1300000, 650000],
  });
  const cold = result.cases[0].series.find((item) => item.metric === "cold");
  expect(cold.ratio).toBeGreaterThan(1);
  expect(cold.spread).toBeGreaterThan(0);
  expect(cold.interval95.lower).toBeLessThan(1);
  expect(result.complete).toBe(true);
  expect(result.detected).toBe(false);
});

test.each([
  [500000, "pass", false, false],
  [550000, "pass", true, false],
  [600000, "inconclusive", true, false],
  [600001, "fail", true, true],
])(
  "unchanged contrast with one reload series at %i ns",
  async (reload, decision, slower, falseFailure) => {
    const result = await study("self", {
      rightLoad: (n) => [1000000, n === 3 ? reload : 500000],
    });
    expect(result).toMatchObject({
      control: "pass",
      complete: true,
      detected: null,
      slower,
      falseFailure,
    });
    const reloadCase = result.cases[2];
    const reading = reloadCase.series.find((item) => item.metric === "reload");
    expect(reading.decision).toBe(decision);
    expect(reading.direction).toBe(slower ? "slower" : "no-clear-difference");
  },
);

test.each(["delay", "self"])("failed control blocks %s", async (contrast) => {
  const result = await study(contrast, {
    rightLoad: delay,
    failedControl: true,
  });
  expect(result).toMatchObject({
    control: "fail",
    complete: false,
    detected: null,
    falseFailure: null,
    slower: null,
  });
  expect(result.cases).toHaveLength(4);
  for (const row of result.cases) {
    expect(row.detected).toBeNull();
    for (const reading of row.series) {
      expect(reading.eligibility).toBe("context-only");
      expect(reading.reasons).toContain("control fail");
    }
  }
});

test("a refused treatment keeps the study incomplete", async () => {
  const result = await study("delay", { refusal: true, rightLoad: delay });
  expect(result.complete).toBe(false);
  expect(result.detected).toBeNull();
  expect(result.cases).toHaveLength(4);
  expect(result.cases[0].detected).toBeNull();
  expect(result.cases[0].series).toHaveLength(3);
  for (const reading of result.cases[0].series) {
    expect(reading.eligibility).toBe("incompatible");
    expect(reading.reasons).toContain("refused");
  }
});
