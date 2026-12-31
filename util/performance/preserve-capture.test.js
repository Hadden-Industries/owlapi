import { jest } from "@jest/globals";
import assert from "node:assert/strict";

const drift = jest.fn();
jest.unstable_mockModule("./preserve-trials.mjs", () => ({
  capturePinDrift: drift,
  readValidatedPreserveTrials: () => {
    throw Error("Trial cannot require prior admission");
  },
}));
const { runPreserveTrialSchedule } = await import("./runner.mjs");

const cases = ["compatible", "preserve", "preserve", "compatible"].map(
  (parsingMode, i) => ({
    n: i + 1,
    parsingMode,
    metric: "preserve-load",
    loaderOptions: { remoteImports: i >= 2 },
  }),
);
const requests = cases.map(({ n }) => ({ privateCase: n }));

function controller(run, interrupt) {
  const events = [];
  const participant = {
    run: { run, attempt: 1 },
    writer: {
      beforeLaunch(...args) {
        events.push(args);
      },
      async append(row) {
        events.push(row);
        if (interrupt && row.t === "activity") throw Error("Interrupted");
      },
    },
    launch({ row, input }, round) {
      assert.equal(input, requests[row.n - 1]);
      assert.equal(round, 1);
      return {
        start: row.n,
        finish: row.n + 3,
        ms: 3,
        sample: { status: "completed" },
      };
    },
  };
  const host = { outside: async (start, end) => [start, end, 1] };
  return {
    events,
    capture: () =>
      runPreserveTrialSchedule({ cases, requests }, participant, host),
  };
}

test("each trial samples the selected cases once before the digest challenge", async () => {
  drift.mockReset();
  for (const id of ["first", "second"]) {
    const { capture, events } = controller(id);
    drift.mockImplementationOnce(async (row, input) => {
      assert.equal(row, cases[3]);
      assert.equal(input, requests[3]);
      assert.equal(events.at(-1).t, "activity");
      return { t: "pinDrift", case: 4 };
    });
    await capture();
    assert.deepEqual(events, [
      ...[2, 4].flatMap((number, i) => [
        [number, 1, i + 1],
        {
          t: "worker",
          n: i + 1,
          case: number,
          round: 1,
          executionId: id,
          attempt: 1,
          caseId: String(number),
          sampleId: "1",
          start: number,
          ms: 3,
          status: "completed",
        },
        { t: "activity", n: i + 1, outside: [number, number + 3, 1] },
      ]),
      { t: "pinDrift", case: 4 },
    ]);
  }
  expect(drift).toHaveBeenCalledTimes(2);
});

test("an interrupted activity cannot advance to the next load or challenge", async () => {
  drift.mockReset();
  const { capture, events } = controller("first", true);
  await expect(capture()).rejects.toThrow("Interrupted");
  expect(events).toHaveLength(3);
  expect(drift).not.toHaveBeenCalled();
});

test("a failed challenge leaves both worker observations without a verdict", async () => {
  drift.mockReset().mockRejectedValueOnce(Error("Changed pin"));
  const { capture, events } = controller("second");
  await expect(capture()).rejects.toThrow("Changed pin");
  expect(events).toHaveLength(6);
  expect(events.at(-1).t).toBe("activity");
});
