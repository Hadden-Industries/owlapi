import { jest } from "@jest/globals";
import * as records from "./records.mjs";
import * as benchmarks from "../owlapi-reference/comparison-benchmarks.mjs";
import { appendObservedWorker } from "./runner.mjs";

const profiles = ["java-owlapi-5.5.1", "normative-v1"];
const input = "manager.createOWLOntologyManager";
const selected = { identity: { installed: "package" } };
const reference = { jdk: { version: "21" }, oracle: { version: "5.5.1" } };
const parameters = {
  syntaxCount: 1,
  importClosureCount: 1,
  warmupCount: 1,
  runCount: 2,
};
const definitions = benchmarks
  .benchmarkComparisonCases({ input }, parameters)
  .map(({ caseId, definition }) => ({ caseId, ...definition }));
const binding = benchmarks.benchmarkBinding(
  {},
  selected,
  "fixtures",
  { kind: "fresh-observation", ...reference },
  definitions,
);
const protocol = benchmarks.memoryProtocol(
  2,
  binding,
  "12345678-0000-4000-8000-0123456789ab",
);
const witness = { schemaVersion: 2 };
const verify = jest.fn(async () => witness);
const links = jest.fn();
const writers = new Map();
const launches = [];
let interrupt;

// Leave the actual rotation, per-role dispatch, bindings and host append in
// place. Replace process, disk and admission boundaries with controlled data.
jest.unstable_mockModule(
  "../owlapi-reference/comparison-benchmarks.mjs",
  () => ({
    ...benchmarks,
    benchmarkFixtureDigest: async () => "fixtures",
    runBenchmarkApiSemanticsComparison: verify,
    async *prepareBenchmarkMemory(options) {
      expect(options.witness).toBe(witness);
      expect(options.javaObservation).toBe(true);
      for (const turn of benchmarks.benchmarkMemoryTrials(
        options.definitions,
        options.protocol,
      )) {
        yield {
          ...turn,
          check: jest.fn(),
          takeJava: async () => ({ collector: "Serial" }),
          async launch() {
            launches.push(turn.engine);
            if (launches.length === 2 && interrupt) throw interrupt;
            return { ...turn.identity, checkpoints: [{ rssBytes: 12345 }] };
          },
        };
      }
    },
  }),
);
jest.unstable_mockModule("./records.mjs", () => ({
  ...records,
  planDigest: jest.fn(),
  verifyBatchMemoryLinks: links,
  readRun: async (path) => ({ plan: {}, run: { run: path } }),
  async createRun(directory, { run }) {
    const rows = [];
    const writer = {
      rows,
      beforeLaunch: jest.fn(),
      append: async (row) => rows.push(row),
      prepare: jest.fn(() => run.run),
    };
    writers.set(run.run, writer);
    return writer;
  },
}));
const { runBatchMemory } = await import("./batch-memory.mjs");

function example() {
  const participants = [...profiles, "java"].map((role) => {
    const engine = role === "java" ? "java" : "javascript";
    const definition = {
      ...parameters,
      workloadIds: [input],
      engine,
      ...(engine === "javascript" && { behaviorProfileId: role }),
    };
    return {
      batchPath: role + ".jsonl",
      header: {
        plan: { engine, jvmProof: 1, packages: [selected.identity] },
        cases: [
          { definition, memory: { profiles, protocol, batchSha256: role } },
        ],
        run: { run: role, environment: { heapMiB: 512 } },
      },
    };
  });
  const host = {
    environment: { heapMiB: 512 },
    outside: jest.fn(async () => [1, 2, 100]),
  };
  return [
    { participants, selected, reference, fixtures: {}, environment: {} },
    {
      host,
      recheck: jest.fn(),
      appendObservedWorker,
      async observeWindow(launch, onFailure) {
        const start = 100 + 10 * launches.length;
        const window = { start, finish: start + 5, ms: 4.5 };
        try {
          return { ...window, sample: await launch() };
        } catch (error) {
          return { ...window, ...onFailure(error) };
        }
      },
    },
  ];
}

beforeEach(() => {
  jest.clearAllMocks();
  writers.clear();
  launches.length = 0;
  interrupt = undefined;
});

test("one Java launch per round across two profile records", async () => {
  const [request, lifecycle] = example();
  expect(await runBatchMemory(request, lifecycle)).toEqual([
    ...profiles,
    "java",
  ]);
  expect(launches).toEqual(["java", ...profiles, ...profiles, "java"]);
  expect(verify.mock.calls[0][0]).toEqual({ input: [input], action: "verify" });
  expect(links).toHaveBeenCalledTimes(6);
  for (const { header, batchPath } of request.participants)
    expect(links).toHaveBeenCalledWith(
      header,
      { plan: {}, run: { run: batchPath } },
      witness,
      binding,
    );
  expect(lifecycle.host.outside).toHaveBeenCalledTimes(6);
  expect(writers.get("java").rows).toMatchObject([
    {
      slot: 0,
      round: 1,
      ms: 4.5,
      sample: { checkpoints: [{ rssBytes: 12345 }] },
      jvm: { collector: "Serial" },
    },
    { t: "activity", n: 1 },
    { slot: 2, round: 2, start: 150 },
    { t: "activity", n: 2 },
  ]);
});

test.each([true, false])("refusal prefix, started %s", async (started) => {
  interrupt = Object.assign(Error("stopped"), {
    workerStarted: started,
    ...(started && { checkpoints: [{ rssBytes: 123 }], code: "ABORT_ERR" }),
  });
  const [request, lifecycle] = example();
  await expect(runBatchMemory(request, lifecycle)).rejects.toBe(interrupt);
  expect(launches).toEqual(["java", profiles[0]]);
  expect(writers.get(profiles[1]).rows).toEqual([]);
  const [row, activity] = writers.get(profiles[0]).rows;
  expect(row.status).toBe("refused");
  expect(row.reason).toBe(started ? "timeout" : "launch");
  expect(row.checkpoints).toEqual(interrupt.checkpoints);
  expect(row.start).toBe(started ? 110 : undefined);
  expect(activity.outside).toEqual(started ? [1, 2, 100] : null);
  for (const writer of writers.values())
    expect(writer.prepare).not.toHaveBeenCalled();
});

test("a stale timed reference stops the set before opening files", async () => {
  links.mockImplementationOnce(() => {
    throw Error("wrong timed digest");
  });
  await expect(runBatchMemory(...example())).rejects.toThrow(
    "wrong timed digest",
  );
  expect(writers.size).toBe(0);
  expect(launches).toEqual([]);
});
