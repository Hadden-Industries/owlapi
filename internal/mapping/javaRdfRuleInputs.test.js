import { expect, jest, test } from "@jest/globals";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";

const gate = "../behavior/javaRdfTraversal.js";
const prefix = prefixes + "@prefix swrl: <http://www.w3.org/2003/11/swrl#>.\n";
const java = { behaviorProfileId: "java-owlapi-5.5.1" };
const documentIRI = "urn:roles:document";
const xsd = "http://www.w3.org/2001/XMLSchema#";

async function withRules(route, run) {
  jest.unstable_mockModule(gate, () => ({ javaTraversalEnabled: () => true }));
  try {
    await jest.isolateModulesAsync(async () => {
      const {
        OWLManager,
        StringDocumentSource,
        OWLOntologyLoaderConfiguration,
        OWLDataFactory,
      } = await import("../../index.js");
      const { createTurtleSyntaxAdapter } =
        await import("../parsing/rdf/n3SyntaxAdapter.js");
      const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
      async function load(body, options = {}) {
        const source = new StringDocumentSource(prefix + body + "\n", {
          documentIRI,
          format: "turtle",
        });
        const configuration = new OWLOntologyLoaderConfiguration({
          ...java,
          parsingMode: "compatible",
          ...options,
        });
        let ontology, metadata;
        if (route === "direct") {
          const { dataset } = await createTurtleSyntaxAdapter().parse(
            source,
            configuration,
          );
          try {
            const result = await new RdfToOwlTranslator({
              dataFactory: new OWLDataFactory(java),
            }).translate(dataset, { configuration, documentIRI });
            ontology = result.ontology;
            metadata = result.context.loaderMetaData;
          } finally {
            dataset.release();
          }
        } else {
          const manager = OWLManager.createOWLOntologyManager(java);
          ontology = await manager.loadOntologyFromOntologyDocument(
            source,
            configuration,
          );
          metadata = manager
            .getOntologyFormat(ontology)
            .getOntologyLoaderMetaData();
        }
        const rules = [...ontology.getAxiomsByType("SWRLRule")];
        expect(rules).toHaveLength(1);
        expect(metadata.getUnparsedTriples()).toEqual([]);
        return {
          rule: rules[0],
          ontology,
          statements: metadata.getTripleCount(),
        };
      }
      await run(load);
    });
  } finally {
    jest.unstable_unmockModule(gate);
  }
}

const self = "owl:hasSelf a owl:AnnotationProperty . _:r a swrl:Imp";
const both = self + ", owl:SelfRestriction; owl:hasSelf false .";
const hasSelf = "http://www.w3.org/2002/07/owl#hasSelf";
function expectPayload({ rule, ontology, statements }, expected, count) {
  expect(statements).toBe(count);
  expect(ontology.getAxiomCount()).toBe(2);
  expect([...ontology.getAxiomsByType("OWLDeclarationAxiom")]).toMatchObject([
    { entity: { kind: "OWLAnnotationProperty", iri: { value: hasSelf } } },
  ]);
  expect(ontology.getAxiomsByType("OWLAnnotationAssertionAxiom").size).toBe(0);
  expect(
    rule.annotations
      .map((a) => [
        a.property.iri.value,
        a.value.lexicalForm,
        a.value.datatype.iri.value,
      ])
      .sort(),
  ).toEqual(expected.map((value) => [hasSelf, value, xsd + "boolean"]));
}

const property = ":p a owl:DatatypeProperty . ";
const dataList = ":x owl:onDataRange _:l . ";
const classList = ":x owl:onClass _:l . ";
const list =
  "_:l rdf:first xsd:string; rdf:rest [rdf:first xsd:integer; rdf:rest rdf:nil] . ";
const link = "_:i owl:intersectionOf _:l . ";
function quantified(op, filler = "[owl:intersectionOf _:l]") {
  return `:v a swrl:Variable . _:r a swrl:Imp; swrl:body ([a swrl:ClassAtom; swrl:argument1 :v;
   swrl:classPredicate [a owl:Restriction; owl:onProperty :p; owl:${op}ValuesFrom ${filler}]]).`;
}

for (const route of ["direct", "manager"]) {
  test.each([true, false])(
    route +
      " drains generated and authored literals into the rule at cap two (annotations %s)",
    (loadAnnotationAxioms) =>
      withRules(route, async (load) => {
        expectPayload(
          await load(both, { loadAnnotationAxioms, maxAxioms: 2 }),
          ["false", "true"],
          4,
        );
      }),
  );
  test.each([
    ["generated only", self + ", owl:SelfRestriction .", ["true"], 3],
    ["authored only", self + "; owl:hasSelf false .", ["false"], 3],
    [
      "authored first",
      self + "; owl:hasSelf false; a owl:SelfRestriction .",
      ["false", "true"],
      4,
    ],
    [
      "equal generated and authored",
      self + ", owl:SelfRestriction; owl:hasSelf true .",
      ["true"],
      4,
    ],
    [
      "repeated false",
      self + ", owl:SelfRestriction; owl:hasSelf false, false .",
      ["false", "true"],
      5,
    ],
  ])(
    route + " keeps the source count and distinct rule values for %s",
    (_id, text, values, count) =>
      withRules(route, async (load) => {
        expectPayload(await load(text), values, count);
      }),
  );
  test.each(["some", "all"])(
    route + " preserves the pending intersection link for %sValuesFrom",
    (op) =>
      withRules(route, async (load) => {
        const { rule, ontology } = await load(
          property + dataList + list + quantified(op),
        );
        expect(ontology.getAxiomCount()).toBe(2);
        const [atom] = rule.body;
        expect(atom.predicate).toMatchObject({
          kind:
            op === "some" ? "OWLDataSomeValuesFrom" : "OWLDataAllValuesFrom",
          properties: [
            { kind: "OWLDataProperty", iri: { value: "urn:roles:p" } },
          ],
          filler: { kind: "OWLDataIntersectionOf" },
        });
        expect(
          atom.predicate.filler.operands.map((t) => t.iri.value).sort(),
        ).toEqual([xsd + "integer", xsd + "string"]);
      }),
  );
  // Class evidence wins on either endpoint at the streaming visit.
  // A later marker on the list cannot retroactively type the intersection.
  test.each([
    ["late datatype", list + quantified("some") + " " + dataList],
    ["both list roles", dataList + classList + list + quantified("some")],
    [
      "datatype owner and class list",
      ":x owl:onDataRange _:i . " +
        classList +
        list +
        link +
        quantified("some", "_:i"),
    ],
  ])(route + " uses the intersection as a class with %s", (_id, text) =>
    withRules(route, async (load) => {
      const { rule } = await load(property + text);
      expect(rule.body[0].predicate).toMatchObject({
        kind: "OWLObjectSomeValuesFrom",
        property: { kind: "OWLObjectProperty", iri: { value: "urn:roles:p" } },
        filler: { kind: "OWLObjectIntersectionOf" },
      });
    }),
  );
}
