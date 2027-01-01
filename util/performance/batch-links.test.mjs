import assert from "node:assert/strict";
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
