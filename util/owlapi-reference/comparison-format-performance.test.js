import { jest } from "@jest/globals";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { comparisonIdentity, sha256 } from "./comparison-evidence.mjs";
import * as oracle from "./comparison-oracle.mjs";
import * as subject from "./comparison-subject.mjs";

// Keep real case selection, worker bytes, admission, receipts and replay. No
// worker runs and no checkout file changes during these drift simulations.
const execute = jest.fn();
const capture = jest.fn();
jest.unstable_mockModule("./comparison-oracle.mjs", () => ({
  ...oracle,
  executeComparisonProcess: execute,
}));
jest.unstable_mockModule("./comparison-subject.mjs", () => ({
  ...subject,
  captureSourceIdentity: capture,
}));
const { runFormatPerformance } =
  await import("./comparison-format-performance.mjs");
const repository = fileURLToPath(new URL("../../", import.meta.url));
const worker = "util/benchmark-owlapi-functional.mjs";
const head = "a".repeat(40);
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
const nodeArguments = process.execArgv.filter((flag) => flag === "--expose-gc");
const receipt = {
  schemaVersion: 1,
  environment: {
    node: process.version,
    nodeArguments,
    packageLockSha256: files[1].sha256,
  },
  protocol: {
    warmups: 1,
    measuredRuns: 5,
    garbageCollectionRequestedBeforeEachRun:
      nodeArguments.includes("--expose-gc"),
  },
  results: [
    "generated-functional-large",
    "generated-functional-depth",
    "generated-mismatch-large",
  ].map((id) => ({
    id,
    measurements: Array(5).fill({ wallMs: 1, peakHeapBytes: 2 }),
  })),
};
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
  execute.mockReset().mockResolvedValue({
    stdout: JSON.stringify(receipt),
    stderr: "",
    exitCode: 0,
  });
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

test("only the selected checkout worker runs, with diagnostic credit and exact replay", async () => {
  const report = await perform(
    "run",
    process.platform === "win32"
      ? { memoryBudgetMiB: 3072, nodeHeapMiB: 1536 }
      : {},
  );
  expect(report).toMatchObject({
    schemaVersion: 2,
    source: {
      mode: "CHECKOUT_PARSER_STUDY",
      comparison: "diagnostic-only",
      releaseEligible: false,
      head,
      contentSha256: snapshot.contentSha256,
      nodeArguments,
      workers: [{ path: worker, caseId: report.definitions[0].caseId }],
    },
    cases: [{ status: "diagnostic-only" }],
  });
  expect(execute).toHaveBeenCalledWith(
    process.execPath,
    [...nodeArguments, join(repository, worker)],
    expect.objectContaining({ cwd: outputDirectory, timeout: 1200000 }),
  );
  const { env } = execute.mock.calls[0][2];
  if (process.platform === "win32") {
    expect(report.source.memory).toEqual({
      budgetMiB: 3072,
      nodeHeapMiB: 1536,
    });
    expect(env.NODE_OPTIONS).toBe("--max-old-space-size=1536");
    await expect(perform("verify", { nodeHeapMiB: 1024 })).rejects.toThrow(
      /different subject/u,
    );
  } else expect(env.NODE_OPTIONS).toBeUndefined();
  await expect(perform("verify")).resolves.toEqual({
    ...report,
    action: "verify",
  });
  await expect(perform("verify", { timeoutMs: 1000 })).rejects.toThrow(
    /different subject/u,
  );
  await expect(
    perform("verify", {}, { ...request, input: ["owlxml"] }),
  ).rejects.toThrow(/worker differs/u);
  capture.mockResolvedValue({ ...snapshot, head: "b".repeat(40) });
  await expect(perform("verify")).rejects.toThrow(/different subject/u);
  expect(execute).toHaveBeenCalledTimes(1);
});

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

test.each([0, 1])(
  "input drift before or after dispatch leaves only incomplete evidence (%i dispatches)",
  async (count) => {
    capture.mockResolvedValueOnce(snapshot);
    if (count) capture.mockResolvedValueOnce(snapshot);
    capture.mockResolvedValue({
      ...snapshot,
      contentSha256: sha256("changed"),
    });
    await expect(perform("run")).rejects.toThrow(/changed during/u);
    expect(execute).toHaveBeenCalledTimes(count);
    await expect(
      readFile(join(outputDirectory, "attempt.json")),
    ).resolves.toBeDefined();
    await expect(
      readFile(join(outputDirectory, "format-performance.json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  },
);

test("worker reporting different options cannot earn a diagnostic observation", async () => {
  execute.mockResolvedValue({
    stdout: JSON.stringify({
      ...receipt,
      environment: { ...receipt.environment, nodeArguments: ["--other"] },
    }),
    exitCode: 0,
  });
  expect((await perform("run")).cases[0].status).toBe("failed");
});

test("historical SOURCE replay retains the content rule without granting current study identity", async () => {
  const { cases: definitions } = await perform("list");
  const { caseId, input } = definitions[0];
  const source = {
    mode: "SOURCE",
    head: "b".repeat(40),
    contentSha256: comparisonIdentity(files.slice(0, 3)),
  };
  const attempt = { schemaVersion: 1, source, definitions };
  const stdout = JSON.stringify({ ...receipt, environment: undefined });
  const cases = [
    {
      caseId,
      input,
      exitCode: 0,
      idleRetries: 0,
      stdoutSha256: sha256(stdout),
      status: "diagnostic-only",
      reason:
        "No paired Java workload or equivalence witness exists for this JS sampling program",
    },
  ];
  outputDirectory = root;
  await writeFile(join(root, "attempt.json"), JSON.stringify(attempt));
  await writeFile(join(root, caseId + ".stdout"), stdout);
  await writeFile(
    join(root, "format-performance.json"),
    JSON.stringify({ ...attempt, action: "run", cases }),
  );
  await expect(perform("verify")).resolves.toMatchObject({ source, cases });
  expect(execute).not.toHaveBeenCalled();
});
