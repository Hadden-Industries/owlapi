import { beforeEach, expect, jest, test } from "@jest/globals";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as fs from "node:fs/promises";
import * as parity from "../benchmark-owlapi-java-parity.mjs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import * as records from "./records.mjs";

const id = "model.IRI.create";
const profile = "normative-v1";
const subject = { source: "archive", version: "1.0.0" };
const measurement = { wallMs: 8, sampledHeapDeltaBytes: -14 };
const js = {
  id,
  firstUseWallMs: 41,
  verificationCount: 7,
  measurements: [measurement],
  median: measurement,
};
const java = {
  id,
  verificationCount: 7,
  median: { wallMs: 2, retainedHeapDeltaBytes: 21 },
};
const baseline = { results: [java], javaVersion: "11", owlapiVersion: "5.5.1" };
const mkdir = jest.fn();
const verify = jest.fn();
const plan = jest.fn(async (options, scratch) => ({
  plan: { engine: options.profile ? "javascript" : "java" },
  cases: [{ definition: { behaviorProfileId: options.profile?.[0] } }],
  requests: [{ scratch }],
  subject: { verify },
}));
const witness = { cases: [{ groupId: id, behaviorProfileId: profile }] };
const check = jest.fn(async () => witness);
const stage = jest.fn(async () => comparisonIdentity(witness));
const measure = jest.fn(async () => ({
  run: "fixed",
  path: "fixed.jsonl",
  sha256: "sealed",
}));
const replay = jest.fn(async () => ({ results: [js] }));
const open = jest.fn(async () => ({
  run: { run: "fixed" },
  end: { sha256: "sealed" },
}));
const loadBaseline = jest.fn(() => baseline);
jest.unstable_mockModule("node:fs/promises", () => ({ ...fs, mkdir }));
jest.unstable_mockModule("../benchmark-owlapi-java-parity.mjs", () => ({
  ...parity,
  loadJavaBaseline: loadBaseline,
  readJavaBaselineBytes: () => Buffer.from("pinned"),
}));
jest.unstable_mockModule("./runner.mjs", () => ({
  requireMeasurementHost: jest.fn(),
  dispatchBatchStage: stage,
  measureRun: measure,
}));
jest.unstable_mockModule("./records.mjs", () => ({
  ...records,
  readRun: open,
  planDigest: () => "digest",
}));
const benchmarks =
  await import("../owlapi-reference/comparison-benchmarks.mjs");
jest.unstable_mockModule("./batch-plan.mjs", () => ({
  planBatchTrial: plan,
  admitBatchSources: async ({ sources }) => ({
    environment: {},
    selected: { identity: subject },
    definitions: benchmarks.benchmarkComparisonCases(
      { input: [id], profile },
      { runCount: 1, warmupCount: 0 },
    ),
    fixtureSha256: "fixture",
    reference: sources.length === 2 ? { oracle: {}, jdk: {} } : null,
  }),
  validateBatchWitness: check,
}));
jest.unstable_mockModule("./batch-reader.mjs", () => ({
  readBatchSuite: replay,
}));
const { runSealedBenchmarkComparison } = await import("./batch-suite.mjs");
const legacy = jest.fn(() => {
  throw Error("Unexpected legacy installation");
});
function run(mode, options, environment, owner) {
  return runSealedBenchmarkComparison(
    { action: "run", input: [id], profile, ...options },
    {
      benchmarkMode: mode,
      benchmarkParameters: { runCount: 1, warmupCount: 0 },
      benchmarkSubject: legacy,
      outputDirectory: join(tmpdir(), "semantic-output"),
      javaHome: tmpdir(),
      mavenDirectory: tmpdir(),
      ...environment,
    },
    {
      scratch: tmpdir(),
      directory: tmpdir(),
      lockPath: join(tmpdir(), "host.lock"),
      javascript: { source: "archive", archive: "selected.tgz" },
      ...owner,
    },
  );
}
beforeEach(() => jest.clearAllMocks());

test("historical Java is context only, with native whole-batch samples", async () => {
  const view = await run("frozen");
  expect(view.cases).toEqual([
    expect.objectContaining({
      status: "diagnostic-only",
      reason: "Historical Java baseline",
      java,
      js,
      memory: { status: "unavailable", reason: "Historical Java baseline" },
    }),
  ]);
  expect(view.receipts).toEqual({
    timed: [{ run: "fixed", digest: "digest", sha256: "sealed" }],
    cold: [],
  });
  expect(plan.mock.calls[0][0]).toMatchObject({
    source: "archive",
    archive: "selected.tgz",
    warmups: "0",
    repetitions: "1",
  });
  expect(measure).toHaveBeenCalledTimes(1);
  expect(stage).not.toHaveBeenCalled();
  expect(legacy).not.toHaveBeenCalled();
  expect(JSON.stringify(view)).not.toContain("selected.tgz");
});

test.each(["missing", "refresh", "unknown"])(
  "no %s baseline writes",
  async (mode) => {
    await expect(run(mode)).rejects.toThrow();
    expect(plan).not.toHaveBeenCalled();
    expect(mkdir).not.toHaveBeenCalled();
    expect(legacy).not.toHaveBeenCalled();
  },
);

test("live witness must survive independent verification before timing", async () => {
  stage.mockResolvedValueOnce("wrong witness");
  await expect(run("live")).rejects.toThrow();
  expect(plan.mock.calls.map(([values]) => values.source)).toEqual([
    "java-release",
    "archive",
  ]);
  expect(check).toHaveBeenCalledTimes(1);
  expect(measure).not.toHaveBeenCalled();
  expect(loadBaseline).not.toHaveBeenCalled();
});

test("changed installation or substituted seal prevents a view", async () => {
  verify.mockRejectedValueOnce(Error("Changed installation"));
  await expect(run("live")).rejects.toThrow("Changed installation");
  expect(stage).not.toHaveBeenCalled();
  open.mockResolvedValueOnce({
    run: { run: "fixed" },
    end: { sha256: "other" },
  });
  await expect(run("frozen")).rejects.toThrow();
});

test("forward the default host lock and refuse a campaign on a standalone route", async () => {
  await expect(
    run("live", {}, { campaignBinding: { sourceCommit: "other" } }),
  ).rejects.toThrow("campaign");
  expect(plan).not.toHaveBeenCalled();
  await run("frozen", {}, {}, { lockPath: undefined });
  expect(measure.mock.calls[0][0].lockPath).toBeUndefined();
});
