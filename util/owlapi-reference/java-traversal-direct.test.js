import { expect, test } from "@jest/globals";
import { traversalCases } from "../../test/fixtures/javaRdfTraversal.js";
import {
  observeManager,
  traversalInventory,
} from "./java-traversal-observation.mjs";
import { compareShared, observeDirect } from "./java-traversal-direct.mjs";

function entryFor(id, mode = "default", transport = "string", format = "auto") {
  const fixture = traversalCases.find((item) => item.id === id);
  return traversalInventory([fixture]).find(
    (entry) =>
      entry.mode === mode &&
      entry.transport === transport &&
      entry.request.format === format,
  );
}

test("direct E3 reads the local header and import without registering a root or resolving the leaf", async () => {
  const entry = entryFor("E3");
  const direct = await observeDirect(entry);
  expect(direct.failure).toBeNull();
  expect(direct.ontologyIRI).toBe("urn:roles:root");
  expect(direct.imports).toEqual(["urn:roles:leaf"]);
  expect(direct.annotations.map((a) => a[2]).sort()).toEqual([
    ["IRI", "urn:roles:leaf"],
    ["IRI", "urn:roles:root"],
  ]);
  expect(direct.axioms.map((a) => a[0])).toEqual([
    "OWLDatatypeDefinitionAxiom",
  ]);
  for (const field of [
    "retained",
    "closure",
    "callbacks",
    "graphFacts",
    "retry",
  ])
    expect(direct).not.toHaveProperty(field);
});

test("a genuine manager collision has no completed counterpart", async () => {
  const entry = entryFor("collision");
  const direct = await observeDirect(entry);
  const managed = await observeManager(entry);
  expect(direct.failure).toBeNull();
  expect(managed.failure.code).toBe("ONTOLOGY_STATE_INVALID");
  expect(compareShared(direct, managed)).toBeNull();
  expect(
    compareShared(direct, { failure: { ...managed.failure, collision: null } }),
  ).toBe(false);
});

test.each([
  ["group-0", "quietNoAnn", "turtle", "N3SyntaxAdapter"],
  ["E8-generated-rdfxml", "compatible", "rdfxml", "RdfXmlSyntaxAdapter"],
])(
  "%s uses the requested adapter and seven-byte input",
  async (id, mode, format, adapter) => {
    const entry = entryFor(id, mode, "stream", format);
    const direct = await observeDirect(entry);
    expect(direct.invocation).toMatchObject({
      adapter,
      profile: "java-owlapi-5.5.1",
      parsingMode: "compatible",
      transport: "stream",
      format,
      documentIRI: entry.request.documentIRI,
      baseIRI: entry.request.documentIRI,
      loadAnnotationAxioms: entry.request.loadAnnotationAxioms,
      collectWarnings: mode !== "quietNoAnn",
    });
    expect(direct.invocation.chunks[0][0]).toBe(7);
    const managed = await observeManager(entry);
    expect(compareShared(direct, managed)).toBe(true);
    for (const delta of [
      { tripleCount: direct.tripleCount + 1 },
      { diagnostics: [] },
      { profile: { ...direct.profile, violations: [] } },
    ])
      expect(compareShared({ ...direct, ...delta }, managed)).toBe(false);
  },
);

test("a stale matrix key cannot certify different bytes or transport", async () => {
  const entry = entryFor("group-0");
  await expect(
    observeDirect({ ...entry, request: entryFor("group-2").request }),
  ).rejects.toThrow();
  await expect(
    observeDirect({ ...entry, transport: "stream" }),
  ).rejects.toThrow();
});

test("an anonymous assertion and pending warning need one consistent renaming", async () => {
  const [entry] = traversalInventory([
    {
      id: "shared",
      format: "turtle",
      text: "@prefix owl: <http://www.w3.org/2002/07/owl#> . <urn:p> a owl:ObjectProperty . _:b <urn:p> <urn:y> . _:b owl:members <urn:z> .",
    },
  ]);
  const direct = await observeDirect(entry);
  const managed = await observeManager(entry);
  expect(compareShared(direct, managed)).toBe(true);
  const changed = structuredClone(direct);
  changed.unparsed[0].subject.value = "unrelated";
  expect(compareShared(changed, managed)).toBe(false);
});

test("a direct reconstruction refusal preserves the cause and offending IRI", async () => {
  const [entry] = traversalInventory([
    {
      id: "datatype",
      format: "turtle",
      text: "<urn:C> a <http://www.w3.org/2002/07/owl#Class>; <http://www.w3.org/2000/01/rdf-schema#subClassOf> <http://www.w3.org/2001/XMLSchema#string> .",
    },
  ]);
  const direct = await observeDirect(entry);
  expect(direct.failure).toMatchObject({
    name: "OWLSyntaxError",
    syntaxError: true,
    code: "OWL_SYNTAX_ERROR",
    phase: "reconstruction",
    iri: "http://www.w3.org/2001/XMLSchema#string",
    message: "A datatype cannot be used as a class expression",
  });
  const managed = await observeManager(entry);
  expect(compareShared(direct, managed)).toBe(true);
  for (const delta of [
    { iri: "urn:other" },
    { phase: "discovery" },
    { cause: "other" },
  ]) {
    expect(
      compareShared(direct, { failure: { ...managed.failure, ...delta } }),
    ).toBe(false);
  }
});
