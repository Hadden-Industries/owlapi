import { beforeEach, expect, jest, test } from "@jest/globals";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as fs from "node:fs/promises";
import * as parity from "../benchmark-owlapi-java-parity.mjs";
import { comparisonIdentity } from "../owlapi-reference/comparison-evidence.mjs";
import { validatePins } from "./dependency-pins.mjs";
import { benchmarkPolicy } from "./plan.mjs";
import * as records from "./records.mjs";
import * as batchPlan from "./batch-plan.mjs";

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
  plan: {
    engine: options.profile ? "javascript" : "java",
    envelope: "standard",
    jvmProof: 1,
    ...(await benchmarkPolicy()),
  },
  cases: [
    {
      definition: {
        behaviorProfileId: options.profile?.[0],
        workloadIds: options.fixture,
      },
    },
  ],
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
  plan: { engine: "javascript" },
  run: { run: "fixed" },
  end: { sha256: "sealed" },
}));
const loadBaseline = jest.fn(() => baseline);
const commit = jest.fn();
const prepare = jest.fn(async (update) => {
  update.commit = commit;
  return { javaSuite: baseline, baseline: "selection" };
});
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
  ...batchPlan,
  batchTimeoutMs: 120_000,
  planBatchTrial: plan,
  comparisonTrialPlanner: () => plan,
  admitBatchSources: async ({ sources, comparisonSubject }) => ({
    environment: {},
    selected: { identity: comparisonSubject ?? subject },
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
  readBatchSelection: jest.fn(),
}));
const originalBaseline = await import("./batch-baseline.mjs");
jest.unstable_mockModule("./batch-baseline.mjs", () => ({
  ...originalBaseline,
  prepareBaseline: prepare,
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

test.each(["refresh", "unknown"])("no %s baseline writes", async (mode) => {
  await expect(run(mode)).rejects.toThrow();
  expect(plan).not.toHaveBeenCalled();
  expect(mkdir).not.toHaveBeenCalled();
  expect(legacy).not.toHaveBeenCalled();
});

// Five cold samples of 61 inputs fit each JS profile (936,960 bytes)
// but exceed the Java record after its normalized JVM settings (1,015,040).
const workloads = parity.BENCHMARK_DEFINITIONS.map(({ id }) => id);
test.each([
  [undefined, 5, false],
  [workloads.slice(0, 61), 5, true],
  // Worker reservations alone would leave 1,600 or 4,928 bytes.
  [workloads.slice(0, 60), 5, false],
  [workloads.slice(0, 13), 23, false],
  [workloads.slice(0, 23), 13, true],
  [["load.dl"], 299, false],
  [[id], Number.MAX_SAFE_INTEGER, false],
])(
  "rejects oversized live memory before setup (selection %#)",
  async (input, coldSamples, comparison) => {
    const observe = jest.fn();
    await expect(
      run(
        "live",
        { suite: "api-benchmarks", input, profile: undefined },
        {
          benchmarkSubject: undefined,
          performanceProtocol: { coldSamples },
          ...(comparison && { envelopeName: "standard" }),
        },
        comparison
          ? {
              javascript: { source: "comparison" },
              owners: { benchmarkEnvironment: observe },
            }
          : {},
      ),
    ).rejects.toThrow("API memory roster or size");
    for (const step of [mkdir, observe, plan, stage, measure])
      expect(step).not.toHaveBeenCalled();
  },
);

test.each([
  [1, 298],
  [59, 5],
  [70, 4],
])(
  "worker budget admits %i inputs at %i samples per separate record",
  async (count, coldSamples) => {
    const input = workloads.slice(0, count);
    const profiles = [
      ...new Set(
        benchmarks
          .benchmarkComparisonCases({ input })
          .map(({ definition }) => definition.behaviorProfileId),
      ),
    ];
    expect(profiles).toHaveLength(2);
    // Only selection and role planning are under test. Stop before any stage.
    verify.mockRejectedValueOnce(Error("stop at verification"));
    await expect(
      run(
        "live",
        { input, profile: undefined },
        { performanceProtocol: { coldSamples } },
      ),
    ).rejects.toThrow("stop at verification");
    expect(
      plan.mock.calls.map(([values]) => values.profile?.[0] ?? "java"),
    ).toEqual(["java", ...profiles]);
    for (const [values] of plan.mock.calls)
      expect(values.fixture).toEqual(input);
    expect(stage).not.toHaveBeenCalled();
    expect(measure).not.toHaveBeenCalled();
  },
);

test.each([1, 520])(
  "rechecks the admitted JS role with %i pins before witness or timing",
  async (count) => {
    const dependencies = Array.from({ length: count }, (_, i) => ({
      slots: ["sample-" + String(i).padStart(3, "0")],
      name: "sample-lib",
      version: "1.0.0",
      integrity: "sha512-" + "A".repeat(86) + "==",
    }));
    expect(validatePins(dependencies).size).toBe(count);
    const original = plan.getMockImplementation();
    plan
      .mockImplementationOnce(original)
      .mockImplementationOnce(async (...args) => {
        const trial = await original(...args);
        trial.plan.packages = [{ ...subject, dependencies }];
        return trial;
      });
    if (count === 1) stage.mockRejectedValueOnce(Error("stop at witness"));
    await expect(
      run("live", {}, { performanceProtocol: { coldSamples: 298 } }),
    ).rejects.toThrow(
      count === 1 ? "stop at witness" : "API memory roster or size",
    );
    expect(verify).toHaveBeenCalledTimes(2);
    expect(stage).toHaveBeenCalledTimes(count === 1 ? 1 : 0);
    expect(measure).not.toHaveBeenCalled();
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

test.each([
  { campaignBinding: {} },
  { javaInitialHeapMiB: 512 },
  { javaCollector: "G1" },
  { envelopeName: "standard", javaHeapMiB: 512 },
  { envelopeName: "javaRdfLoad" },
  { javaHeapMiB: 3072 },
  { registryVersion: "1.0.0" },
  { packageDirectory: tmpdir() },
  { campaignLock: "unused" },
  { localSeeds: new Map([["fixture", "unexpected"]]) },
  { consumerLock: { packages: {} }, campaignAttempt: "attempt" },
  { performanceProtocol: { repetitions: 2 } },
  { benchmarkMode: "refresh" },
  { benchmarkMode: "missing", performanceProtocol: { coldSamples: 1 } },
  { benchmarkSubject: legacy },
])(
  "comparison refuses an unsupported option before installation %j",
  async (extra) => {
    await expect(
      run(
        "live",
        { suite: "api-benchmarks" },
        { benchmarkSubject: undefined, ...extra },
        { javascript: { source: "comparison" } },
      ),
    ).rejects.toThrow();
    expect(plan).not.toHaveBeenCalled();
    expect(mkdir).not.toHaveBeenCalled();
    expect(legacy).not.toHaveBeenCalled();
  },
);

test.each([false, true])(
  "missing holds the baseline lock through verdict, comparison=%s",
  async (comparison) => {
    const root = await fs.mkdtemp(join(tmpdir(), "suite-lock-"));
    const path = join(root, "seed.json");
    const identity = { harnessSha256: "a".repeat(64) };
    const observe = jest.fn(async () => ({ identity }));
    const owners = {
      benchmarkEnvironment: () => ({ benchmarkSubject: observe }),
    };
    const command = () =>
      run(
        "missing",
        { suite: "api-benchmarks" },
        {
          benchmarkSubject: undefined,
          javaBaselinePath: path,
        },
        comparison ? { javascript: { source: "comparison" }, owners } : {},
      );
    try {
      commit.mockImplementationOnce(() => fs.access(path + ".lock"));
      const view = await command();
      expect(view.javaBasis.digest).toBe("selection");
      expect(prepare.mock.calls[0][0].path).toBe(path);
      expect(prepare.mock.calls[0][1].options.fixture).toEqual([id]);
      expect(commit).toHaveBeenCalledTimes(1);
      if (comparison) {
        observe.mockResolvedValueOnce({ identity }).mockResolvedValueOnce({
          identity: { ...identity, harnessSha256: "b".repeat(64) },
        });
        await expect(command()).rejects.toThrow("Changed comparison subject");
        expect(commit).toHaveBeenCalledTimes(1);
      }
      await expect(fs.access(path + ".lock")).rejects.toMatchObject({
        code: "ENOENT",
      });
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  },
);

test("the comparison owner supplies the identity and rechecks it through drain", async () => {
  const identity = {
    candidate: { mode: "SOURCE", head: "a".repeat(40) },
    harnessSha256: "1".repeat(64),
  };
  const observe = jest.fn(async () => ({ identity }));
  const owners = {
    benchmarkEnvironment: () => ({ benchmarkSubject: observe }),
    captureInstalledIdentity: jest.fn(),
  };
  const command = () =>
    run(
      "frozen",
      { suite: "api-benchmarks" },
      { benchmarkSubject: undefined, localSeeds: new Map() },
      { javascript: { source: "comparison" }, owners },
    );
  const result = await command();
  expect(result.subject).toEqual(identity);
  expect(observe).toHaveBeenNthCalledWith(1, true);
  expect(observe.mock.calls.length).toBeGreaterThan(2);
  observe.mockResolvedValueOnce({ identity }).mockResolvedValueOnce({
    identity: { ...identity, harnessSha256: "2".repeat(64) },
  });
  await expect(command()).rejects.toThrow("Changed comparison subject");
  expect(measure).toHaveBeenCalledTimes(1);
});

test("comparison preserves the campaign lock through independent observation", async () => {
  const campaignLock = "locks/consumer.json";
  const sourceCommit = "a".repeat(40);
  const reportCampaign = { sourceCommit, harnessCommit: "b".repeat(40) };
  const identity = {
    candidate: { mode: "INSTALLED_CANDIDATE", sourceCommit },
    harnessSha256: "1".repeat(64),
    reportCampaign,
  };
  const expand = jest.fn(async (_, raw) => ({
    ...raw,
    campaignBinding: reportCampaign,
  }));
  jest.unstable_mockModule(
    "../owlapi-reference/comparison-campaign.mjs",
    () => ({
      campaignEnvironment: expand,
    }),
  );
  const benchmarkEnvironment = jest.fn(() => ({
    benchmarkSubject: async () => ({ identity }),
  }));
  const view = await run(
    "frozen",
    { suite: "api-benchmarks" },
    {
      benchmarkSubject: undefined,
      campaignDirectory: tmpdir(),
      candidateDirectory: tmpdir(),
      campaignLock,
      campaignRevision: sourceCommit,
    },
    { javascript: { source: "comparison" }, owners: { benchmarkEnvironment } },
  );
  expect(expand.mock.calls[0][1].campaignLock).toBe(campaignLock);
  expect(benchmarkEnvironment.mock.calls.length).toBeGreaterThan(2);
  for (const [options, measuring] of benchmarkEnvironment.mock.calls) {
    expect(options).toMatchObject({
      campaignLock,
      campaignBinding: reportCampaign,
    });
    expect(measuring).toBe(true);
  }
  expect(view.subject).toEqual(identity);
  expect(JSON.stringify(view)).not.toContain(campaignLock);
});
