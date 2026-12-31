/** Synthetic public tuples let us vary only one model fact per observation. */
import assert from "node:assert/strict";
import { modelOutcome } from "./model-outcome.mjs";

function outcome({
  scope = "request1",
  label = "a",
  split = false,
  reverse = false,
  drop = false,
  version = "urn:v1",
  declaration = "urn:import",
} = {}) {
  const blank = (id) => ["OWLAnonymousIndividual", scope, id];
  const entry = (tuple) => ({ toStructuralTuple: () => tuple });
  const property = ["OWLAnnotationProperty", ["IRI", "urn:p"]];
  const annotation = (id) => entry(["OWLAnnotation", property, blank(id), []]);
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
    getAnnotations: () => new Set(drop ? [] : [annotation("a")]),
  };
  return modelOutcome(
    root,
    new Set(reverse ? [imported, root] : [root, imported]),
  );
}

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
