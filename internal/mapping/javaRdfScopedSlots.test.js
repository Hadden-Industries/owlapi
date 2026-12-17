import { expect, jest, test } from "@jest/globals";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";

const gate = "../behavior/javaRdfTraversal.js";
const java = { behaviorProfileId: "java-owlapi-5.5.1" };
const owl = "http://www.w3.org/2002/07/owl#";
const prefix =
  prefixes +
  `@prefix swrl: <http://www.w3.org/2003/11/swrl#>.
@prefix daml: <http://www.daml.org/2001/03/daml+oil#>.
@prefix draft: <http://www.w3.org/2006/12/owl11#>.
`;
const documentIRI = "urn:roles:document";
const some = "owl:someValuesFrom :C";
const count = 'owl:minQualifiedCardinality "1"^^xsd:nonNegativeInteger';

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
      const { createTurtleSyntaxAdapter } =
        await import("../parsing/rdf/n3SyntaxAdapter.js");
      const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
      async function load(
        fields,
        { named = false, loadAnnotationAxioms = true, propertyType } = {},
      ) {
        const text =
          prefix +
          (propertyType ? ":p a owl:" + propertyType + " .\n" : "") +
          `:v a swrl:Variable. ${named ? ":r" : "_:r"} a swrl:Imp;
          swrl:body ([ a swrl:ClassAtom; swrl:classPredicate
            [ a owl:Restriction; ${fields} ]; swrl:argument1 :v ]).\n`;
        const input = new StringDocumentSource(text, {
          format: "turtle",
          documentIRI,
        });
        const configuration = new OWLOntologyLoaderConfiguration({
          ...java,
          parsingMode: "compatible",
          loadAnnotationAxioms,
        });
        let ontology, metadata;
        if (route === "direct") {
          const { dataset } = await createTurtleSyntaxAdapter().parse(
            input,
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
            input,
            configuration,
          );
          metadata = manager
            .getOntologyFormat(ontology)
            .getOntologyLoaderMetaData();
        }
        expect(metadata.getUnparsedTriples()).toEqual([]);
        const rules = [...ontology.getAxiomsByType("SWRLRule")];
        expect(rules).toHaveLength(1);
        const rule = rules[0];
        return {
          ontology,
          rule,
          expression: rule.body[0]?.predicate,
          statements: metadata.getTripleCount(),
        };
      }
      await run(load);
    });
  } finally {
    jest.unstable_unmockModule(gate);
  }
}

for (const route of ["direct", "manager"]) {
  test.each([
    [
      "onProperty",
      `daml:onProperty :p; owl:onProperty :q; ${some}`,
      "OWLObjectSomeValuesFrom",
      "q",
      "C",
    ],
    [
      "someValuesFrom",
      "owl:onProperty :p; daml:hasClass :B; owl:someValuesFrom :C",
      "OWLObjectSomeValuesFrom",
      "p",
      "C",
    ],
    [
      "allValuesFrom",
      "owl:onProperty :p; daml:toClass :B; owl:allValuesFrom :C",
      "OWLObjectAllValuesFrom",
      "p",
      "C",
    ],
    [
      "onClass",
      `owl:onProperty :p; ${count}; daml:hasClassQ :B; owl:onClass :C`,
      "OWLObjectMinCardinality",
      "p",
      "C",
    ],
    [
      "onDataRange",
      `owl:onProperty :p; ${count}; draft:onDataRange xsd:integer; owl:onDataRange xsd:string`,
      "OWLDataMinCardinality",
      "p",
      "http://www.w3.org/2001/XMLSchema#string",
    ],
  ])(
    route + " reads the current %s resource slot",
    (_field, fields, kind, property, filler) =>
      withReader(route, async (load) => {
        const propertyType =
          _field === "onClass"
            ? "ObjectProperty"
            : _field === "onDataRange"
              ? "DatatypeProperty"
              : undefined;
        const { ontology, expression } = await load(fields, {
          loadAnnotationAxioms: false,
          propertyType,
        });
        expect(ontology.getAxiomCount()).toBe(propertyType ? 2 : 1);
        expect(expression).toMatchObject({
          kind,
          property: { iri: { value: "urn:roles:" + property } },
          filler: {
            iri: {
              value: filler.includes(":") ? filler : "urn:roles:" + filler,
            },
          },
        });
      }),
  );
  test(
    route +
      " an identical repeated first triple replaces the intervening slot value",
    () =>
      withReader(route, async (load) => {
        const original = `daml:onProperty :p; owl:onProperty :q; ${some}`;
        const ab = await load(original);
        const aba = await load(original + "; daml:onProperty :p");
        expect(ab.expression.property.iri.value).toBe("urn:roles:q");
        expect(aba.expression.property.iri.value).toBe("urn:roles:p");
        expect(aba.statements).toBe(ab.statements + 1);
      }),
  );
  test.each([
    [
      "hasValue",
      'owl:hasValue "a"; daml:hasValue "b"',
      { kind: "OWLDataHasValue", value: { lexicalForm: "a" } },
      "b",
    ],
    [
      "hasSelf",
      "owl:hasSelf true; draft:hasSelf false",
      { kind: "OWLObjectHasSelf" },
      "false",
    ],
    [
      "minCardinality",
      'owl:minCardinality "1"^^xsd:nonNegativeInteger; daml:minCardinality "2"^^xsd:nonNegativeInteger',
      { kind: "OWLObjectMinCardinality", cardinality: 1 },
      "2",
    ],
  ])(
    route + " consumes only the first %s literal",
    (field, values, expected, later) =>
      withReader(route, async (load) => {
        const { ontology, expression } = await load(
          "owl:onProperty :p; " + values,
          {
            propertyType:
              field === "minCardinality" ? "ObjectProperty" : undefined,
          },
        );
        expect(expression).toMatchObject(expected);
        expect(
          [...ontology.getAxiomsByType("OWLAnnotationAssertionAxiom")].map(
            (a) => [a.property.iri.value, a.value.lexicalForm],
          ),
        ).toEqual([[owl + field, later]]);
      }),
  );
  test(route + " validating a named rule leaves both literals available", () =>
    withReader(route, async (load) => {
      const { ontology, rule } = await load(
        'owl:onProperty :p; owl:hasValue "a"; daml:hasValue "b"',
        { named: true },
      );
      expect(rule.body).toEqual([]);
      expect(
        [...ontology.getAxiomsByType("OWLAnnotationAssertionAxiom")]
          .filter((a) => a.property.iri.value === owl + "hasValue")
          .map((a) => a.value.lexicalForm),
      ).toEqual(["a", "b"]);
    }),
  );
}
