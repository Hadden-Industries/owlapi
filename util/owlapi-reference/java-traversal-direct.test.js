import { expect, test } from "@jest/globals";
import { StreamDocumentSource, StringDocumentSource } from "../../index.js";
import {
  N3SyntaxAdapter,
  createTriGSyntaxAdapter,
} from "../../internal/parsing/rdf/n3SyntaxAdapter.js";
import { traversalCases } from "../../test/fixtures/javaRdfTraversal.js";
import {
  observeManager,
  traversalInventory,
} from "./java-traversal-observation.mjs";
import {
  compareShared,
  directKey,
  observeDirect,
} from "./java-traversal-direct.mjs";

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
  expect(JSON.parse(directKey(entry))[3]).toEqual([]);
  expect(direct.key).toBe(directKey(entry));
  expect(direct.observedKey).toBe(direct.key);
  expect(direct.profile.unverifiedChecks).toEqual([
    { code: "IMPORT_CLOSURE_INCOMPLETE" },
  ]);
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
    expect(direct.invocation.chunks[0]).toBe(7);
    expect(direct.observedKey).toBe(directKey(entry));
    expect(direct.key).toBe(direct.observedKey);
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

test("direct Turtle graph selection agrees with the returned document context", async () => {
  const entry = entryFor("group-0");
  const direct = await observeDirect(entry);
  const manager = await observeManager(entry);
  expect(direct).toMatchObject({
    merged: true,
    selectedGraph: { termType: "DefaultGraph", value: "" },
  });
  expect(compareShared({ ...direct, merged: false }, manager)).toBe(false);
  expect(
    compareShared(
      {
        ...direct,
        selectedGraph: { termType: "NamedNode", value: "urn:elsewhere" },
      },
      manager,
    ),
  ).toBe(false);
  expect(compareShared(direct, manager)).toBe(true);
  const changed = structuredClone(manager);
  changed.graphFacts.context.merged = false;
  expect(compareShared(direct, changed)).toBe(false);
});

test("the observed key includes the actual byte partition even when the input digest matches", async () => {
  const entry = entryFor("group-0", "default", "stream");
  const fixture = traversalCases.find((f) => f.id === "group-0");
  const one = traversalInventory([fixture], [1]).find(
    (e) => e.transport === "stream",
  );
  const open = StreamDocumentSource.prototype.openBytes;
  try {
    StreamDocumentSource.prototype.openBytes = async function* (signal) {
      for await (const chunk of open.call(this, signal))
        for (const byte of chunk) yield Uint8Array.of(byte);
    };
    await expect(observeDirect(entry)).rejects.toMatchObject({
      evidence: {
        observedKey: directKey(one),
        actual: { failure: null, tripleCount: 14 },
      },
    });
  } finally {
    StreamDocumentSource.prototype.openBytes = open;
  }
});

test("a replayed source retains the substituted key and complete unverified model", async () => {
  const entry = entryFor("group-0");
  const other = entryFor("group-2");
  const original = StringDocumentSource.prototype.getText;
  try {
    StringDocumentSource.prototype.getText = function () {
      const text = original.call(this);
      return text === entry.request.text ? other.request.text : text;
    };
    await expect(observeDirect(entry)).rejects.toMatchObject({
      evidence: {
        observedKey: other.key,
        actual: { failure: null, tripleCount: 14 },
      },
    });
  } finally {
    StringDocumentSource.prototype.getText = original;
  }
  await expect(
    observeDirect({ ...entry, transport: "stream" }),
  ).rejects.toMatchObject({
    evidence: { observedKey: entryFor("group-0", "default", "stream").key },
  });
});

test("a TriG grammar cannot certify direct Turtle reads with the same model", async () => {
  const prototype = N3SyntaxAdapter.prototype;
  const parse = prototype.parse;
  const trig = createTriGSyntaxAdapter();
  try {
    prototype.parse = function (...args) {
      return parse.apply(trig, args);
    };
    for (const transport of ["string", "stream"])
      for (const format of ["auto", "turtle"]) {
        const entry = entryFor("J10-none", "default", transport, format);
        await expect(observeDirect(entry)).rejects.toMatchObject({
          evidence: {
            observedKey: entry.key,
            actual: {
              failure: null,
              invocation: { grammar: "accepted named graph" },
            },
          },
        });
      }
  } finally {
    prototype.parse = parse;
  }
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
