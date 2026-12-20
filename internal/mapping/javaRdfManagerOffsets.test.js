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
  const check = (ontology, offset) => {
    expect(
      manager
        .getOntologyFormat(ontology)
        .getOntologyLoaderMetaData()
        .getUnparsedTriples(),
    ).toEqual([]);
    const declarations = [...ontology.getAxioms()].filter(
      (a) => a.kind === "OWLDeclarationAxiom",
    );
    expect(declarations.map((a) => a.toStructuralTuple())).toEqual([
      [
        "OWLDeclarationAxiom",
        ["OWLClass", ["IRI", "_:genid" + (2147483648 + offset)]],
        [],
      ],
    ]);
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
  for (const route of ["inline", "turtle", "rdfxml"]) {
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
