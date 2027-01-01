import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { campaignEnvironment } from "../owlapi-reference/comparison-campaign.mjs";
import { resolveComparisonMemory } from "../owlapi-reference/comparison-envelopes.mjs";
import {
  benchmarkComparisonCases,
  runBenchmarkComparison,
} from "../owlapi-reference/comparison-benchmarks.mjs";
import { reopenLinkedComparison, runLinkedComparison } from "./batch-links.mjs";

const request = {
  action: "run",
  suite: "api-benchmarks",
  input: "model.IRI.create",
  profile: "normative-v1",
};

test("campaign Java acquisition uses the prepared Maven cache unless overridden", async () => {
  const repository = process.cwd();
  const campaign = await campaignEnvironment(
    { ...request, action: "list" },
    { campaignAttempt: "A", campaignDirectory: tmpdir() },
    repository,
  );
  const cached = join(tmpdir(), "cache", "maven");
  const explicit = join(repository, "explicit");
  for (const [options, expected] of [
    [{}, cached],
    [{ benchmarkMode: "missing" }, cached],
    [{ benchmarkMode: "refresh" }, cached],
    [{ mavenDirectory: explicit }, explicit],
    [{ benchmarkMode: "frozen" }, undefined],
    [{ cacheDirectory: undefined }, undefined],
  ]) {
    const stop = Error("stop before acquisition");
    await assert.rejects(
      runBenchmarkComparison(
        { ...request, input: undefined },
        { ...campaign, ...options },
        ({ mavenDirectory }) => {
          assert.equal(mavenDirectory, expected);
          throw stop;
        },
      ),
      (error) => error === stop,
    );
  }
});

test("live API selection preserves a private helper cache outside campaigns", async () => {
  const cacheDirectory = join(tmpdir(), "comparison-cache");
  for (const [options, expected] of [
    [{}, undefined],
    [{ cacheDirectory }, join(cacheDirectory, "java-helper-builds")],
    [{ cacheDirectory, javaBuildCacheDirectory: tmpdir() }, tmpdir()],
  ]) {
    const stop = Error("stop before acquisition");
    await assert.rejects(
      runBenchmarkComparison(
        request,
        { outputDirectory: tmpdir(), benchmarkMode: "live", ...options },
        ({ javaBuildCacheDirectory }) => {
          assert.equal(javaBuildCacheDirectory, expected);
          throw stop;
        },
      ),
      (error) => error === stop,
    );
  }
});

test("neither legacy entry point can start an unguarded acquisition", async () => {
  await assert.rejects(
    runLinkedComparison(request, { memoryGuard: false }),
    /memory guard/,
  );
  await assert.rejects(
    runLinkedComparison({ ...request, loadOnly: true }, {}),
    /Unsupported/,
  );
  await assert.rejects(
    runBenchmarkComparison(request, {
      outputDirectory: process.cwd(),
      benchmarkSubject: () => assert.fail("installed outside the command"),
    }),
    /performance command/,
  );
});

test("old or mixed API evidence refuses before installation", async () => {
  const links = await import("./batch-links.mjs");
  const outputDirectory = await mkdtemp(join(tmpdir(), "api-links-"));
  const file = join(outputDirectory, "benchmarks.json");
  const original = "unreadable private evidence";
  const verify = () =>
    runBenchmarkComparison(
      { ...request, action: "verify" },
      {
        outputDirectory,
        benchmarkSubject: () => assert.fail("installed before link admission"),
      },
      undefined,
      undefined,
      links,
    );
  try {
    await writeFile(file, original);
    await assert.rejects(verify(), /Missing api-batch-links.*recorded reader/u);
    await writeFile(join(outputDirectory, "api-batch-links.json"), "{}");
    await assert.rejects(verify(), /Conflicting API evidence/u);
    assert.equal(await readFile(file, "utf8"), original);
  } finally {
    await rm(outputDirectory, { recursive: true, force: true });
  }
});

test("incomplete or unsafe links cannot select another local file", async () => {
  const definitions = benchmarkComparisonCases(request).map(
    ({ caseId, definition }) => ({ caseId, ...definition }),
  );
  const comparisonMemory = await resolveComparisonMemory(request, {}, [
    request.input,
  ]);
  const { windowsJobMiB, nodeHeapMiB, javaHeapMiB } = comparisonMemory.limits;
  const header = {
    memoryOptions: {},
    comparisonMemory,
    budget: "unassessed",
    limits: { windowsJobMiB, nodeHeapMiB, javaHeapMiB },
    schema: "api-batch-links/1",
    mode: "frozen",
    scenario: request.suite,
    javaBasis: { kind: "historical-baseline" },
    subject: {},
    fixtureSha256: "f".repeat(64),
    javascript: { node: process.version, explicitGc: false },
    memoryProtocol: null,
    definitions,
    receipts: { timed: [], cold: [] },
  };
  const retry = () =>
    reopenLinkedComparison(header, undefined, { results: [] });
  await assert.rejects(retry(), { code: "ERR_ASSERTION" });
  header.receipts.timed.push({
    run: "../another-run",
    digest: "a".repeat(64),
    sha256: "b".repeat(64),
  });
  await assert.rejects(retry(), /did not match/);
  header.budget = "passed";
  await assert.rejects(retry(), /unassessed/);
  header.budget = "unassessed";
  header.memoryOptions = { memoryBudgetMiB: windowsJobMiB };
  await assert.rejects(retry(), /differs from the original request/);
  header.memoryOptions = {};
  header.receipts.timed[0].javaSha256 = "c".repeat(64);
  await assert.rejects(retry(), /javaSha256/);
});
