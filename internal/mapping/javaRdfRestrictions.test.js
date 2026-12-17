import { afterAll, expect, jest, test } from "@jest/globals";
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
const typedString = (value) => ["OWLLiteral", value, "", dt(string)];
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
    [declare(dp()), sub(["OWLDataHasValue", dp(), typedString("v")])],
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
        typedString("ignored"),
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
    control(
      "anonymous-datatype-definition-source",
      "_:s a rdfs:Datatype; owl:equivalentClass xsd:string .",
    ),
    2,
    [ax("DatatypeDefinition", dt("_:genid-nodeid-_:s"), dt(string))],
  ],
  ...["complementOf", "dataComplementOf", "datatypeComplementOf"].map(
    (predicate) => [
      control(
        "qualified-data-complement-" + predicate,
        ":q a owl:DatatypeProperty .",
        ":C rdfs:subClassOf [ owl:onProperty :q; owl:minQualifiedCardinality 1; " +
          "owl:onDataRange [ a rdfs:Datatype; owl:" +
          predicate +
          " xsd:string ] ] .",
      ),
      7,
      [declare(dp()), sub(["OWLDataMinCardinality", 1, dp(), dataComplement])],
    ],
  ),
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
        typedString("1"),
      ),
    ],
  ],
  [
    control(
      "cardinality-skips-nonnumeric-minimum",
      property,
      ':C rdfs:subClassOf [ owl:onProperty :q; owl:minCardinality "not-a-number"; owl:maxCardinality 1 ] .',
    ),
    5,
    [
      declared,
      sub(["OWLObjectMaxCardinality", 1, op(), cls(thing)]),
      ax(
        "AnnotationAssertion",
        entity("AnnotationProperty", owl + "minCardinality"),
        expect.arrayContaining(["OWLAnonymousIndividual"]),
        typedString("not-a-number"),
      ),
    ],
  ],
].map(([input, count, axioms, residual = []]) => {
  const item = typeof input === "string" ? fixture(input) : input;
  return { id: item.id, item, count, axioms, residual };
});

const seam = "../behavior/javaRdfTraversal.js";
jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
const api = await import("../../index.js");
const { createTurtleSyntaxAdapter } =
  await import("../parsing/rdf/n3SyntaxAdapter.js");
const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
const { JavaRdfLists } = await import("./javaRdfLists.js");
const { observeDirect } =
  await import("../../util/owlapi-reference/java-traversal-direct.mjs");
const { observeManager, traversalInventory, traversalSource } =
  await import("../../util/owlapi-reference/java-traversal-observation.mjs");
afterAll(() => jest.unstable_unmockModule(seam));

function withReader(item, check, mode = "compatible") {
  const entries = traversalInventory([item]).filter(
    (entry) => entry.request.format === "turtle" && entry.mode === mode,
  );
  expect(entries.map((entry) => entry.transport)).toEqual(["string", "stream"]);
  return check(entries, observeDirect, traversalSource, observeManager);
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
      for (const entry of entries) {
        await expect(
          loadAtLimit(entry, source, { maxExpressionDepth: depth - 1 }, false),
        ).rejects.toMatchObject({
          code: "RESOURCE_LIMIT_EXCEEDED",
          resource: "maxExpressionDepth",
          limit: depth - 1,
          observed: depth,
        });
        const ontology = await loadAtLimit(
          entry,
          source,
          { maxExpressionDepth: depth },
          false,
        );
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
    const { OWLManager } = api;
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
  const { OWLDataFactory, OWLManager, OWLOntologyLoaderConfiguration } = api;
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

  const { dataset, baseIRI } = await createTurtleSyntaxAdapter().parse(
    input,
    configuration,
  );
  try {
    expect(dataset.capturesJavaOccurrences).toBe(true);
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

const pluralProperties =
  ":p a owl:DatatypeProperty . :q a owl:DatatypeProperty .";
const pluralRestriction =
  "_:s a owl:Restriction; owl:onProperties (:p :q); owl:someValuesFrom xsd:string .";
const pluralRecovery = [
  "OWLClass",
  [
    "IRI",
    expect.stringMatching(
      /^http:\/\/org\.semanticweb\.owlapi\/error#Error\d+$/u,
    ),
  ],
];

test("plural-only SWRL restriction validates its list without consuming the link", async () => {
  const item = control(
    "plural-recovery",
    sharedRule,
    pluralProperties,
    pluralRestriction,
  );
  const entries = traversalInventory([item]).filter(
    ({ mode }) => mode === "compatible",
  );
  for (const entry of entries) {
    const managedOnly = entry.request.format === "auto";
    for (const managed of managedOnly ? [true] : [false, true]) {
      await expect(
        loadAtLimit(entry, traversalSource, { maxRdfListLength: 1 }, managed),
      ).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxRdfListLength",
        observed: 2,
      });
      await expect(
        loadAtLimit(entry, traversalSource, { maxExpressionDepth: 0 }, managed),
      ).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxExpressionDepth",
        observed: 1,
      });
      const accepted = await loadAtLimit(
        entry,
        traversalSource,
        { maxRdfListLength: 2 },
        managed,
      );
      sameMembers(
        [...accepted.getAxioms()].map((a) => a.toStructuralTuple()),
        [declare(dp("p")), declare(dp("q")), classAtom(pluralRecovery)],
      );
      const row = await (managed ? observeManager : observeDirect)(entry);
      expect(row.failure).toBeNull();
      expect(row.unparsed).toEqual([
        expect.objectContaining({
          subject: expect.objectContaining({ termType: "BlankNode" }),
          predicate: { termType: "NamedNode", value: owl + "onProperties" },
          object: expect.objectContaining({ termType: "BlankNode" }),
        }),
      ]);
    }
  }
});

test("plural recovery checks malformed cells and leaves earlier singular matchers in control", async () => {
  const malformed = control(
    "plural-missing-rest",
    sharedRule,
    pluralProperties,
    "_:s a owl:Restriction; owl:onProperties _:list; owl:someValuesFrom xsd:string . _:list rdf:first :p .",
  );
  const singular = control(
    "plural-with-singular",
    sharedRule,
    pluralProperties,
    "_:s a owl:Restriction; owl:onProperties (:p :q); owl:onProperty :p; owl:someValuesFrom xsd:string .",
  );
  await withReader(malformed, async (entries, _, source) => {
    for (const entry of entries)
      for (const managed of [false, true])
        await expect(
          loadAtLimit(entry, source, {}, managed),
        ).rejects.toMatchObject({
          code: "OWL_SYNTAX_ERROR",
          predicate: rdf + "rest",
          observed: 0,
        });
  });
  await withReader(singular, async (entries, _, source) => {
    for (const entry of entries)
      for (const managed of [false, true]) {
        const accepted = await loadAtLimit(
          entry,
          source,
          { maxRdfListLength: 1 },
          managed,
        );
        sameMembers(
          [...accepted.getAxioms()].map((a) => a.toStructuralTuple()),
          [
            declare(dp("p")),
            declare(dp("q")),
            classAtom(["OWLDataSomeValuesFrom", [dp("p")], dt(string)]),
          ],
        );
      }
  });
});

test.each([
  [
    "range",
    ":p a rdf:Property; rdfs:subPropertyOf :other; rdfs:domain :C; rdfs:range [ a owl:Restriction; owl:onProperties (:d :e); owl:someValuesFrom xsd:string ] . :other a owl:ObjectProperty . :d a owl:DatatypeProperty . :e a owl:DatatypeProperty .",
    [
      declare(dp("d")),
      declare(dp("e")),
      declare(op("other")),
      ax("ObjectPropertyDomain", op("p"), cls("C")),
      ax("ObjectPropertyRange", op("p"), pluralRecovery),
      ax("SubObjectPropertyOf", op("p"), op("other")),
    ],
  ],
  [
    "subclass",
    pluralProperties +
      " :C rdfs:subClassOf [ a owl:Restriction; owl:onProperties (:p :q); owl:someValuesFrom xsd:string ] .",
    [declare(dp("p")), declare(dp("q")), sub(pluralRecovery)],
  ],
])(
  "ordinary plural-only %s matches the released recovery",
  async (label, text, expected) => {
    const entries = traversalInventory([
      control("plural-" + label, text),
    ]).filter(({ mode }) => mode === "compatible");
    for (const entry of entries)
      for (const observe of entry.request.format === "auto"
        ? [observeManager]
        : [observeDirect, observeManager]) {
        const row = await observe(entry);
        expect(row.failure).toBeNull();
        sameMembers(row.axioms, expected);
        expect(row.unparsed).toEqual([
          expect.objectContaining({
            predicate: { termType: "NamedNode", value: owl + "onProperties" },
          }),
        ]);
      }
  },
);

test("plural validation propagates caller cancellation from the list walk", async () => {
  const item = control(
    "plural-cancellation",
    sharedRule,
    pluralProperties,
    pluralRestriction,
  );
  const checkCell = JavaRdfLists.prototype.checkCell;
  await withReader(item, async (entries, _, source) => {
    for (const entry of entries)
      for (const managed of [false, true]) {
        const controller = new AbortController();
        const reason = new Error("cancel during plural list validation");
        const spy = jest
          .spyOn(JavaRdfLists.prototype, "checkCell")
          .mockImplementation(function (cell) {
            // Ignore the outer one-atom rule list and abort on the property list.
            if (this.firstResource(cell)?.term.value === iri("p")[1])
              controller.abort(reason);
            checkCell.call(this, cell);
          });
        try {
          await expect(
            loadAtLimit(entry, source, { signal: controller.signal }, managed),
          ).rejects.toBe(reason);
        } finally {
          spy.mockRestore();
        }
      }
  });
});

const cardinalityRules = (owner, type, predicate, fields) =>
  control(
    "cardinality-two-rule-orders",
    "@prefix swrl: <http://www.w3.org/2003/11/swrl#>. :v a swrl:Variable .",
    ":r a swrl:Imp; swrl:body ([a swrl:ClassAtom; swrl:classPredicate " +
      predicate +
      "; swrl:argument1 :v]).",
    owner +
      " a swrl:Imp; swrl:body ([a swrl:ClassAtom; swrl:classPredicate _:i; swrl:argument1 :v]).",
    ":q a owl:" +
      type +
      " . _:i a owl:Restriction; owl:onProperty :q; " +
      fields +
      " .",
  );

test.each(["_:s", "_:q"])(
  "detached data-cardinality depth does not depend on owner %s",
  async (owner) => {
    const item = cardinalityRules(
      owner,
      "DatatypeProperty",
      "[owl:complementOf _:i]",
      "owl:minCardinality 1",
    );
    await withReader(item, async (entries, _, source) => {
      for (const entry of entries)
        for (const managed of [false, true]) {
          await expect(
            loadAtLimit(
              entry,
              source,
              {
                loadAnnotationAxioms: false,
                maxExpressionDepth: 1,
              },
              managed,
            ),
          ).rejects.toMatchObject({
            code: "RESOURCE_LIMIT_EXCEEDED",
            resource: "maxExpressionDepth",
            observed: 2,
          });
          const accepted = await loadAtLimit(
            entry,
            source,
            {
              loadAnnotationAxioms: false,
              maxExpressionDepth: 2,
            },
            managed,
          );
          sameMembers(
            [...accepted.getAxioms()].map((a) => a.toStructuralTuple()),
            [
              declare(dp()),
              ["SWRLRule", [], [], []],
              classAtom([
                "OWLDataMinCardinality",
                1,
                dp(),
                dt("http://www.w3.org/2000/01/rdf-schema#Literal"),
              ]),
            ],
          );
        }
    });
  },
);

test.each(["_:s", "_:q"])(
  "owner %s cannot lend a tolerated qualifier to detached validation",
  async (owner) => {
    const invalid = cardinalityRules(
      owner,
      "ObjectProperty",
      "_:i",
      "owl:minCardinality 1; owl:onClass :C",
    );
    await withReader(invalid, async (entries, _, source) => {
      for (const entry of entries)
        for (const managed of [false, true])
          await expect(
            loadAtLimit(
              entry,
              source,
              { loadAnnotationAxioms: false },
              managed,
            ),
          ).rejects.toMatchObject({
            code: "OWL_SYNTAX_ERROR",
            message:
              "An unqualified cardinality cannot use owl:onClass or owl:onDataRange",
          });
    });
    const qualified = cardinalityRules(
      owner,
      "ObjectProperty",
      "_:i",
      "owl:minQualifiedCardinality 1; owl:onClass :C",
    );
    await withReader(qualified, async (entries, _, source) => {
      for (const entry of entries)
        for (const managed of [false, true]) {
          const accepted = await loadAtLimit(
            entry,
            source,
            { loadAnnotationAxioms: false },
            managed,
          );
          sameMembers(
            [...accepted.getAxioms()].map((a) => a.toStructuralTuple()),
            [
              declared,
              ["SWRLRule", [], [], []],
              classAtom(["OWLObjectMinCardinality", 1, op(), cls("C")]),
            ],
          );
        }
    });
  },
);

test.each([
  [":r :q :p", 0],
  [":r [ owl:inverseOf :t ] :q :p", 1],
])(
  "disjoint operands %s use the axiom operand depth",
  async (members, depth) => {
    const item = control(
      "disjoint-operand-depth",
      ":r a owl:ObjectProperty .",
      "[] a owl:AllDisjointProperties; owl:members (" + members + ") .",
      ":q rdfs:subPropertyOf :p .",
    );
    await withReader(item, async (entries, _, source) => {
      for (const entry of entries)
        for (const managed of [false, true]) {
          const accepted = await loadAtLimit(
            entry,
            source,
            { maxExpressionDepth: depth },
            managed,
          );
          sameMembers(
            [...accepted.getAxioms()].map((a) => a.toStructuralTuple()),
            [declare(op("r")), ax("SubObjectPropertyOf", op("q"), op("p"))],
          );
          if (depth)
            await expect(
              loadAtLimit(entry, source, { maxExpressionDepth: 0 }, managed),
            ).rejects.toMatchObject({
              code: "RESOURCE_LIMIT_EXCEEDED",
              resource: "maxExpressionDepth",
              observed: 1,
            });
        }
    });
  },
);

test.each([
  "_:l, _:m",
  "_:m, _:l",
  "rdf:nil, <http://www.w3.org/2006/12/owl2#nil>",
])(
  "disjoint member heads %s are counted before role translation",
  async (heads) => {
    const item = control(
      "disjoint-member-cardinality",
      ":r a owl:ObjectProperty .",
      "[] a owl:AllDisjointProperties; owl:members " + heads + " .",
      "_:l rdf:first :r; rdf:rest (:q :p) . _:m rdf:first :s; rdf:rest (:t) .",
      ":q rdfs:subPropertyOf :p .",
    );
    await withReader(item, async (entries, _, source) => {
      for (const entry of entries)
        for (const managed of [false, true])
          await expect(
            loadAtLimit(entry, source, {}, managed),
          ).rejects.toMatchObject({
            code: "OWL_SYNTAX_ERROR",
            predicate: owl + "members",
            observed: 2,
          });
    });
  },
);

test.each([
  ":s owl:propertyChain (:p :q); rdfs:subPropertyOf :r .",
  "_:l rdf:first :p; rdf:rest (:q); rdfs:subPropertyOf :r .",
])(
  "legacy property chain %s uses the list before property fallback",
  async (text) => {
    const item = control("legacy-property-chain", text);
    const expected = [ax("SubPropertyChainOf", [op("p"), op("q")], op("r"))];
    await withReader(item, async (entries, direct, source, manager) => {
      for (const entry of entries) {
        for (const row of [await direct(entry), await manager(entry)]) {
          expect(row.failure).toBeNull();
          sameMembers(row.axioms, expected);
          expect(row.unparsed).toEqual([]);
        }
        for (const managed of [false, true])
          await expect(
            loadAtLimit(entry, source, { maxRdfListLength: 1 }, managed),
          ).rejects.toMatchObject({
            code: "RESOURCE_LIMIT_EXCEEDED",
            resource: "maxRdfListLength",
            observed: 2,
          });
      }
    });
  },
);

test.each(["someValuesFrom", "allValuesFrom"])(
  "accepted ordinary %s subclass reports significant structural subjects",
  async (predicate) => {
    const item = control(
      "ordinary-structural-diagnostics",
      ":C rdf:value :v . :A rdf:value :v .",
      property,
      "_:s owl:onProperty :q; owl:" + predicate + " :A .",
      use,
    );
    await withReader(item, async (entries, direct, source, manager) => {
      for (const entry of entries)
        for (const row of [await direct(entry), await manager(entry)]) {
          expect(row.failure).toBeNull();
          sameMembers(row.axioms, [
            declared,
            sub(predicate === "someValuesFrom" ? objectSome("A") : fromA),
          ]);
          sameMembers(
            row.diagnostics
              .filter(({ code }) => code.startsWith("RDF_UNCONSUMED"))
              .map(({ code, subject }) => [code, subject]),
            ["A", "C"].map((name) => [
              "RDF_UNCONSUMED_OWL_TRIPLE",
              iri(name)[1],
            ]),
          );
        }
    });
  },
);

test.each([
  ["intersectionOf", intersection],
  ["unionOf", ["OWLObjectUnionOf", [cls("B"), cls("C")]]],
  [
    "oneOf",
    [
      "OWLObjectOneOf",
      [entity("NamedIndividual", "B"), entity("NamedIndividual", "C")],
    ],
  ],
])(
  "the %s matcher checks its list even on a datatype-marked node",
  async (predicate, operand) => {
    const item = control(
      "datatype-marked-class-list",
      sharedRule,
      "_:s a rdfs:Datatype; owl:" + predicate + " (:B :C) .",
    );
    await withReader(item, async (entries, _, source) => {
      for (const entry of entries)
        for (const managed of [false, true]) {
          await expect(
            loadAtLimit(entry, source, { maxRdfListLength: 1 }, managed),
          ).rejects.toMatchObject({
            code: "RESOURCE_LIMIT_EXCEEDED",
            resource: "maxRdfListLength",
            observed: 2,
          });
          const accepted = await loadAtLimit(
            entry,
            source,
            { maxRdfListLength: 2 },
            managed,
          );
          sameMembers(
            [...accepted.getAxioms()].map((a) => a.toStructuralTuple()),
            [classAtom(operand)],
          );
        }
    });
  },
);

test("the earlier union matcher wins over an eager universal", async () => {
  const item = control(
    "eager-union-priority",
    property,
    "_:s owl:unionOf (:B :C); owl:onProperty :q; owl:allValuesFrom :A .",
    use,
  );
  const expected = [declared, sub(["OWLObjectUnionOf", [cls("B"), cls("C")]])];
  await withReader(item, async (entries, direct, source, manager) => {
    for (const entry of entries)
      for (const row of [await direct(entry), await manager(entry)]) {
        expect(row.failure).toBeNull();
        sameMembers(row.axioms, expected);
        expect(row.unparsed).toEqual([]);
      }
  });
});

test.each([
  ["[ owl:complementOf :C ]", "maxExpressionDepth"],
  ["[ owl:unionOf (:B :C) ]", "maxRdfListLength"],
])(
  "detached validation checks a later %s despite eager completion",
  async (filler, resource) => {
    const item = control(
      "detached-later-universal",
      property,
      original,
      "_:s owl:allValuesFrom " + filler + " .",
      sharedRule.replace("_:r a", ":r a"),
    );
    await withReader(item, async (entries, _, source) => {
      for (const entry of entries)
        for (const managed of [false, true]) {
          await expect(
            loadAtLimit(
              entry,
              source,
              {
                loadAnnotationAxioms: false,
                [resource]: 1,
              },
              managed,
            ),
          ).rejects.toMatchObject({
            code: "RESOURCE_LIMIT_EXCEEDED",
            resource,
            limit: 1,
            observed: 2,
          });
          const accepted = await loadAtLimit(
            entry,
            source,
            {
              loadAnnotationAxioms: false,
              [resource]: 2,
            },
            managed,
          );
          sameMembers(
            [...accepted.getAxioms()].map((a) => a.toStructuralTuple()),
            [declared, ["SWRLRule", [], [], []]],
          );
        }
    });
  },
);

test.each([2, 513])(
  "eager construction reads only admitted list terms (IRI suffix length %i)",
  async (length) => {
    const future = "<urn:" + "a".repeat(length) + ">";
    const controls = [
      [
        control(
          "eager-universal-future-term",
          property,
          original,
          "_:s :note " + future + " .",
          "@prefix swrl: <http://www.w3.org/2003/11/swrl#>. :r a swrl:Imp .",
        ),
        [declared, ["SWRLRule", [], [], []]],
      ],
      [
        control(
          "eager-list-future-term",
          property,
          "_:l rdf:first :B; rdf:rest (:C) .",
          "_:s a owl:Class; owl:intersectionOf _:l; owl:onProperty :q; owl:allValuesFrom :A .",
          ":X rdfs:subClassOf _:s .",
          "_:l :note " + future + " .",
        ),
        [declared, sub(intersection, "X")],
      ],
    ];
    for (const [item, expected] of controls)
      await withReader(
        item,
        async (entries, direct, source, manager) => {
          for (const entry of entries)
            for (const row of [await direct(entry), await manager(entry)]) {
              expect(row.failure).toBeNull();
              sameMembers(row.axioms, expected);
              expect(row.unparsed).toEqual([]);
            }
        },
        "noAnn",
      );
  },
);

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
