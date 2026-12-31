import { jest } from "@jest/globals";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as java from "../../scripts/java-toolchain.mjs";
import * as pinned from "../owlapi-reference/comparison-fixtures.mjs";

let directory;
let badPin;
const verified = [];
jest.unstable_mockModule("../../scripts/java-toolchain.mjs", () => ({
  ...java,
  javaProcessEnvironment: () => ({ PATH: "clean" }),
  observeSelectedJavaJdk: () => ({
    javaPath: "selected-java",
    identity: { version: "21" },
  }),
}));
jest.unstable_mockModule("../owlapi-reference/comparison-fixtures.mjs", () => ({
  ...pinned,
  resolveComparisonFixture: async (entry) => join(directory, entry.sha256),
  verifyPinnedFile: async (path) => {
    verified.push(path);
    return path !== badPin;
  },
}));
const { performanceCommand } = await import("./cli.mjs");
const { planNativeTrial } = await import("./native-trial.mjs");
const { newRunId, readRun } = await import("./records.mjs");
const { runInstalledProtocol, runVerifiedController } =
  await import("./runner.mjs");

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "owlapi-native-"));
  badPin = undefined;
  verified.length = 0;
});
afterEach(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
});

function values() {
  return {
    source: "java-release",
    test: "ontology.load",
    fixture: ["goodrelations"],
    rounds: "1",
    "java-home": directory,
    "maven-directory": directory,
  };
}

test("dry-run admits the ordered release without exposing private coordinates", async () => {
  const args = ["measure", "--directory", directory];
  for (const [key, value] of Object.entries(values()))
    args.push("--" + key, String(value));
  const command = (...extra) =>
    performanceCommand([...args, ...extra], join(directory, "lock.sqlite"));
  await expect(command()).rejects.toThrow(/dry-run/u);
  for (const option of [
    "profile",
    "parsing-mode",
    "version",
    "archive",
    "like",
  ])
    await expect(command("--dry-run", "--" + option, "other")).rejects.toThrow(
      /Java option/u,
    );
  const result = await command("--dry-run");
  expect(result.plan).toMatchObject({
    engine: "java",
    mode: "standalone",
    protocol: "ontology-load/1",
    packages: [{ source: "java-release", jars: 64 }],
  });
  expect(result.cases).toHaveLength(1);
  expect(result.cases[0]).not.toHaveProperty("profile");
  expect(JSON.stringify(result)).not.toContain(
    JSON.stringify(directory).slice(1, -1),
  );
}, 60_000);

async function trial(rounds = "1") {
  const scratch = join(directory, "trial");
  await mkdir(scratch);
  const { plan, cases, requests, subject } = await planNativeTrial(
    { ...values(), rounds },
    scratch,
    directory,
  );
  const request = {
    plan,
    cases,
    requests,
    scratch,
    directory,
    run: newRunId(),
  };
  const host = {
    environment: {
      platform: "win32",
      release: "11",
      arch: "x64",
      cpu: "CPU",
      runtime: process.version,
      heapMiB: 2048,
      jobMiB: 4096,
      affinity: "all",
      power: "balanced",
      qos: "power-throttling-control/state=0/0",
      compileCache: false,
      clock: "source-through-load",
      sampler: "peak-working-set",
    },
    outside: () => null,
  };
  return {
    request,
    host,
    execute: (prepare) =>
      runVerifiedController(request, subject, () =>
        runInstalledProtocol(request, host, prepare),
      ),
  };
}

test("native admission requires observed QoS and the standard controller budget before compilation", async () => {
  const { host, request } = await trial();
  const compile = jest.fn();
  for (const [change, error] of [
    [{ qos: null }, /QoS/u],
    [{ jobMiB: 2048 }, /Job budget/u],
    [{ heapMiB: 1408 }, /controller heap/u],
  ]) {
    const changed = {
      ...host,
      environment: { ...host.environment, ...change },
    };
    await expect(
      runInstalledProtocol(request, changed, compile),
    ).rejects.toThrow(error);
  }
  expect(compile).not.toHaveBeenCalled();
}, 60_000);

test("controller refuses drift before compilation", async () => {
  const { request, execute } = await trial();
  const prepare = jest.fn();
  const jar = verified.find((path) => path.endsWith(".jar"));
  expect(jar).toBeDefined();
  badPin = jar;
  await expect(execute(prepare)).rejects.toThrow();
  badPin = undefined;
  request.requests[0].definition.control = { axioms: 0 };
  await expect(execute(prepare)).rejects.toThrow();
  expect(prepare).not.toHaveBeenCalled();
}, 60_000);

test("failed native precheck excludes the case from every timed round", async () => {
  const { execute } = await trial();
  const prepare = jest.fn();
  const compile = jest.fn(({ native }) => {
    expect(native.identity.jars).toBe(64);
    return {
      precheck: () => {
        throw Object.assign(Error("model"), { code: "ERR_ASSERTION" });
      },
      prepare,
    };
  });
  const result = await readRun(await execute(compile));
  expect(compile).toHaveBeenCalledTimes(1);
  expect(prepare).not.toHaveBeenCalled();
  expect(result.outcomes[0]).toMatchObject({ reason: "verification" });
  expect(result.workers).toEqual([]);
}, 60_000);

test("one compilation, distinct attempts and retained progress after retry", async () => {
  const { execute } = await trial("2");
  const identity = { ontologyIRI: "urn:fixture", versionIRI: null };
  const expected = {
    settings: { strict: false },
    witness: {
      identity,
      axioms: 1,
      importRequests: {},
      outcome: "a".repeat(64),
      closure: [
        {
          ...identity,
          axioms: 1,
          directImports: 0,
          documentIRI: "urn:fixture",
        },
      ],
    },
  };
  const attempts = [];
  const compile = jest.fn(() => ({
    precheck: () => expected,
    prepare: ({ caseId, executionId, sampleId, metric, expected: model }) => {
      expect(model).toEqual(expected);
      attempts.push(sampleId);
      return () => {
        if (attempts.length === 1)
          throw Object.assign(Error("instrument"), {
            workerStarted: true,
            code: "ERR_WORKING_SET_OBSERVATION",
          });
        const checkpoints = ["before", "after"].map((phase, i) => ({
          phase,
          rssBytes: 512,
          peakRssBytes: 1024 + i,
        }));
        const first = {
          caseId,
          executionId,
          sampleId,
          metric,
          protocol: "ontology-load/1",
          status: "completed",
          attempt: 1,
          sourceTransport: { root: "file-stream" },
          clock: "source-through-load",
          clockSource: "System.nanoTime",
          networkAttempts: 0,
          settings: expected.settings,
          ...expected.witness,
          sourceToLoadNanos: [13],
          wallNanos: [7],
        };
        if (attempts.length === 2)
          throw Object.assign(Error("deadline"), {
            workerStarted: true,
            code: "ABORT_ERR",
            checkpoints,
            progress: [first],
          });
        return {
          checkpoints,
          levels: [
            first,
            { ...first, attempt: 2, sourceToLoadNanos: [11], wallNanos: [5] },
          ],
        };
      };
    },
  }));
  const result = await readRun(await execute(compile));
  expect(compile).toHaveBeenCalledTimes(1);
  expect(new Set(attempts).size).toBe(3);
  expect(result.workers.map(({ sampleId }) => sampleId)).toEqual(attempts);
  expect(result.workers).toMatchObject([
    { round: 1, status: "lost", reason: "sampler" },
    {
      round: 2,
      status: "timeout",
      reason: "deadline",
      peak: [1024, 1025],
      load: [13],
      manager: [7],
    },
    {
      round: 3,
      status: "loaded",
      peak: [1024, 1025],
      load: [13, 11],
      manager: [7, 5],
    },
  ]);
}, 60_000);
