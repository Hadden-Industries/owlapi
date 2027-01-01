import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { comparisonCases } from "./comparison-cases.mjs";
import {
  comparisonCatalogue,
  comparisonFixtureRecovery,
  comparisonSyntaxes,
  resolveComparisonCatalogue,
  resolveComparisonFixture,
  verifyPinnedFile,
} from "./comparison-fixtures.mjs";
import { jsonLdFirstStructureDocuments } from "./comparison-jsonld.mjs";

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
    // A cached copy must not bypass admission for a substituted local source.
    const root = cases[0].input;
    for (const change of [
      { id: "other" },
      { source: { kind: "generated", text: "" } },
      { syntaxCoverage: undefined },
      { syntaxCoverage: { ...root.syntaxCoverage, source: "../package.json" } },
      { sha256: "0".repeat(64) },
    ])
      await expect(
        resolveComparisonFixture(
          { ...root, ...change },
          { cacheDirectory: directory, offline: true },
          true,
        ),
      ).rejects.toThrow(/repository fixture pin/u);
    expect(comparisonSyntaxes.manchester.format).toBe("MANCHESTER");
    expect(comparisonSyntaxes.jsonld.format).toBe("JSON_LD");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("the serialized acquisition catalogue contains explicit cases and the exact Manchester import", async () => {
  const catalogue = resolveComparisonCatalogue(
    JSON.parse(
      await readFile(new URL("./comparison-fixtures.json", import.meta.url)),
    ),
  );
  const [obo] = comparisonCases(
    { ...selection, input: "syntax-obo-xco" },
    catalogue,
  );
  const [manchester, jsonld] = comparisonCases(
    {
      ...selection,
      input: ["syntax-manchester", "syntax-jsonld"],
    },
    catalogue,
  );
  expect([manchester.caseId, jsonld.caseId, obo.caseId]).toEqual([
    "41d93f8c6c6e0ff7a7570f55f02f122c10d2885809a6bf676f787fa347e887da",
    "f9e20ba09f21648f610d8a2bdea53025a970ad04ae927fd9bbb2721f734a3cb2",
    "2a61aedbd7d892892968a13e45c45a56d4a0e6bdeefd8f61eadde0e656119d43",
  ]);
  const fixtures = new Map(
    catalogue.fixtures.map((fixture) => [fixture.id, fixture]),
  );
  for (const { definition } of [manchester, jsonld, obo]) {
    for (const document of [definition.input, ...definition.imports])
      expect(fixtures.get(document.id).sha256).toBe(document.sha256);
  }
  expect(jsonld.input.source.text).toBe(
    jsonLdFirstStructureDocuments.find(({ id }) => id === "object").text,
  );
});
