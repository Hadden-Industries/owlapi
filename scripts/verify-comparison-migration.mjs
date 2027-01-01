/** Check the frozen migration obligations independently of the reports being evaluated. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import {
  JAVA_LIVE_INVENTORY,
  JAVA_REFERENCE_TEST_FILES,
} from "./ci-check-coverage.mjs";
import { OWL_CONTRACT_ASSERTIONS } from "../test/consumers/owl-contract/public-model-cases.js";
import { comparisonIdentity } from "../util/owlapi-reference/comparison-evidence.mjs";

const json = async (path) => JSON.parse(await readFile(path, "utf8"));
const map = await json(
  new URL(
    "../docs/compatibility/comparison-runner-migration.json",
    import.meta.url,
  ),
);

function exactKeys(actual, expected, label) {
  const order = (items) =>
    items.map((value) => comparisonIdentity(value)).sort();
  assert.equal(
    new Set(order(actual)).size,
    actual.length,
    label + " contains duplicate keys",
  );
  assert.deepEqual(order(actual), order(expected), label + " changed");
}

const registryKeys = {
  "reference-behavior": (r) => [[r.probeId, r.args, r.sourceSha256]],
  "reference-selected-api": (r) => [[r.probeId, r.args, r.sourceSha256]],
  "canonical-vowl-dl": (r) => [r.input.id],
  "rdfxml-writer": (r) => [r.writerMode],
  "api-benchmarks": (r) => [[r.input, r.behaviorProfileId]],
  "api-semantics": (r) => [[r.input, r.behaviorProfileId]],
  "io-admission": (r) => [r.input],
  "format-performance": (r) => r.resultIds.map((id) => [r.input, id]),
};

async function verifyRegistry() {
  const { runComparison } =
    await import("../util/owlapi-reference/compare-java-js.mjs");
  const totals = {};
  for (const [suite, coverage] of Object.entries(map.suites)) {
    const { cases } = await runComparison({ action: "list", suite });
    const keys = cases.flatMap(registryKeys[suite]);
    exactKeys(
      keys,
      coverage.keys ?? map.suites[coverage.sameKeysAs].keys,
      suite,
    );
    totals[suite] = keys.length;
  }
  const ledger = await json(
    new URL(
      "../docs/compatibility/java-api-parity-decisions.json",
      import.meta.url,
    ),
  );
  assert.deepEqual(
    Object.fromEntries(
      ledger.currentBehaviorContracts.decisions.map((d) => [
        d.decisionId,
        d.testCaseReferences,
      ]),
    ),
    map.decisions,
  );
  for (const witnesses of Object.values(map.decisions))
    for (const file of witnesses) assert.ok(map.jest[file], file);
  const roster = await runComparison({
    action: "list",
    suite: "release-semantics",
  });
  assert.deepEqual(roster.unregisteredBehaviorDecisions, []);
  assert.deepEqual(JAVA_LIVE_INVENTORY, map.liveJava);
  exactKeys(
    OWL_CONTRACT_ASSERTIONS,
    map.installedContract.assertions,
    "Installed contract",
  );
  return totals;
}

// These are a subset of larger portable suites. Preserve the exact-key
// accounting and return shape for the existing frozen migration obligations.
function verifyPerformanceWitnesses(report) {
  function requirePassed(file, names) {
    const suites = report.testResults.filter((row) =>
      row.name.replaceAll("\\", "/").endsWith("/" + file),
    );
    assert.equal(suites.length, 1, file);
    for (const title of names) {
      const matches = suites[0].assertionResults.filter(
        (row) => row.fullName === title,
      );
      assert.equal(matches.length, 1, title);
      assert.equal(matches[0].status, "passed", title);
    }
  }
  requirePassed(
    "scripts/dependency-graph.test.js",
    [
      "reconciles documented measurement invocations per guide and command",
      "binds npm dispatch, lazy loads and the release-only corpus reader",
      "binds transitive measured helpers without admitting unrelated or historical callers",
      "rejects retired run dependencies and dispatch across renamed helpers",
      "catalogue aliases can coincide with real parser and transport selections",
      "reconciles the maintained producer inventory with the checkout",
      "binds live dispatch dispositions to producer calls and keeps active gates distinct",
      "requires a native clock owner even inside registered shared and producer paths",
      "distinguishes timed work, launch chains and mixed roles from semantic checks",
      "traces independent decisions through a registered delegate and its helpers",
    ].map((title) => "native dependency graph contract " + title),
  );
  requirePassed("util/performance/block-cli.test.mjs", [
    "routes the package command and keeps ordinary CLI use independent of comparison code",
    "reports adverse comparison verdicts without discarding the local view",
    "does not substitute checkout code for an admitted subject",
    "accepts reordered selectors and rejects ambiguous routing",
  ]);
  requirePassed("util/performance/cli.test.mjs", [
    "list and archive dry run work without Java, checkout modules or the legacy controller",
  ]);
  requirePassed("util/performance/profile-cli.test.mjs", [
    "profile forwards repeated reference selections in order and opens the controller only inside replay",
    "packed selection runs each profile under one lock with fresh scratch and ordered readback",
  ]);
}

async function verifyJest(path, witnesses, portable = false) {
  const report = await json(path);
  assert.equal(report.success, true, "Jest failed");
  if (portable) verifyPerformanceWitnesses(report);
  let assertions = 0;
  for (const [file, names] of witnesses) {
    const files = report.testResults.filter((r) =>
      r.name.replaceAll("\\", "/").endsWith("/" + file),
    );
    assert.equal(files.length, 1, file);
    const rows = files[0].assertionResults;
    assert.ok(
      rows.every((r) => r.status === "passed"),
      "Unexecuted assertion in " + file,
    );
    exactKeys(
      rows.map((r) => r.fullName),
      names,
      file,
    );
    assertions += rows.length;
  }
  return { files: witnesses.length, assertions };
}

const { values } = parseArgs({
  options: {
    jest: { type: "string" },
    "source-jest": { type: "string" },
    "java-jest": { type: "string" },
  },
});
const witnesses = Object.entries(map.jest);
const javaFiles = new Set(JAVA_REFERENCE_TEST_FILES);
assert.ok(Object.keys(values).length <= 1, "Select one Jest report scope");
const result = values["source-jest"]
  ? {
      jest: await verifyJest(
        values["source-jest"],
        witnesses.filter(([file]) => !javaFiles.has(file)),
        true,
      ),
    }
  : { registry: await verifyRegistry() };
if (values["java-jest"]) {
  result.jest = await verifyJest(
    values["java-jest"],
    witnesses.filter(([file]) => javaFiles.has(file)),
  );
} else if (values.jest) {
  result.jest = await verifyJest(values.jest, witnesses, true);
}
process.stdout.write(JSON.stringify(result, null, 2) + "\n");
