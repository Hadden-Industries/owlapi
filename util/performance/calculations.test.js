import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, SourceTextModule } from "node:vm";
import { correctionEstimate, pairedEstimate } from "./calculations.mjs";
import { correctionLoads } from "./pairing.mjs";

// SciPy 1.18.1 gmean and exp(t.interval(..., loc=mean(logs), scale=sem(logs))).
// The first sample distinguishes the 95% direction from the 99% control.
const samples = [
  {
    ratios: [1.01, 1.01, 1.01, 1.01, 1.01, 0.995],
    average: 1.0074843878019086,
    percent: 0.7484387801908632,
    spread: 0.006108567190696274,
    bounds95: [1.0010465178398122, 1.0139636606048426],
    bounds99: [0.997404485913959, 1.0176661585138969],
    direction: "slower",
    control: "pass",
  },
  {
    ratios: [0.78, 0.82, 0.81, 0.84, 0.76, 0.79, 0.83],
    average: 0.8038411217227323,
    percent: -19.615887827726773,
    spread: 0.03598474041689313,
    bounds95: [0.7775292824622806, 0.8310433620277278],
    bounds99: [0.7643127651968993, 0.8454137866008284],
    direction: "faster",
    control: "fail",
  },
  {
    ratios: [0.9, 1.1, 0.92, 1.08, 0.96, 1.04, 0.98, 1.02, 0.99, 1.01],
    average: 0.9981444965743752,
    percent: -0.18555034256247938,
    spread: 0.06431768515828541,
    bounds95: [0.953260250338949, 1.0451421169480875],
    bounds99: [0.9343018106306146, 1.0663496791997622],
    direction: "no-clear-difference",
    control: "pass",
  },
];

function checkBounds(bounds, [lower, upper]) {
  // The shared Student table rounds critical values to nine decimal places.
  expect(bounds.lower).toBeCloseTo(lower, 10);
  expect(bounds.upper).toBeCloseTo(upper, 10);
}

for (const sample of samples) {
  test(sample.ratios.length + " pairs agree with SciPy in either order", () => {
    const {
      ratios,
      average,
      percent,
      spread,
      bounds95,
      bounds99,
      direction,
      control,
    } = sample;
    const result = pairedEstimate(Object.freeze(ratios));
    assert.deepEqual(result.ratios, ratios);
    assert.notEqual(result.ratios, ratios);
    assert.equal(result.indicationOnly, false);
    expect(result.geometricMean).toBeCloseTo(average, 14);
    expect(result.percentDelta).toBeCloseTo(percent, 12);
    expect(result.logStandardDeviation).toBeCloseTo(spread, 14);
    checkBounds(result.interval95, bounds95);
    checkBounds(result.interval99, bounds99);
    assert.equal(result.direction, direction);
    assert.equal(result.control99, control);

    const inverse = pairedEstimate(ratios.map((ratio) => 1 / ratio));
    expect(inverse.geometricMean).toBeCloseTo(1 / average, 14);
    checkBounds(inverse.interval95, [1 / bounds95[1], 1 / bounds95[0]]);
    checkBounds(inverse.interval99, [1 / bounds99[1], 1 / bounds99[0]]);
    assert.equal(
      inverse.direction,
      { faster: "slower", slower: "faster" }[direction] ?? direction,
    );
    assert.equal(inverse.control99, control);
  });
}

test("short samples show only descriptive results, including the design examples", () => {
  for (const [ratios, percent, lower, upper] of [
    [[0.8, 0.82, 0.79, 0.81], -19.507764828974985, 0.79, 0.82],
    [[0.85, 1.08, 0.97, 1.11], -0.29100277674625197, 0.85, 1.11],
    [[1.1], 10, 1.1, 1.1],
    [Array(5).fill(2), 100, 2, 2],
  ]) {
    const result = pairedEstimate(ratios);
    assert.deepEqual(result.ratios, ratios);
    expect(result.percentDelta).toBeCloseTo(percent, 12);
    assert.deepEqual(result.range, { lower, upper });
    assert.equal(result.indicationOnly, true);
    assert.equal(result.interval95, null);
    assert.equal(result.interval99, null);
    assert.equal(result.direction, null);
    assert.equal(result.control99, null);
    if (ratios.length === 1) assert.equal(result.logStandardDeviation, null);
  }
});

test("constant ratios have point intervals even immediately beside unity", () => {
  for (const [ratio, direction, control] of [
    [1, "no-clear-difference", "pass"],
    [1 - Number.EPSILON / 2, "faster", "fail"],
    [1 + Number.EPSILON, "slower", "fail"],
    [1.3, "slower", "fail"],
  ]) {
    const result = pairedEstimate(Array(30).fill(ratio));
    assert.equal(result.geometricMean, ratio);
    assert.equal(result.logStandardDeviation, 0);
    assert.deepEqual(result.interval95, { lower: ratio, upper: ratio });
    assert.deepEqual(result.interval99, result.interval95);
    assert.equal(result.direction, direction);
    assert.equal(result.control99, control);
  }
});

test("reject missing, sparse, nonnumeric or nonpositive observations", () => {
  for (const input of [
    null,
    "1",
    [],
    Array(2),
    [1, undefined],
    [null],
    ["1"],
    [true],
    [NaN],
    [Infinity],
    [-Infinity],
    [0],
    [-1],
  ]) {
    assert.throws(() => pairedEstimate(input), /ratio/i);
  }
});

test("load and calculate in a reader without host services", async () => {
  const deny = () => {
    throw Error("Unavailable reader capability");
  };
  const context = createContext();
  for (const name of [
    "process",
    "document",
    "window",
    "fetch",
    "WebSocket",
    "XMLHttpRequest",
    "Date",
    "performance",
    "crypto",
  ]) {
    Object.defineProperty(context, name, { get: deny });
  }
  const load = (path) =>
    new SourceTextModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
      context,
    });
  const reader = load("./calculations.mjs");
  const kernel = "../owlapi-reference/comparison-statistics.mjs";
  await reader.link((path) => {
    assert.ok(path === kernel || path === "./pairing.mjs");
    return load(path);
  });
  const setup = new SourceTextModule(
    "Object.defineProperty(Math, 'random', {get() {throw Error('random')}})",
    { context },
  );
  await setup.link(deny);
  await setup.evaluate();
  await reader.evaluate();
  for (const sample of samples) {
    assert.equal(
      reader.namespace.pairedEstimate(sample.ratios).direction,
      sample.direction,
    );
  }
});

const estimate = (rows, confirmation) =>
  correctionEstimate(1, "wallMs", rows, confirmation);

test("busy archived observations retain medians without qualifying", () => {
  // 01ed0fff, preserve-role-2026-12-13.json, first main case, no published arm.
  const values = [
    13.016400000000004, 15.698700000000002, 12.3142, 12.960200000000015,
    14.265999999999991, 25.142499999999984, 13.080599999999976,
    11.715299999999985, 10.665300000000002, 23.15809999999999,
  ];
  const rows = [...correctionLoads()].slice(0, 10).map((slot, i) => ({
    ...slot,
    wallMs: values[i],
    quiet: false,
  }));
  const result = estimate(rows);
  assert.deepEqual(result.orders[0], {
    series: "main",
    baseline: 12.960200000000015,
    candidate: 15.698700000000002,
    excess: null,
  });
  assert.equal(result.indication, "inconclusive");
  assert.equal(result.request, null);
});

test("strict unrounded crossing requests only that metric in both orders", () => {
  const rows = [...correctionLoads()].map((slot) => ({
    ...slot,
    proven: true,
    quiet: true,
    controlOutcome: "pass",
    wallMs: slot.package === 1 ? 10 : 12,
    peakHeapBytes: 100,
  }));
  assert.equal(estimate(rows).indication, "within-limit");
  const request = { case: 1, metric: "wallMs" };
  const confirmation = {
    ...request,
    linked: true,
    rows: structuredClone(rows.filter((row) => row.case === 1)),
  };
  for (const row of rows)
    if (row.package === 2 && row.series === "reverse") row.wallMs += 1e-10;
  assert.deepEqual(estimate(rows).request, request);
  assert.equal(estimate(rows, confirmation).indication, "inconclusive");
  assert.equal(
    correctionEstimate(1, "peakHeapBytes", rows).indication,
    "within-limit",
  );
  for (const row of rows) if (row.package === 2) row.wallMs = 13;
  confirmation.rows = structuredClone(rows.filter((row) => row.case === 1));
  assert.equal(estimate(rows, confirmation).indication, "confirmed-excess");
  for (const change of [
    { case: 2 },
    { metric: "peakHeapBytes" },
    { linked: false },
  ])
    assert.equal(
      estimate(rows, { ...confirmation, ...change }).indication,
      "inconclusive",
    );
  for (const change of [
    { quiet: false },
    { controlOutcome: "fail" },
    { controlOutcome: undefined },
    { proven: undefined },
    { package: 2 },
    { wallMs: NaN },
  ]) {
    const altered = [{ ...rows[0], ...change }, ...rows.slice(1)];
    assert.equal(estimate(altered, confirmation).indication, "inconclusive");
  }
  assert.equal(estimate(rows.slice(1)).indication, "inconclusive");
  for (const row of rows) if (row.package === 1) row.wallMs = 0;
  assert.equal(estimate(rows).indication, "inconclusive");
  assert.equal(estimate(rows).request, null);
});

test("confirmation cannot rescue disagreement, lost positions or stale controls", () => {
  const rows = [...correctionLoads()].map((slot) => ({
    ...slot,
    proven: true,
    quiet: true,
    controlOutcome: "pass",
    peakHeapBytes: slot.package === 1 ? 100 : 121,
  }));
  const metric = "peakHeapBytes";
  const request = { case: 16, metric };
  const repeat = {
    ...request,
    linked: true,
    rows: structuredClone(rows.filter((row) => row.case === 16)),
  };
  const estimateHeap = (readings, confirmation) =>
    correctionEstimate(16, metric, readings, confirmation);
  assert.deepEqual(estimateHeap(rows).request, request);
  assert.equal(estimateHeap(rows, repeat).indication, "confirmed-excess");
  for (const change of [
    { controlOutcome: "fail" },
    { round: 0 },
    { series: "main" },
    { case: 1 },
    { peakHeapBytes: 121.5 },
  ]) {
    const changed = structuredClone(repeat);
    Object.assign(changed.rows[10], change);
    assert.equal(estimateHeap(rows, changed).indication, "inconclusive");
  }
  for (const readings of [
    rows.slice(0, -1),
    [...rows, rows[0]],
    rows.toReversed(),
  ]) {
    assert.equal(estimateHeap(readings, repeat).indication, "inconclusive");
  }
  const swapped = rows.slice();
  [swapped[0], swapped[10]] = [swapped[10], swapped[0]];
  assert.equal(estimateHeap(swapped, repeat).indication, "inconclusive");
  for (const row of rows)
    if (row.package === 2 && row.series === "reverse") row.peakHeapBytes = 120;
  assert.deepEqual(estimateHeap(rows).request, request);
  assert.equal(estimateHeap(rows, repeat).indication, "inconclusive");
  for (const row of rows) if (row.package === 2) row.peakHeapBytes = 120;
  assert.equal(estimateHeap(rows).indication, "within-limit");
  assert.throws(() => correctionEstimate(16, "workingSet", rows), /metric/);
});
