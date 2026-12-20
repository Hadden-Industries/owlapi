import { afterAll, expect, jest, test } from "@jest/globals";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";

const seam = "../behavior/javaRdfTraversal.js";
jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
afterAll(() => jest.unstable_unmockModule(seam));
const { IRI, OWLManager } = await import("../../index.js");
const { traversalSource } =
  await import("../../util/owlapi-reference/java-traversal-observation.mjs");

const ns = "urn:roles:";
const java = { behaviorProfileId: "java-owlapi-5.5.1" };
const config = {
  remoteImports: true,
  missingImportHandling: "throw",
  parsingMode: "compatible",
};
const declaration = "[] owl:declaredAs owl:Class .";
const xmlLeaf =
  '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:owl="http://www.w3.org/2002/07/owl#"><owl:Ontology rdf:about="urn:roles:leaf"/><rdf:Description><owl:declaredAs rdf:resource="http://www.w3.org/2002/07/owl#Class"/></rdf:Description></rdf:RDF>';

// Released 5.5.1 native Turtle and XML. The first delta belongs before
// the import, the second is all local allocations across the root. DEC-145
// keeps automatic Rio's varying provider labels outside these exact IRIs.
const rows = [
  ["before", "_:i a :C . ", "", 1, 1],
  ["repeated", "_:i a :C . _:i a :D . ", "", 1, 1],
  ["separate", "_:i a :C . _:j a :D . ", "", 2, 2],
  ["after", "", " _:i a :C .", 0, 1],
  ["no subject", "", "", 0, 0],
  ["straddling", "_:i a :C . ", " _:i a :D .", 1, 1],
  ["generated", "[] a :C . ", "", 2, 2],
  ["named", ":i a :C . ", "", 0, 0],
];

const negative = (source, owner = "n") =>
  `:${owner} owl:sourceIndividual ${source}; owl:assertionProperty :p; owl:targetValue "y"; a <http://www.w3.org/2006/12/owl11#NegativeDataPropertyAssertion> . `;
const op = ":p a owl:ObjectProperty . ";
const assertion = op + "_:i :p :a . ";
const deferred = "_:i a _:c . _:c a owl:Class; owl:complementOf :C . ";

// The released legacy handler requests its source at the marker. Ordinary
// property assertions and anonymous class expressions request individuals
// during endModel. Only first uses spend an ID, across both phases.
const negativeRows = [
  ["source", negative("_:i"), "", 1, 1],
  ["marker after import", "", negative("_:i"), 0, 1],
  ["named", negative(":i"), "", 0, 0],
  ["repeated", negative("_:i") + negative("_:i", "m"), "", 1, 1],
  ["separate", negative("_:i") + negative("_:j", "m"), "", 2, 2],
  ["generated", negative("[]"), "", 2, 2],
  ["prior class", "_:i a :C . " + negative("_:i"), "", 1, 1],
];
const postRows = [
  ["assertion", assertion, 1, 2],
  ["streamed class", assertion + "_:i a :C .", 1, 3],
  ["streamed identity", assertion + "_:i owl:sameAs :n .", 1, 3],
  ["two positions", op + "_:i :p _:j .", 2, 2],
  ["same positions", op + "_:i :p _:i .", 1, 2],
  ["two assertions", assertion + "_:i :p :b .", 1, 3],
  ["object only", op + ":a :p _:j .", 1, 2],
  ["data", ':p a owl:DatatypeProperty . _:i :p "x" .', 1, 2],
  ["deferred class", deferred, 1, 1],
  ["deferred reuse", deferred + "_:i a :C .", 1, 2],
  ["deferred distinct", deferred + "_:j a :C .", 2, 2],
  [
    "anonymous expression only",
    ":i a _:c . _:c a owl:Class; owl:complementOf :C . ",
    0,
    1,
  ],
];

function assertRoot(manager, root, expectedCount, individualCount) {
  expect(root.getAxiomCount()).toBe(expectedCount);
  expect(
    manager
      .getOntologyFormat(root)
      .getOntologyLoaderMetaData()
      .getUnparsedTriples(),
  ).toEqual([]);
  const anonymous = new Set();
  function visit(term) {
    if (!Array.isArray(term)) return;
    if (term[0] === "OWLAnonymousIndividual")
      anonymous.add(JSON.stringify(term));
    else term.forEach(visit);
  }
  for (const axiom of root.getAxioms()) visit(axiom.toStructuralTuple());
  expect(anonymous.size).toBe(individualCount);
}

function setup(form, route) {
  const source = (id, text, format = "turtle") =>
    traversalSource({ documentIRI: ns + id, text, format }, form, [7], []);
  const leaf = () =>
    route === "rdfxml"
      ? source("leaf", xmlLeaf, "rdfxml")
      : source("leaf", prefixes + ":leaf a owl:Ontology . " + declaration);
  const load = jest.fn(leaf);
  const manager = OWLManager.createOWLOntologyManager({
    ...java,
    documentLoader: { authorize: (iri) => iri.value === ns + "leaf", load },
  });
  const read = (id, body) =>
    manager.loadOntologyFromOntologyDocument(
      source(id, prefixes + ":" + id + " a owl:Ontology . " + body),
      config,
    );
  const lookup = () =>
    manager.getOntology(
      manager.getOWLDataFactory().getOWLOntologyID(IRI.create(ns + "leaf")),
    );
  const check = (ontology, offset, declaredProperty = false) => {
    expect(
      manager
        .getOntologyFormat(ontology)
        .getOntologyLoaderMetaData()
        .getUnparsedTriples(),
    ).toEqual([]);
    const declarations = [...ontology.getAxioms()].filter(
      (a) => a.kind === "OWLDeclarationAxiom",
    );
    const expected = [
      [
        "OWLDeclarationAxiom",
        ["OWLClass", ["IRI", "_:genid" + (2147483648 + offset)]],
        [],
      ],
    ];
    if (declaredProperty)
      expected.push([
        "OWLDeclarationAxiom",
        ["OWLObjectProperty", ["IRI", ns + "p"]],
        [],
      ]);
    expect(declarations).toHaveLength(expected.length);
    expect(declarations.map((a) => a.toStructuralTuple())).toEqual(
      expect.arrayContaining(expected),
    );
  };
  return {
    read,
    load,
    manager,
    lookup,
    check,
    preload: () => manager.loadOntologyFromOntologyDocument(leaf(), config),
  };
}

for (const form of ["string", "stream"]) {
  test.each(postRows)(
    form + " post-stream allocation for %s",
    async (_, body, total, count) => {
      const { manager, read, check, load } = setup(form, "inline");
      const root = await read("root", body);
      assertRoot(manager, root, count, total);
      check(await read("next", declaration), total);
      expect(load).not.toHaveBeenCalled();
    },
  );
  for (const route of ["inline", "turtle", "rdfxml"]) {
    test.each(negativeRows)(
      form + " " + route + " negative data assertion %s",
      async (kind, before, after, atImport, total) => {
        const { manager, read, lookup, check, load } = setup(form, route);
        const inline = route === "inline";
        const root = await read(
          "root",
          before +
            (inline ? declaration : ":root owl:imports :leaf .") +
            (after ? " " + after : ""),
        );
        const negatives = [...root.getAxioms()].filter(
          (a) => a.kind === "OWLNegativeDataPropertyAssertionAxiom",
        );
        expect(negatives).toHaveLength(kind === "separate" ? 2 : 1);
        for (const axiom of negatives)
          expect(axiom.toStructuralTuple()).toEqual([
            "OWLNegativeDataPropertyAssertionAxiom",
            ["OWLDataProperty", ["IRI", ns + "p"]],
            kind === "named"
              ? ["OWLNamedIndividual", ["IRI", ns + "i"]]
              : [
                  "OWLAnonymousIndividual",
                  expect.any(String),
                  expect.any(String),
                ],
            [
              "OWLLiteral",
              "y",
              "",
              [
                "OWLDatatype",
                ["IRI", "http://www.w3.org/2001/XMLSchema#string"],
              ],
            ],
            [],
          ]);
        assertRoot(
          manager,
          root,
          negatives.length + Number(inline) + Number(kind === "prior class"),
          kind === "named" ? 0 : negatives.length,
        );
        check(inline ? root : lookup(), atImport);
        check(await read("next", declaration), total + 1);
        expect(load).toHaveBeenCalledTimes(inline ? 0 : 1);
      },
    );
    test.each([
      ["deferred class", deferred, 0, 1],
      ["streamed class first", "_:i a :C . " + deferred, 1, 2],
      ["pending property", assertion, 0, 2],
    ])(
      form + " " + route + " callback before final use of %s",
      async (_, body, atImport, count) => {
        const { manager, read, lookup, check, load } = setup(form, route);
        const inline = route === "inline";
        const root = await read(
          "root",
          body + (inline ? declaration : ":root owl:imports :leaf ."),
        );
        assertRoot(manager, root, count + Number(inline), 1);
        check(inline ? root : lookup(), atImport, inline && body === assertion);
        check(await read("next", declaration), 2);
        expect(load).toHaveBeenCalledTimes(inline ? 0 : 1);
      },
    );
    test.each(rows)(
      form + " " + route + " callback with %s subject timing",
      async (kind, before, after, atImport, total) => {
        const { manager, read, lookup, check, load } = setup(form, route);
        const inline = route === "inline";
        const root = await read(
          "root",
          before + (inline ? declaration : ":root owl:imports :leaf .") + after,
        );
        const target = inline ? root : lookup();
        expect(load).toHaveBeenCalledTimes(inline ? 0 : 1);
        expect(manager.getImportsClosure(root)).toEqual(
          new Set([root, target]),
        );
        check(target, atImport);
        const assertions = [...root.getAxioms()].filter(
          (a) => a.kind === "OWLClassAssertionAxiom",
        );
        const expected =
          kind === "no subject"
            ? []
            : ["repeated", "separate", "straddling"].includes(kind)
              ? ["C", "D"]
              : ["C"];
        expect(
          assertions.map((a) => a.classExpression.iri.value).sort(),
        ).toEqual(expected.map((k) => ns + k));
        expect(root.getAxiomCount()).toBe(expected.length + Number(inline));
        for (const { individual } of assertions)
          expect(individual.kind).toBe(
            kind === "named" ? "OWLNamedIndividual" : "OWLAnonymousIndividual",
          );
        if (assertions.length === 2)
          expect(
            assertions[0].individual.equals(assertions[1].individual),
          ).toBe(kind !== "separate");
        if (!inline) {
          expect(target.getAxiomCount()).toBe(1);
          expect(
            manager
              .getOntologyFormat(root)
              .getOntologyLoaderMetaData()
              .getUnparsedTriples(),
          ).toEqual([]);
        }
        // Observe the completed count through another public callback. The
        // consumer prefix must not also be charged at final reconstruction.
        check(await read("next", declaration), total + 1);
      },
    );
    if (route === "inline") continue;
    test.each([false, true])(
      form + " " + route + " prior successful load, preloaded leaf %s",
      async (managed) => {
        const { read, load, preload, lookup, check } = setup(form, route);
        const prior = managed
          ? await preload()
          : await read("prior", declaration);
        check(prior, 0);
        await read("root", "_:i a :C . :root owl:imports :leaf .");
        expect(load).toHaveBeenCalledTimes(managed ? 0 : 1);
        if (managed) expect(lookup()).toBe(prior);
        check(lookup(), managed ? 0 : 2);
        check(await read("next", declaration), managed ? 2 : 3);
      },
    );
  }
}
