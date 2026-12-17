import { expect, jest, test } from "@jest/globals";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";

const gate = "../behavior/javaRdfTraversal.js";
const profile = { behaviorProfileId: "java-owlapi-5.5.1" };
const documentIRI = "urn:roles:document";
const prefix = prefixes + "@prefix swrl: <http://www.w3.org/2003/11/swrl#>.\n";
const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const rdfs = "http://www.w3.org/2000/01/rdf-schema#";
const string = "http://www.w3.org/2001/XMLSchema#string";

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
      const { createTurtleSyntaxAdapter } =
        await import("../parsing/rdf/n3SyntaxAdapter.js");
      async function read(body, enabled = false) {
        const source = new StringDocumentSource(prefix + body + "\n", {
          documentIRI,
          format: "turtle",
        });
        const configuration = new OWLOntologyLoaderConfiguration({
          ...profile,
          parsingMode: "compatible",
          collectWarnings: enabled,
          loadAnnotationAxioms: enabled,
        });
        if (route === "manager")
          return OWLManager.createOWLOntologyManager(
            profile,
          ).loadOntologyFromOntologyDocument(source, configuration);
        const { dataset } = await createTurtleSyntaxAdapter().parse(
          source,
          configuration,
        );
        try {
          const translator = new RdfToOwlTranslator({
            dataFactory: new OWLDataFactory(profile),
          });
          return (
            await translator.translate(dataset, { configuration, documentIRI })
          ).ontology;
        } finally {
          dataset.release();
        }
      }
      await run(read);
    });
  } finally {
    jest.unstable_unmockModule(gate);
  }
}

const atom = (expr) =>
  `[a swrl:ClassAtom; swrl:argument1 :v; swrl:classPredicate ${expr}]`;
const intersection = atom("[a owl:Class; owl:intersectionOf (xsd:string :C)]");
const restriction = atom(
  "[a owl:Restriction; owl:onProperty :p; owl:someValuesFrom xsd:string]",
);
const typedSide = (name, value) => `swrl:${name} (${value})`;
const earlier = ':s rdfs:label "1"^^xsd:boolean . ';
const nested = (field, target, subject = "_:r") =>
  `[] a owl:Annotation; owl:annotatedSource ${subject}; owl:annotatedProperty ${field}; owl:annotatedTarget "${target}"^^xsd:boolean; rdfs:label "nested" .`;
const labels =
  '_:r a swrl:Imp; rdfs:label "true"^^xsd:boolean, "1"^^xsd:boolean . ';
const first = '_:r a swrl:Imp; rdf:first "true"^^xsd:boolean . ';

for (const route of ["direct", "manager"]) {
  test.each([true, false])(
    route + " processes the rule head before the body (body written first %s)",
    (bodyFirst) =>
      withReader(route, async (read) => {
        const sides = [
          typedSide("head", intersection),
          typedSide("body", restriction),
        ];
        if (bodyFirst) sides.reverse();
        const ontology = await read(
          ":v a swrl:Variable . _:r a swrl:Imp; " + sides.join("; ") + " .",
        );
        expect(ontology.getAxiomCount()).toBe(1);
        const [rule] = ontology.getAxiomsByType("SWRLRule");
        expect(rule.head).toMatchObject([
          { predicate: { kind: "OWLObjectIntersectionOf" } },
        ]);
        expect(rule.body).toMatchObject([
          {
            predicate: {
              kind: "OWLObjectSomeValuesFrom",
              property: {
                kind: "OWLObjectProperty",
                iri: { value: "urn:roles:p" },
              },
              filler: { kind: "OWLClass", iri: { value: string } },
            },
          },
        ]);
      }),
  );
  test(
    route + " keeps a completed head unchanged by a later class-list use",
    () =>
      withReader(route, async (read) => {
        const ontology = await read(
          `:v a swrl:Variable . _:r a swrl:Imp; swrl:body (${intersection}); swrl:head (${restriction}) .`,
        );
        const [rule] = ontology.getAxiomsByType("SWRLRule");
        expect(rule.head[0].predicate.kind).toBe("OWLDataSomeValuesFrom");
        expect(rule.body[0].predicate.kind).toBe("OWLObjectIntersectionOf");
      }),
  );
  test.each([
    ["second spelling", labels + nested("rdfs:label", "1"), rdfs + "label"],
    [
      "second spelling in reverse order",
      '_:r a swrl:Imp; rdfs:label "1"^^xsd:boolean, "true"^^xsd:boolean . ' +
        nested("rdfs:label", "true"),
      rdfs + "label",
    ],
    ["first spelling", labels + nested("rdfs:label", "true"), rdfs + "label"],
    ["indexed literal", first + nested("rdf:first", "true"), rdf + "first"],
    [
      "indexed literal after an unrelated equivalent",
      earlier + first + nested("rdf:first", "true"),
      rdf + "first",
    ],
  ])(route + " refuses a nested annotation on the %s", (_id, text, construct) =>
    withReader(route, async (read) => {
      for (const enabled of [false, true]) {
        await expect(read(text, enabled)).rejects.toMatchObject({
          code: "UNSUPPORTED_CONSTRUCT",
          construct,
        });
      }
    }),
  );
  test.each([
    [
      "subject",
      '_:s rdf:first "true"^^xsd:boolean . ' +
        first +
        nested("rdf:first", "true", "_:s"),
    ],
    ["predicate", first + nested("rdfs:label", "true")],
  ])(
    route + " keeps the rule payload when the reifier differs in %s",
    (_field, text) =>
      withReader(route, async (read) => {
        const ontology = await read(text);
        const [rule] = ontology.getAxiomsByType("SWRLRule");
        expect(rule.annotations).toMatchObject([
          {
            property: { iri: { value: rdf + "first" } },
            value: { lexicalForm: "true" },
          },
        ]);
      }),
  );
}
