import { expect, jest, test } from "@jest/globals";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";
const gate = "../behavior/javaRdfTraversal.js";
const owl = "http://www.w3.org/2002/07/owl#";
const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const rdfs = "http://www.w3.org/2000/01/rdf-schema#";
const xsd = "http://www.w3.org/2001/XMLSchema#";
const swrl = "http://www.w3.org/2003/11/swrl#";

async function withRules(format, quantifier, run) {
  jest.unstable_mockModule(gate, () => ({ javaTraversalEnabled: () => true }));
  try {
    await jest.isolateModulesAsync(async () => {
      const { OWLManager, StringDocumentSource } =
        await import("../../index.js");
      async function load(ttl, xml, dual = false) {
        const prop = quantifier.toLowerCase() + "ValuesFrom";
        const text =
          format === "turtle"
            ? prefixes +
              `@prefix swrl: <${swrl}> .
        :p a owl:DatatypeProperty . ${dual ? ":p a owl:ObjectProperty . :C a owl:Class ." : ""}
        :v a swrl:Variable . _:r a swrl:Imp; swrl:body ([ a swrl:ClassAtom;
          swrl:classPredicate [ a owl:Restriction; owl:onProperty :p; owl:${prop} ${ttl} ]; swrl:argument1 :v ]).`
            : `<rdf:RDF xmlns:rdf="${rdf}" xmlns:rdfs="${rdfs}" xmlns:owl="${owl}" xmlns:swrl="${swrl}">
       <owl:DatatypeProperty rdf:about="urn:roles:p"/>
       ${dual ? '<owl:ObjectProperty rdf:about="urn:roles:p"/><owl:Class rdf:about="urn:roles:C"/>' : ""}
       <swrl:Variable rdf:about="urn:roles:v"/><swrl:Imp rdf:nodeID="r"><swrl:body rdf:parseType="Collection">
       <swrl:ClassAtom><swrl:classPredicate><owl:Restriction><owl:onProperty rdf:resource="urn:roles:p"/>
       <owl:${prop}>${xml}</owl:${prop}></owl:Restriction></swrl:classPredicate>
       <swrl:argument1 rdf:resource="urn:roles:v"/></swrl:ClassAtom></swrl:body></swrl:Imp></rdf:RDF>`;
        const manager = OWLManager.createOWLOntologyManager({
          behaviorProfileId: "java-owlapi-5.5.1",
        });
        const ontology = await manager.loadOntologyFromOntologyDocument(
          new StringDocumentSource(text, {
            format,
            documentIRI: "urn:roles:document",
          }),
          { parsingMode: "compatible" },
        );
        const rules = [...ontology.getAxiomsByType("SWRLRule")];
        expect(rules).toHaveLength(1);
        expect(
          manager
            .getOntologyFormat(ontology)
            .getOntologyLoaderMetaData()
            .getUnparsedTriples(),
        ).toEqual([]);
        if (dual)
          expect(
            [...ontology.getAxiomsByType("OWLDeclarationAxiom")]
              .map((a) => a.entity.kind)
              .sort(),
          ).toEqual(["OWLClass", "OWLDataProperty", "OWLObjectProperty"]);
        return rules[0].body[0].predicate;
      }
      await run(load);
    });
  } finally {
    jest.unstable_unmockModule(gate);
  }
}
for (const format of ["turtle", "rdfxml"])
  for (const q of ["Some", "All"]) {
    const data = "OWLData" + q + "ValuesFrom";
    test(
      format + " " + q + " uses both memberships of one punned property",
      () =>
        withRules(format, q, async (load) => {
          await expect(
            load(
              "xsd:string",
              '<rdf:Description rdf:about="' + xsd + 'string"/>',
              true,
            ),
          ).resolves.toMatchObject({
            kind: data,
            filler: { kind: "OWLDatatype", iri: { value: xsd + "string" } },
          });
          await expect(
            load(":C", '<rdf:Description rdf:about="urn:roles:C"/>', true),
          ).resolves.toMatchObject({
            kind: "OWLObject" + q + "ValuesFrom",
            property: {
              kind: "OWLObjectProperty",
              iri: { value: "urn:roles:p" },
            },
            filler: { kind: "OWLClass", iri: { value: "urn:roles:C" } },
          });
        }),
    );
    test(
      format +
        " " +
        q +
        " counts distinct first links before literal conversion",
      () =>
        withRules(format, q, async (load) => {
          const enumeration = (b) =>
            load(
              `[a rdfs:Datatype; owl:oneOf [rdf:first "1"^^xsd:boolean, "${b}"^^xsd:boolean; rdf:rest rdf:nil]]`,
              `<rdfs:Datatype><owl:oneOf><rdf:Description><rdf:first rdf:datatype="${xsd}boolean">1</rdf:first>
     <rdf:first rdf:datatype="${xsd}boolean">${b}</rdf:first><rdf:rest rdf:resource="${rdf}nil"/></rdf:Description></owl:oneOf></rdfs:Datatype>`,
            );
          await expect(enumeration("1")).resolves.toMatchObject({
            kind: data,
            filler: { kind: "OWLDataOneOf" },
          });
          await expect(enumeration("true")).rejects.toMatchObject({
            code: "OWL_SYNTAX_ERROR",
            predicate: rdf + "first",
            observed: 2,
          });
        }),
    );
    test(
      format +
        " " +
        q +
        " distinguishes authored owl:DataRange from rdfs:Datatype",
      () =>
        withRules(format, q, async (load) => {
          const empty = (t) =>
            load(
              `[a ${t}; owl:oneOf rdf:nil]`,
              `<${t}><owl:oneOf rdf:resource="${rdf}nil"/></${t}>`,
            );
          await expect(empty("rdfs:Datatype")).rejects.toMatchObject({
            code: "OWL_SYNTAX_ERROR",
            predicate: owl + "oneOf",
            observed: 0,
          });
          await expect(empty("owl:DataRange")).resolves.toMatchObject({
            kind: data,
            filler: {
              kind: "OWLDataComplementOf",
              operand: {
                kind: "OWLDatatype",
                iri: { value: rdfs + "Literal" },
              },
            },
          });
        }),
    );
  }
