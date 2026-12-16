import { expect, jest, test } from "@jest/globals";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";
const gate = "../behavior/javaRdfTraversal.js";
const owl = "http://www.w3.org/2002/07/owl#";
const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const rdfs = "http://www.w3.org/2000/01/rdf-schema#";
const xsd = "http://www.w3.org/2001/XMLSchema#";
const swrl = "http://www.w3.org/2003/11/swrl#";

async function withRuleReader(format, run) {
  jest.unstable_mockModule(gate, () => ({ javaTraversalEnabled: () => true }));
  try {
    await jest.isolateModulesAsync(async () => {
      const {
        OWLManager,
        StringDocumentSource,
        OWLDataFactory,
        OWLOntologyLoaderConfiguration,
      } = await import("../../index.js");
      async function load(
        [facts, expression, tail = ""],
        [xmlFacts, xmlExpression, xmlTail = ""],
        route = "manager",
      ) {
        const text =
          format === "turtle"
            ? prefixes +
              `@prefix swrl: <${swrl}> .
        ${facts}
        :v a swrl:Variable . _:r a swrl:Imp; swrl:body ([ a swrl:ClassAtom;
          swrl:classPredicate ${expression}; swrl:argument1 :v ]). ${tail}`
            : `<rdf:RDF xmlns:rdf="${rdf}" xmlns:rdfs="${rdfs}" xmlns:owl="${owl}" xmlns:swrl="${swrl}">
       ${xmlFacts}
       <swrl:Variable rdf:about="urn:roles:v"/><swrl:Imp rdf:nodeID="r"><swrl:body rdf:parseType="Collection">
       <swrl:ClassAtom><swrl:classPredicate>${xmlExpression}</swrl:classPredicate>
       <swrl:argument1 rdf:resource="urn:roles:v"/></swrl:ClassAtom></swrl:body></swrl:Imp>${xmlTail}</rdf:RDF>`;
        const profile = { behaviorProfileId: "java-owlapi-5.5.1" };
        const documentIRI = "urn:roles:document";
        const input = new StringDocumentSource(text, { format, documentIRI });
        let ontology, metadata;
        if (route === "direct") {
          const { RdfToOwlTranslator } =
            await import("./rdfToOwlTranslator.js");
          const { createTurtleSyntaxAdapter } =
            await import("../parsing/rdf/n3SyntaxAdapter.js");
          const { RdfXmlSyntaxAdapter } =
            await import("../parsing/rdfxml/rdfXmlSyntaxAdapter.js");
          const configuration = new OWLOntologyLoaderConfiguration({
            ...profile,
            parsingMode: "compatible",
          });
          const dataset =
            format === "turtle"
              ? (await createTurtleSyntaxAdapter().parse(input, configuration))
                  .dataset
              : await new RdfXmlSyntaxAdapter().parse(input, configuration);
          try {
            const result = await new RdfToOwlTranslator({
              dataFactory: new OWLDataFactory(profile),
            }).translate(dataset, { configuration, documentIRI });
            ontology = result.ontology;
            metadata = result.context.loaderMetaData;
          } finally {
            dataset.release();
          }
        } else {
          const manager = OWLManager.createOWLOntologyManager(profile);
          ontology = await manager.loadOntologyFromOntologyDocument(input, {
            parsingMode: "compatible",
          });
          metadata = manager
            .getOntologyFormat(ontology)
            .getOntologyLoaderMetaData();
        }
        const rules = [...ontology.getAxiomsByType("SWRLRule")];
        expect(rules).toHaveLength(1);
        expect(metadata.getUnparsedTriples()).toEqual([]);
        return { ontology, predicate: rules[0].body[0].predicate };
      }
      await run(load);
    });
  } finally {
    jest.unstable_unmockModule(gate);
  }
}
const restriction = (field) =>
  `[ a owl:Restriction; owl:onProperty :p; ${field} ]`;
const xmlRestriction = (field) =>
  `<owl:Restriction><owl:onProperty rdf:resource="urn:roles:p"/>${field}</owl:Restriction>`;

// Both spellings convert to the same OWL string. Only the restriction's
// own RDF literal determines whether the cardinality is admissible.
for (const format of ["turtle", "rdfxml"]) {
  test.each([
    ["direct", true],
    ["direct", false],
    ["manager", true],
    ["manager", false],
  ])(
    format + " validates the selected cardinality through %s (valid %s)",
    (route, valid) =>
      withRuleReader(format, async (read) => {
        const label = `:a rdfs:label "1"${valid ? "^^rdf:PlainLiteral" : ""} .`;
        const plain = ` rdf:datatype="${rdf}PlainLiteral"`;
        const xmlLabel = `<rdf:Description rdf:about="urn:roles:a"><rdfs:label${valid ? plain : ""}>1</rdfs:label></rdf:Description>`;
        for (const first of [false, true]) {
          const result = read(
            [
              (first ? label : "") + " :p a owl:ObjectProperty .",
              restriction(
                `owl:minCardinality "1"${valid ? "" : "^^rdf:PlainLiteral"}`,
              ),
              first ? "" : label,
            ],
            [
              (first ? xmlLabel : "") +
                '<owl:ObjectProperty rdf:about="urn:roles:p"/>',
              xmlRestriction(
                `<owl:minCardinality${valid ? "" : plain}>1</owl:minCardinality>`,
              ),
              first ? "" : xmlLabel,
            ],
            route,
          );
          if (!valid) {
            await expect(result).rejects.toMatchObject({
              code: "OWL_SYNTAX_ERROR",
              message:
                "OWL cardinalities require a non-negative integer literal",
            });
            continue;
          }
          const { predicate, ontology } = await result;
          expect(predicate.toStructuralTuple()).toEqual([
            "OWLObjectMinCardinality",
            1,
            ["OWLObjectProperty", ["IRI", "urn:roles:p"]],
            ["OWLClass", ["IRI", owl + "Thing"]],
          ]);
          expect(
            [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
          ).toContainEqual([
            "OWLAnnotationAssertionAxiom",
            ["OWLAnnotationProperty", ["IRI", rdfs + "label"]],
            ["IRI", "urn:roles:a"],
            ["OWLLiteral", "1", "", ["OWLDatatype", ["IRI", xsd + "string"]]],
            [],
          ]);
        }
      }),
  );
}

function withRules(format, quantifier, run) {
  return withRuleReader(format, (read) =>
    run(async (ttl, xml, dual = false) => {
      const prop = quantifier.toLowerCase() + "ValuesFrom";
      const { ontology, predicate } = await read(
        [
          ":p a owl:DatatypeProperty . " +
            (dual ? ":p a owl:ObjectProperty . :C a owl:Class ." : ""),
          restriction(`owl:${prop} ${ttl}`),
        ],
        [
          '<owl:DatatypeProperty rdf:about="urn:roles:p"/>' +
            (dual
              ? '<owl:ObjectProperty rdf:about="urn:roles:p"/><owl:Class rdf:about="urn:roles:C"/>'
              : ""),
          xmlRestriction(`<owl:${prop}>${xml}</owl:${prop}>`),
        ],
      );
      if (dual)
        expect(
          [...ontology.getAxiomsByType("OWLDeclarationAxiom")]
            .map((a) => a.entity.kind)
            .sort(),
        ).toEqual(["OWLClass", "OWLDataProperty", "OWLObjectProperty"]);
      return predicate;
    }),
  );
}

function expectRange(ontology, name) {
  expect([
    ...ontology.getAxiomsByType("OWLDataPropertyRangeAxiom"),
  ]).toMatchObject([
    {
      property: {
        kind: "OWLDataProperty",
        iri: { value: "urn:roles:" + name },
      },
      range: { kind: "OWLDatatype", iri: { value: xsd + "string" } },
    },
  ]);
}

for (const format of ["turtle", "rdfxml"]) {
  test.each(["direct", "manager"])(
    format + " %s applies the class role before the rdf:type datatype shortcut",
    (route) =>
      withRuleReader(format, async (read) => {
        for (const declared of [false, true]) {
          const { predicate } = await read(
            [
              declared ? "xsd:string a owl:Class ." : "",
              "[a owl:Restriction; owl:onProperty rdf:type; owl:someValuesFrom xsd:string]",
            ],
            [
              declared ? `<owl:Class rdf:about="${xsd}string"/>` : "",
              `<owl:Restriction><owl:onProperty rdf:resource="${rdf}type"/><owl:someValuesFrom rdf:resource="${xsd}string"/></owl:Restriction>`,
            ],
            route,
          );
          expect(predicate).toMatchObject(
            declared
              ? {
                  kind: "OWLObjectSomeValuesFrom",
                  property: {
                    kind: "OWLObjectProperty",
                    iri: { value: rdf + "type" },
                  },
                  filler: { kind: "OWLClass", iri: { value: xsd + "string" } },
                }
              : {
                  kind: "OWLDataSomeValuesFrom",
                  properties: [
                    { kind: "OWLDataProperty", iri: { value: rdf + "type" } },
                  ],
                  filler: {
                    kind: "OWLDatatype",
                    iri: { value: xsd + "string" },
                  },
                },
          );
        }
      }),
  );
  test(
    format + " keeps the declared class in a complement despite range evidence",
    () =>
      withRuleReader(format, async (read) => {
        const { ontology, predicate } = await read(
          [
            ":A a owl:Class; rdfs:range xsd:string .",
            "[ a owl:Class; owl:complementOf :A ]",
          ],
          [
            `<owl:Class rdf:about="urn:roles:A"><rdfs:range rdf:resource="${xsd}string"/></owl:Class>`,
            '<owl:Class><owl:complementOf rdf:resource="urn:roles:A"/></owl:Class>',
          ],
        );
        expect(ontology.getAxiomCount()).toBe(3);
        expect([
          ...ontology.getAxiomsByType("OWLDeclarationAxiom"),
        ]).toMatchObject([
          { entity: { kind: "OWLClass", iri: { value: "urn:roles:A" } } },
        ]);
        expectRange(ontology, "A");
        expect(predicate).toMatchObject({
          kind: "OWLObjectComplementOf",
          operand: { kind: "OWLClass", iri: { value: "urn:roles:A" } },
        });
      }),
  );
  test.each(["All", "Some"])(
    format + " uses a known data filler for %s without a property declaration",
    (q) =>
      withRuleReader(format, async (read) => {
        const op = q.toLowerCase() + "ValuesFrom";
        const { ontology, predicate } = await read(
          [":p rdfs:range xsd:string .", restriction(`owl:${op} xsd:string`)],
          [
            `<rdf:Description rdf:about="urn:roles:p"><rdfs:range rdf:resource="${xsd}string"/></rdf:Description>`,
            xmlRestriction(`<owl:${op} rdf:resource="${xsd}string"/>`),
          ],
        );
        expect(ontology.getAxiomCount()).toBe(2);
        expectRange(ontology, "p");
        expect(predicate).toMatchObject({
          kind: "OWLData" + q + "ValuesFrom",
          properties: [
            { kind: "OWLDataProperty", iri: { value: "urn:roles:p" } },
          ],
          filler: { kind: "OWLDatatype", iri: { value: xsd + "string" } },
        });
      }),
  );
  test(
    format + " a literal value coexists with the reflexive object property",
    () =>
      withRuleReader(format, async (read) => {
        const { ontology, predicate } = await read(
          [":p a owl:ReflexiveProperty .", restriction('owl:hasValue "v"')],
          [
            '<owl:ReflexiveProperty rdf:about="urn:roles:p"/>',
            xmlRestriction("<owl:hasValue>v</owl:hasValue>"),
          ],
        );
        expect(ontology.getAxiomCount()).toBe(2);
        expect([
          ...ontology.getAxiomsByType("OWLReflexiveObjectPropertyAxiom"),
        ]).toMatchObject([
          {
            property: {
              kind: "OWLObjectProperty",
              iri: { value: "urn:roles:p" },
            },
          },
        ]);
        expect(predicate).toMatchObject({
          kind: "OWLDataHasValue",
          property: { kind: "OWLDataProperty", iri: { value: "urn:roles:p" } },
          value: { lexicalForm: "v" },
        });
      }),
  );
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
