import { jest } from "@jest/globals";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sha256 } from "./comparison-evidence.mjs";
import { currentComparisonRevision } from "./comparison-campaign.mjs";
import * as oracle from "./comparison-oracle.mjs";
import * as subject from "./comparison-subject.mjs";

// Keep real case selection, worker bytes, admission, and refusal. No
// worker runs and no checkout file changes during these drift simulations.
const execute = jest.fn();
const capture = jest.fn();
const measure = jest.fn();
const dispatch = jest.fn();
const lock = await import("../../scripts/comparison-host-lock.mjs");
jest.unstable_mockModule("../../scripts/comparison-host-lock.mjs", () => ({
  ...lock,
  dispatchComparisonController: dispatch,
  withComparisonHostLock: (operation) => operation(),
}));

jest.unstable_mockModule("./comparison-oracle.mjs", () => ({
  ...oracle,
  executeComparisonProcess: execute,
}));
jest.unstable_mockModule("./comparison-subject.mjs", () => ({
  ...subject,
  captureSourceIdentity: capture,
}));
const runner = await import("../performance/runner.mjs");
jest.unstable_mockModule("../performance/runner.mjs", () => ({
  ...runner,
  requireMeasurementHost: jest.fn(),
  measureRun: measure,
}));
const { runFormatPerformance } =
  await import("./comparison-format-performance.mjs");
const repository = fileURLToPath(new URL("../../", import.meta.url));
const worker = "util/benchmark-owlapi-functional.mjs";
const head = currentComparisonRevision(repository);
const files = await Promise.all(
  ["index.js", "package-lock.json", worker, "docs/plans/note.md"].map(
    async (path) => ({
      path,
      sha256: path.startsWith("docs/")
        ? sha256("note")
        : sha256(await readFile(join(repository, path))),
    }),
  ),
);
const snapshot = { files, head, contentSha256: sha256(JSON.stringify(files)) };
const request = { suite: "format-performance", input: ["functional"] };
let root, outputDirectory;
const perform = (action, options = {}, selection = request) =>
  runFormatPerformance(
    { ...selection, action },
    { outputDirectory, ...options },
    repository,
  );
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "owlapi-study-"));
  outputDirectory = join(root, "result");
  capture.mockReset().mockResolvedValue(snapshot);
  execute.mockReset();
  dispatch.mockReset().mockRejectedValue(Error("Stop before Job"));
  measure.mockReset().mockRejectedValue(Error("Stop before Job"));
});
afterEach(async () => {
  jest.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

test("delegates the selected format to the standalone command without a legacy attempt", async () => {
  const { runComparison } = await import("./compare-java-js.mjs");
  await expect(
    runComparison(
      { ...request, action: "run" },
      {
        outputDirectory,
        localSeeds: new Map(),
        timeoutMs: 123456,
        memoryGuard: true,
        benchmarkParameters: {},
        performanceProtocol: {},
      },
    ),
  ).rejects.toThrow("Stop before Job");
  expect(measure).toHaveBeenCalledTimes(1);
  expect(measure).toHaveBeenCalledWith(
    expect.objectContaining({
      directory: outputDirectory,
      plan: expect.objectContaining({
        schema: 3,
        envelope: "comparisonJob",
        packages: [
          expect.objectContaining({
            timeoutMs: 123456,
            memory: { budgetMiB: 3072, nodeHeapMiB: 1536 },
          }),
        ],
        protocol: "parser-program/1",
      }),
      requests: [{ program: "functional", flags: [] }],
      scratch: expect.any(String),
    }),
  );
  const [{ subject }] = measure.mock.calls[0];
  await expect(subject.verify()).resolves.toBe(snapshot.contentSha256);
  expect(execute).not.toHaveBeenCalled();
  for (const file of ["attempt.json", "format-performance.json"])
    await expect(readFile(join(outputDirectory, file))).rejects.toMatchObject({
      code: "ENOENT",
    });
}, 60_000);

// Stop at the grant boundary, before the Windows Job callback can run.
(process.platform === "win32" ? test : test.skip)(
  "the public format run requests exactly one guarded controller",
  async () => {
    const { runComparison } = await import("./compare-java-js.mjs");
    // Keep Jest's request and Node's execArgv array in their original realms.
    function copy(value) {
      if (Array.isArray(value)) return value.map(copy);
      if (!value || typeof value !== "object") return value;
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, copy(item)]),
      );
    }
    jest.spyOn(globalThis, "structuredClone").mockImplementation(copy);
    measure.mockImplementation(runner.measureRun);
    await expect(
      runComparison(
        {
          action: "run",
          scenario: "format-performance",
          input: ["functional"],
        },
        { outputDirectory },
      ),
    ).rejects.toThrow("Stop before Job");
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch.mock.calls[0][2]).toStrictEqual({
      requireConsumption: true,
      onDrained: expect.any(Function),
    });
    expect(execute).not.toHaveBeenCalled();
  },
  60000,
);

test("missing checkout or competing subject and protocol options fail before launch", async () => {
  for (const path of [undefined, root])
    await expect(
      runFormatPerformance(
        { ...request, action: "run" },
        { outputDirectory },
        path,
      ),
    ).rejects.toThrow(/checkout/u);
  for (const options of [
    { memoryGuard: false },
    { envelopeName: "standard" },
    { candidateDirectory: root },
    { packageDirectory: root },
    { registryVersion: "1.0.0" },
    { consumerDirectory: root },
    { performanceProtocol: { warmups: 9 } },
  ])
    await expect(perform("run", options)).rejects.toThrow(/checkout|original/u);
  capture.mockResolvedValue({ ...snapshot, files: files.slice(0, 2) });
  await expect(perform("run")).rejects.toThrow(/worker differs/u);
  expect(execute).not.toHaveBeenCalled();
});

test("admits only bounded comparison Jobs and rechecks the exact launch settings", async () => {
  for (const options of [
    { memoryBudgetMiB: 255 },
    { memoryBudgetMiB: 65537 },
    { nodeHeapMiB: 63 },
    { nodeHeapMiB: 3072 },
  ]) {
    await expect(perform("run", options)).rejects.toThrow(
      /memory budget|Node heap/u,
    );
  }
  expect(measure).not.toHaveBeenCalled();
  const { parserJobSettings } = await import("../performance/parser-plan.mjs");
  for (const [memoryBudgetMiB, nodeHeapMiB] of [
    [256, 64],
    [65536, 65535],
  ]) {
    const settings = { memoryBudgetMiB, nodeHeapMiB };
    await expect(perform("run", settings)).rejects.toThrow("Stop before Job");
    const [{ plan, subject }] = measure.mock.lastCall;
    expect(parserJobSettings(plan)).toEqual(settings);
    await expect(subject.verify()).resolves.toBe(snapshot.contentSha256);
    plan.packages[0].memory.nodeHeapMiB = memoryBudgetMiB;
    expect(() => parserJobSettings(plan)).toThrow(/Node heap/u);
    await expect(subject.verify()).rejects.toThrow();
  }
}, 60000);

test("rejects unrepresentable worker deadlines and unsafe destinations", async () => {
  for (const timeoutMs of [0, 1.5, 2147483648])
    await expect(perform("run", { timeoutMs })).rejects.toThrow(
      "Invalid parser study timeout",
    );
  await expect(perform("run", { outputDirectory: "relative" })).rejects.toThrow(
    "absolute output",
  );
  await expect(
    perform("run", { outputDirectory: repository }),
  ).rejects.toThrow();
  expect(measure).not.toHaveBeenCalled();
}, 60000);

test("rejects an invalid later selection before dispatching the first program", async () => {
  await expect(
    perform(
      "run",
      {},
      {
        ...request,
        input: ["functional", "unknown"],
      },
    ),
  ).rejects.toThrow(/Unknown format/u);
  expect(measure).not.toHaveBeenCalled();
});

test("retired format verification refuses before source admission or launch", async () => {
  outputDirectory = root;
  const path = join(root, "format-performance.json");
  const original = "unreadable private evidence";
  await writeFile(path, original);
  await expect(perform("verify")).rejects.toThrow(
    /Unsupported format-performance.*recorded reader revision/u,
  );
  expect(await readFile(path, "utf8")).toBe(original);
  expect(capture).not.toHaveBeenCalled();
  expect(measure).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalled();
});
