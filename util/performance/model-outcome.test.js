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
