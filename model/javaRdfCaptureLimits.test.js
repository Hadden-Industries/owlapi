import { expect, jest, test } from "@jest/globals";

const options = { format: "rdfxml", documentIRI: "urn:test:document" };
const prefix = `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:ex="urn:test:">
  <rdf:Description rdf:about="urn:test:subject">
    <ex:first>one</ex:first>`;
const end = "</rdf:Description></rdf:RDF>";

// Use the real parser registry on both routes. Observe the same manager's
// index because a failed draft may have only an anonymous registration.
test.each([false, true])(
  "RDF/XML stops before mapping and permits a clean retry (Java capture %s)",
  async (capture) => {
    await jest.isolateModulesAsync(async () => {
      const {
        IRI,
        OWLManager,
        ResourceLimitError,
        StreamDocumentSource,
        UnparsableOntologyException,
        XmlParseError,
      } = await import("../index.js");
      const { traceManagerIndex } =
        await import("../util/owlapi-reference/java-traversal-effects.mjs");
      const { traversalSource } =
        await import("../util/owlapi-reference/java-traversal-observation.mjs");
      const { RdfToOwlTranslator } =
        await import("../internal/mapping/rdfToOwlTranslator.js");
      const proto = RdfToOwlTranslator.prototype;
      const prepare = proto.prepare;
      const mapped = [];
      const spy = jest.spyOn(proto, "prepare").mockImplementation(function (
        dataset,
        ...args
      ) {
        mapped.push(dataset.capturesJavaOccurrences);
        return prepare.call(this, dataset, ...args);
      });
      try {
        for (const transport of ["string", "stream"]) {
          const manager = OWLManager.createOWLOntologyManager({
            behaviorProfileId: capture ? "java-owlapi-5.5.1" : "normative-v1",
          });
          const index = traceManagerIndex(manager);
          const source = (text) =>
            traversalSource({ ...options, text }, transport, [7], []);
          const load = (input, signal) =>
            manager.loadOntologyFromOntologyDocument(input, {
              parsingMode: "compatible",
              maxQuads: 1,
              signal,
            });
          function withdrawn() {
            expect(mapped).toEqual([]);
            expect(index.ontologies()).toEqual([]);
            expect(
              index.getOntologyByDocumentIRI(IRI.create(options.documentIRI)),
            ).toBeUndefined();
          }
          for (const second of [
            "<ex:second>two</ex:second>",
            "<ex:first>one</ex:first>",
          ]) {
            const result = load(source(prefix + second + end));
            await expect(result).rejects.toBeInstanceOf(ResourceLimitError);
            await expect(result).rejects.toMatchObject({
              code: "RESOURCE_LIMIT_EXCEEDED",
              resource: "maxQuads",
              limit: 1,
              observed: 2,
            });
            withdrawn();
          }
          if (transport === "string") {
            const terminal = load(source(prefix + "</rdf:Description>"));
            await expect(terminal).rejects.toBeInstanceOf(
              capture ? UnparsableOntologyException : XmlParseError,
            );
            if (capture)
              await expect(terminal).rejects.toMatchObject({
                errors: [expect.any(XmlParseError)],
              });
          } else {
            const controller = new AbortController();
            const reason = new Error("stop after the first property");
            const interrupted = new StreamDocumentSource(function* () {
              yield new TextEncoder().encode(prefix);
              controller.abort(reason);
            }, options);
            await expect(load(interrupted, controller.signal)).rejects.toBe(
              reason,
            );
          }
          withdrawn();
          const root = await load(source(prefix + end));
          expect(mapped).toEqual([capture]);
          mapped.length = 0;
          expect(index.ontologies()).toEqual([root]);
          expect(
            index.getOntologyByDocumentIRI(IRI.create(options.documentIRI)),
          ).toBe(root);
          expect(
            [...root.getAxioms()].map((a) => a.toStructuralTuple()),
          ).toEqual([
            [
              "OWLAnnotationAssertionAxiom",
              ["OWLAnnotationProperty", ["IRI", "urn:test:first"]],
              ["IRI", "urn:test:subject"],
              [
                "OWLLiteral",
                "one",
                "",
                [
                  "OWLDatatype",
                  ["IRI", "http://www.w3.org/2001/XMLSchema#string"],
                ],
              ],
              [],
            ],
          ]);
          expect(
            manager
              .getOntologyFormat(root)
              .getOntologyLoaderMetaData()
              .getTripleCount(),
          ).toBe(1);
        }
      } finally {
        spy.mockRestore();
      }
    });
  },
);

test.each(["string", "stream"])(
  "a one-cell collection charges its generated List marker (%s)",
  async (transport) => {
    const { OWLManager } = await import("../index.js");
    const { traversalSource } =
      await import("../util/owlapi-reference/java-traversal-observation.mjs");
    const text = `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:owl="http://www.w3.org/2002/07/owl#">
 <rdf:Description rdf:about="urn:test:C"><owl:intersectionOf rdf:parseType="Collection"><rdf:Description rdf:about="urn:test:A"/></owl:intersectionOf></rdf:Description></rdf:RDF>`;
    const manager = OWLManager.createOWLOntologyManager({
      behaviorProfileId: "java-owlapi-5.5.1",
    });
    const load = (maxQuads) =>
      manager.loadOntologyFromOntologyDocument(
        traversalSource({ ...options, text }, transport, [7], []),
        { parsingMode: "compatible", maxQuads },
      );
    await expect(load(3)).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxQuads",
      limit: 3,
      observed: 4,
    });
    const root = await load(4);
    expect(
      manager
        .getOntologyFormat(root)
        .getOntologyLoaderMetaData()
        .getTripleCount(),
    ).toBe(4);
  },
);
