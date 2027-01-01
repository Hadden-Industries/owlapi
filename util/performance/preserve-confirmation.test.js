import { jest } from "@jest/globals";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";

// Exercise live authorization against the replay and validated trial contracts.
// The wire reader separately verifies all 320 ordered positions and controls.
const replay = jest.fn();
const headers = jest.fn();
const trials = jest.fn();
jest.unstable_mockModule("./preserve-trials.mjs", () => ({
  readValidatedPreserveTrials: trials,
}));
const records = await import("./records.mjs");
jest.unstable_mockModule("./records.mjs", () => ({
  ...records,
  localRunHeaders: headers,
  planDigest: () => "a".repeat(64),
}));
const { authorizeConfirmation, preserveTarget, confirmationAssignment } =
  await import("./preserve-confirmation.mjs");
const name = (i) => "20000101T000000Z-0000000" + i;
const target = preserveTarget({
  follows: name(0),
  case: "9",
  metric: "wallMs",
});

function setup() {
  const cases = Array.from({ length: 18 }, (_, i) => ({
    n: i + 1,
    ...(i >= 16 && { control: true }),
  }));
  const roster = [1, 2, 3].map(name);
  const predecessor = {
    campaign: target.follows,
    plan: "a".repeat(64),
    share: 1,
    attempt: 1,
    runs: ["b", "c", "d"].map((digit) => digit.repeat(64)),
  };
  const draft = {
    mode: "scheduled",
    protocol: "preserve-load/1",
    packages: ["left", "right"],
    trialRuns: [name(7), name(8)],
    treatment: { warmups: 1 },
    seed: "01020304",
  };
  const request = { case: 9, metric: "wallMs" };
  const report = {
    predecessor,
    control: { status: "pass" },
    cases: JSON.parse(JSON.stringify(cases)),
    plan: {
      ...JSON.parse(JSON.stringify(draft)),
      seed: "12345678",
      trialRuns: [name(4), name(5)],
      treatment: { warmups: 1, admission: comparisonIdentity([]) },
    },
    issues: [],
    results: [{ ...request, request }],
    participants: roster.map((run, i) => ({
      run: {
        campaign: target.follows,
        follows: null,
        plan: predecessor.plan,
        share: 1,
        attempt: 1,
        run,
        roster,
        control: !i,
        package: i || 1,
        assignment: cases.map((row) => row.n),
      },
      end: { state: "complete", sha256: predecessor.runs[i] },
    })),
  };
  replay.mockResolvedValue(report);
  headers.mockReturnValue([]);
  trials.mockResolvedValue([]);
  const frozen = {
    draft,
    cases,
    campaign: name(6),
    requests: cases.map(() => ({})),
  };
  const check = () =>
    authorizeConfirmation(frozen, "local", { replay, selection: target });
  return { check, frozen, report, confirmation: { ...request, predecessor } };
}

test("only the requested crossing can bind a fresh dispatch", async () => {
  const { check, confirmation, frozen } = setup();
  expect(await check()).toEqual(confirmation);
  expect(confirmationAssignment(confirmation.case, frozen.cases)).toEqual([
    9, 17, 18,
  ]);
  frozen.draft.confirmation = structuredClone(confirmation);
  frozen.draft.confirmation.predecessor.runs.reverse();
  await expect(
    authorizeConfirmation(frozen, "local", { replay }),
  ).rejects.toThrow();
});

test.each([
  ({ report }) => report.participants.pop(),
  ({ report }) => (report.participants[0].end.state = "interrupted"),
  ({ report }) => (report.results[0].request = null),
  ({ report }) => (report.results[0].request.metric = "peakHeapBytes"),
  ({ report }) => (report.control.status = "fail"),
  ({ report }) => report.issues.push("missing position"),
  ({ report }) => (report.plan.confirmation = {}),
  ({ frozen }) => frozen.draft.packages.reverse(),
  ({ frozen }) => (frozen.draft.treatment.warmups = 2),
  ({ frozen }) => (frozen.cases[0].input = "changed"),
  ({ frozen }) => (frozen.draft.trialRuns[0] = name(5)),
  ({ frozen }) => (frozen.campaign = name(1)),
])("reject altered evidence or draft %#", async (change) => {
  const state = setup();
  change(state);
  await expect(state.check()).rejects.toThrow();
});

test.each(["opening", "partial.jsonl", "jsonl"])(
  "an earlier %s prevents an independent retry",
  async (kind) => {
    const { check, confirmation } = setup();
    headers.mockReturnValue([
      {
        kind,
        plan: { protocol: "preserve-load/1", mode: "trial", confirmation },
        run: { run: name(9) },
      },
    ]);
    await expect(check()).rejects.toThrow(/already attempted/u);
  },
);
