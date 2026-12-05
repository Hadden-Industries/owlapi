import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { comparisonCases } from "./comparison-cases.mjs";
import {
  comparisonCatalogue,
  comparisonFixtureRecovery,
  comparisonSyntaxes,
  resolveComparisonFixture,
  verifyPinnedFile,
} from "./comparison-fixtures.mjs";

const selection = {
  suite: "paired-corpus",
  profile: "java-owlapi-5.5.1",
  parsingMode: "compatible",
};

test("the explicit syntax controls preserve the pinned historical paired roster", () => {
  expect(comparisonCases(selection).map(({ input }) => input.id)).toEqual(
    comparisonCatalogue.pairedCorpus,
  );
  const [obo] = comparisonCases({ ...selection, input: "syntax-obo-xco" });
  const xco = comparisonCatalogue.fixtures.find(({ id }) => id === "obo-xco");
  const { recipe } = comparisonFixtureRecovery(xco);
  expect(obo.input).toMatchObject({
    source: recipe.source,
    sha256: recipe.sha256,
    byteLength: recipe.byteLength,
  });
  expect(obo.definition).toMatchObject({
    measurements: ["behavior"],
    syntaxCoverage: {
      pairing: "unsupported",
      reason: "no-public-javascript-obo-format",
    },
  });
  expect(comparisonSyntaxes.obo.format).toBeNull();
  expect(() =>
    comparisonCases({
      ...selection,
      input: ["syntax-obo-xco", "syntax-jsonld"],
    }),
  ).toThrow("Select the native OBO control alone");
});

test("offline Manchester and JSON-LD materialization uses the exact control bytes", async () => {
  const cases = comparisonCases({
    ...selection,
    input: ["syntax-manchester", "syntax-jsonld"],
  });
  expect(cases[0].definition.imports).toEqual([
    expect.objectContaining({
      ontologyIRI: "urn:owlapi-js:phase3:import",
      documentIRI: "https://owlapi.example.test/comparison/phase3-import.ofn",
    }),
  ]);
  const directory = await mkdtemp(join(tmpdir(), "owlapi-syntax-controls-"));
  try {
    const fixtures = cases.flatMap(({ input, imports }) => [
      input,
      ...imports.map(([, fixture]) => fixture),
    ]);
    for (const fixture of fixtures) {
      const path = await resolveComparisonFixture(
        fixture,
        { cacheDirectory: directory, offline: true },
        true,
      );
      expect(await verifyPinnedFile(path, fixture)).toBe(true);
    }
    expect(comparisonSyntaxes.manchester.format).toBe("MANCHESTER");
    expect(comparisonSyntaxes.jsonld.format).toBe("JSON_LD");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
