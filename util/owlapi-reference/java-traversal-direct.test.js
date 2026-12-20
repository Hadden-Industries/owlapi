import { expect, test } from "@jest/globals";
import {
  IRI,
  StreamDocumentSource,
  StringDocumentSource,
} from "../../index.js";
import { RdfToOwlTranslator } from "../../internal/mapping/rdfToOwlTranslator.js";
import { RdfXmlSyntaxAdapter } from "../../internal/parsing/rdfxml/rdfXmlSyntaxAdapter.js";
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

test.each(["stream", "string"])(
  "the comparison provider cannot supply direct native XML coverage over %s",
  async (transport) => {
    const entry = entryFor(
      "E8-generated-rdfxml",
      "default",
      transport,
      "rdfxml",
    );
    const native = await observeDirect(entry);
    expect(native.invocation).toMatchObject({
      xmlProvider: "RdfXmlParser",
      xmlReceivers: 1,
    });
    const comparison = new RdfXmlSyntaxAdapter({
      loadImplementation: () => import("rdfxml-streaming-parser"),
    });
    const proto = RdfXmlSyntaxAdapter.prototype;
    const parse = proto.parse;
    try {
      proto.parse = function (...args) {
        return parse.apply(comparison, args);
      };
      await expect(observeDirect(entry)).rejects.toMatchObject({
        evidence: {
          observedKey: directKey(entry),
          actual: { invocation: { xmlProvider: null, xmlReceivers: 0 } },
        },
      });
    } finally {
      proto.parse = parse;
    }
  },
);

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
  expect(direct.ontologyIRI).toBeNull();
  expect(direct.versionIRI).toBeNull();
  expect(direct.imports).toEqual(["urn:roles:leaf"]);
  expect(direct.annotations.map((a) => a[2]).sort()).toEqual([
    ["IRI", "urn:roles:leaf"],
    ["IRI", "urn:roles:root"],
  ]);
  expect(direct.axioms).toEqual([
    [
      "OWLDatatypeDefinitionAxiom",
      ["OWLDatatype", ["IRI", "urn:roles:D"]],
      ["OWLDatatype", ["IRI", "http://www.w3.org/2001/XMLSchema#string"]],
      [],
    ],
  ]);
  const managed = await observeManager(entry);
  expect(managed.failure).toBeNull();
  expect(managed.closure).toEqual([
    { ontologyIRI: null, versionIRI: null, documentIRI: "urn:roles:document" },
    {
      ontologyIRI: "urn:roles:leaf",
      versionIRI: null,
      documentIRI: "urn:roles:leaf",
    },
  ]);
  expect(compareShared(direct, managed)).toBe(true);
  for (const field of [
    "retained",
    "closure",
    "callbacks",
    "graphFacts",
    "retry",
  ])
    expect(direct).not.toHaveProperty(field);
});

test("the named collision shares the attempted ontology and version even without a completed model", async () => {
  const entry = entryFor("collision");
  const direct = await observeDirect(entry);
  const managed = await observeManager(entry);
  expect(direct.failure).toBeNull();
  expect(managed.failure.code).toBe("ONTOLOGY_STATE_INVALID");
  expect(managed.failure.collision.attemptedID).toEqual([
    "OWLOntologyID",
    ["IRI", "urn:roles:root"],
    null,
  ]);
  expect(compareShared(direct, managed)).toBeNull();
  for (const change of [
    { ontologyIRI: null },
    { ontologyIRI: "urn:other" },
    { versionIRI: "urn:v2" },
  ]) {
    expect(compareShared({ ...direct, ...change }, managed)).toBe(false);
  }
  const collision = {
    ...managed.failure.collision,
    attemptedID: [
      "OWLOntologyID",
      ["IRI", "urn:roles:root"],
      ["IRI", "urn:v1"],
    ],
  };
  expect(
    compareShared(direct, { failure: { ...managed.failure, collision } }),
  ).toBe(false);
  expect(
    compareShared(
      { ...direct, profile: { ...direct.profile, owned: false } },
      managed,
    ),
  ).toBe(false);
  expect(
    compareShared(direct, { failure: { ...managed.failure, collision: null } }),
  ).toBe(false);
});

test("a successful E3 manager supplies the leaf missing from the direct assessment", async () => {
  // Keep the leaf available and leave the root free so both real loads
  // complete and report their own closure members and revisions.
  const fixture = traversalCases.find((f) => f.id === "E3");
  const [entry] = traversalInventory([
    { ...fixture, preload: ["urn:roles:leaf"] },
  ]);
  const direct = await observeDirect(entry);
  const managed = await observeManager(entry);
  const { closure } = managed;
  expect(direct.profile.members).toHaveLength(1);
  expect(managed.profile.members).toHaveLength(2);
  const original = structuredClone([direct.profile, managed.profile]);
  expect(compareShared(direct, managed)).toBe(true);
  expect([direct.profile, managed.profile]).toEqual(original);
  expect(
    compareShared(direct, { ...managed, closure: closure.slice(0, 1) }),
  ).toBe(false);
  expect(
    compareShared(direct, {
      ...managed,
      graphFacts: {
        ...managed.graphFacts,
        importsClosure: closure.slice(0, 1),
      },
    }),
  ).toBe(false);
  expect(compareShared(direct, { ...managed, imports: [] })).toBe(false);
  expect(
    compareShared({ ...direct, key: directKey(entryFor("group-0")) }, managed),
  ).toBe(false);
  const other = { code: "ONTOLOGY_CHANGED_DURING_CHECK" };
  const extra = {
    ...direct,
    profile: {
      ...direct.profile,
      unverifiedChecks: [...direct.profile.unverifiedChecks, other],
    },
  };
  expect(compareShared(extra, managed)).toBe(false);
  expect(
    compareShared(extra, {
      ...managed,
      profile: { ...managed.profile, unverifiedChecks: [other] },
    }),
  ).toBe(false);
  expect(
    compareShared(direct, {
      ...managed,
      profile: { ...managed.profile, violations: [] },
    }),
  ).toBe(false);
});

test("the two profile reports must each be complete and current within their own load", async () => {
  const entry = entryFor("group-0");
  const direct = await observeDirect(entry);
  const managed = await observeManager(entry);
  const original = structuredClone([direct.profile, managed.profile]);
  const incomplete = (row) => ({
    ...row,
    profile: {
      ...row.profile,
      status: "unverified",
      unverifiedChecks: [{ code: "ONTOLOGY_CHANGED_DURING_CHECK" }],
    },
  });
  expect(compareShared(incomplete(direct), incomplete(managed))).toBe(false);
  expect(compareShared(direct, managed)).toBe(true);
  expect([direct.profile, managed.profile]).toEqual(original);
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

test("a wrong returned document IRI changes the result while preserving invocation coverage", async () => {
  const entry = entryFor("group-0");
  const manager = await observeManager(entry);
  const prototype = RdfToOwlTranslator.prototype;
  const translate = prototype.translate;
  try {
    prototype.translate = async function (...args) {
      const { ontology, context } = await translate.apply(this, args);
      return {
        ontology,
        context: { ...context, documentIRI: IRI.create("urn:other") },
      };
    };
    const direct = await observeDirect(entry);
    expect(direct.documentIRI).toBe("urn:other");
    expect(direct.invocation.documentIRI).toBe(entry.request.documentIRI);
    expect(direct.key).toBe(directKey(entry));
    expect(direct.observedKey).toBe(direct.key);
    expect(compareShared(direct, manager)).toBe(false);
  } finally {
    prototype.translate = translate;
  }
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

test.each([
  ["all", () => true],
  ["stream-only", (source) => source instanceof StreamDocumentSource],
  [
    "Java-profile-only",
    (_source, config) => config?.getBehaviorProfileId() === "java-owlapi-5.5.1",
  ],
])(
  "a TriG grammar cannot certify direct Turtle reads with the same model (%s)",
  async (kind, redirect) => {
    const prototype = N3SyntaxAdapter.prototype;
    const parse = prototype.parse;
    const trig = createTriGSyntaxAdapter();
    try {
      prototype.parse = function (...args) {
        return parse.apply(redirect(...args) ? trig : this, args);
      };
      for (const transport of ["string", "stream"])
        for (const format of ["auto", "turtle"]) {
          const entry = entryFor("J10-none", "default", transport, format);
          if (kind === "stream-only" && transport === "string") {
            expect((await observeDirect(entry)).key).toBe(directKey(entry));
            continue;
          }
          await expect(observeDirect(entry)).rejects.toMatchObject({
            evidence: {
              observedKey: entry.key,
              actual: {
                failure: null,
                invocation: { grammar: "TriG", grammarFormats: ["TriG"] },
              },
            },
          });
        }
    } finally {
      prototype.parse = parse;
    }
  },
);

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

test("the subclass visit establishes both class roles, including a datatype IRI", async () => {
  const [entry] = traversalInventory([
    {
      id: "datatype",
      format: "turtle",
      text: "<urn:C> a <http://www.w3.org/2002/07/owl#Class>; <http://www.w3.org/2000/01/rdf-schema#subClassOf> <http://www.w3.org/2001/XMLSchema#string> .",
    },
  ]);
  const direct = await observeDirect(entry);
  expect(direct.failure).toBeNull();
  const owner = ["OWLClass", ["IRI", "urn:C"]];
  expect(direct.axioms).toEqual([
    ["OWLDeclarationAxiom", owner, []],
    [
      "OWLSubClassOfAxiom",
      owner,
      ["OWLClass", ["IRI", "http://www.w3.org/2001/XMLSchema#string"]],
      [],
    ],
  ]);
  expect(direct.unparsed).toEqual([]);
  expect(compareShared(direct, await observeManager(entry))).toBe(true);
});

test("a direct reconstruction refusal preserves the cause and offending statement", async () => {
  const entry = entryFor("E6-label");
  const direct = await observeDirect(entry);
  const failure = {
    name: "OWLSyntaxError",
    syntaxError: true,
    code: "OWL_SYNTAX_ERROR",
    phase: "reconstruction",
    iri: null,
    message: "Reified RDF statement has no last axiom",
    cause: "no axiom added yet by the consumer",
  };
  const subject = "urn:roles:a",
    predicate = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type",
    object = "http://www.w3.org/2002/07/owl#Axiom";
  expect(direct.failure).toMatchObject({
    ...failure,
    subject,
    predicate,
    object,
    graph: "",
    quad: {
      subject: { termType: "NamedNode", value: subject },
      predicate: { termType: "NamedNode", value: predicate },
      object: { termType: "NamedNode", value: object },
      graph: { termType: "DefaultGraph", value: "" },
    },
  });
  const managed = await observeManager(entry);
  expect(managed.failure).toMatchObject(failure);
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
