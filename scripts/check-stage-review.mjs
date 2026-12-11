import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const file = "governance.test.js";
const title =
  "owlapi governance artifacts requires human attestation of every mutable release fact set";

export function assertStageReviewTest(report, repositoryRoot = root) {
  const [suite] = report.testResults ?? [];
  assert.ok(
    report.success === true &&
      report.numPassedTests === 1 &&
      report.numFailedTests === 0 &&
      report.testResults.length === 1 &&
      typeof suite.name === "string" &&
      relative(repositoryRoot, suite.name).replaceAll("\\", "/") === file &&
      Array.isArray(suite.assertionResults),
    "Expected the selected publication review test to pass",
  );
  const matching = suite.assertionResults.filter(
    (assertion) => assertion.fullName === title,
  );
  assert.deepEqual(
    matching.map(({ status }) => status),
    ["passed"],
    "Expected exactly one passing publication review assertion",
  );
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const result = spawnSync(
    process.execPath,
    [
      "--experimental-vm-modules",
      "--disable-warning=ExperimentalWarning",
      createRequire(import.meta.url).resolve("jest/bin/jest"),
      "--runInBand",
      "--runTestsByPath",
      file,
      "--testNamePattern",
      "^" + title + "$",
      "--json",
    ],
    { cwd: root, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 },
  );
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw result.error;
  assert.equal(
    result.status,
    0,
    "Publication review Jest process did not succeed",
  );
  assertStageReviewTest(JSON.parse(result.stdout));
}
