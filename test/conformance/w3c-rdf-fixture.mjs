import { readFileSync } from "node:fs";
import { expect } from "@jest/globals";

const { manifests } = JSON.parse(
  readFileSync(
    new URL(
      "../../docs/conformance/classification-manifests.json",
      import.meta.url,
    ),
    "utf8",
  ),
);

function identity(suite, type, entry) {
  return JSON.stringify([
    suite,
    entry.id,
    type,
    entry.classification ?? "REQUIRED",
    entry.reasonCategory,
    entry.action,
    entry.result,
  ]);
}

export function expectApprovedW3cFixture(format, fixture) {
  const manifest = manifests.find(({ id }) => id === `w3c-rdf-tests.${format}`);
  const counts = {
    negativeSyntax: manifest.negativeSyntaxTestCount,
    positiveSyntax: manifest.positiveSyntaxTestCount,
    required: manifest.requiredTestCount,
  };
  if (manifest.evaluationTestCount !== undefined)
    counts.evaluation = manifest.evaluationTestCount;
  if (manifest.excludedTestCount !== undefined) {
    counts.excluded = manifest.excludedTestCount;
    counts.source = manifest.sourceTestCount;
  }

  expect(fixture.schemaVersion).toBe(1);
  expect(fixture.revision).toBe(manifest.revision);
  expect(fixture.manifests).toEqual(manifest.manifestSha256);
  expect(fixture.counts).toEqual(counts);
  expect(
    new Set(fixture.tests.map(({ suite, id }) => `${suite}:${id}`)).size,
  ).toBe(fixture.tests.length);
  expect(
    fixture.tests
      .map((entry) => identity(entry.suite, entry.type, entry))
      .sort(),
  ).toEqual(
    manifest.entries
      .map((entry) => identity(entry.sourceManifest, entry.testType, entry))
      .sort(),
  );
}
