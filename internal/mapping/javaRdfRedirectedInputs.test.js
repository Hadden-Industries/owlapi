import { expect, jest, test } from "@jest/globals";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";

const gate = "../behavior/javaRdfTraversal.js";
const java = { behaviorProfileId: "java-owlapi-5.5.1" };
const documentIRI = "urn:roles:document";
const swrl = "http://www.w3.org/2003/11/swrl#";
const owl = "http://www.w3.org/2002/07/owl#";
const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const xml = (content) =>
  `<rdf:RDF xmlns:rdf="${rdf}" xmlns:owl="${owl}" xmlns:swrl="${swrl}">${content}</rdf:RDF>`;
const named = (content, before = false) =>
  before
    ? `<rdf:Description rdf:about="urn:r">${content}<rdf:type rdf:resource="${swrl}Imp"/></rdf:Description>`
    : `<swrl:Imp rdf:about="urn:r">${content}</swrl:Imp>`;
const declare = (field) =>
  `<owl:AnnotationProperty rdf:about="${owl}${field}"/>`;
const quiet = { collectWarnings: false, loadAnnotationAxioms: false };

async function withReader(route, run) {
  jest.unstable_mockModule(gate, () => ({ javaTraversalEnabled: () => true }));
  try {
    await jest.isolateModulesAsync(async () => {
      const {
        OWLManager,
        OWLDataFactory,
        OWLOntologyLoaderConfiguration,
        StringDocumentSource,
      } = await import("../../index.js");
      const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
      const { RdfXmlSyntaxAdapter } =
        await import("../parsing/rdfxml/rdfXmlSyntaxAdapter.js");
      const { createTurtleSyntaxAdapter } =
        await import("../parsing/rdf/n3SyntaxAdapter.js");
      async function read(text, options = {}) {
        const format = text.startsWith("<rdf:RDF") ? "rdfxml" : "turtle";
        const source = new StringDocumentSource(text, { format, documentIRI });
        const configuration = new OWLOntologyLoaderConfiguration({
          ...java,
          parsingMode: "compatible",
          ...options,
        });
        let ontology, meta;
        if (route === "direct") {
          const dataset =
            format === "rdfxml"
              ? await new RdfXmlSyntaxAdapter().parse(source, configuration)
              : (await createTurtleSyntaxAdapter().parse(source, configuration))
                  .dataset;
          try {
            const result = await new RdfToOwlTranslator({
              dataFactory: new OWLDataFactory(java),
            }).translate(dataset, { configuration, documentIRI });
            ontology = result.ontology;
            meta = result.context.loaderMetaData;
          } finally {
            dataset.release();
          }
        } else {
          const manager = OWLManager.createOWLOntologyManager(java);
          ontology = await manager.loadOntologyFromOntologyDocument(
            source,
            configuration,
          );
          meta = manager
            .getOntologyFormat(ontology)
            .getOntologyLoaderMetaData();
        }
        const rules = [...ontology.getAxiomsByType("SWRLRule")];
        expect(rules).toHaveLength(1);
        return { ontology, rule: rules[0], meta };
      }
      await run(read);
    });
  } finally {
    jest.unstable_unmockModule(gate);
  }
}

for (const route of ["direct", "manager"]) {
  for (const before of [false, true]) {
    for (const side of ["body", "head"]) {
      const title =
        route +
        " " +
        side +
        (before ? " before" : " after") +
        " the named XML rule type";
      const list = (content) => xml(named(content, before));
      const nil = `<swrl:${side} rdf:resource="${rdf}nil"/>`;
      const unsupported = `<swrl:${side} rdf:parseType="Collection"><swrl:BuiltinAtom/></swrl:${side}>`;
      test(title + " rejects a literal side", () =>
        withReader(route, async (read) => {
          await expect(
            read(list(`<swrl:${side}>not-a-list</swrl:${side}>`), quiet),
          ).rejects.toMatchObject({ code: "OWL_SYNTAX_ERROR" });
        }),
      );
      test(title + " validates distinct side count before translation", () =>
        withReader(route, async (read) => {
          await expect(
            read(list(nil + unsupported), quiet),
          ).rejects.toMatchObject({
            code: "OWL_SYNTAX_ERROR",
            predicate: swrl + side,
            observed: 2,
          });
        }),
      );
    }
  }

  test.each([
    "onProperty",
    "someValuesFrom",
    "allValuesFrom",
    "onClass",
    "onDataRange",
  ])(route + " rejects an IRI-valued rule annotation in owl:%s", (field) =>
    withReader(route, async (read) => {
      const cases = [
        prefixes +
          `@prefix swrl: <${swrl}>. owl:${field} a owl:AnnotationProperty . [] a swrl:Imp; owl:${field} :C .`,
        xml(
          declare(field) + named(`<owl:${field} rdf:resource="urn:roles:C"/>`),
        ),
      ];
      const results = await Promise.allSettled(
        cases.map((text) => read(text, quiet)),
      );
      for (const result of results)
        expect(result).toMatchObject({
          status: "rejected",
          reason: { code: "UNSUPPORTED_CONSTRUCT", construct: owl + field },
        });
    }),
  );

  test.each([true, false])(
    route +
      " keeps generated true on the redirected rule at cap two (annotations %s)",
    (enabled) =>
      withReader(route, async (read) => {
        const text = xml(
          declare("hasSelf") +
            named(`<rdf:type rdf:resource="${owl}SelfRestriction"/>`),
        );
        const { ontology, rule, meta } = await read(text, {
          loadAnnotationAxioms: enabled,
          maxAxioms: 2,
        });
        expect(ontology.getAxiomCount()).toBe(2);
        expect(
          ontology.getAxiomsByType("OWLAnnotationAssertionAxiom").size,
        ).toBe(0);
        expect(rule.annotations).toMatchObject([
          {
            property: { iri: { value: owl + "hasSelf" } },
            value: {
              lexicalForm: "true",
              datatype: {
                iri: { value: "http://www.w3.org/2001/XMLSchema#boolean" },
              },
            },
          },
        ]);
        expect(meta.getTripleCount()).toBe(3);
        expect(meta.getUnparsedTriples()).toEqual([]);
      }),
  );
}
