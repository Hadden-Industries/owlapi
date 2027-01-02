import { jest } from "@jest/globals";
import { comparisonCases, javaProfile } from "./comparison-cases.mjs";
import { comparisonCatalogue } from "./comparison-fixtures.mjs";

test("prospect mapping follows data while reviewed exceptions stay pinned", () => {
  const catalogue = structuredClone(comparisonCatalogue);
  const root = catalogue.fixtures.find(
    ({ id }) => id === "building-smart-ifcowl",
  );
  root.id = "renamed-prospect";
  for (const row of catalogue.fixtures)
    if (row !== root && row.suite === "prospects") delete row.suite;
  const select = () =>
    comparisonCases(
      {
        suite: "prospects",
        profile: javaProfile,
        scenario: "closure-roundtrip",
      },
      catalogue,
    ).find(({ input }) => input === root).definition;
  expect(select().importPolicy).toBe("mapped");
  expect(select().javaRdfXml).toBeUndefined();
  expect(select().requiredImportClosure).toBeUndefined();
  delete root.verification.mapProspectImports;
  expect(select().importPolicy).toBe("recorded");
});

test("a replacement catalogue cannot transplant a native writer refusal", () => {
  const catalogue = structuredClone(comparisonCatalogue);
  const fixture = (id) => catalogue.fixtures.find((row) => row.id === id);
  const control = fixture("entsoe-cgmes-eq");
  const donor = fixture("eu-epo-core");
  control.verification = structuredClone(donor.verification);
  const select = (input) =>
    comparisonCases({ input, scenario: "closure-roundtrip" }, catalogue)[0]
      .definition.expectedJsRdfXmlWriteRefusal;
  expect(select(donor.id)).toMatchObject({
    predicate: "http://purl.org/dc/terms/created",
  });
  expect(select(control.id)).toBeUndefined();
});

test.each(["replacement", "original"])(
  "the %s catalogue cannot bless a different SWRL publisher",
  (source) => {
    const catalogue =
      source === "original"
        ? comparisonCatalogue
        : structuredClone(comparisonCatalogue);
    const root = catalogue.fixtures.find(({ id }) => id === "obo-vbo");
    const select = () =>
      comparisonCases({ input: root.id, profile: javaProfile }, catalogue)[0]
        .definition.expectedScopedRules;
    const pin = root.verification.scenarios.scopedRules;
    const originalDigest = root.sha256;
    const originalPin = { ...pin };
    try {
      pin.rules = 0;
      expect(select()).toMatchObject({
        rules: 25,
        annotated: 13,
        multiHead: 2,
      });
      root.sha256 = "0".repeat(64);
      pin.sha256 = root.sha256;
      expect(select).toThrow(/reviewed publisher digest/u);
    } finally {
      root.sha256 = originalDigest;
      Object.assign(pin, originalPin);
    }
  },
);

test("aliased pinned imports retain the declared closure and exact writer only for the reviewed bytes", async () => {
  const request = {
    input: "universal-ontology/extended",
    scenario: "closure-roundtrip",
    imports: "recorded",
  };
  const [original] = comparisonCases(request);
  expect(original.definition.expectedClosure).toHaveLength(7);
  expect(original.definition.javaRdfXml).toEqual({
    addMissingTypes: false,
    observeDefault: true,
  });
  // Pin the alias edge at module initialization, before selecting any case.
  await jest.isolateModulesAsync(async () => {
    const { comparisonCatalogue: pinned } =
      await import("./comparison-fixtures.mjs");
    expect(pinned).not.toBe(comparisonCatalogue);
    const fixture = (id) => pinned.fixtures.find((row) => row.id === id);
    const root = fixture(request.input);
    const core = fixture("universal-ontology/core");
    core.aliases = [...(core.aliases ?? []), "alias-core"];
    root.imports = ["alias-core"];
    const { comparisonCases: select } = await import("./comparison-cases.mjs");
    const [aliased] = select(request);
    expect(aliased.imports.map(([iri, row]) => [iri, row.id])).toEqual(
      original.imports.map(([iri, row]) => [iri, row.id]),
    );
    expect(aliased.imports.some(([, row]) => row === core)).toBe(true);
    expect(aliased.definition).toEqual(original.definition);
    expect(aliased.caseId).toBe(original.caseId);

    core.sha256 = "0".repeat(64);
    const [changed] = select(request);
    expect(changed.caseId).not.toBe(original.caseId);
    expect(changed.definition.expectedClosure).toBeUndefined();
    expect(changed.definition.javaRdfXml).toBeUndefined();
  });
});
