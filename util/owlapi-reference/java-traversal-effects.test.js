import { expect, test } from "@jest/globals";
import {
  IRI,
  OWLManager,
  OWLOntologyStateError,
  StringDocumentSource,
} from "../../index.js";
import { traversalCases } from "../../test/fixtures/javaRdfTraversal.js";
import {
  collisionIdentity,
  managerEffects,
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
};

async function collision(trace = false) {
  const manager = OWLManager.createOWLOntologyManager({
    behaviorProfileId: "java-owlapi-5.5.1",
  });
  const index = trace ? traceManagerIndex(manager) : undefined;
  const factory = manager.getOWLDataFactory();
  const root = manager.createOntology(
    factory.getOWLOntologyID(IRI.create(rootIRI)),
  );
  const effects = managerEffects(manager, [root], request, index);
  try {
    await manager.loadOntologyGraphFromOntologyDocument(
      new StringDocumentSource(request.text, {
        documentIRI: request.documentIRI,
        format: "turtle",
      }),
    );
  } catch (error) {
    expect(collisionIdentity(error, [root])).toStrictEqual(expected);
    return { manager, index, factory, root, effects, error };
  }
  throw new Error("Missing identity collision");
}

test("a fresh trace agrees with the public refusal and exact anonymous retry", async () => {
  const results = [];
  for (const trace of [false, true]) {
    const { effects, error } = await collision(trace);
    const result = await effects.refusal(error);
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
