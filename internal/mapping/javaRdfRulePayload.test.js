import { expect, jest, test } from "@jest/globals";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";

const gate = "../behavior/javaRdfTraversal.js";
const profile = { behaviorProfileId: "java-owlapi-5.5.1" };
const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const prefix = prefixes + "@prefix swrl: <http://www.w3.org/2003/11/swrl#>.\n";
const quiet = { collectWarnings: false, loadAnnotationAxioms: false };

async function withReaders(run) {
  jest.unstable_mockModule(gate, () => ({ javaTraversalEnabled: () => true }));
  try {
    await jest.isolateModulesAsync(async () => {
      const api = await import("../../index.js");
      const manager = () => api.OWLManager.createOWLOntologyManager(profile);
      const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
      const { createTurtleSyntaxAdapter } =
        await import("../parsing/rdf/n3SyntaxAdapter.js");
      const documentIRI = "urn:roles:document";
      async function load(route, body, options) {
        const source = new api.StringDocumentSource(prefix + body, {
          format: "turtle",
          documentIRI,
        });
        const configuration = new api.OWLOntologyLoaderConfiguration({
          ...profile,
          parsingMode: "compatible",
          ...options,
        });
        if (route === "manager")
          return manager().loadOntologyFromOntologyDocument(
            source,
            configuration,
          );
        const { dataset } = await createTurtleSyntaxAdapter().parse(
          source,
          configuration,
        );
        try {
          const translator = new RdfToOwlTranslator({
            dataFactory: new api.OWLDataFactory(profile),
          });
          const { ontology } = await translator.translate(dataset, {
            configuration,
            documentIRI,
          });
          return ontology;
        } finally {
          dataset.release();
        }
      }
      await run({ api, manager, load });
    });
  } finally {
    jest.unstable_unmockModule(gate);
  }
}

for (const field of ["first", "rest"]) {
  test.each(["RDF_XML", "TURTLE"])(
    "two rules distinguished by rdf:" + field + " survive %s storage",
    (format) =>
      withReaders(async ({ api, manager }) => {
        const rules = ["first", "second"].map(
          (value) =>
            `DLSafeRule(Annotation(<${rdf + field}> "${value}"@en) Body() Head())`,
        );
        const writer = manager();
        const original = await writer.loadOntologyFromOntologyDocument(
          new api.StringDocumentSource(`Ontology(${rules.join(" ")})`, {
            format: "functional",
          }),
          { parsingMode: "compatible" },
        );
        expect(original.getAxiomsByType("SWRLRule").size).toBe(2);
        const target = new api.StringDocumentTarget();
        const syntax = api.OWLDocumentFormats[format];
        await writer.saveOntology(original, syntax, target);
        for (const loadAnnotationAxioms of [false, true]) {
          const fresh = manager();
          const restored = await fresh.loadOntologyFromOntologyDocument(
            new api.StringDocumentSource(target.toString(), { format: syntax }),
            { parsingMode: "compatible", loadAnnotationAxioms, maxAxioms: 2 },
          );
          expect(restored.getAxiomCount()).toBe(2);
          for (const rule of original.getAxioms())
            expect(restored.containsAxiom(rule)).toBe(true);
          expect(
            fresh
              .getOntologyFormat(restored)
              .getOntologyLoaderMetaData()
              .getUnparsedTriples(),
          ).toEqual([]);
        }
      }),
  );

  for (const route of ["direct", "manager"]) {
    const body = `[] a swrl:Imp; rdf:${field} "first"@en . [] a swrl:Imp; rdf:${field} "second"@en .`;
    test(route + " charges distinct rules carrying rdf:" + field, () =>
      withReaders(async ({ load }) => {
        await expect(
          load(route, body, { ...quiet, maxAxioms: 1 }),
        ).rejects.toMatchObject({
          code: "RESOURCE_LIMIT_EXCEEDED",
          resource: "maxAxioms",
          limit: 1,
        });
        const ontology = await load(route, body, { ...quiet, maxAxioms: 2 });
        expect(
          [...ontology.getAxiomsByType("SWRLRule")]
            .map((rule) => rule.annotations[0].value.lexicalForm)
            .sort(),
        ).toEqual(["first", "second"]);
      }),
    );
    test(
      route +
        " rejects declared rdf:" +
        field +
        " resource annotations even when suppressed",
      () =>
        withReaders(async ({ load }) => {
          await expect(
            load(
              route,
              `rdf:${field} a owl:AnnotationProperty . [] a swrl:Imp; rdf:${field} :x .`,
              quiet,
            ),
          ).rejects.toMatchObject({
            code: "UNSUPPORTED_CONSTRUCT",
            construct: rdf + field,
          });
        }),
    );
  }
}

test("payload and ordinary data use remain separate on the same rule subject", () =>
  withReaders(async ({ load }) => {
    const ontology = await load(
      "manager",
      ':p a owl:DatatypeProperty . [] a swrl:Imp; rdf:first "rule"@en; :p "data" .',
      quiet,
    );
    const [rule] = ontology.getAxiomsByType("SWRLRule");
    expect(rule.annotations).toMatchObject([
      {
        property: { iri: { value: rdf + "first" } },
        value: { lexicalForm: "rule", language: "en" },
      },
    ]);
    expect([
      ...ontology.getAxiomsByType("OWLDataPropertyAssertionAxiom"),
    ]).toMatchObject([
      {
        property: { iri: { value: "urn:roles:p" } },
        value: { lexicalForm: "data" },
      },
    ]);
  }));
