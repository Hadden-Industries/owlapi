import { expect, jest, test } from "@jest/globals";
import {
  prefixes,
  traversalCases,
} from "../../test/fixtures/javaRdfTraversal.js";

const java = {
  behaviorProfileId: "java-owlapi-5.5.1",
  parsingMode: "compatible",
};
const fixture = (id) => traversalCases.find((item) => item.id === id);
const control = (id, ...body) => ({
  id,
  format: "turtle",
  text: prefixes + body.join(" ") + "\n",
});
const owl = "http://www.w3.org/2002/07/owl#",
  rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const string = "http://www.w3.org/2001/XMLSchema#string",
  thing = owl + "Thing";
const iri = (name) => ["IRI", name.includes(":") ? name : "urn:roles:" + name];
const entity = (kind, name) => ["OWL" + kind, iri(name)];
const cls = (name) => entity("Class", name);
const dt = (name) => entity("Datatype", name);
const op = (name = "q") => entity("ObjectProperty", name);
const dp = (name = "q") => entity("DataProperty", name);
const ax = (kind, ...parts) => ["OWL" + kind + "Axiom", ...parts, []];
const declare = (term) => ax("Declaration", term);
const sub = (expression, owner = "C") =>
  ax("SubClassOf", cls(owner), expression);
const complement = (value) => ["OWLObjectComplementOf", value];
const dataSome = (name = string) =>
  sub(["OWLDataSomeValuesFrom", [dp()], dt(name)]);
const dataAll = sub(["OWLDataAllValuesFrom", [dp()], dt(string)]);
const objectSome = (name, property = op()) => [
  "OWLObjectSomeValuesFrom",
  property,
  cls(name),
];
const objectAll = (filler, property = op()) => [
  "OWLObjectAllValuesFrom",
  property,
  filler,
];
const xmlLiteral = (value) => ["OWLLiteral", value, "", dt(string)];
const dataComplement = ["OWLDataComplementOf", dt(string)];
const intersection = ["OWLObjectIntersectionOf", [cls("B"), cls("C")]];
const nestedBoolean =
  ":C rdfs:subClassOf [ owl:onProperty :q; owl:someValuesFrom [ a owl:Class; owl:intersectionOf (:B :C) ] ] .";
const anonymousData =
  ":C rdfs:subClassOf [ owl:onProperty :q; owl:someValuesFrom [ a rdfs:Datatype; owl:datatypeComplementOf xsd:string ] ] .";
const objectMin = ["OWLObjectMinCardinality", 1, op(), cls(thing)];
const dataMin = (name) => sub(["OWLDataMinCardinality", 1, dp(), dt(name)]);
const objectRange = (name, property = "q") =>
  ax("ObjectPropertyRange", op(property), cls(name));
const dataRange = (property) =>
  ax("DataPropertyRange", dp(property), dt(string));
const declared = declare(op()),
  dual = [declare(cls("D")), declare(dt("D"))];
const named = (name) => ({ termType: "NamedNode", value: iri(name)[1] });
const pending = (s, p, o) => ({
  subject: named(s),
  predicate: named(p),
  object: named(o),
});
const functional = pending("q", rdf + "type", owl + "FunctionalProperty");
const declarationFields = [
  pending("a", owl + "annotatedSource", "q"),
  pending("a", owl + "annotatedProperty", rdf + "type"),
  pending("a", owl + "annotatedTarget", owl + "ObjectProperty"),
];

// Derive the two isolated uses and the reverse order from the signed joint document.
const [property, some, all] = fixture("E1-object")
  .text.slice(prefixes.length)
  .trimEnd()
  .split(/ (?=:C rdfs:subClassOf )/u);
const original = "_:s owl:onProperty :q; owl:allValuesFrom :A .";
const replace = "_:s owl:onProperty :t; owl:allValuesFrom :B .";
const use = ":C rdfs:subClassOf _:s .";
const fromA = objectAll(cls("A"));
const fromB = objectAll(cls("B"), op("t"));
const both = ":D a owl:Class, rdfs:Datatype .";
const someD = some.replace("xsd:string", ":D");
const qualified =
  ":C rdfs:subClassOf [ owl:onProperty :q; owl:minQualifiedCardinality 1; owl:onDataRange :D ] .";
const declaredData = declare(dp());
const qualifiedObject = sub(["OWLObjectMinCardinality", 1, op(), cls("A")]);
const mixed = (target, property = "r", owner = "C") => [
  declared,
  ax("FunctionalObjectProperty", op()),
  dataRange(property),
  objectRange(target, property),
  sub(objectSome(target), owner),
];

// Complete local outcomes observed on the released 5.5.1 manager with
// explicit Turtle. Counts are provider occurrences, before deduplication.
const cases = [
  ["E1", 10, [dataMin(string), dataSome(), dataAll]],
  ["E1-object", 7, [declared, dataSome(), dataAll]],
  [control("single-some", property, some), 4, [declared, dataSome()]],
  [
    control("single-all", property, all),
    4,
    [declared, sub(objectAll(cls(string)))],
  ],
  [
    control("joint-reverse", property, all, some),
    7,
    [declared, sub(objectAll(cls(string))), sub(objectSome(string))],
  ],
  [control("late-object-all", all, property), 4, [declared, dataAll]],
  [
    control(
      "dual-property-all",
      ":q a owl:ObjectProperty, owl:DatatypeProperty .",
      all,
    ),
    5,
    [declared, declaredData, dataAll],
  ],
  ["E2-J1", 9, [objectRange("A"), dataSome(), sub(objectMin)]],
  [
    "E2-J1-nested",
    8,
    [objectRange("A"), dataSome(), sub(complement(objectMin))],
  ],
  [
    "E2-data",
    8,
    [dataSome(), dataMin("http://www.w3.org/2000/01/rdf-schema#Literal")],
  ],
  ["R1", 9, [objectRange("i"), dataSome(), sub(objectMin, "B")]],
  ["R1-named", 7, [objectRange("i"), sub(objectMin, "B")]],
  ["C1", 10, [declare(cls("C")), objectRange("C"), dataSome(), sub(objectMin)]],
  ["C1-named", 7, [declared, sub(objectMin)]],
  ["E4", 7, mixed(thing)],
  ["E4-typed", 8, mixed(thing)],
  ["C2", 8, mixed(thing, "p", "X")],
  ...["J2", "J2-functional-first"].map((id) => [
    id,
    9,
    [declare(cls("A")), ...mixed("A")],
  ]),
  [
    "R3",
    7,
    [
      ...dual,
      ax("EquivalentClasses", [cls("D"), cls("U")]),
      sub(objectSome("U")),
    ],
  ],
  [
    "E4-group",
    16,
    [
      ...[
        op(owl + "onProperty"),
        op(owl + "someValuesFrom"),
        cls("i"),
        dt("j"),
        dp("p"),
      ].map(declare),
      ax(
        "AnnotationPropertyDomain",
        entity("AnnotationProperty", "q"),
        iri("a"),
      ),
      dataRange("r"),
      objectRange("i", "r"),
    ],
    [functional],
  ],
  ...["E5", "J4"].flatMap((id, i) => {
    const filler = i ? "A" : "D";
    const expected = [declare(dp()), dataRange(filler), dataSome(filler)];
    return [
      [id, 5, expected],
      [id + "-typed", 6, expected],
    ];
  }),
  ["declaration-single", 3, [], declarationFields],
  ["declaration-repeat", 4, [declared], declarationFields],
  [
    control(
      "slot-q-last",
      ":s owl:onProperty :t,:q; owl:someValuesFrom xsd:string . :q a owl:FunctionalProperty .",
    ),
    4,
    [ax("FunctionalDataProperty", dp())],
  ],
  [
    control(
      "slot-q-first",
      ":s owl:onProperty :q,:t; owl:someValuesFrom xsd:string . :q a owl:FunctionalProperty .",
    ),
    4,
    [],
    [functional],
  ],
  [
    control(
      "restriction-object-role",
      "_:s a owl:ObjectProperty; owl:onProperty :q; owl:someValuesFrom xsd:string .",
      use,
    ),
    4,
    [sub(objectSome(string))],
  ],
  [
    control(
      "restriction-no-object-role",
      "_:s owl:onProperty :q; owl:someValuesFrom xsd:string .",
      use,
    ),
    3,
    [dataSome()],
  ],
  [
    control("range-before-some", qualified, someD),
    7,
    [dataMin("D"), dataSome("D")],
  ],
  [
    control("qualifier-declared", ":q a owl:DatatypeProperty .", qualified),
    5,
    [declaredData, dataMin("D")],
  ],
  [
    control(
      "qualifier-class",
      property,
      qualified.replace("onDataRange :D", "onClass :A"),
    ),
    5,
    [declared, qualifiedObject],
  ],
  [
    control(
      "qualifier-both",
      ":q a owl:DatatypeProperty, owl:ObjectProperty .",
      qualified.replace("owl:onDataRange", "owl:onClass :A; owl:onDataRange"),
    ),
    7,
    [declaredData, declared, qualifiedObject],
  ],
  [
    control("eager-overwrite", property, original, replace, use),
    6,
    [declared, sub(fromA)],
  ],
  [
    control("deferred-overwrite", original, replace, property, use),
    6,
    [declared, sub(fromB)],
  ],
  ...["all", "some"].map((kind) => [
    control(
      kind === "all" ? "cached-anon-filler" : "uncached-anon-filler",
      property,
      `_:u owl:onProperty :q; owl:${kind}ValuesFrom :A .`,
      "_:s owl:onProperty :q; owl:allValuesFrom _:u .",
      replace,
      use,
    ),
    8,
    [declared, sub(kind === "all" ? objectAll(fromA) : fromB)],
  ]),
  [
    control(
      "cache-deeper",
      property,
      original,
      use,
      ":D rdfs:subClassOf [ owl:complementOf _:s ] .",
    ),
    6,
    [declared, sub(fromA), sub(complement(fromA), "D")],
  ],
  [control("dual-filler", both, someD), 5, [...dual, sub(objectSome("D"))]],
  [
    control(
      "dual-filler-nested",
      both,
      ":C rdfs:subClassOf [ a owl:Class; owl:complementOf [ a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :D ] ] .",
    ),
    8,
    [...dual, sub(complement(objectSome("D")))],
  ],
  [
    control(
      "inverse",
      ":C rdfs:subClassOf [ owl:onProperty [ owl:inverseOf :q ]; owl:someValuesFrom :A ] .",
    ),
    4,
    [sub(objectSome("A", ["OWLObjectInverseOf", op()]))],
  ],
  [
    control(
      "typed-data-has-value",
      ":q a owl:DatatypeProperty .",
      ':C rdfs:subClassOf [ owl:onProperty :q; owl:hasValue "v" ] .',
    ),
    4,
    [declare(dp()), sub(["OWLDataHasValue", dp(), xmlLiteral("v")])],
  ],
  [
    control(
      "typed-object-has-value",
      property,
      ":C rdfs:subClassOf [ owl:onProperty :q; owl:hasValue :v ] .",
    ),
    4,
    [
      declared,
      sub(["OWLObjectHasValue", op(), entity("NamedIndividual", "v")]),
    ],
  ],
  [
    control(
      "typed-object-has-self",
      property,
      ":C rdfs:subClassOf [ owl:onProperty :q; owl:hasSelf true ] .",
    ),
    4,
    [declared, sub(["OWLObjectHasSelf", op()])],
  ],
  [
    control(
      "ordered-resource-value-before-data-value",
      property,
      ':C rdfs:subClassOf [ owl:onProperty :q; owl:hasValue :v, "ignored" ] .',
    ),
    5,
    [
      declared,
      sub(["OWLObjectHasValue", op(), entity("NamedIndividual", "v")]),
      ax(
        "AnnotationAssertion",
        entity("AnnotationProperty", owl + "hasValue"),
        expect.any(Array),
        xmlLiteral("ignored"),
      ),
    ],
  ],
  [
    control(
      "anonymous-data-filler",
      ":q a owl:DatatypeProperty .",
      anonymousData,
    ),
    6,
    [declare(dp()), sub(["OWLDataSomeValuesFrom", [dp()], dataComplement])],
  ],
  [
    control(
      "anonymous-datatype-definition",
      ":D a rdfs:Datatype; owl:equivalentClass [ a rdfs:Datatype; owl:datatypeComplementOf xsd:string ] .",
    ),
    4,
    [declare(dt("D")), ax("DatatypeDefinition", dt("D"), dataComplement)],
  ],
  [
    control("nested-boolean", property, nestedBoolean),
    10,
    [declared, sub(["OWLObjectSomeValuesFrom", op(), intersection])],
  ],
  [
    control(
      "nested-enumeration",
      property,
      nestedBoolean.replace("intersectionOf", "oneOf"),
    ),
    10,
    [
      declared,
      sub([
        "OWLObjectSomeValuesFrom",
        op(),
        [
          "OWLObjectOneOf",
          [entity("NamedIndividual", "B"), entity("NamedIndividual", "C")],
        ],
      ]),
    ],
  ],
  [
    control(
      "cardinality-current-literal",
      ':a rdfs:label "1"^^rdf:PlainLiteral .',
      property,
      ':C rdfs:subClassOf [ owl:onProperty :q; owl:minCardinality "1" ] .',
    ),
    5,
    [
      declared,
      sub(objectMin),
      ax(
        "AnnotationAssertion",
        entity(
          "AnnotationProperty",
          "http://www.w3.org/2000/01/rdf-schema#label",
        ),
        iri("a"),
        xmlLiteral("1"),
      ),
    ],
  ],
].map(([input, count, axioms, residual = []]) => {
  const item = typeof input === "string" ? fixture(input) : input;
  return { id: item.id, item, count, axioms, residual };
});

async function withReader(item, check, mode = "compatible") {
  const seam = "../behavior/javaRdfTraversal.js";
  jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
  try {
    await jest.isolateModulesAsync(async () => {
      const { observeDirect } =
        await import("../../util/owlapi-reference/java-traversal-direct.mjs");
      const { observeManager, traversalInventory, traversalSource } =
        await import("../../util/owlapi-reference/java-traversal-observation.mjs");
      const entries = traversalInventory([item]).filter(
        (e) => e.request.format === "turtle" && e.mode === mode,
      );
      expect(entries.map((e) => e.transport)).toEqual(["string", "stream"]);
      await check(entries, observeDirect, traversalSource, observeManager);
    });
  } finally {
    jest.unstable_unmockModule(seam);
  }
}

function sameMembers(actual, expected) {
  expect(actual).toHaveLength(expected.length);
  expect(actual).toEqual(expect.arrayContaining(expected));
}

test.each(cases)(
  "$id agrees with released restriction and residual observations",
  async ({ item, count, axioms, residual }) => {
    await withReader(
      item,
      async (entries, observeDirect, _source, observeManager) => {
        const observations = [];
        for (const entry of entries) {
          observations.push(await observeDirect(entry));
          const manager = await observeManager(entry);
          if (item.id === "restriction-object-role") {
            // The signed base also rejects during manager preparation. The
            // direct reader isolates the restriction matcher from discovery.
            expect(manager.failure).toMatchObject({
              code: "UNPARSABLE_ONTOLOGY",
              phase: "preparation",
            });
          } else {
            observations.push(manager);
          }
        }
        for (const result of observations) {
          expect(result.failure).toBeNull();
          expect(result.tripleCount).toBe(count);
          sameMembers(result.axioms, axioms);
          sameMembers(result.unparsed, residual);
          expect(result.annotations).toEqual([]);
          expect(result.imports).toEqual([]);
        }
      },
    );
  },
);

test.each([
  ["E2-J1", 1],
  ["E2-J1-nested", 2],
  ["dual-filler", 1],
  ["dual-filler-nested", 2],
  ["cache-deeper", 2],
  ["inverse", 2],
  ["anonymous-data-filler", 2],
  ["nested-boolean", 2],
  ["nested-enumeration", 1],
])(
  "%s checks a named operand at depth %i even after an earlier use",
  async (id, depth) => {
    const { item, axioms } = cases.find((c) => c.id === id);
    await withReader(item, async (entries, _, source) => {
      // The ordinary comparison observer fixes its own configuration. Exercise
      // the same adapter and translator directly with the caller's finite limit.
      const { OWLDataFactory, OWLOntologyLoaderConfiguration } =
        await import("../../index.js");
      const { createTurtleSyntaxAdapter } =
        await import("../parsing/rdf/n3SyntaxAdapter.js");
      const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
      async function load({ request, transport }, maxExpressionDepth) {
        const configuration = new OWLOntologyLoaderConfiguration({
          ...java,
          maxExpressionDepth,
        });
        const { dataset, baseIRI } = await createTurtleSyntaxAdapter().parse(
          source(request, transport, [7], []),
          configuration,
        );
        try {
          expect(dataset.capturesJavaOccurrences).toBe(true);
          const dataFactory = new OWLDataFactory(java);
          return await new RdfToOwlTranslator({ dataFactory }).translate(
            dataset,
            { configuration, baseIRI, documentIRI: request.documentIRI },
          );
        } finally {
          dataset.release();
        }
      }
      for (const entry of entries) {
        await expect(load(entry, depth - 1)).rejects.toMatchObject({
          code: "RESOURCE_LIMIT_EXCEEDED",
          resource: "maxExpressionDepth",
          limit: depth - 1,
          observed: depth,
        });
        const { ontology } = await load(entry, depth);
        sameMembers(
          [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
          axioms,
        );
      }
    });
  },
);

test("an equal converted literal cannot validate another cardinality spelling", async () => {
  const item = control(
    "cardinality-other-literal",
    ':a rdfs:label "1" .',
    property,
    ':C rdfs:subClassOf [ owl:onProperty :q; owl:minCardinality "1"^^rdf:PlainLiteral ] .',
  );
  await withReader(item, async (entries, direct, source) => {
    const { OWLManager } = await import("../../index.js");
    for (const entry of entries) {
      expect((await direct(entry)).failure).toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        message: "OWL cardinalities require a non-negative integer literal",
      });
      const { request, transport } = entry;
      await expect(
        OWLManager.createOWLOntologyManager(
          java,
        ).loadOntologyFromOntologyDocument(
          source(request, transport, [7], []),
          java,
        ),
      ).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        message: "OWL cardinalities require a non-negative integer literal",
      });
    }
  });
});

async function loadAtLimit(entry, source, options, manager) {
  const { OWLDataFactory, OWLManager, OWLOntologyLoaderConfiguration } =
    await import("../../index.js");
  const { request, transport } = entry;
  const input = source(request, transport, [7], []);
  const configuration = new OWLOntologyLoaderConfiguration({
    ...java,
    ...options,
  });
  if (manager)
    return OWLManager.createOWLOntologyManager(
      java,
    ).loadOntologyFromOntologyDocument(input, configuration);
  const { createTurtleSyntaxAdapter } =
    await import("../parsing/rdf/n3SyntaxAdapter.js");
  const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
  const { dataset, baseIRI } = await createTurtleSyntaxAdapter().parse(
    input,
    configuration,
  );
  try {
    const { ontology } = await new RdfToOwlTranslator({
      dataFactory: new OWLDataFactory(java),
    }).translate(dataset, {
      configuration,
      baseIRI,
      documentIRI: request.documentIRI,
    });
    return ontology;
  } finally {
    dataset.release();
  }
}

const sharedRule =
  "@prefix swrl: <http://www.w3.org/2003/11/swrl#>. :v a swrl:Variable ." +
  " _:r a swrl:Imp; swrl:body ([a swrl:ClassAtom; swrl:classPredicate _:s; swrl:argument1 :v]).";
const classAtom = (operand) => [
  "SWRLRule",
  [["SWRLClassAtom", operand, ["SWRLVariable", iri("v")]]],
  [],
  [],
];

test.each([false, true])(
  "ordinary use of a completed SWRL predicate, nested=%s",
  async (nested) => {
    const item = control(
      "shared-scoped-class",
      sharedRule,
      property,
      "_:s a owl:Restriction; owl:onProperty :q; owl:someValuesFrom :A .",
      nested ? ":C rdfs:subClassOf [ owl:complementOf _:s ] ." : use,
    );
    const operand = objectSome("A");
    const expected = [
      declared,
      classAtom(operand),
      sub(nested ? complement(operand) : operand),
    ];
    const depth = nested ? 2 : 1;
    await withReader(item, async (entries, direct, source, manager) => {
      for (const entry of entries) {
        for (const row of [await direct(entry), await manager(entry)]) {
          expect(row.failure).toBeNull();
          sameMembers(row.axioms, expected);
          expect(row.unparsed).toEqual([]);
        }
        for (const managed of [false, true]) {
          const accepted = await loadAtLimit(
            entry,
            source,
            { maxExpressionDepth: depth },
            managed,
          );
          sameMembers(
            [...accepted.getAxioms()].map((a) => a.toStructuralTuple()),
            expected,
          );
          await expect(
            loadAtLimit(
              entry,
              source,
              { maxExpressionDepth: depth - 1 },
              managed,
            ),
          ).rejects.toMatchObject({
            code: "RESOURCE_LIMIT_EXCEEDED",
            resource: "maxExpressionDepth",
            limit: depth - 1,
            observed: depth,
          });
        }
      }
    });
  },
);

test.each([
  [
    "nested RDF list",
    control("list-limit", property, nestedBoolean),
    "maxRdfListLength",
    2,
    2,
  ],
  [
    "equivalent replay",
    control(
      "equivalence-quota",
      ":q owl:equivalentClass :p . :p a rdfs:Datatype . :q owl:equivalentClass :p . :p a owl:Class .",
    ),
    "maxAxioms",
    3,
    3,
  ],
])(
  "%s obeys the exact limit through both load entries",
  async (_, item, resource, limit, count) => {
    await withReader(item, async (entries, direct, source) => {
      for (const entry of entries)
        for (const managed of [false, true]) {
          const accepted = await loadAtLimit(
            entry,
            source,
            { [resource]: limit },
            managed,
          );
          expect(accepted.getAxioms().size).toBe(count);
          await expect(
            loadAtLimit(entry, source, { [resource]: limit - 1 }, managed),
          ).rejects.toMatchObject({
            code: "RESOURCE_LIMIT_EXCEEDED",
            resource,
            limit: limit - 1,
            ...(resource === "maxRdfListLength" && { observed: limit }),
          });
        }
    });
  },
);

test.each([
  ["rdf:value", "RDF_UNCONSUMED_OWL_TRIPLE"],
  [":note", "RDF_UNDECLARED_ANNOTATION_PROPERTY"],
])(
  "eager rule expression retains the structural diagnostic on %s",
  async (predicate, code) => {
    const item = control(
      "eager-rule-warning",
      sharedRule,
      property,
      original,
      ":A " + predicate + " :v .",
    );
    await withReader(item, async (entries, direct, source, manager) => {
      for (const entry of entries)
        for (const row of [await direct(entry), await manager(entry)]) {
          expect(row.failure).toBeNull();
          expect(row.axioms).toEqual(
            expect.arrayContaining([declared, classAtom(fromA)]),
          );
          expect(row.diagnostics.map((d) => d.code)).toContain(code);
        }
    });
  },
);

const unmatchedCardinalities = [
  [
    "qualified-class",
    "minQualifiedCardinality",
    'owl:minQualifiedCardinality "1"^^xsd:nonNegativeInteger; daml:hasClassQ :B; owl:onClass :C',
    ["1"],
  ],
  [
    "qualified-range",
    "minQualifiedCardinality",
    'owl:minQualifiedCardinality "1"^^xsd:nonNegativeInteger; draft:onDataRange xsd:integer; owl:onDataRange xsd:string',
    ["1"],
  ],
  [
    "unqualified",
    "minCardinality",
    'owl:minCardinality "1"^^xsd:nonNegativeInteger; daml:minCardinality "2"^^xsd:nonNegativeInteger',
    ["1", "2"],
  ],
];

test.each(unmatchedCardinalities)(
  "%s recovers without independent property evidence",
  async (name, predicate, fields, values) => {
    const aliases =
      "@prefix daml: <http://www.daml.org/2001/03/daml+oil#>. @prefix draft: <http://www.w3.org/2006/12/owl11#>. ";
    const recovered = [
      "OWLClass",
      [
        "IRI",
        expect.stringMatching(
          /^http:\/\/org\.semanticweb\.owlapi\/error#Error\d+$/u,
        ),
      ],
    ];
    for (const scoped of [false, true]) {
      const item = control(
        "unmatched-" + name,
        aliases,
        scoped ? sharedRule : "",
        "_:s a owl:Restriction; owl:onProperty :p; " + fields + " .",
        scoped ? "" : use,
      );
      for (const mode of ["compatible", "noAnn"])
        await withReader(
          item,
          async (entries, direct, source, manager) => {
            for (const entry of entries)
              for (const row of [await direct(entry), await manager(entry)]) {
                expect(row.failure).toBeNull();
                const expected = scoped ? classAtom(recovered) : sub(recovered);
                const annotations = row.axioms.filter(
                  ([kind]) => kind === "OWLAnnotationAssertionAxiom",
                );
                expect(
                  row.axioms.filter(
                    ([kind]) => kind !== "OWLAnnotationAssertionAxiom",
                  ),
                ).toEqual([expected]);
                expect(
                  annotations
                    .map(([, property, , literal]) => [
                      property[1][1],
                      literal[1],
                    ])
                    .sort(),
                ).toEqual(
                  mode === "compatible"
                    ? values.map((value) => [owl + predicate, value])
                    : [],
                );
                const subjects = new Set(
                  annotations.map(([, , subject]) => JSON.stringify(subject)),
                );
                expect(subjects.size).toBe(annotations.length ? 1 : 0);
                expect(row.unparsed).toEqual([]);
              }
          },
          mode,
        );
    }
  },
);
