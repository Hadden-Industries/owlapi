import { jest } from "@jest/globals";
import { performance } from "node:perf_hooks";
import {
  median,
  medianEventLoopTimes,
  RUN_COUNT,
  WARMUP_COUNT,
  sampleHeap,
  sampleHeapWallLast,
  sampleEventLoop,
  sampleJsonLdEventLoop,
  sampleObservedHeap,
} from "./benchmarkSampling.mjs";

afterEach(() => jest.restoreAllMocks());
it("uses the accepted run policy and upper-middle median without sorting inputs", () => {
  const values = [9, 2, 7, 1];
  expect(median(values)).toBe(7);
  expect(values).toEqual([9, 2, 7, 1]);
  expect([WARMUP_COUNT, RUN_COUNT]).toEqual([1, 5]);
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
