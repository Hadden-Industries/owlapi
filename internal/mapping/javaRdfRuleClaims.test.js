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
        StreamDocumentSource,
      } = await import("../../index.js");
      const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
      const { createTurtleSyntaxAdapter } =
        await import("../parsing/rdf/n3SyntaxAdapter.js");
      async function read(body, enabled = false, stream = false) {
        const text = prefix + body + "\n";
        const options = { documentIRI, format: "turtle" };
        const source = stream
          ? new StreamDocumentSource(function* () {
              const bytes = new TextEncoder().encode(text);
              for (let offset = 0; offset < bytes.length; offset += 7)
                yield bytes.subarray(offset, offset + 7);
            }, options)
          : new StringDocumentSource(text, options);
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
const ruleLabel =
  '_:r a swrl:Imp;swrl:body rdf:nil;swrl:head rdf:nil;rdfs:label "hi" . ';
const legacyFields = 'rdf:subject _:r;rdf:predicate rdfs:label;rdf:object "hi"';
const annotated = (fields, marker = "owl:Axiom") =>
  `_:a a ${marker};${fields};rdfs:comment "inner" .`;
const owl = "http://www.w3.org/2002/07/owl#";

for (const route of ["direct", "manager"]) {
  test(
    route +
      " excludes nested rule labels across modern and legacy reifier fields",
    () =>
      withReader(route, async (read) => {
        for (const enabled of [false, true])
          for (const stream of [false, true]) {
            for (const fields of [
              legacyFields,
              'owl:annotatedSource _:r;rdf:predicate rdfs:label;owl:annotatedTarget "hi"',
              'rdf:subject _:r;owl:annotatedProperty rdfs:label;rdf:object "hi"',
              'owl:subject _:r;owl:predicate rdfs:label;owl:object "hi"',
              'rdf:subject :other,:another;owl:annotatedSource _:r;rdf:predicate rdfs:comment;owl:annotatedProperty rdfs:label;rdf:object "other";owl:annotatedTarget "hi"',
            ])
              await expect(
                read(ruleLabel + annotated(fields), enabled, stream),
              ).rejects.toMatchObject({
                code: "UNSUPPORTED_CONSTRUCT",
                construct: rdfs + "label",
              });
            await expect(
              read(
                labels +
                  annotated(
                    'rdf:subject _:r;rdf:predicate rdfs:label;rdf:object "1"^^xsd:boolean',
                  ),
                enabled,
                stream,
              ),
            ).rejects.toMatchObject({
              code: "UNSUPPORTED_CONSTRUCT",
              construct: rdfs + "label",
            });
          }
      }),
  );
  test(
    route +
      " validates only the selected spellings and the physical legacy source",
    () =>
      withReader(route, async (read) => {
        for (const enabled of [false, true]) {
          for (const [fields, predicate, observed] of [
            [
              legacyFields +
                ";rdf:subject <http://www.daml.org/2001/03/daml+oil#Thing>,owl:Thing",
              rdf + "subject",
              3,
            ],
            [legacyFields + ";rdf:predicate :other", rdf + "predicate", 2],
            [legacyFields + ';rdf:object "other"', rdf + "object", 2],
            [
              legacyFields + ';owl:annotatedTarget "hi","other"',
              owl + "annotatedTarget",
              2,
            ],
            [
              "rdf:subject _:r;rdf:predicate rdfs:label",
              owl + "annotatedTarget",
              0,
            ],
          ])
            await expect(
              read(ruleLabel + annotated(fields), enabled),
            ).rejects.toMatchObject({
              code: "OWL_SYNTAX_ERROR",
              predicate,
              observed,
            });
        }
      }),
  );
  test(
    route +
      " keeps unrelated rule labels and leaves the ordinary reifier for dispatch",
    () =>
      withReader(route, async (read) => {
        for (const enabled of [false, true]) {
          for (const child of [
            annotated('rdf:predicate rdfs:label;rdf:object "hi"'),
            annotated(legacyFields, "owl:Annotation"),
            annotated(legacyFields + ";owl:annotatedSource :other"),
            annotated(legacyFields + ";owl:annotatedProperty rdfs:comment"),
            annotated(legacyFields + ';owl:annotatedTarget "other"'),
          ]) {
            const o = await read(ruleLabel + child, enabled);
            const [rule] = o.getAxiomsByType("SWRLRule");
            expect(rule.annotations).toMatchObject([
              {
                property: { iri: { value: rdfs + "label" } },
                value: { lexicalForm: "hi" },
              },
            ]);
          }
          const o = await read(
            ruleLabel +
              ":C rdfs:subClassOf :D . " +
              annotated(
                "rdf:subject :C;rdf:predicate rdfs:subClassOf;rdf:object :D",
              ),
            enabled,
          );
          expect(o.getAxiomCount()).toBe(2);
          const [subclass] = o.getAxiomsByType("OWLSubClassOfAxiom");
          expect(subclass.annotations).toMatchObject([
            {
              property: { iri: { value: rdfs + "comment" } },
              value: { lexicalForm: "inner" },
            },
          ]);
        }
      }),
  );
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
