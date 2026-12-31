/** Synthetic public tuples let us vary only one model fact per observation. */
import assert from "node:assert/strict";
import { OWLManager, StringDocumentSource } from "../../index.js";
import { modelOutcome } from "./model-outcome.mjs";

function outcome({
  scope = "request1",
  label = "a",
  split = false,
  reverse = false,
  merge = false,
  drop = false,
  version = "urn:v1",
  declaration = "urn:import",
} = {}) {
  const blank = (id, documentScope = scope) => [
    "OWLAnonymousIndividual",
    documentScope,
    id,
  ];
  const entry = (tuple) => ({ toStructuralTuple: () => tuple });
  const property = ["OWLAnnotationProperty", ["IRI", "urn:p"]];
  const annotation = (id, documentScope) =>
    entry(["OWLAnnotation", property, blank(id, documentScope), []]);
  const assertion = (name, id) =>
    entry([
      "OWLClassAssertionAxiom",
      ["OWLClass", ["IRI", name]],
      blank(id),
      [],
    ]);
  const axioms = [assertion("urn:C", label), assertion("urn:D", "b")];
  const annotations = [annotation(split ? "b" : label), annotation("c")];
  const root = {
    getOntologyID: () => ({ ontologyIRI: { value: "urn:root" } }),
    getImportsDeclarations: () => new Set([{ iri: { value: declaration } }]),
    getAxioms: () => new Set(reverse ? axioms.reverse() : axioms),
    getAxiomCount: () => axioms.length,
    getAnnotations: () =>
      new Set(reverse ? annotations.reverse() : annotations),
  };
  const imported = {
    getOntologyID: () => ({
      ontologyIRI: { value: "urn:import" },
      versionIRI: { value: version },
    }),
    getImportsDeclarations: () => new Set(),
    getAxioms: () => new Set(),
    getAxiomCount: () => 0,
    getAnnotations: () =>
      new Set(
        drop ? [] : [annotation(label, merge ? scope : scope + "-import")],
      ),
  };
  return modelOutcome(
    root,
    new Set(reverse ? [imported, root] : [root, imported]),
    { getOntologyFormat: () => undefined },
  );
}

test("the same source label in two documents must not collapse to one individual", () => {
  const expected = outcome({ label: "same-source-individual" });
  assert.equal(
    outcome({ scope: "fresh", label: "different", reverse: true }),
    expected,
  );
  assert.notEqual(
    outcome({ label: "same-source-individual", merge: true }),
    expected,
  );
});

test("RDF leftovers belong to each document, with document-local blank labels", async () => {
  const source = (iri, body) =>
    new StringDocumentSource(
      `@prefix owl: <http://www.w3.org/2002/07/owl#> .
     <${iri}> a owl:Ontology . ${body}`,
      { format: "turtle", documentIRI: iri },
    );
  const rootData = '_:same <urn:p> "root"@en . _:same <urn:q> "other" .';
  const childData = '_:same <urn:p> "child"@en .';
  async function load(rootBody = rootData, childBody = childData) {
    const manager = OWLManager.createOWLOntologyManager({
      documentLoader: { load: async (iri) => source(iri, childBody) },
    });
    const root = await manager.loadOntologyFromOntologyDocument(
      source("urn:root", "<urn:root> owl:imports <urn:child> . " + rootBody),
      { parsingMode: "compatible" },
    );
    const closure = manager.getImportsClosure(root);
    assert.equal(closure.size, 2);
    for (const member of closure) {
      assert.equal(member.getAxiomCount(), 0);
      const metadata = manager
        .getOntologyFormat(member)
        .getOntologyLoaderMetaData();
      assert.equal(
        metadata.getUnparsedTriples().length,
        member === root ? 2 : Number(Boolean(childBody)),
      );
    }
    return modelOutcome(root, closure, manager);
  }
  const expected = await load();
  assert.equal(
    await load('_:b <urn:q> "other" . _:b <urn:p> "root"@en .'),
    expected,
  );
  assert.notEqual(await load(undefined, ""), expected);
  assert.notEqual(await load(rootData.replace("@en", "@fr")), expected);
  assert.notEqual(await load(rootData.replace("_:same", "_:split")), expected);
});

test("anonymous references survive scope, label and public set order changes", () => {
  const original = outcome();
  assert.match(original, /^[0-9a-f]{64}$/u);
  assert.equal(
    outcome({ scope: "request2", label: "z", reverse: true }),
    original,
  );
  assert.notEqual(outcome({ split: true }), original);
});

test("import annotations, version and declarations all contribute to the outcome", () => {
  const original = outcome();
  assert.notEqual(outcome({ drop: true }), original);
  assert.notEqual(outcome({ version: "urn:v2" }), original);
  assert.notEqual(outcome({ declaration: "urn:other" }), original);
});

test.each(["normative-v1", "java-owlapi-5.5.1"])(
  "preserve graph evidence follows the %s public profile",
  async (behaviorProfileId) => {
    const manager = OWLManager.createOWLOntologyManager({ behaviorProfileId });
    const graph = await manager.loadOntologyGraphFromOntologyDocument(
      new StringDocumentSource(
        "Prefix(:=<urn:test:>) Ontology(SubClassOf(:B ObjectIntersectionOf(:A :A)))",
        { format: "functional", documentIRI: "urn:test" },
      ),
      { parsingMode: "preserve", behaviorProfileId },
    );
    const {
      ontology,
      documents: [{ context }],
    } = graph;
    const closure = manager.getImportsClosure(ontology);
    const observe = (sourceStructure) =>
      modelOutcome(
        ontology,
        closure,
        manager,
        new Map([[ontology, { ...context, sourceStructure }]]),
        { behaviorProfileId, parsingMode: "preserve" },
      );
    const source = context.sourceStructure;
    const original = observe(source);
    if (behaviorProfileId === "normative-v1") {
      const [arity] = source.arityWitnesses;
      for (const change of [
        { roles: [] },
        { arityWitnesses: [{ ...arity, originalCount: 3 }] },
      ])
        assert.notEqual(observe({ ...source, ...change }), original);
      for (const change of [
        { policy: "compatible" },
        { version: 2 },
        { statements: undefined },
        { expressions: undefined },
      ])
        assert.throws(() => observe({ ...source, ...change }));
    }
  },
);

test.each(["normative-v1", "java-owlapi-5.5.1"])(
  "RDF preserve retains structured statements for %s",
  async (behaviorProfileId) => {
    const request = { behaviorProfileId, parsingMode: "preserve" };
    const open = () =>
      new StringDocumentSource(
        "@prefix owl: <http://www.w3.org/2002/07/owl#> . @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> . <urn:r> a owl:Ontology . <urn:C> a rdfs:Class ; rdfs:subClassOf <urn:D> .",
        { format: "turtle", documentIRI: "urn:r" },
      );
    const first = OWLManager.createOWLOntologyManager({ behaviorProfileId });
    const root = await first.loadOntologyFromOntologyDocument(open(), request);
    const original = modelOutcome(root, first.getImportsClosure(root), first);
    const manager = OWLManager.createOWLOntologyManager({ behaviorProfileId });
    const {
      ontology,
      documents: [{ context }],
    } = await manager.loadOntologyGraphFromOntologyDocument(open(), request);
    const closure = manager.getImportsClosure(ontology);
    assert.equal(modelOutcome(ontology, closure, manager), original);
    const observe = (sourceStructure) =>
      modelOutcome(
        ontology,
        closure,
        manager,
        new Map([[ontology, { ...context, sourceStructure }]]),
        request,
      );
    const source = context.sourceStructure;
    assert.equal(source.statements.length, 2);
    assert.notEqual(observe(source), observe({ ...source, statements: [] }));
    assert.notEqual(
      observe(source),
      observe({ ...source, expressions: [source.statements[0].object] }),
    );
  },
);

test("RDF header, triple count and guessed declarations contribute independently", () => {
  const root = {
    getOntologyID: () => ({}),
    getAxioms: () => [],
    getAxiomCount: () => 0,
    getAnnotations: () => [],
    getImportsDeclarations: () => [],
  };
  const observe = (change = {}) =>
    modelOutcome(root, new Set([root]), {
      getOntologyFormat: () => ({
        getOntologyLoaderMetaData: () => ({
          getUnparsedTriples: () => [],
          getHeaderState: () => "PARSED_ONE_HEADER",
          getTripleCount: () => 1,
          getGuessedDeclarations: () => [],
          ...change,
        }),
      }),
    });
  for (const change of [
    { getHeaderState: () => "PARSED_ZERO_HEADERS" },
    { getTripleCount: () => 2 },
    {
      getGuessedDeclarations: () => [
        { iri: { value: "urn:guessed" }, entityType: "OWLClass" },
      ],
    },
  ])
    assert.notEqual(observe(change), observe());
});
