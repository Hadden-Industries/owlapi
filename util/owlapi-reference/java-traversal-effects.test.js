import { expect, test } from "@jest/globals";
import {
  AddImport,
  IRI,
  OWL2DLProfile,
  OWLDocumentFormats,
  OWLManager,
  OWLOntologyStateError,
  StringDocumentSource,
} from "../../index.js";
import {
  prefixes,
  traversalCases,
} from "../../test/fixtures/javaRdfTraversal.js";
import {
  collisionIdentity,
  loaderFacts,
  managerEffects,
  returnedMetadataMatches,
  retryMatches,
  traceManagerIndex,
} from "./java-traversal-effects.mjs";

const request = {
  ...traversalCases.find((row) => row.id === "collision"),
  documentIRI: "urn:roles:document",
};
const rootIRI = "urn:roles:root";
const expected = {
  stateError: true,
  code: "ONTOLOGY_STATE_INVALID",
  operation: "loadOntologyDocument",
  attemptedID: ["OWLOntologyID", ["IRI", rootIRI], null],
  conflictingIRI: rootIRI,
  rejectedAnonymous: true,
  rejectedContents: { axioms: [], annotations: [], imports: [] },
};

async function collision(trace = false, beforeSnapshot, identity = expected) {
  const manager = OWLManager.createOWLOntologyManager({
    behaviorProfileId: "java-owlapi-5.5.1",
  });
  const index = trace ? traceManagerIndex(manager) : undefined;
  const factory = manager.getOWLDataFactory();
  const root = manager.createOntology(
    factory.getOWLOntologyID(IRI.create(rootIRI)),
  );
  beforeSnapshot?.({ manager, factory, root, index });
  const effects = managerEffects(manager, [root], request, index);
  try {
    await manager.loadOntologyGraphFromOntologyDocument(
      new StringDocumentSource(request.text, {
        documentIRI: request.documentIRI,
        format: "turtle",
      }),
    );
  } catch (error) {
    expect(collisionIdentity(error, [root])).toStrictEqual(identity);
    return { manager, index, factory, root, effects, error };
  }
  throw new Error("Missing identity collision");
}

test("a declaration and import applied before withdrawal remain visible on the rejected ontology", async () => {
  const identity = {
    ...expected,
    rejectedContents: {
      ...expected.rejectedContents,
      imports: ["urn:roles:leaf"],
      axioms: [
        ["OWLDeclarationAxiom", ["OWLClass", ["IRI", "urn:roles:C"]], []],
      ],
    },
  };
  const { error, root, effects } = await collision(
    true,
    ({ manager, index, factory }) => {
      const withdraw = index.unregisterOntology.bind(index);
      index.unregisterOntology = (o) => {
        manager.addAxiom(
          o,
          factory.getOWLDeclarationAxiom(
            factory.getOWLClass(IRI.create("urn:roles:C")),
          ),
        );
        manager.applyChange(
          new AddImport(
            o,
            factory.getOWLImportsDeclaration(IRI.create("urn:roles:leaf")),
          ),
        );
        withdraw(o);
      };
    },
    identity,
  );
  const observed = collisionIdentity(error, [root]);
  expect(observed).not.toEqual(expected);
  await effects.refusal(error);
  expect(observed).toEqual(identity);
});

test("a fresh trace agrees with the public refusal and exact anonymous retry", async () => {
  const results = [];
  for (const trace of [false, true]) {
    const { effects, error } = await collision(trace);
    const result = await effects.refusal(error);
    expect(retryMatches(result)).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.retained).toEqual([
      { ontologyIRI: rootIRI, versionIRI: null, documentIRI: rootIRI },
    ]);
    expect(result.retry).toMatchObject({
      issues: [],
      failure: null,
      root: {
        ontologyIRI: null,
        versionIRI: null,
        documentIRI: request.documentIRI,
      },
      model: {
        axioms: [
          ["OWLDeclarationAxiom", ["OWLClass", ["IRI", "urn:retry:C"]], []],
        ],
        annotations: [],
        imports: [],
      },
    });
    expect(result.retry.retained).toEqual([
      ...result.retained,
      result.retry.root,
    ]);
    results.push(result);
  }
  expect(results[0]).toStrictEqual(results[1]);
});

test("the comparator requires every recorded retry fact after serialization", async () => {
  const { effects, error } = await collision();
  const encoded = JSON.stringify(await effects.refusal(error));
  expect(retryMatches(JSON.parse(encoded))).toBe(true);
  for (const change of [
    (r) => delete r.retry,
    (r) => delete r.retry.issues,
    (r) => delete r.retry.failure,
    (r) => delete r.retry.graphFacts,
    (r) => delete r.retry.profile,
    (r) => (r.retry.profile.owned = false),
    (r) => (r.retry.profile.status = "unverified"),
    (r) =>
      r.retry.profile.unverifiedChecks.push({
        code: "ONTOLOGY_CHANGED_DURING_CHECK",
      }),
    (r) => r.retry.profile.closure[0].revision++,
    (r) => (r.retry.profile.closure[0].ontologyIRI = "urn:other"),
    (r) => delete r.retry.graphFacts.loader,
    (r) => (r.retry.graphFacts.context.merged = false),
    (r) => (r.retry.graphFacts.context.prefixes = { x: "urn:extra" }),
    (r) => (r.retry.graphFacts.context.selectedGraph.termType = "NamedNode"),
    (r) => (r.retry.graphFacts.context.documentIRI = "urn:other"),
    (r) => (r.retry.graphFacts.loader.tripleCount = 2),
    (r) => delete r.retry.diagnostics,
    (r) => r.retry.diagnostics.pop(),
    (r) => (r.retry.diagnostics[0].sourceGraphCount = 2),
    (r) => r.retry.graphFacts.importsClosure.pop(),
    (r) => r.retry.graphFacts.documents.push(r.retry.root),
    (r) => r.retry.retained.shift(),
    (r) => r.retry.retained.push(r.retry.root),
    (r) => (r.retry.root.documentIRI = "urn:another"),
    (r) => (r.retry.root.ontologyIRI = "urn:named"),
    (r) => (r.retry.model.axioms[0][1][1][1] = "urn:other"),
    (r) => r.retry.model.annotations.push(["label"]),
    (r) => (r.retry.format = "trig"),
    (r) => delete r.retry.metadata,
    (r) => (r.retry.metadata.tripleCount = 2),
    (r) => (r.retry.metadata.headerState = "PARSED_ZERO_HEADERS"),
    (r) => r.retry.metadata.unparsed.push({}),
    (r) => r.retry.metadata.guessedDeclarations.push({}),
  ]) {
    const row = JSON.parse(encoded);
    change(row);
    expect(retryMatches(row)).toBe(false);
  }
});

test("the retry must assess its own ontology even when another valid model has the same revision", async () => {
  const { effects, error } = await collision();
  const options = { behaviorProfileId: "java-owlapi-5.5.1" };
  const other = await OWLManager.createOWLOntologyManager(
    options,
  ).loadOntologyFromOntologyDocument(
    new StringDocumentSource(
      "<urn:retry:C> a <http://www.w3.org/2002/07/owl#Class> .",
      { documentIRI: request.documentIRI, format: "turtle" },
    ),
  );
  const report = await new OWL2DLProfile(options).checkOntology(other);
  const check = OWL2DLProfile.prototype.checkOntology;
  try {
    OWL2DLProfile.prototype.checkOntology = async () => report;
    const result = await effects.refusal(error);
    expect(result.retry.profile).toMatchObject({
      inProfile: true,
      status: "valid",
      owned: false,
    });
    expect(result.retry.profile.closure[0].revision).toEqual(
      result.retry.profile.members[0].revision,
    );
    expect(retryMatches(result)).toBe(false);
  } finally {
    OWL2DLProfile.prototype.checkOntology = check;
  }
});

test.each([
  ["the merge diagnostic", { diagnostics: [] }],
  ["the loader metadata", { format: OWLDocumentFormats.TURTLE }],
  ["the merge flag", { merged: false }],
  [
    "the default graph",
    { selectedGraph: { termType: "NamedNode", value: "urn:wrong" } },
  ],
  ["the empty prefix map", { prefixes: { x: "urn:wrong" } }],
])("the successful retry cannot lose %s", async (_, patch) => {
  const { manager, effects, error } = await collision();
  const load = manager.loadOntologyGraphFromOntologyDocument.bind(manager);
  manager.loadOntologyGraphFromOntologyDocument = async (...args) => {
    const graph = await load(...args);
    const [doc] = graph.documents;
    return {
      ...graph,
      documents: [{ ...doc, context: { ...doc.context, ...patch } }],
    };
  };
  const result = await effects.refusal(error);
  expect(result.retry.failure).toBeNull();
  expect(retryMatches(result)).toBe(false);
});

test("a doubled TriG retry fails despite the same declaration", async () => {
  const { manager, effects, error } = await collision();
  const load = manager.loadOntologyGraphFromOntologyDocument.bind(manager);
  manager.loadOntologyGraphFromOntologyDocument = () =>
    load(
      new StringDocumentSource(
        "<urn:retry:C> a <http://www.w3.org/2002/07/owl#Class> .\n".repeat(2),
        { documentIRI: request.documentIRI, format: "trig" },
      ),
    );
  const result = await effects.refusal(error);
  expect(result.retry.model.axioms).toHaveLength(1);
  expect(result.retry.format).toBe("trig");
  expect(result.retry.metadata.tripleCount).toBe(2);
  expect(retryMatches(result)).toBe(false);
});

test("a same-ID substitute, missing rejected object or lookalike category cannot verify the collision", async () => {
  const { root, error } = await collision();
  const other = await collision();
  expect(collisionIdentity(error, [other.root]).conflictingIRI).toBeNull();
  expect(collisionIdentity({ ...error }, [root]).stateError).toBe(false);
  expect(
    collisionIdentity(
      new OWLOntologyStateError(error.message, { ...error, ontology: root }),
      [root],
    ).rejectedAnonymous,
  ).toBe(false);
});

test("a mutated original registration fails even when the object and ID survive", async () => {
  const { manager, factory, root, effects, error } = await collision();
  manager.addAxiom(
    root,
    factory.getOWLDeclarationAxiom(
      factory.getOWLClass(IRI.create("urn:extra")),
    ),
  );
  expect(manager.getOntology(root.getOntologyID())).toBe(root);
  const result = await effects.refusal(error);
  expect(result.issues).toContain("changed preload " + rootIRI);
  expect(result.retry.issues).toContain("changed preload " + rootIRI);
});

test.each([false, true])(
  "the initial preload must already be empty, repaired later %s",
  async (repair) => {
    let declaration;
    const { manager, root, effects, error } = await collision(
      false,
      ({ manager, factory, root }) => {
        declaration = factory.getOWLDeclarationAxiom(
          factory.getOWLClass(IRI.create("urn:extra")),
        );
        manager.addAxiom(root, declaration);
      },
    );
    if (repair) manager.removeAxiom(root, declaration);
    const result = await effects.refusal(error);
    expect(effects.initialIssues).toEqual([
      "initial changed preload " + rootIRI,
    ]);
    expect(result.issues).toContain("initial changed preload " + rootIRI);
  },
);

test.each(["initial", "refusal", "retry"])(
  "a programmatic preload exposing a format only at %s invalidates the run",
  async (stage) => {
    let phase = "initial";
    const { manager, effects, error } = await collision(
      false,
      ({ manager, root }) => {
        const lookup = manager.getOntologyFormat.bind(manager);
        manager.getOntologyFormat = (o) =>
          o === root && phase === stage ? OWLDocumentFormats.TURTLE : lookup(o);
      },
    );
    phase = "refusal";
    const load = manager.loadOntologyGraphFromOntologyDocument.bind(manager);
    manager.loadOntologyGraphFromOntologyDocument = (...args) => {
      phase = "retry";
      return load(...args);
    };
    const result = await effects.refusal(error);
    const issue = "preload format " + rootIRI;
    expect(Object.isFrozen(effects.initialIssues)).toBe(true);
    expect(effects.initialIssues).toEqual(
      stage === "initial" ? ["initial " + issue] : [],
    );
    expect(result.issues.includes(issue)).toBe(stage === "refusal");
    expect(result.retry.issues.includes(issue)).toBe(stage === "retry");
    expect(retryMatches(result)).toBe(false);
  },
);

test("trace checks preload document registration before the first load", async () => {
  const { index, root, effects, error } = await collision(
    true,
    ({ index, root }) => {
      index.unregisterOntology(root);
      index.registerOntology(root);
    },
  );
  index.unregisterOntology(root);
  index.registerOntology(root, { documentIRI: IRI.create(rootIRI) });
  expect((await effects.refusal(error)).issues).toContain(
    "initial preload registration " + rootIRI,
  );
});

async function groupedLoad() {
  const manager = OWLManager.createOWLOntologyManager({
    behaviorProfileId: "java-owlapi-5.5.1",
  });
  const index = traceManagerIndex(manager);
  const fixture = traversalCases.find((f) => f.id === "group-0");
  const effects = managerEffects(
    manager,
    [],
    { ...fixture, preload: [], documentIRI: request.documentIRI },
    index,
  );
  const graph = await manager.loadOntologyGraphFromOntologyDocument(
    new StringDocumentSource(fixture.text, {
      format: "turtle",
      documentIRI: request.documentIRI,
    }),
  );
  return {
    manager,
    effects,
    graph,
    root: graph.ontology,
    fixture: { ...fixture, documentIRI: request.documentIRI },
  };
}

test("the returned document inventory and closure must identify the same single managed root", async () => {
  const { effects, graph, root } = await groupedLoad();
  const check = (patch) =>
    effects.observe({ root, graph: { ...graph, ...patch } });
  const clean = check({});
  expect(clean.issues).toEqual([]);
  const [doc] = graph.documents;
  const withoutMetadata = check({
    documents: [
      {
        ...doc,
        context: { ...doc.context, format: OWLDocumentFormats.TURTLE },
      },
    ],
  });
  expect(withoutMetadata.issues).toContain("graph loader metadata");
  for (const delta of [
    { merged: false },
    { selectedGraph: { termType: "NamedNode", value: "urn:other" } },
    { prefixes: {} },
  ]) {
    const result = check({
      documents: [{ ...doc, context: { ...doc.context, ...delta } }],
    });
    expect(result.issues).toContain("graph context");
  }
  expect(clean.graphFacts).toMatchObject({
    documents: clean.retained,
    importsClosure: clean.retained,
  });
  const other = OWLManager.createOWLOntologyManager().createOntology();
  for (const patch of [
    { ontology: other },
    { documents: [] },
    { documents: [...graph.documents, ...graph.documents] },
    { documents: [{ ...graph.documents[0], ontology: other }] },
    { importsClosure: [] },
    { importsClosure: [root, root] },
    { importsClosure: [other] },
  ])
    expect(check(patch).issues.length).toBeGreaterThan(0);
});

test("missing manager metadata preserves the successful model and returned metadata", async () => {
  const { manager, effects, graph, root, fixture } = await groupedLoad();
  manager.getOntologyFormat = () => OWLDocumentFormats.TURTLE;
  const row = {
    ...effects.observe({ root, graph }),
    ...loaderFacts(manager.getOntologyFormat(root)),
    documentIRI: fixture.documentIRI,
    axioms: [...root.getAxioms()],
  };
  expect(row.axioms).toHaveLength(6);
  expect(row.tripleCount).toBeNull();
  expect(row.graphFacts.loader.tripleCount).toBe(14);
  expect(row.graphFacts.loader.unparsed).toHaveLength(1);
  expect(row.issues).toContain("graph loader metadata");
  expect(returnedMetadataMatches(row, fixture)).toBe(false);
});

test("a missing or misidentified root document preserves the manager and graph evidence", async () => {
  const { manager, effects, graph, root } = await groupedLoad();
  const [doc] = graph.documents;
  const other = OWLManager.createOWLOntologyManager().createOntology();
  const wrong = {
    ...doc,
    context: { ...doc.context, documentIRI: IRI.create("urn:wrong") },
  };
  const foreign = { ...doc, ontology: other };
  for (const [documents, actualIRI] of [
    [undefined, null],
    [[], null],
    [[foreign], null],
    [[foreign, doc], request.documentIRI],
    [[wrong], "urn:wrong"],
  ]) {
    const result = effects.observe({ root, graph: { ...graph, documents } });
    expect(result.issues).toContain("graph documents");
    expect(result.graphFacts.context.documentIRI).toBe(actualIRI);
    expect(result.graphFacts.documents).toHaveLength(documents?.length ?? 0);
    expect(result.graphFacts.loader.tripleCount).toBe(actualIRI ? 14 : null);
    expect(result.graphFacts.importsClosure).toEqual(result.retained);
    expect(manager.getOntology(root.getOntologyID())).toBe(root);
    expect(root.getAxiomCount()).toBe(6);
  }
});

test("the receipt binds the entire returned loader metadata to the manager lookup", async () => {
  const { manager, effects, graph, root, fixture } = await groupedLoad();
  const format = manager.getOntologyFormat(root);
  const metadata = format.getOntologyLoaderMetaData();
  const encoded = JSON.stringify({
    ...effects.observe({ root, graph }),
    documentIRI: request.documentIRI,
    format: format.key,
    headerState: metadata.getHeaderState(),
    tripleCount: metadata.getTripleCount(),
    unparsed: metadata.getUnparsedTriples(),
    guessedDeclarations: metadata.getGuessedDeclarations(),
  });
  const clean = JSON.parse(encoded);
  expect(clean.tripleCount).toBe(14);
  expect(clean.unparsed).toHaveLength(1);
  expect(returnedMetadataMatches(clean, fixture)).toBe(true);
  for (const delta of [
    { merged: false },
    { selectedGraph: { termType: "NamedNode", value: "urn:other" } },
    { prefixes: {} },
    { documentIRI: "urn:other" },
  ]) {
    const row = JSON.parse(encoded);
    Object.assign(row.graphFacts.context, delta);
    expect(returnedMetadataMatches(row, fixture)).toBe(false);
  }
  for (const change of [
    (loader) => (loader.format = "trig"),
    (loader) => loader.tripleCount--,
    (loader) => (loader.headerState = "PARSED_ZERO_HEADERS"),
    (loader) => (loader.unparsed[0].subject.value = "urn:roles:other"),
    (loader) =>
      loader.guessedDeclarations.push({
        iri: "urn:roles:q",
        entityType: "OWLClass",
      }),
  ]) {
    const row = JSON.parse(encoded);
    change(row.graphFacts.loader);
    expect(returnedMetadataMatches(row, fixture)).toBe(false);
  }
});

test("only the imported preload belongs to closure, neither preload is a loaded document", async () => {
  const manager = OWLManager.createOWLOntologyManager({
    behaviorProfileId: "java-owlapi-5.5.1",
  });
  const fixture = traversalCases.find((f) => f.id === "E3");
  const preloaded = fixture.preload.map((iri) =>
    manager.createOntology(
      manager.getOWLDataFactory().getOWLOntologyID(IRI.create(iri)),
    ),
  );
  const effects = managerEffects(manager, preloaded, {
    ...fixture,
    documentIRI: request.documentIRI,
  });
  const graph = await manager.loadOntologyGraphFromOntologyDocument(
    new StringDocumentSource(
      prefixes + "<urn:other> a owl:Ontology; owl:imports :leaf .",
      { documentIRI: request.documentIRI, format: "turtle" },
    ),
  );
  const root = graph.ontology;
  const clean = effects.observe({ root, graph });
  expect(clean.issues).toEqual([]);
  expect(clean.graphFacts.documents).toHaveLength(1);
  expect(clean.graphFacts.importsClosure).toHaveLength(2);
  const forged = effects.observe({
    root,
    graph: { ...graph, importsClosure: [root, preloaded[1]] },
  });
  expect(forged.issues).toContain("graph imports closure");
});

test.each([false, true])(
  "an ID-only leak survives the document retry, trace enabled %s",
  async (trace) => {
    const { index, effects, error, manager, root } = await collision(true);
    // The index injects the defect. Public detection must also work without
    // passing the instrumented index to the observer.
    const observer = trace ? effects : managerEffects(manager, [root], request);
    index.registerOntology(error.ontology);
    const result = await observer.refusal(error);
    expect(result.retained).toContainEqual({
      ontologyIRI: null,
      versionIRI: null,
      documentIRI: null,
    });
    expect(result.issues).toContain("retained rejected ontology by ID");
    expect(result.retry.failure).toBeNull();
    expect(result.retry.issues).toContain("retained rejected ontology by ID");
  },
);

test("a trace detects a surviving extra registration without an exposed ontology", async () => {
  const { manager, effects } = await collision(true);
  manager.createOntology();
  const result = await effects.refusal(new Error("no exposed ontology"));
  expect(result.issues).toContain("unexpected manager registrations");
  expect(result.retry.issues).toContain("unexpected manager registrations");
});

test("a failed retry keeps the original collision and pre-retry effects", async () => {
  const { index, root, effects, error } = await collision(true);
  index.registerOntology(error.ontology, {
    documentIRI: IRI.create(request.documentIRI),
  });
  const result = await effects.refusal(error);
  expect(collisionIdentity(error, [root])).toStrictEqual(expected);
  expect(result.issues).toContain("root document registration");
  expect(result.retry.failure).toMatchObject({
    name: "OWLOntologyStateError",
    code: "ONTOLOGY_STATE_INVALID",
  });
  expect(result.retry.retained).toEqual(result.retained);
});

test.each([
  ["a different declaration", "urn:retry:D", request.documentIRI],
  ["the wrong document", "urn:retry:C", "urn:wrong:document"],
])("a one-axiom retry with %s fails", async (_, iri, documentIRI) => {
  const { manager, effects, error } = await collision();
  const load = manager.loadOntologyGraphFromOntologyDocument.bind(manager);
  manager.loadOntologyGraphFromOntologyDocument = () =>
    load(
      new StringDocumentSource(
        `<${iri}> a <http://www.w3.org/2002/07/owl#Class> .`,
        { documentIRI, format: "turtle" },
      ),
    );
  const result = await effects.refusal(error);
  expect(result.retry.model.axioms).toHaveLength(1);
  expect(result.retry.issues).toContain("unexpected retry identity or model");
});
