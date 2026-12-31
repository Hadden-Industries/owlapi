import { jest } from "@jest/globals";
import { performance } from "node:perf_hooks";
import {
  median,
  medianEventLoopTimes,
  RUN_COUNT,
  WARMUP_COUNT,
  sampleGroupedBatch,
  sampleHeap,
  sampleHeapWallLast,
  sampleEventLoop,
  sampleJsonLdEventLoop,
  sampleObservedHeap,
} from "./benchmarkSampling.mjs";

import {
  median as comparisonMedian,
  parserGateExitCode,
  parserMedian,
  summarizeParserProgram,
  summarizeParserWorker,
} from "./owlapi-reference/comparison-statistics.mjs";

afterEach(() => jest.restoreAllMocks());
it("uses the accepted run policy and upper-middle median without sorting inputs", () => {
  const values = [9, 2, 7, 1];
  expect(median).toBe(parserMedian);
  expect(median(values)).toBe(7);
  expect(comparisonMedian(values)).toBe(4.5);
  expect(values).toEqual([9, 2, 7, 1]);
  expect([WARMUP_COUNT, RUN_COUNT]).toEqual([1, 5]);
});
it("refuses a changed grouped count before emitting the invalid batch", async () => {
  const operation = jest.fn().mockReturnValueOnce(100).mockReturnValue(99);
  const observe = jest.fn();
  await expect(
    sampleGroupedBatch({
      id: "batch",
      category: "test",
      behaviorProfileId: "normative-v1",
      operation,
      warmupCount: 0,
      runCount: 2,
      observe,
    }),
  ).rejects.toThrow(
    "Non-deterministic verification count for batch (normative-v1): 99 !== 100",
  );
  expect(operation).toHaveBeenCalledTimes(2);
  expect(observe).toHaveBeenCalledTimes(1);
  expect(observe).toHaveBeenCalledWith(
    expect.objectContaining({ phase: "first-use" }),
  );
});
it("stops a failed group without emitting or retrying the failed operation", async () => {
  const failure = new Error("interrupted");
  const operation = jest
    .fn()
    .mockResolvedValueOnce(7)
    .mockRejectedValue(failure);
  const observe = jest.fn();
  await expect(
    sampleGroupedBatch({ operation, warmupCount: 0, runCount: 2, observe }),
  ).rejects.toBe(failure);
  expect(operation).toHaveBeenCalledTimes(2);
  expect(observe).toHaveBeenCalledTimes(1);
  expect(observe).toHaveBeenCalledWith(
    expect.objectContaining({ phase: "first-use" }),
  );
});
it("takes the median of each recorded interval independently", () => {
  expect(
    medianEventLoopTimes([
      { operationMs: 2, postOperationMs: 12, wallMs: 14 },
      { operationMs: 4, postOperationMs: 1, wallMs: 5 },
      { operationMs: 8, postOperationMs: 3, wallMs: 11 },
    ]),
  ).toEqual({ operationMs: 4, postOperationMs: 3, wallMs: 11 });
});
it.each([
  sampleHeap,
  sampleHeapWallLast,
  sampleEventLoop,
  sampleJsonLdEventLoop,
])("clears the sampler when the operation fails (%p)", async (sample) => {
  const clear = jest.spyOn(globalThis, "clearInterval");
  const failure = new Error("operation failed");
  await expect(
    sample(() => {
      throw failure;
    }),
  ).rejects.toBe(failure);
  expect(clear).toHaveBeenCalledTimes(1);
});
it("heap-only mode adds no timer turn; event-loop mode retains its extra turn", async () => {
  const timeout = jest.spyOn(globalThis, "setTimeout");
  const heap = await sampleHeap(async () => {});
  expect(timeout).not.toHaveBeenCalled();
  expect(Object.keys(heap)).toEqual([
    "wallMs",
    "peakHeapBytes",
    "peakHeapDeltaBytes",
    "retainedHeapDeltaBytes",
  ]);
  const event = await sampleEventLoop(async () => {});
  expect(timeout).toHaveBeenCalledTimes(1);
  expect(Object.keys(event)).toEqual([
    "maxEventLoopDelayMs",
    "peakHeapBytes",
    "peakHeapDeltaBytes",
    "retainedHeapDeltaBytes",
    "wallMs",
    "operationMs",
    "postOperationMs",
  ]);
});
it.each([sampleEventLoop, sampleJsonLdEventLoop])(
  "reports time through completion separately from the sampler turn (%p)",
  async (sample) => {
    let now = 100;
    jest.spyOn(performance, "now").mockImplementation(() => now);
    const timer = jest
      .spyOn(globalThis, "setTimeout")
      .mockImplementation((callback) => {
        now += 13;
        callback();
      });
    const result = await sample(async () => {
      await Promise.resolve();
      now += 3;
    });
    expect(timer).toHaveBeenCalledWith(expect.any(Function), 0);
    expect(result).toMatchObject({
      operationMs: 3,
      postOperationMs: 13,
      wallMs: 16,
    });
  },
);
it("synchronous translation observes allocations without scheduling a sampler", async () => {
  const interval = jest.spyOn(globalThis, "setInterval");
  const result = await sampleObservedHeap((observe) => {
    observe();
    return 7;
  });
  expect(result.outputQuads).toBe(7);
  expect(interval).not.toHaveBeenCalled();
});

it("projects the same measured clocks from native and completed worker samples", () => {
  const id = "syntax";
  const contract = {
    sampling: "event-loop",
    firstUse: { id: "cold" },
    phases: [{ id, chunkSize: 64 }],
  };
  const samples = [
    [90, 90, 90],
    [2, 12, 8],
    [4, 1, 1],
    [8, 3, 5],
  ].map(([operationMs, postOperationMs, maxEventLoopDelayMs]) => ({
    consumed: 10,
    wallMs: operationMs + postOperationMs,
    operationMs,
    postOperationMs,
    maxEventLoopDelayMs,
  }));
  const worker = {
    status: "completed",
    phases: [
      { id: "first-use", samples: [samples[0]] },
      { id, samples },
    ],
  };
  const read = () =>
    summarizeParserWorker(contract, { warmups: 1, measuredRuns: 3 }, worker);
  const observations = [
    { id: "cold", phase: "first-use", measurement: { wallMs: 200 } },
    ...samples.map((sample, position) => {
      const measurement = { ...sample };
      delete measurement.consumed;
      return {
        id,
        chunkSize: 64,
        phase: position ? "measured" : "warmup",
        index: position ? position - 1 : 0,
        measurement,
      };
    }),
  ];
  const summary = summarizeParserProgram({ ...contract, observations }, 3);
  expect(read()).toEqual(summary);
  expect(summary.results).toHaveLength(1);
  const [row] = summary.results;
  expect(row.chunkSize).toBe(64);
  expect(row.measurements.map((sample) => sample.wallMs)).toEqual([14, 5, 11]);
  expect(row.median).toEqual({
    wallMs: 11,
    operationMs: 4,
    postOperationMs: 3,
    maxEventLoopDelayMs: 5,
  });
  expect(parserGateExitCode(summary)).toBeUndefined();
  worker.status = "failed";
  expect(read).toThrow(/Incomplete parser worker/);
  worker.status = "completed";
  samples.pop();
  expect(read).toThrow(/Incomplete measured/);
});

it("keeps translation output separate from measured heap and wall medians", () => {
  const summary = summarizeParserWorker(
    { sampling: "observed-heap", phases: [{ id: "list" }] },
    { warmups: 1, measuredRuns: 2 },
    {
      status: "completed",
      phases: [
        {
          id: "list",
          samples: [7, 2, 9].map((wallMs) => ({
            outputQuads: 3,
            consumed: 3,
            retainedHeapDeltaBytes: -wallMs,
            wallMs,
          })),
        },
      ],
    },
  );
  expect(summary.results[0].outputQuads).toBe(3);
  expect(summary.results[0].median).toEqual({
    wallMs: 9,
    retainedHeapDeltaBytes: -2,
  });
});

// Raw wall and heap columns from the four mismatch rows of
// 01ed0fff5e9d190aa9031438a90ef3f23337edb8:docs/performance/jsonld-quad-budget/after.json.
// Replay only the original gate inputs. That archive has no split clocks.
const mismatch = [
  [
    "generated-mismatch-large-phase14-control",
    16777216,
    [
      [14.111000000000786, 65240],
      [13.125500000000102, 46616],
      [13.45050000000083, 46800],
      [4.149800000001051, 45536],
      [6.848899999999048, 57584],
    ],
  ],
  [
    "generated-mismatch-1m-phase15-scale",
    1048576,
    [
      [12.746399999999994, 49040],
      [12.744300000000294, 63992],
      [13.126599999999598, 49192],
      [13.15769999999975, 46496],
      [13.119800000000396, 44248],
    ],
  ],
  [
    "generated-mismatch-4m-phase15-scale",
    4194304,
    [
      [12.130100000000311, 44168],
      [12.708099999999831, 44168],
      [12.780099999999948, 44168],
      [12.951399999999921, 44992],
      [11.335900000000038, 44168],
    ],
  ],
  [
    "generated-mismatch-large-phase15",
    16777216,
    [
      [4.3620000000009895, 46576],
      [4.228100000000268, 46280],
      [4.974299999999857, 47168],
      [4.539099999999962, 46576],
      [4.099400000000969, 45648],
    ],
  ],
];

function archivedSummary(overrides = {}) {
  const observations = mismatch.flatMap(([id, inputBytes, readings], group) =>
    readings.map(([wallMs, peakHeapDeltaBytes], index) => ({
      id,
      inputBytes,
      phase: "measured",
      index,
      measurement: { wallMs, peakHeapDeltaBytes, ...overrides[group] },
    })),
  );
  return summarizeParserProgram(
    { sampling: "jsonld-event-loop", observations },
    5,
  );
}

it("replays the archived gate against the accepted baseline and ordered scale", () => {
  const summary = archivedSummary();
  expect(summary.gates.boundedDetection).toEqual({
    baseline: {
      peakHeapDeltaBytes: 42816,
      wallMs: 13.34,
      id: "phase14.accepted.generated-mismatch-large",
    },
    pair: {
      maxAbsolutePeakHeapDeltaBytes: 65536,
      maxRelativeRegression: 0.2,
      pass: true,
      peakHeapDeltaChange: 0.0878176382660687,
      usesAbsoluteHeapAlternative: false,
      wallChange: -0.6730134932532992,
      withinAbsoluteHeapCeiling: true,
      withinRelativeHeapLimit: true,
      withinWallLimit: true,
    },
    pass: true,
    scale: {
      maxAbsolutePeakHeapDeltaBytes: 65536,
      maxObservedPeakHeapDeltaBytes: 49040,
      pass: true,
      samples: [
        {
          inputBytes: 1048576,
          peakHeapDeltaBytes: 49040,
          wallMs: 13.119800000000396,
        },
        {
          inputBytes: 4194304,
          peakHeapDeltaBytes: 44168,
          wallMs: 12.708099999999831,
        },
        {
          inputBytes: 16777216,
          peakHeapDeltaBytes: 46576,
          wallMs: 4.3620000000009895,
        },
      ],
    },
  });
  expect(parserGateExitCode(summary)).toBeUndefined();
  expect(
    archivedSummary({ 0: { wallMs: 0, peakHeapDeltaBytes: 0 } }).gates,
  ).toEqual(summary.gates);
});

it("preserves failure exit for slow rejection or excess heap at any scale", () => {
  const absolute = archivedSummary({ 3: { peakHeapDeltaBytes: 65_536 } });
  expect(absolute.gates.boundedDetection.pair.usesAbsoluteHeapAlternative).toBe(
    true,
  );
  expect(parserGateExitCode(absolute)).toBeUndefined();
  expect(parserGateExitCode(archivedSummary({ 3: { wallMs: 17 } }))).toBe(1);
  for (const index of [1, 2, 3])
    expect(
      parserGateExitCode(
        archivedSummary({ [index]: { peakHeapDeltaBytes: 65_537 } }),
      ),
    ).toBe(1);
});
