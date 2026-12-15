import { expect, test } from "@jest/globals";
import { traversalCases } from "../../test/fixtures/javaRdfTraversal.js";
import { diagnosticsAgree } from "./java-traversal-diagnostics.mjs";
import {
  observeManager,
  traversalInventory,
} from "./java-traversal-observation.mjs";

async function observe(id, mode = "default") {
  const fixture = traversalCases.find((item) => item.id === id);
  const entry = traversalInventory([fixture]).find(
    (item) => item.mode === mode,
  );
  const actual = await observeManager(entry);
  expect(actual.failure).toBeNull();
  expect(diagnosticsAgree(entry, actual)).toBe(true);
  const check = (...diagnostics) =>
    diagnosticsAgree(entry, { ...actual, diagnostics });
  return { entry, actual, check };
}

test("J10 without the last hit needs both merge and unresolved functional warnings", async () => {
  const { actual, check } = await observe("J10-none");
  expect(actual.unparsed).toHaveLength(1);
  const [merge, warning] = actual.diagnostics;
  expect(check()).toBe(false);
  expect(check(merge)).toBe(false);
  expect(check(warning)).toBe(false);
  expect(check({ ...merge, sourceGraphCount: 2 }, warning)).toBe(false);
  expect(check(merge, { ...warning, code: "RDF_UNCONSUMED_TRIPLE" })).toBe(
    false,
  );
  expect(check(merge, { ...warning, graph: "urn:other" })).toBe(false);
});

test.each(["quiet", "quietNoAnn"])(
  "grouped %s suppresses only the explanation",
  async (mode) => {
    const { entry, actual, check } = await observe("group-0", mode);
    const loud = await observe(
      "group-0",
      mode === "quiet" ? "default" : "noAnn",
    );
    expect(check(...loud.actual.diagnostics)).toBe(false);
    expect(check()).toBe(false);
    expect(diagnosticsAgree(entry, { ...actual, unparsed: [] })).toBe(false);
  },
);

test("J6-style pending list links share local blank IDs and exact literal terms", async () => {
  // Use only the warning envelope from a stable manager control. The J6
  // repair may consume these terms, so their presence is not a load target.
  const { actual } = await observe("J10-none");
  const entry = { request: { id: "J6-anonymous" }, mode: "noAnn" };
  const blank = (value) => ({ termType: "BlankNode", value });
  const iri = (value) => ({ termType: "NamedNode", value });
  const unparsed = [
    {
      subject: blank("head"),
      predicate: iri("http://www.w3.org/1999/02/22-rdf-syntax-ns#rest"),
      object: blank("tail"),
    },
    {
      subject: blank("tail"),
      predicate: iri("http://www.w3.org/2000/01/rdf-schema#label"),
      object: {
        termType: "Literal",
        value: "chain",
        language: "",
        datatype: iri("http://www.w3.org/2001/XMLSchema#string"),
      },
    },
  ];
  const [merge, envelope] = actual.diagnostics;
  const [link, label] = unparsed.map((t) => ({
    ...envelope,
    subject: t.subject.value,
    predicate: t.predicate.value,
    object: t.object.value,
    quad: { ...t, graph: envelope.quad.graph },
  }));
  const check = (...warnings) =>
    diagnosticsAgree(entry, {
      ...actual,
      unparsed,
      diagnostics: [merge, ...warnings],
    });
  expect(check(link, label)).toBe(true);
  expect(check(link, link)).toBe(false);
  expect(
    check(link, {
      ...label,
      subject: "elsewhere",
      quad: { ...label.quad, subject: blank("elsewhere") },
    }),
  ).toBe(false);
  expect(
    check(link, {
      ...label,
      quad: {
        ...label.quad,
        object: { ...label.quad.object, datatype: iri("urn:other") },
      },
    }),
  ).toBe(false);
});

test.each([
  "J3-onProperty",
  "J3-onClass",
  "J3-onDataRange",
  "J3-someValuesFrom",
  "J3-allValuesFrom",
])("%s retains the compatible declaration decision", async (id) => {
  const { actual, check } = await observe(id);
  const [merge, punning] = actual.diagnostics;
  expect(punning.code).toBe("RDF_PROPERTY_CATEGORY_PUNNING");
  expect(check(merge)).toBe(false);
  for (const delta of [
    { iri: "urn:other" },
    { resolvedCategory: "object" },
    { declaredCategories: ["data"] },
    { evidence: "range" },
  ]) {
    expect(check(merge, { ...punning, ...delta })).toBe(false);
  }
});

test("J8 reports the disjoint list's object use of a declared data property", async () => {
  const { actual, check } = await observe("J8");
  const [merge, reuse] = actual.diagnostics;
  expect(reuse.code).toBe("RDF_PROPERTY_CATEGORY_REUSE");
  expect(check(merge)).toBe(false);
  expect(check(merge, { ...reuse, requestedCategory: "data" })).toBe(false);
  expect(check(merge, { ...reuse, existingCategories: ["annotation"] })).toBe(
    false,
  );
});

test.each([
  ["E8", "p", "q"],
  ["J9", "q", "s"],
])(
  "%s identifies the shared disjointness member independently of axiom enumeration",
  async (id, first, second) => {
    const { entry, actual } = await observe(id);
    const [merge] = actual.diagnostics;
    const property = (kind, name) => [
      "OWL" + kind + "Property",
      ["IRI", "urn:roles:" + name],
    ];
    const declaration = ["OWLDeclarationAxiom", property("Object", "r"), []];
    const objects = [
      "OWLDisjointObjectPropertiesAxiom",
      [property("Object", "q"), property("Object", "r")],
      [],
    ];
    const data = [
      "OWLDisjointDataPropertiesAxiom",
      [property("Data", first), property("Data", second)],
      [],
    ];
    const warning = {
      code: "RDF_PROPERTY_CATEGORY_REUSE",
      severity: "warning",
      message:
        "A property was reused in another OWL property category for this axiom",
      existingCategories: ["object"],
      requestedCategory: "data",
      iri: "urn:roles:q",
    };
    const check = (axioms, ...warnings) =>
      diagnosticsAgree(entry, {
        ...actual,
        axioms,
        diagnostics: [merge, ...warnings],
      });
    const mixed = [declaration, objects, data];
    expect(check(mixed, warning)).toBe(true);
    expect(check([...mixed].reverse(), warning)).toBe(true);
    expect(check(mixed)).toBe(false);
    expect(check(mixed, warning, warning)).toBe(false);
    expect(check(mixed, { ...warning, iri: "urn:roles:r" })).toBe(false);
    expect(check(mixed, { ...warning, existingCategories: ["data"] })).toBe(
      false,
    );
    expect(check(mixed, { ...warning, requestedCategory: "object" })).toBe(
      false,
    );
    expect(check([declaration, objects], warning)).toBe(false);
  },
);
