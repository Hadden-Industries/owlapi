import { expect, jest, test } from "@jest/globals";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";

const seam = "../behavior/javaRdfTraversal.js";
const java = { behaviorProfileId: "java-owlapi-5.5.1" };
const documentIRI = "urn:roles:document";
const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const swrl = "http://www.w3.org/2003/11/swrl#";
const header =
  prefixes +
  `@prefix swrl: <${swrl}>.\n@prefix daml: <http://www.daml.org/2001/03/daml+oil#>.\n`;
const iri = (name) => ["IRI", name.includes(":") ? name : "urn:roles:" + name];
const entity = (kind, name) => ["OWL" + kind, iri(name)];
const declaration = (term) => ["OWLDeclarationAxiom", term, []];
const named = (value) => ({ termType: "NamedNode", value });

async function withReader(check) {
  jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
  try {
    await jest.isolateModulesAsync(async () => {
      const { OWLManager, OWLDataFactory, OWLOntologyLoaderConfiguration } =
        await import("../../index.js");
      const { createTurtleSyntaxAdapter, N3SyntaxAdapter } =
        await import("../parsing/rdf/n3SyntaxAdapter.js");
      const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
      const { traversalSource } =
        await import("../../util/owlapi-reference/java-traversal-observation.mjs");
      // Compare the assertion's anonymous subject with the actual list cell.
      let cell;
      const parse = N3SyntaxAdapter.prototype.parse;
      const spy = jest
        .spyOn(N3SyntaxAdapter.prototype, "parse")
        .mockImplementation(async function (...args) {
          const parsed = await parse.apply(this, args);
          cell = undefined;
          for (const { quad } of parsed.dataset.javaEvents()) {
            if (quad.predicate.value === swrl + "body")
              cell = quad.object.value;
          }
          return parsed;
        });
      try {
        await check(async (body, route, options = {}) => {
          const source = traversalSource(
            { text: header + body + "\n", format: "turtle", documentIRI },
            route === "direct" ? "string" : "stream",
            [7],
            [],
          );
          const configuration = new OWLOntologyLoaderConfiguration({
            ...java,
            ...options,
          });
          let ontology, metadata;
          if (route === "direct") {
            const { dataset } = await createTurtleSyntaxAdapter().parse(
              source,
              configuration,
            );
            try {
              const translated = await new RdfToOwlTranslator({
                dataFactory: new OWLDataFactory(java),
              }).translate(dataset, { configuration, documentIRI });
              ontology = translated.ontology;
              metadata = translated.context.loaderMetaData;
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
          return {
            axioms: [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
            pending: metadata.getUnparsedTriples(),
            count: metadata.getTripleCount(),
            cell,
          };
        });
      } finally {
        spy.mockRestore();
      }
    });
  } finally {
    jest.unstable_unmockModule(seam);
  }
}

// The released complement handlers establish both endpoint roles before
// declining streaming. The pending links remain available to their owners.
const range = ":q rdfs:range :D; a owl:FunctionalProperty .";
const datatype = ":D a rdfs:Datatype . ";
test.each([
  ["", false],
  [datatype, true],
  ["_:x owl:datatypeComplementOf :D . ", true, "datatypeComplementOf"],
  [":D owl:datatypeComplementOf :T . ", true, "datatypeComplementOf"],
  ["_:x owl:complementOf :D . ", false, "complementOf"],
  ["_:x owl:complementOf :D . " + datatype, false, "complementOf"],
])("range and functional roles after %s", (before, data, link = undefined) =>
  withReader(async (load) => {
    const kind = data ? "Data" : "Object";
    const property = entity(kind + "Property", "q");
    const expected = [
      [
        "OWL" + kind + "PropertyRangeAxiom",
        property,
        entity(data ? "Datatype" : "Class", "D"),
        [],
      ],
      ["OWLFunctional" + kind + "PropertyAxiom", property, []],
    ];
    if (before.includes(datatype))
      expected.push(declaration(entity("Datatype", "D")));
    const left = before.startsWith(":D");
    for (const route of ["direct", "manager"]) {
      const row = await load(before + range, route);
      expect(row.axioms).toEqual(expect.arrayContaining(expected));
      expect(row.axioms).toHaveLength(expected.length);
      expect(row.pending).toEqual(
        link
          ? [
              {
                subject: left
                  ? named("urn:roles:D")
                  : { termType: "BlankNode", value: expect.any(String) },
                predicate: named("http://www.w3.org/2002/07/owl#" + link),
                object: named(left ? "urn:roles:T" : "urn:roles:D"),
              },
            ]
          : [],
      );
    }
  }),
);

// TPDeclaredAsHandler (5.5.1, TripleHandlers.java 1280–1294) accepts every
// resource. Even an unknown target must stay out of the range sweep.
const owl = "http://www.w3.org/2002/07/owl#";
const draft = "<http://www.w3.org/2006/12/owl2#declaredAs>";
test.each(["", "; owl:declaredAs xsd:string", "; " + draft + " xsd:string"])(
  "range :A keeps its object role with %s",
  (suffix) =>
    withReader(async (load) => {
      for (const route of ["direct", "manager"]) {
        const row = await load(":q rdfs:range :A" + suffix + " .", route);
        expect(row.axioms).toEqual([
          [
            "OWLObjectPropertyRangeAxiom",
            entity("ObjectProperty", "q"),
            entity("Class", "A"),
            [],
          ],
        ]);
        expect(row.pending).toEqual([]);
        expect(row.count).toBe(suffix ? 2 : 1);
      }
    }),
);
test.each([
  ["owl:declaredAs owl:Class", "Class"],
  ["owl:declaredAs owl:ObjectProperty", "ObjectProperty"],
  ["owl:declaredAs owl:DatatypeProperty", "DataProperty"],
  ["owl:declaredAs owl:Datatype", "Datatype"],
  ["owl:declaredAs daml:Class", "Class"],
  [draft + " owl:DatatypeProperty", "DataProperty"],
  [
    "<http://www.w3.org/2006/12/owl11#declaredAs> owl:ObjectProperty",
    "ObjectProperty",
  ],
  ...[
    "owl:AnnotationProperty",
    "owl:NamedIndividual",
    "rdfs:Datatype",
    "owl:DataRange",
    ":Unknown",
    "_:x",
  ].map((t) => ["owl:declaredAs " + t, null]),
])("streaming declaration dispatch for %s", (predicateAndType, kind) =>
  withReader(async (load) => {
    for (const route of ["direct", "manager"]) {
      const row = await load(":q " + predicateAndType + " .", route);
      expect(row.axioms).toEqual(kind ? [declaration(entity(kind, "q"))] : []);
      expect(row.pending).toEqual([]);
    }
  }),
);
test.each([
  ["ObjectProperty", "Object"],
  ["DatatypeProperty", "Data"],
])("only ordinary rdf:type seeds the functional %s role", (typeName, kind) =>
  withReader(async (load) => {
    const property = entity(kind + "Property", "q");
    for (const route of ["direct", "manager"]) {
      const ordinary = await load(
        ":q a owl:" + typeName + ", owl:FunctionalProperty .",
        route,
      );
      expect(ordinary.axioms).toEqual(
        expect.arrayContaining([
          declaration(property),
          ["OWLFunctional" + kind + "PropertyAxiom", property, []],
        ]),
      );
      expect(ordinary.axioms).toHaveLength(2);
      expect(ordinary.pending).toEqual([]);
      const alias = await load(
        ":q owl:declaredAs owl:" + typeName + "; a owl:FunctionalProperty .",
        route,
      );
      expect(alias.axioms).toEqual([declaration(property)]);
      expect(alias.pending).toEqual([
        {
          subject: named("urn:roles:q"),
          predicate: named(rdf + "type"),
          object: named(owl + "FunctionalProperty"),
        },
      ]);
    }
  }),
);
test("literal declaredAs uses ordinary literal dispatch", () =>
  withReader(async (load) => {
    const predicate = owl + "declaredAs";
    const literal = (value) => [
      "OWLLiteral",
      value,
      "",
      entity("Datatype", "http://www.w3.org/2001/XMLSchema#string"),
    ];
    for (const route of ["direct", "manager"])
      for (const loadAnnotationAxioms of [true, false]) {
        const annotation = await load(
          ':q owl:declaredAs "' + owl + 'Class" .',
          route,
          { loadAnnotationAxioms },
        );
        expect(annotation.axioms).toEqual(
          loadAnnotationAxioms
            ? [
                [
                  "OWLAnnotationAssertionAxiom",
                  entity("AnnotationProperty", predicate),
                  iri("q"),
                  literal(owl + "Class"),
                  [],
                ],
              ]
            : [],
        );
        expect(annotation.pending).toEqual([]);
        const data = await load(
          'owl:declaredAs a owl:DatatypeProperty . :q owl:declaredAs "x" .',
          route,
          { loadAnnotationAxioms },
        );
        const property = entity("DataProperty", predicate);
        expect(data.axioms).toHaveLength(2);
        expect(data.axioms).toEqual(
          expect.arrayContaining([
            declaration(property),
            [
              "OWLDataPropertyAssertionAxiom",
              property,
              entity("NamedIndividual", "q"),
              literal("x"),
              [],
            ],
          ]),
        );
        expect(data.pending).toEqual([]);
      }
  }));

const rule = (term) =>
  "rdf:type a owl:DatatypeProperty . :v a swrl:Variable . [] a swrl:Imp; swrl:body [ rdf:first [a swrl:ClassAtom;swrl:classPredicate :C;swrl:argument1 :v];rdf:rest rdf:nil; daml:type " +
  term +
  " ].";
const type = entity("DataProperty", rdf + "type");
const populated = [
  "SWRLRule",
  [["SWRLClassAtom", entity("Class", "C"), ["SWRLVariable", iri("v")]]],
  [],
  [],
];
const spellings = [
  rdf + "List",
  swrl + "AtomList",
  rdf + "List2",
  swrl + "AtomList2",
];

test.each(spellings)(
  "literal %s remains a data assertion on the rule's list cell",
  (value) =>
    withReader(async (load) => {
      for (const route of ["direct", "manager"]) {
        const row = await load(rule('"' + value + '"'), route, {
          maxAxioms: 3,
        });
        expect(row.cell).toBeDefined();
        expect(row.axioms).toEqual(
          expect.arrayContaining([
            declaration(type),
            populated,
            [
              "OWLDataPropertyAssertionAxiom",
              type,
              ["OWLAnonymousIndividual", expect.any(String), row.cell],
              [
                "OWLLiteral",
                value,
                "",
                entity("Datatype", "http://www.w3.org/2001/XMLSchema#string"),
              ],
              [],
            ],
          ]),
        );
        expect(row.axioms).toHaveLength(3);
        expect(row.pending).toEqual([]);
        expect(row.count).toBe(10);
      }
    }),
);
test.each(spellings)(
  "the third axiom for literal %s exceeds a cap of two",
  (value) =>
    withReader(async (load) => {
      for (const route of ["direct", "manager"]) {
        await expect(
          load(rule('"' + value + '"'), route, { maxAxioms: 2 }),
        ).rejects.toMatchObject({
          code: "RESOURCE_LIMIT_EXCEEDED",
          resource: "maxAxioms",
          limit: 2,
        });
      }
    }),
);
test.each(["rdf:List", "swrl:AtomList"])(
  "a named %s marker is claimed",
  (term) =>
    withReader(async (load) => {
      for (const route of ["direct", "manager"]) {
        const row = await load(rule(term), route, { maxAxioms: 2 });
        expect(row.axioms).toEqual(
          expect.arrayContaining([declaration(type), populated]),
        );
        expect(row.axioms).toHaveLength(2);
        expect(row.pending).toEqual([]);
      }
    }),
);

test("each authored List marker still counts before streaming claims it", () =>
  withReader(async (load) => {
    const text = "_:h a rdf:List, rdf:List .";
    for (const route of ["direct", "manager"]) {
      const row = await load(text, route, { maxQuads: 2 });
      expect(row).toMatchObject({ count: 2, pending: [], axioms: [] });
      await expect(load(text, route, { maxQuads: 1 })).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxQuads",
        limit: 1,
        observed: 2,
      });
    }
  }));
