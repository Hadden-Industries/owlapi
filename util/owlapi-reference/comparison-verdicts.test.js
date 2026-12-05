import { expect, test } from "@jest/globals";
import {
  holmWithinAim,
  ontologyTimePosition,
  peakWorkingSetVerdict,
} from "./comparison-verdicts.mjs";

const cold = (bytes) => ({
  cold: [
    {
      status: "completed",
      checkpoints: [
        { phase: "before" },
        { phase: "after", peakRssBytes: bytes },
      ],
    },
  ],
});

test.each([
  [850, "within-budget", 1.7],
  [1000, "within-budget", 2],
  [1002, "above-budget", 2.004],
])(
  "compares the unrounded cold working-set ratio for %i bytes",
  (bytes, status, ratio) => {
    expect(
      peakWorkingSetVerdict({
        js: cold(bytes),
        java: cold(500),
        comparable: true,
        budget: { maximumJsToJavaRatio: 2 },
        envelope: { name: "standard", budgetSha256: "frozen-budget" },
      }),
    ).toEqual({
      status,
      maximumRatio: 2,
      jsPeakBytes: bytes,
      javaPeakBytes: 500,
      ratio,
      envelope: "standard",
      budgetSha256: "frozen-budget",
    });
  },
);

test("warm or otherwise unassessed memory receives no budget verdict", () => {
  expect(
    peakWorkingSetVerdict({
      js: { warm: {} },
      java: cold(500),
      comparable: true,
    }),
  ).toEqual({ status: "unassessed" });
});

test("the load-time aim uses the unrounded interval and the planned cross-engine clock", () => {
  const plan = {
    kind: "js-java",
    mode: "confirmation",
    metric: "sourceToLoadNanos",
  };
  const position = (lower, upper) =>
    ontologyTimePosition(
      plan,
      {
        status: "inconclusive",
        interval: { lower, upper },
        blocks: [{ logRatio: Math.log(2) - 2 }, { logRatio: Math.log(2) }],
      },
      true,
    );
  expect(position(1.9, 2).status).toBe("within-aim");
  expect(position(1.9, 2.004).status).toBe("uncertain");
  expect(position(2.001, 2.004).status).toBe("above-aim");
  expect(position(1.9, 2.004).oneSidedP).toBeCloseTo(0.25, 12);
  expect(ontologyTimePosition(plan, { status: "incomplete" }, true)).toEqual({
    status: "missing",
  });
  expect(
    ontologyTimePosition(plan, { interval: { lower: 1.8, upper: 1.9 } }, false),
  ).toEqual({ status: "diagnostic" });
});

test("Holm adjustment uses the planned configurations including missing ones", () => {
  const result = holmWithinAim([
    { key: "missing", oneSidedP: 1 },
    { key: "second", oneSidedP: 0.03 },
    { key: "first", oneSidedP: 0.01 },
  ]);
  expect(result.get("first")).toEqual({ adjustedP: 0.03, withinAim: true });
  expect(result.get("second")).toEqual({ adjustedP: 0.06, withinAim: false });
  expect(result.get("missing")).toEqual({ adjustedP: 1, withinAim: false });
});
