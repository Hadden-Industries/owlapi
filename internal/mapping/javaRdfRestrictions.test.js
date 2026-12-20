import { afterAll, expect, jest, test } from "@jest/globals";
import { readSourceArity } from "../model/sourceArity.js";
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
  [
    control(
      "blank-indexed-list",
      "_:l rdf:first :p; rdf:rest (:q); rdfs:subPropertyOf :r .",
    ),
    // Five RDF statements. Native Java also reports a parser list event.
    5,
    [
      ax(
        "SubAnnotationPropertyOf",
        entity("AnnotationProperty", "_:genid-nodeid-_:l"),
        entity("AnnotationProperty", "r"),
      ),
    ],
  ],
  [
    control(
      "indexed-first-is-not-chain",
      ":s a owl:ObjectProperty; rdf:first :p; rdfs:subPropertyOf :r .",
    ),
    3,
    [declare(op("s")), ax("SubObjectPropertyOf", op("s"), op("r"))],
  ],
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
const { JavaRdfPending } = await import("./javaRdfPending.js");
const { rdfDataFactory, rdfDatasetFactory } =
  await import("../rdfjs/environment.js");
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
          observations.push(await observeManager(entry));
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

async function loadAtLimit(
  entry,
  source,
  options,
  manager,
  checkMetadata,
  dataFactory,
) {
  const { OWLDataFactory, OWLManager, OWLOntologyLoaderConfiguration } = api;
  const { request, transport } = entry;
  const input = source(request, transport, [7], []);
  const configuration = new OWLOntologyLoaderConfiguration({
    ...java,
    ...options,
  });
  if (manager) {
    const owner = OWLManager.createOWLOntologyManager({ ...java, dataFactory });
    const ontology = await owner.loadOntologyFromOntologyDocument(
      input,
      configuration,
    );
    checkMetadata?.(
      owner.getOntologyFormat(ontology).getOntologyLoaderMetaData(),
    );
    return ontology;
  }

  const { dataset, baseIRI } = await createTurtleSyntaxAdapter().parse(
    input,
    configuration,
  );
  try {
    expect(dataset.capturesJavaOccurrences).toBe(true);
    const { ontology, context } = await new RdfToOwlTranslator({
      dataFactory: dataFactory ?? new OWLDataFactory(java),
    }).translate(dataset, {
      configuration,
      baseIRI,
      documentIRI: request.documentIRI,
    });
    checkMetadata?.(context.loaderMetaData);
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

function independentRangeInput(width, markers = false) {
  const operands = Array.from({ length: width }, (_, index) => ":D" + index);
  const types = markers
    ? ", " +
      Array.from({ length: width }, (_, index) => "owl:type" + index).join(", ")
    : "";
  return (
    "@prefix swrl: <http://www.w3.org/2003/11/swrl#>. :v a swrl:Variable ." +
    " _:x a rdfs:Datatype" +
    types +
    "; owl:datatypeComplementOf " +
    operands.join(",") +
    " . _:s a swrl:Imp; swrl:body (" +
    "[a swrl:ClassAtom; swrl:classPredicate [owl:onProperty :p; owl:someValuesFrom _:x]; swrl:argument1 :v] ".repeat(
      width,
    ) +
    ") ."
  );
}

test("independent range proof checks never enumerate a shrinking live bucket", async () => {
  const field = owl + "datatypeComplementOf";
  for (const width of [32, 64, 128]) {
    const core = independentRangeInput(width);
    let expected;
    for (const proof of [false, true]) {
      const item = control(
        "bounded-optional-proof",
        core,
        proof ? ":r a swrl:Imp ." : "",
      );
      await withReader(item, async (entries, _, source) => {
        for (const entry of entries)
          for (const managed of [false, true]) {
            const summaries = jest.spyOn(
              JavaRdfPending.prototype,
              "constructorOccurrence",
            );
            const rows = jest.spyOn(
              JavaRdfPending.prototype,
              "constructorValues",
            );
            try {
              const ontology = await loadAtLimit(
                entry,
                source,
                { loadAnnotationAxioms: false },
                managed,
              );
              const model = [...ontology.getAxiomsByType("SWRLRule")].find(
                ({ body }) => body.length > 0,
              );
              expect(model.body).toHaveLength(width);
              const tuple = model.toStructuralTuple();
              if (!expected) expected = tuple;
              else expect(tuple).toEqual(expected);
              expect(
                summaries.mock.calls.filter(
                  ([, predicate]) => predicate.term.value === field,
                ),
              ).toHaveLength(proof ? width : 0);
              expect(
                rows.mock.calls.filter(
                  ([, predicate]) => predicate?.term.value === field,
                ),
              ).toEqual([]);
            } finally {
              summaries.mockRestore();
              rows.mockRestore();
            }
          }
      });
    }
  }
});

test("independent data-range acquisitions claim type markers by key", async () => {
  const relevant = ([subject, predicate]) =>
    subject.term.termType === "BlankNode" &&
    subject.term.value.endsWith("_a_x") &&
    predicate?.term.value === rdf + "type";
  const knownMarkers = [
    "http://www.w3.org/2000/01/rdf-schema#Datatype",
    owl + "DataRange",
  ];
  for (const width of [32, 64, 128]) {
    let expectedRule;
    for (const proof of [false, true]) {
      const item = control(
        "targeted-range-type-claims",
        independentRangeInput(width, true),
        proof ? ":r a swrl:Imp ." : "",
      );
      await withReader(item, async (entries, _, source) => {
        for (const entry of entries)
          for (const managed of [false, true]) {
            const exact = jest.spyOn(JavaRdfPending.prototype, "exact");
            const rows = jest.spyOn(
              JavaRdfPending.prototype,
              "constructorValues",
            );
            try {
              const ontology = await loadAtLimit(
                entry,
                source,
                { loadAnnotationAxioms: false },
                managed,
              );
              const rule = [...ontology.getAxiomsByType("SWRLRule")].find(
                (item) => item.body.length,
              );
              expect(rule.body).toHaveLength(width);
              if (!expectedRule) expectedRule = rule.toStructuralTuple();
              else expect(rule.toStructuralTuple()).toEqual(expectedRule);
              expect(
                ontology.getAxiomsByType("OWLClassAssertionAxiom").size,
              ).toBe(width);
              expect(rows.mock.calls.filter(relevant)).toEqual([]);
              const probes = exact.mock.calls.filter(
                (args) =>
                  relevant(args) && knownMarkers.includes(args[2].term.value),
              );
              expect(probes).toHaveLength(2 * width);
              expect(probes.every(([, , , consume]) => consume)).toBe(true);
            } finally {
              exact.mockRestore();
              rows.mockRestore();
            }
          }
      });
    }
  }
});

test("a keyed marker probe observes cancellation before further claims", async () => {
  const item = control(
    "targeted-range-type-cancellation",
    independentRangeInput(32, true),
  );
  await withReader(item, async (entries, _, source) => {
    for (const entry of entries)
      for (const managed of [false, true]) {
        const controller = new AbortController();
        const reason = new Error("cancel during keyed marker claim");
        const native = JavaRdfPending.prototype.exact;
        const spy = jest
          .spyOn(JavaRdfPending.prototype, "exact")
          .mockImplementation(function (subject, predicate, object, consume) {
            if (
              predicate.term.value === rdf + "type" &&
              object.term.value ===
                "http://www.w3.org/2000/01/rdf-schema#Datatype"
            )
              controller.abort(reason);
            return native.call(this, subject, predicate, object, consume);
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

test("cancellation during an optional typed proof prevents publication", async () => {
  const item = control(
    "bounded-proof-abort",
    "@prefix swrl: <http://www.w3.org/2003/11/swrl#>. :v a swrl:Variable .",
    "_:x a rdfs:Datatype; owl:datatypeComplementOf :D, :E . :r a swrl:Imp .",
    "_:s a swrl:Imp; swrl:body ([a swrl:ClassAtom; swrl:classPredicate [owl:onProperty :p; owl:someValuesFrom _:x]; swrl:argument1 :v]) .",
  );
  await withReader(item, async (entries, _, source) => {
    for (const entry of entries)
      for (const managed of [false, true]) {
        const controller = new AbortController();
        const reason = new Error("cancel during optional typed proof");
        const operation = JavaRdfPending.prototype.constructorOccurrence;
        const spy = jest
          .spyOn(JavaRdfPending.prototype, "constructorOccurrence")
          .mockImplementation(function (subject, predicate, kind) {
            if (predicate.term.value === owl + "datatypeComplementOf")
              controller.abort(reason);
            return operation.call(this, subject, predicate, kind);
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

test.each(["unionOf", "intersectionOf"])(
  "private singleton data %s survives an ordinary RDF save and reload",
  async (predicate) => {
    const {
      OWLManager,
      OWLDocumentFormats,
      StringDocumentSource,
      StringDocumentTarget,
    } = api;
    const manager = OWLManager.createOWLOntologyManager(java);
    const item = control(
      "singleton-data-storage",
      ":D a rdfs:Datatype; owl:equivalentClass [a rdfs:Datatype; owl:" +
        predicate +
        " (xsd:string xsd:string)] .",
    );
    const ontology = await manager.loadOntologyFromOntologyDocument(
      new StringDocumentSource(item.text, {
        format: OWLDocumentFormats.TURTLE,
      }),
      java,
    );
    const structure = (value) =>
      [...value.getAxioms()].map((a) => a.toStructuralTuple());
    for (const format of [
      OWLDocumentFormats.TURTLE,
      OWLDocumentFormats.RDF_XML,
    ]) {
      const target = new StringDocumentTarget();
      await manager.saveOntology(ontology, format, target);
      const restored = await OWLManager.createOWLOntologyManager(
        java,
      ).loadOntologyFromOntologyDocument(
        new StringDocumentSource(target.toString(), { format }),
        java,
      );
      sameMembers(structure(restored), structure(ontology));
    }
  },
);

test("a supplied factory receives both validated data-union operands through its own method", async () => {
  const { OWLDataFactory, OWLOntologyLoaderConfiguration } = api;
  const operands = [];
  class SuppliedFactory extends OWLDataFactory {
    getOWLDataUnionOf(values) {
      operands.push(...values);
      return super.getOWLDataUnionOf(values);
    }
  }
  const item = control(
    "supplied-native-subclass",
    ":D a rdfs:Datatype; owl:equivalentClass [a rdfs:Datatype; owl:unionOf (xsd:string xsd:string)] .",
  );
  await withReader(item, async (entries, _, source) => {
    for (const { request, transport } of entries) {
      const configuration = new OWLOntologyLoaderConfiguration(java);
      const { dataset, baseIRI } = await createTurtleSyntaxAdapter().parse(
        source(request, transport, [7], []),
        configuration,
      );
      try {
        await expect(
          new RdfToOwlTranslator({
            dataFactory: new SuppliedFactory(java),
          }).translate(dataset, {
            configuration,
            baseIRI,
            documentIRI: request.documentIRI,
          }),
        ).rejects.toMatchObject({
          code: "UNSUPPORTED_CONSTRUCT",
          construct: owl + "unionOf",
        });
      } finally {
        dataset.release();
      }
    }
  });
  expect(operands.map((operand) => operand.toStructuralTuple())).toEqual(
    Array(4).fill(dt(string)),
  );
});

test("the RDF writers still refuse a private singleton data union within a rule", async () => {
  const {
    OWLManager,
    OWLDocumentFormats,
    StringDocumentSource,
    StringDocumentTarget,
  } = api;
  const manager = OWLManager.createOWLOntologyManager(java);
  const item = control(
    "singleton-rule-writer",
    sharedRule,
    ":q a owl:DatatypeProperty .",
    "_:s owl:onProperty :q; owl:someValuesFrom [a rdfs:Datatype; owl:unionOf (xsd:string xsd:string)] .",
  );
  const ontology = await manager.loadOntologyFromOntologyDocument(
    new StringDocumentSource(item.text, { format: OWLDocumentFormats.TURTLE }),
    java,
  );
  expect(
    [...ontology.getAxiomsByType("SWRLRule")][0].body[0].predicate.filler
      .operands,
  ).toHaveLength(1);
  for (const format of [
    OWLDocumentFormats.TURTLE,
    OWLDocumentFormats.RDF_XML,
  ]) {
    const target = new StringDocumentTarget();
    await expect(
      manager.saveOntology(ontology, format, target),
    ).rejects.toMatchObject({
      reason: "ONTOLOGY_NOT_REPRESENTABLE",
    });
    expect(target.toString()).toBe("");
  }
});

const pluralProperties =
  ":p a owl:DatatypeProperty . :q a owl:DatatypeProperty .";
const pluralRestriction =
  "_:s a owl:Restriction; owl:onProperties (:p :q); owl:someValuesFrom xsd:string .";
const errorIRI = expect.stringMatching(
  /^http:\/\/org\.semanticweb\.owlapi\/error#Error\d+$/u,
);
const recoveryClass = ["OWLClass", ["IRI", errorIRI]];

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
        [declare(dp("p")), declare(dp("q")), classAtom(recoveryClass)],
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
      ax("ObjectPropertyRange", op("p"), recoveryClass),
      ax("SubObjectPropertyOf", op("p"), op("other")),
    ],
  ],
  [
    "subclass",
    pluralProperties +
      " :C rdfs:subClassOf [ a owl:Restriction; owl:onProperties (:p :q); owl:someValuesFrom xsd:string ] .",
    [declare(dp("p")), declare(dp("q")), sub(recoveryClass)],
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

const restrictionRule = (owner, predicate) =>
  `${owner} a swrl:Imp; swrl:body ([a swrl:ClassAtom; swrl:classPredicate ${predicate}; swrl:argument1 :v]).`;
const cardinalityRules = (owner, type, predicate, fields) =>
  control(
    "cardinality-two-rule-orders",
    "@prefix swrl: <http://www.w3.org/2003/11/swrl#>. :v a swrl:Variable .",
    restrictionRule(":r", predicate),
    restrictionRule(owner, "_:i"),
    ":q a owl:" +
      type +
      " . _:i a owl:Restriction; owl:onProperty :q; " +
      fields +
      " .",
  );

async function checkRows(item, check, mode = "compatible") {
  await withReader(
    item,
    async (entries, direct, _, manager) => {
      for (const entry of entries)
        for (const row of [await direct(entry), await manager(entry)])
          check(row);
    },
    mode,
  );
}

test.each([
  ['"invalid"', false],
  ['"invalid", (:q :t)', true],
  ['(:q :t), "invalid"', true],
])(
  "legacy chain selects a typed resource head from %s",
  async (heads, mixed) => {
    const item = control(
      "legacy-chain-typed-head",
      ":p a owl:ObjectProperty . :s owl:propertyChain " +
        heads +
        "; rdfs:subPropertyOf :p .",
    );
    await checkRows(item, (row) => {
      if (!mixed) {
        expect(row.failure).toMatchObject({
          code: "OWL_SYNTAX_ERROR",
          message:
            "Expected exactly one RDF triple for " + owl + "propertyChain",
        });
        return;
      }
      expect(row.failure).toBeNull();
      sameMembers(row.axioms, [
        declare(op("p")),
        ax("SubPropertyChainOf", [op("q"), op("t")], op("p")),
        ax(
          "AnnotationAssertion",
          entity("AnnotationProperty", owl + "propertyChain"),
          iri("s"),
          typedString("invalid"),
        ),
      ]);
      expect(row.unparsed).toEqual([]);
    });
  },
);

test.each([
  ["2147483647", 2_147_483_647],
  ["2147483648", 0],
  ["9007199254740991", 0],
  ["9007199254740992", 0],
])(
  "selected Java cardinality converts %s after validation",
  async (lexical, count) => {
    const item = control(
      "java-int-cardinality",
      ':q a owl:ObjectProperty . :C rdfs:subClassOf [a owl:Restriction; owl:onProperty :q; owl:minCardinality "' +
        lexical +
        '"^^xsd:nonNegativeInteger] .',
    );
    await checkRows(item, (row) => {
      expect(row.failure).toBeNull();
      sameMembers(row.axioms, [
        declare(op("q")),
        sub(["OWLObjectMinCardinality", count, op("q"), cls(thing)]),
      ]);
      expect(row.unparsed).toEqual([]);
    });
  },
);

test.each([
  ["2147483647", 2_147_483_647],
  ["2147483648", 0],
  ["0002147483648", 0],
  ["+2", 2],
  ["+2147483647", 2_147_483_647],
  ["+2147483648", 0],
  ["+0002147483648", 0],
  ["-0", 0],
  ["0000000000000042", 42],
  [" 42 ", 42],
  ["9".repeat(100), 0],
])(
  "selected Java string minimum %s keeps signed conversion",
  async (lexical, count) => {
    const item = control(
      "java-string-minimum",
      ':q a owl:ObjectProperty . :C rdfs:subClassOf [owl:onProperty :q; owl:minCardinality "' +
        lexical +
        '"] .',
    );
    await checkRows(item, (row) => {
      expect(row.failure).toBeNull();
      sameMembers(row.axioms, [
        declared,
        sub(["OWLObjectMinCardinality", count, op(), cls(thing)]),
      ]);
      expect(row.unparsed).toEqual([]);
    });
  },
);

test.each(["4x", "+2x", "+", "-1", "-2"])(
  "Java string minimum %s is not overflow",
  async (lexical) => {
    const item = control(
      "java-ineligible-minimum",
      ':q a owl:ObjectProperty . :C rdfs:subClassOf [owl:onProperty :q; owl:minCardinality "' +
        lexical +
        '"] .',
    );
    await checkRows(item, (row) => {
      if (lexical.startsWith("-")) {
        expect(row.failure).toMatchObject({ code: "OWL_SYNTAX_ERROR" });
        return;
      }
      expect(row.failure).toBeNull();
      sameMembers(row.axioms, [
        declared,
        sub(recoveryClass),
        ax(
          "AnnotationAssertion",
          entity("AnnotationProperty", owl + "minCardinality"),
          expect.arrayContaining(["OWLAnonymousIndividual"]),
          typedString(lexical),
        ),
      ]);
      expect(row.unparsed).toEqual([]);
    });
  },
);

const integer = "http://www.w3.org/2001/XMLSchema#integer";
test.each(
  ["unionOf", "intersectionOf"].flatMap((predicate) => [
    [predicate, '(:D "e")', 2, null],
    [predicate, '("e" :D)', 2, null],
    [predicate, "(:D owl:Thing)", 2, null],
    [predicate, '(xsd:string xsd:integer "f")', 3, [integer, string]],
    [predicate, '("f" xsd:integer xsd:string)', 3, [integer, string]],
    [predicate, '(xsd:string "f" xsd:string)', 3, [string]],
    [predicate, "(xsd:string xsd:integer)", 2, [integer, string]],
    [predicate, '(xsd:string "f")', 2, [string]],
    [predicate, '("f" xsd:string)', 2, [string]],
  ]),
)(
  "Java %s decodes the typed members of %s and charges every cell",
  async (predicate, members, length, datatypes) => {
    const data = datatypes !== null;
    const mode = predicate === "unionOf" ? "UnionOf" : "IntersectionOf";
    const owner = data ? "D" : "C";
    const left = data
      ? "a rdfs:Datatype; owl:equivalentClass [a rdfs:Datatype; owl:"
      : "a owl:Class; owl:";
    const item = control(
      "typed-boolean-members",
      ":" +
        owner +
        " " +
        left +
        predicate +
        " " +
        members +
        (data ? "] ." : " ."),
    );
    const expression = [
      "OWL" + (data ? "Data" : "Object") + mode,
      datatypes ? datatypes.map(dt) : [cls(thing), cls("D")],
    ];
    const expected = data
      ? [declare(dt(owner)), ax("DatatypeDefinition", dt(owner), expression)]
      : [
          declare(cls(owner)),
          ax("EquivalentClasses", [cls(owner), expression]),
        ];
    await withReader(item, async (entries, _, source) => {
      for (const entry of entries)
        for (const managed of [false, true]) {
          await expect(
            loadAtLimit(
              entry,
              source,
              { maxRdfListLength: length - 1 },
              managed,
            ),
          ).rejects.toMatchObject({
            code: "RESOURCE_LIMIT_EXCEEDED",
            resource: "maxRdfListLength",
            observed: length,
            limit: length - 1,
          });
          const ontology = await loadAtLimit(
            entry,
            source,
            {
              maxRdfListLength: length,
              ...(datatypes?.length === 1 && { maxExpressionDepth: 1 }),
            },
            managed,
            (metadata) => expect(metadata.getUnparsedTriples()).toEqual([]),
          );
          sameMembers(
            [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
            expected,
          );
          if (data && members.includes('"')) {
            const definition = [...ontology.getAxioms()].find(
              (axiom) => axiom.kind === "OWLDatatypeDefinitionAxiom",
            );
            expect(readSourceArity(definition.dataRange)).toEqual({
              field: "operands",
              minimum: 2,
              originalCount: length,
            });
            await expect(
              loadAtLimit(entry, source, { maxExpressionDepth: 0 }, managed),
            ).rejects.toMatchObject({
              code: "RESOURCE_LIMIT_EXCEEDED",
              resource: "maxExpressionDepth",
              observed: 1,
              limit: 0,
            });
            if (!managed && length === 2) {
              const foreign = new (class extends api.OWLDataFactory {})(java);
              await expect(
                loadAtLimit(entry, source, {}, false, undefined, foreign),
              ).rejects.toMatchObject({
                code: "UNSUPPORTED_CONSTRUCT",
                construct: owl + predicate,
              });
            }
          }
        }
    });
  },
);

test.each(
  ["unionOf", "intersectionOf"].flatMap((predicate) => [
    [predicate, "(xsd:string)"],
    [predicate, '("a" "b")'],
  ]),
)(
  "Java %s still rejects an undersized typed list %s",
  async (predicate, members) => {
    const item = control(
      "typed-boolean-member-arity",
      ":D a rdfs:Datatype; owl:equivalentClass [a rdfs:Datatype; owl:" +
        predicate +
        " " +
        members +
        "] .",
    );
    await checkRows(item, (row) =>
      expect(row.failure).toMatchObject({ code: "OWL_SYNTAX_ERROR" }),
    );
  },
);

test.each([
  [
    "rdfs:domain",
    ax("AnnotationPropertyDomain", entity("AnnotationProperty", "y"), iri("A")),
  ],
  ["owl:inverseOf", ax("InverseObjectProperties", [op("A"), op("y")])],
  [
    "owl:propertyChainAxiom",
    ax("SubPropertyChainOf", [op("h"), op("j")], op("y")),
  ],
])(
  "ordinary %s transfers the domain class before a later existential",
  async (predicate, link) => {
    const chain = predicate === "owl:propertyChainAxiom";
    const target = chain ? "_:a" : ":A";
    const domain = chain
      ? ["OWLObjectOneOf", [entity("NamedIndividual", "B")]]
      : cls("A");
    for (const explicit of [false, true]) {
      const item = control(
        "inherited-guard",
        ":x a owl:ObjectProperty; rdfs:domain " + target + " .",
        ":y a rdfs:Datatype; " + predicate + " " + target + " .",
        ":C rdfs:subClassOf [owl:onProperty :p; owl:someValuesFrom :y] .",
        ...(chain ? ["_:a rdf:first :h; rdf:rest (:j); owl:oneOf (:B) ."] : []),
        ...(explicit ? [target + " a owl:Class ."] : []),
      );
      await checkRows(item, (row) => {
        expect(row.failure).toBeNull();
        sameMembers(row.axioms, [
          declare(op("x")),
          declare(dt("y")),
          ...(explicit && !chain ? [declare(cls("A"))] : []),
          ax("ObjectPropertyDomain", op("x"), domain),
          link,
          sub(objectSome("y", op("p"))),
        ]);
        expect(row.unparsed).toEqual([]);
      });
    }
  },
);

const xsdNamespace = "http://www.w3.org/2001/XMLSchema#";
const minLengthOne = ["OWLLiteral", "1", "", dt(xsdNamespace + "integer")];
const restricted = (base) => [
  "OWLDatatypeRestriction",
  base,
  [["OWLFacetRestriction", iri(xsdNamespace + "minLength"), minLengthOne]],
];
const facetList = "owl:withRestrictions ([xsd:minLength 1])";

test.each([
  ['(:a "b")', ["a"]],
  ['("b" :a)', ["a"]],
  ["(:a :b)", ["a", "b"]],
  ['("b")', []],
  ['("abc" :E)', null],
  ['(:E "abc")', null],
  ['("abc" "def")', null],
  ["(:E)", null],
])(
  "a Java enumeration charges all physical members of %s",
  async (members, individuals) => {
    const item = control(
      "java-oneOf",
      (individuals
        ? ":C rdfs:subClassOf ["
        : ":D a rdfs:Datatype; owl:equivalentClass [a rdfs:Datatype; ") +
        "owl:oneOf " +
        members +
        "] .",
    );
    if (members === "(:E)") {
      await checkRows(item, (row) =>
        expect(row.failure).toMatchObject({ code: "OWL_SYNTAX_ERROR" }),
      );
      return;
    }
    const expected = individuals
      ? [
          sub([
            "OWLObjectOneOf",
            individuals.map((name) => entity("NamedIndividual", name)),
          ]),
        ]
      : [
          declare(dt("D")),
          ax("DatatypeDefinition", dt("D"), [
            "OWLDataOneOf",
            (members.includes("def") ? ["abc", "def"] : ["abc"]).map(
              typedString,
            ),
          ]),
        ];
    const length = members.includes(" ") ? 2 : 1;
    await withReader(item, async (entries, _, source) => {
      for (const entry of entries)
        for (const managed of [false, true]) {
          await expect(
            loadAtLimit(
              entry,
              source,
              { maxRdfListLength: length - 1 },
              managed,
            ),
          ).rejects.toMatchObject({
            code: "RESOURCE_LIMIT_EXCEEDED",
            resource: "maxRdfListLength",
            observed: length,
          });
          const ontology = await loadAtLimit(
            entry,
            source,
            { maxRdfListLength: length },
            managed,
            (metadata) => expect(metadata.getUnparsedTriples()).toEqual([]),
          );
          sameMembers(
            [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
            expected,
          );
        }
    });
  },
);

test.each([
  ["_:f", 'xsd:minLength 1; rdf:value "test"', rdf + "value"],
  [":f", 'xsd:minLength 1; rdf:value "test"', rdf + "value"],
  [":f", "xsd:minLength 1", null],
  ["_:f", "xsd:minLength 1; xsd:maxLength 3", xsdNamespace + "maxLength"],
  ["_:f", "xsd:maxLength 3; xsd:minLength 1", xsdNamespace + "maxLength"],
  ["_:f _:f", "xsd:minLength 1", null],
  ['_:f "skipped"', "xsd:minLength 1", null],
])(
  "listed Java facet %s takes the first applicable field from %s",
  async (members, fields, remaining) => {
    const item = control(
      "java-listed-facet",
      ":D a rdfs:Datatype; owl:equivalentClass [a rdfs:Datatype; owl:onDatatype xsd:string; owl:withRestrictions (" +
        members +
        ")] . " +
        members.split(" ")[0] +
        " " +
        fields +
        " .",
    );
    await checkRows(item, (row) => {
      expect(row.failure).toBeNull();
      sameMembers(row.axioms, [
        declare(dt("D")),
        ax("DatatypeDefinition", dt("D"), restricted(dt(string))),
        ...(remaining
          ? [
              ax(
                "AnnotationAssertion",
                entity("AnnotationProperty", remaining),
                members === ":f"
                  ? iri("f")
                  : expect.arrayContaining(["OWLAnonymousIndividual"]),
                remaining === rdf + "value"
                  ? typedString("test")
                  : ["OWLLiteral", "3", "", dt(integer)],
              ),
            ]
          : []),
      ]);
      expect(row.unparsed).toEqual([]);
    });
  },
);

test.each([
  ["_:f", "xsd:minLength 1; xsd:maxLength 3", "maxLength", "3"],
  ["_:f", "xsd:maxLength 3; xsd:minLength 1", "maxLength", "3"],
  [":f", "xsd:minLength 1, 2", "minLength", "2"],
])(
  "repeated listed facet %s consumes a remaining literal from %s at each cell",
  async (owner, fields, facet, value) => {
    const item = control(
      "java-repeated-facet",
      `:D a rdfs:Datatype; owl:equivalentClass [a rdfs:Datatype; owl:onDatatype xsd:string; owl:withRestrictions (${owner} ${owner})] .`,
      `${owner} ${fields} .`,
    );
    const expected = restricted(dt(string));
    const second = [
      "OWLFacetRestriction",
      iri(xsdNamespace + facet),
      ["OWLLiteral", value, "", dt(integer)],
    ];
    if (facet === "maxLength") expected[2].unshift(second);
    else expected[2].push(second);
    await checkRows(item, (row) => {
      expect(row.failure).toBeNull();
      sameMembers(row.axioms, [
        declare(dt("D")),
        ax("DatatypeDefinition", dt("D"), expected),
      ]);
      expect(row.unparsed).toEqual([]);
    });
  },
);

test.each([false, true])(
  "a nested onDatatype base owes child depth, declared=%s",
  async (typed) => {
    const item = control(
      "nested-base",
      ...(typed ? [":A a rdfs:Datatype ."] : []),
      ":D a rdfs:Datatype; owl:equivalentClass [a rdfs:Datatype; owl:unionOf (xsd:string [owl:onDatatype :A; " +
        facetList +
        "])] .",
    );
    const base = typed ? dt("A") : ["OWLDatatype", ["IRI", errorIRI]];
    const expected = [
      ...(typed ? [declare(dt("A"))] : []),
      declare(dt("D")),
      ax("DatatypeDefinition", dt("D"), [
        "OWLDataUnionOf",
        [dt(string), restricted(base)],
      ]),
    ];
    // Inspect the load directly. The separate OWL 2 DL profile check rejects
    // restrictions on a non-built-in datatype after reconstruction succeeds.
    await withReader(item, async (entries, _, source) => {
      for (const entry of entries)
        for (const managed of [false, true]) {
          await expect(
            loadAtLimit(entry, source, { maxExpressionDepth: 1 }, managed),
          ).rejects.toMatchObject({
            code: "RESOURCE_LIMIT_EXCEEDED",
            resource: "maxExpressionDepth",
            observed: 2,
          });
          const accepted = await loadAtLimit(
            entry,
            source,
            { maxExpressionDepth: 2 },
            managed,
            (metadata) => expect(metadata.getUnparsedTriples()).toEqual([]),
          );
          sameMembers(
            [...accepted.getAxioms()].map((a) => a.toStructuralTuple()),
            expected,
          );
        }
    });
  },
);

const blankTerm = expect.objectContaining({ termType: "BlankNode" });
const authoredS = expect.objectContaining({
  termType: "BlankNode",
  value: expect.stringMatching(/_a_s$/u),
});
test.each([
  ["string", "normalizedString", false],
  ["normalizedString", "string", false],
  ["string", "normalizedString", true],
])(
  "onDatatype selects %s and leaves %s, prior complement=%s",
  async (first, other, prior) => {
    const item = control(
      "selected-base",
      "_:s a rdfs:Datatype; " +
        (prior ? "owl:datatypeComplementOf xsd:string; " : "") +
        "owl:onDatatype xsd:" +
        first +
        ", xsd:" +
        other +
        "; " +
        facetList +
        " .",
      ":D a rdfs:Datatype; owl:equivalentClass _:s .",
      ...(prior ? [":E a rdfs:Datatype; owl:equivalentClass _:s ."] : []),
    );
    await checkRows(item, (row) => {
      expect(row.failure).toBeNull();
      sameMembers(row.axioms, [
        declare(dt("D")),
        ...(prior
          ? [
              declare(dt("E")),
              ax("DatatypeDefinition", dt("D"), dataComplement),
            ]
          : []),
        ax(
          "DatatypeDefinition",
          dt(prior ? "E" : "D"),
          restricted(dt(xsdNamespace + first)),
        ),
      ]);
      expect(row.unparsed).toEqual([
        {
          subject: authoredS,
          predicate: named(owl + "onDatatype"),
          object: named(xsdNamespace + other),
        },
      ]);
    });
  },
);

test("anonymous onDatatype keeps the owner's callback IRI and leaves the child and facets", async () => {
  const item = control(
    "anonymous-base",
    "_:s a rdfs:Datatype; owl:onDatatype [a rdfs:Datatype; owl:datatypeComplementOf xsd:string]; " +
      facetList +
      " .",
    ":D a rdfs:Datatype; owl:equivalentClass _:s .",
  );
  await checkRows(item, (row) => {
    expect(row.failure).toBeNull();
    sameMembers(row.axioms, [
      declare(dt("D")),
      ax("DatatypeDefinition", dt("D"), dt("_:genid-nodeid-_:s")),
      ax(
        "AnnotationAssertion",
        entity("AnnotationProperty", xsdNamespace + "minLength"),
        expect.arrayContaining(["OWLAnonymousIndividual"]),
        minLengthOne,
      ),
    ]);
    sameMembers(row.unparsed, [
      {
        subject: authoredS,
        predicate: named(owl + "withRestrictions"),
        object: blankTerm,
      },
      {
        subject: blankTerm,
        predicate: named(owl + "datatypeComplementOf"),
        object: named(string),
      },
    ]);
  });
});

// The named rule validates the authored restriction. The blank rule consumes
// it. Its label changes Java visit order while the source order stays fixed.
const maxJavaInt = 2_147_483_647;
const aboveJavaInt = maxJavaInt + 1;
test.each([
  ["_:s", aboveJavaInt, [0, aboveJavaInt]],
  ["_:q", aboveJavaInt, [aboveJavaInt]],
  [null, aboveJavaInt, [aboveJavaInt]],
  ["_:s", maxJavaInt, [maxJavaInt]],
  ["_:q", maxJavaInt, [maxJavaInt, maxJavaInt]],
  [null, maxJavaInt, [maxJavaInt]],
])(
  "supplied factory validates the authored minimum with consuming owner %s and value %i",
  async (owner, value, expectedCalls) => {
    const item = {
      id: "shared-typed-minimum",
      format: "turtle",
      text:
        prefixes +
        "@prefix swrl: <http://www.w3.org/2003/11/swrl#>. :v a swrl:Variable . :q a owl:ObjectProperty . " +
        restrictionRule(":r", "_:i") +
        (owner ? " " + restrictionRule(owner, "_:i") : "") +
        ` _:i a owl:Restriction; owl:onProperty :q; owl:minCardinality "${value}"^^xsd:nonNegativeInteger .`,
    };
    await withReader(item, async (entries, _, source) => {
      for (const entry of entries)
        for (const managed of [false, true]) {
          const calls = [];
          const refused = new RangeError("Minimum exceeds the factory limit");
          class BoundedFactory extends api.OWLDataFactory {
            getOWLObjectMinCardinality(count, property, filler) {
              calls.push(count);
              if (count > maxJavaInt) throw refused;
              return super.getOWLObjectMinCardinality(count, property, filler);
            }
          }
          const result = loadAtLimit(
            entry,
            source,
            { loadAnnotationAxioms: false },
            managed,
            (metadata) => expect(metadata.getUnparsedTriples()).toEqual([]),
            new BoundedFactory(java),
          );
          if (value === aboveJavaInt) {
            await expect(result).rejects.toBe(refused);
          } else {
            const ontology = await result;
            const expected = [declared, ["SWRLRule", [], [], []]];
            if (owner)
              expected.push(
                classAtom(["OWLObjectMinCardinality", value, op(), cls(thing)]),
              );
            sameMembers(
              [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
              expected,
            );
          }
          expect(calls).toEqual(expectedCalls);
        }
    });
  },
);

test.each([
  ["ObjectProperty", 'owl:minCardinality "2147483648"'],
  ["ObjectProperty", 'owl:someValuesFrom [a owl:Class; owl:oneOf (:a "b")]'],
  [
    "DatatypeProperty",
    'owl:someValuesFrom [a rdfs:Datatype; owl:oneOf ("abc" :E)]',
  ],
  [
    "DatatypeProperty",
    'owl:someValuesFrom [a rdfs:Datatype; owl:onDatatype xsd:string; owl:withRestrictions ([xsd:minLength 1; rdf:value "test"])]',
  ],
])("consuming %s recovery cannot certify detached %s", async (type, fields) => {
  for (const owner of ["_:s", "_:q"]) {
    const item = cardinalityRules(owner, type, "_:i", fields);
    await checkRows(
      item,
      (row) => {
        expect(row.failure).toMatchObject({ code: "OWL_SYNTAX_ERROR" });
      },
      "noAnn",
    );
  }
});

test.each(['[rdf:value "test"]', '"skipped"'])(
  "a listed Java facet without a retained constraint remains unsupported for %s",
  async (member) => {
    const item = control(
      "java-empty-listed-facet",
      ":D a rdfs:Datatype; owl:equivalentClass [a rdfs:Datatype; owl:onDatatype xsd:string; owl:withRestrictions (" +
        member +
        ")] .",
    );
    await checkRows(item, (row) => {
      expect(row.failure).toMatchObject({ code: "OWL_SYNTAX_ERROR" });
    });
  },
);

test.each(["_:s", "_:q"])(
  "detached validation for %s still counts both authored onDatatype operands",
  async (owner) => {
    const item = cardinalityRules(
      owner,
      "DatatypeProperty",
      "_:i",
      "owl:someValuesFrom [a rdfs:Datatype; owl:onDatatype xsd:string, xsd:normalizedString; " +
        facetList +
        "]",
    );
    await withReader(item, async (entries, _, source) => {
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
            predicate: owl + "onDatatype",
            observed: 2,
          });
    });
  },
);

const namedBooleans = [
  ["unionOf", "OWLObjectUnionOf"],
  ["intersectionOf", "OWLObjectIntersectionOf"],
];
test.each(namedBooleans)(
  "named %s makes only previously visited members available as classes",
  async (predicate, kind) => {
    for (const [owner, consumer, listed] of [
      ["C", "D", true],
      ["D", "C", true],
      ["C", "D", false],
    ]) {
      const item = control(
        "named-boolean-" + predicate,
        ":" +
          owner +
          " a owl:Class; owl:" +
          predicate +
          " (" +
          (listed ? "xsd:string" : ":Y") +
          " :X) .",
        ":" +
          consumer +
          " rdfs:subClassOf [owl:onProperty :p; owl:someValuesFrom xsd:string] .",
      );
      const members = listed ? [cls(string), cls("X")] : [cls("X"), cls("Y")];
      const filler =
        listed && owner === "C"
          ? objectSome(string, op("p"))
          : ["OWLDataSomeValuesFrom", [dp("p")], dt(string)];
      const expected = [
        declare(cls(owner)),
        ax("EquivalentClasses", [cls(owner), [kind, members]]),
        sub(filler, consumer),
      ];
      for (const mode of ["compatible", "noAnn"])
        await withReader(
          item,
          async (entries, direct, _, manager) => {
            const build = jest.spyOn(
              api.OWLDataFactory.prototype,
              "get" + kind,
            );
            try {
              for (const entry of entries)
                for (const read of [direct, manager]) {
                  build.mockClear();
                  const row = await read(entry);
                  expect(row.failure).toBeNull();
                  expect(build).toHaveBeenCalledTimes(1);
                  sameMembers(row.axioms, expected);
                  expect(row.unparsed).toEqual([]);
                }
            } finally {
              build.mockRestore();
            }
          },
          mode,
        );
    }
  },
);

test.each([true, false])(
  "named union snapshot rejects incompatible data-list reuse, consumed=%s",
  async (consumed) => {
    const first = consumed
      ? "([owl:onProperty :p; owl:someValuesFrom [a rdfs:Datatype; owl:unionOf (:C xsd:string)]] :X)"
      : "(:X :Y)";
    const item = control(
      consumed ? "snapshot-consumed" : "snapshot-live",
      ":C a owl:Class; owl:unionOf " + first + ", (xsd:integer xsd:boolean) .",
    );
    // Both released routes refuse this generated head after its acquisition
    // as a data list. A stale event alone is not a missing physical link.
    if (consumed)
      return checkRows(item, (row) => {
        expect(row.failure).toMatchObject({
          code: "OWL_SYNTAX_ERROR",
          syntaxError: true,
          phase: "reconstruction",
        });
      });
    const bool = xsdNamespace + "boolean";
    const integer = xsdNamespace + "integer";
    const equivalent = (members) =>
      ax("EquivalentClasses", [cls("C"), ["OWLObjectUnionOf", members]]);
    const expected = [
      equivalent([cls("X"), cls("Y")]),
      equivalent([cls(bool), cls(integer)]),
    ];
    await checkRows(item, (row) => {
      expect(row.failure).toBeNull();
      sameMembers(row.axioms, [declare(cls("C")), ...expected]);
      expect(row.unparsed).toEqual([]);
    });
  },
);

test.each([
  ["C", "D", "xsd:string", objectSome(string, op("p"))],
  ["D", "C", "xsd:string", ["OWLDataSomeValuesFrom", [dp("p")], dt(string)]],
  ["C", "D", ":Y", ["OWLDataSomeValuesFrom", [dp("p")], dt(string)]],
])(
  "disjointWith on %s admits its union at the owner visit, complement=%s member=%s",
  async (owner, consumer, member, filler) => {
    const item = control(
      "disjoint-member-order",
      ":" + owner + " owl:disjointWith [owl:unionOf (" + member + " :X)] .",
      ":" +
        consumer +
        " owl:complementOf [owl:onProperty :p; owl:someValuesFrom xsd:string] .",
    );
    const members =
      member === "xsd:string" ? [cls(string), cls("X")] : [cls("X"), cls("Y")];
    const expected = [
      ax("DisjointClasses", [cls(owner), ["OWLObjectUnionOf", members]]),
      ax("EquivalentClasses", [cls(consumer), complement(filler)]),
    ];
    await withReader(item, async (entries, direct, source, manager) => {
      for (const entry of entries)
        for (const managed of [false, true]) {
          const row = await (managed ? manager : direct)(entry);
          expect(row.failure).toBeNull();
          sameMembers(row.axioms, expected);
          expect(row.unparsed).toEqual([]);
          await expect(
            loadAtLimit(entry, source, { maxRdfListLength: 1 }, managed),
          ).rejects.toMatchObject({
            code: "RESOURCE_LIMIT_EXCEEDED",
            resource: "maxRdfListLength",
            limit: 1,
            observed: 2,
          });
          const accepted = await loadAtLimit(
            entry,
            source,
            { maxRdfListLength: 2 },
            managed,
            (metadata) => expect(metadata.getUnparsedTriples()).toEqual([]),
          );
          sameMembers(
            [...accepted.getAxioms()].map((a) => a.toStructuralTuple()),
            expected,
          );
        }
    });
  },
);

test.each(["complementOf", "disjointUnionOf"])(
  "named %s establishes member evidence at the owner visit",
  async (predicate) => {
    const disjoint = predicate === "disjointUnionOf";
    for (const [owner, consumer, listed] of [
      ["C", "D", true],
      ["D", "C", true],
      ["C", "D", false],
    ]) {
      const list = listed ? "(xsd:string :X)" : "(:Y :X)";
      const item = control(
        "named-" + predicate,
        ":" +
          owner +
          " owl:" +
          predicate +
          " " +
          (disjoint ? list : "[owl:unionOf " + list + "]") +
          " .",
        ":" +
          consumer +
          " rdfs:subClassOf [owl:onProperty :p; owl:someValuesFrom xsd:string] .",
      );
      const members = listed ? [cls(string), cls("X")] : [cls("X"), cls("Y")];
      const filler =
        listed && owner === "C"
          ? objectSome(string, op("p"))
          : ["OWLDataSomeValuesFrom", [dp("p")], dt(string)];
      const expected = [
        sub(filler, consumer),
        disjoint
          ? ax("DisjointUnion", cls(owner), members)
          : ax("EquivalentClasses", [
              cls(owner),
              complement(["OWLObjectUnionOf", members]),
            ]),
      ];
      await checkRows(item, (row) => {
        expect(row.failure).toBeNull();
        sameMembers(row.axioms, expected);
        expect(row.unparsed).toEqual([]);
      });
    }
  },
);

test.each([
  ["complementOf", "[owl:unionOf (:B :X)]", 2],
  ["disjointUnionOf", "(:B :X)", 1],
])(
  "named %s charges list length and member depth independently",
  async (predicate, operand, depth) => {
    const item = control(
      "named-member-limits",
      ":C owl:" + predicate + " " + operand + " .",
    );
    await withReader(item, async (entries, _, source) => {
      for (const entry of entries)
        for (const managed of [false, true]) {
          for (const [resource, observed] of [
            ["maxRdfListLength", 2],
            ["maxExpressionDepth", depth],
          ])
            await expect(
              loadAtLimit(entry, source, { [resource]: observed - 1 }, managed),
            ).rejects.toMatchObject({
              code: "RESOURCE_LIMIT_EXCEEDED",
              resource,
              observed,
              limit: observed - 1,
            });
          const accepted = await loadAtLimit(
            entry,
            source,
            { maxRdfListLength: 2, maxExpressionDepth: depth },
            managed,
            (metadata) => expect(metadata.getUnparsedTriples()).toEqual([]),
          );
          sameMembers(
            [...accepted.getAxioms()].map((a) => a.toStructuralTuple()),
            predicate === "complementOf"
              ? [
                  ax("EquivalentClasses", [
                    cls("C"),
                    complement(["OWLObjectUnionOf", [cls("B"), cls("X")]]),
                  ]),
                ]
              : [ax("DisjointUnion", cls("C"), [cls("B"), cls("X")])],
          );
        }
    });
  },
);

test("a named complement reads a blank oneOf as individuals without adding class members", async () => {
  const item = control(
    "named-complement-enumeration",
    ":C owl:complementOf [owl:oneOf (xsd:string :X)] .",
    ":D rdfs:subClassOf [owl:onProperty :p; owl:someValuesFrom xsd:string] .",
  );
  await checkRows(item, (row) => {
    expect(row.failure).toBeNull();
    sameMembers(row.axioms, [
      ax("EquivalentClasses", [
        cls("C"),
        complement([
          "OWLObjectOneOf",
          [entity("NamedIndividual", string), entity("NamedIndividual", "X")],
        ]),
      ]),
      sub(["OWLDataSomeValuesFrom", [dp("p")], dt(string)], "D"),
    ]);
    expect(row.unparsed).toEqual([]);
  });
});

test.each(namedBooleans)(
  "named %s counts physical heads before nil normalization and consumption",
  async (predicate, kind) => {
    const input = (heads) =>
      control(
        "physical-named-head",
        ":C a owl:Class; owl:" + predicate + " " + heads + " .",
      );
    const alias = "<http://www.w3.org/2006/12/owl2#nil>";
    for (const heads of ["rdf:nil, " + alias, alias + ", rdf:nil"])
      await withReader(input(heads), async (entries, _, source) => {
        for (const entry of entries)
          for (const managed of [false, true])
            await expect(
              loadAtLimit(entry, source, {}, managed),
            ).rejects.toMatchObject({
              code: "OWL_SYNTAX_ERROR",
              predicate: owl + predicate,
              observed: 2,
            });
      });
    // Released Java refuses the empty operands. Preserve the JS normalization
    // of one physical nil, including an exact repeat, pending activation.
    const empty = cls(predicate === "intersectionOf" ? thing : owl + "Nothing");
    for (const heads of ["rdf:nil", "rdf:nil, rdf:nil", "(:B :X)"])
      await checkRows(input(heads), (row) => {
        expect(row.failure).toBeNull();
        sameMembers(row.axioms, [
          declare(cls("C")),
          ax(
            "EquivalentClasses",
            heads.startsWith("rdf:nil")
              ? [empty, cls("C")]
              : [cls("C"), [kind, [cls("B"), cls("X")]]],
          ),
        ]);
        expect(row.unparsed).toEqual([]);
      });
  },
);

test.each(namedBooleans)(
  "named %s charges its own physical list and nested class depth",
  async (predicate, kind) => {
    const item = control(
      "named-boolean-limits",
      ":C a owl:Class; owl:" + predicate + " (:B [owl:complementOf :X]) .",
    );
    const expected = [
      declare(cls("C")),
      ax("EquivalentClasses", [
        cls("C"),
        [kind, [cls("B"), complement(cls("X"))]],
      ]),
    ];
    await withReader(item, async (entries, _, source) => {
      for (const entry of entries)
        for (const managed of [false, true]) {
          for (const resource of ["maxRdfListLength", "maxExpressionDepth"])
            await expect(
              loadAtLimit(entry, source, { [resource]: 1 }, managed),
            ).rejects.toMatchObject({
              code: "RESOURCE_LIMIT_EXCEEDED",
              resource,
              limit: 1,
              observed: 2,
            });
          const accepted = await loadAtLimit(
            entry,
            source,
            { maxRdfListLength: 2, maxExpressionDepth: 2 },
            managed,
          );
          sameMembers(
            [...accepted.getAxioms()].map((a) => a.toStructuralTuple()),
            expected,
          );
        }
    });
  },
);

test.each([
  ["owl:Class", "_:s a owl:Class ."],
  ["rdfs:Class", "_:s a rdfs:Class ."],
  ["declaredAs", "_:s owl:declaredAs owl:Class ."],
  ["deprecated", "_:s a owl:DeprecatedClass ."],
  [
    "annotated",
    ":a owl:annotatedTarget owl:Class; owl:annotatedProperty rdf:type; owl:annotatedSource _:s, _:s .",
  ],
])(
  "effective anonymous class %s recovers once across assertion orders",
  async (marker, declaration) => {
    const residual =
      marker === "annotated"
        ? [
            pending("a", owl + "annotatedTarget", owl + "Class"),
            pending("a", owl + "annotatedProperty", rdf + "type"),
            {
              subject: named("a"),
              predicate: named(owl + "annotatedSource"),
              object: authoredS,
            },
          ]
        : [];
    const callback = "_:genid-nodeid-_:s";
    const legacy = marker === "declaredAs" || marker === "deprecated";
    for (const owner of ["i", "Z"]) {
      const links = [":D rdfs:subClassOf _:s .", ":" + owner + " a _:s ."];
      for (const order of [links, links.toReversed()]) {
        const item = control("anonymous-class", declaration, ...order);
        for (const mode of legacy ? ["compatible", "noAnn"] : ["compatible"])
          await checkRows(
            item,
            (row) => {
              expect(row.failure).toBeNull();
              const recovered = row.axioms.find(
                (a) => a[0] === "OWLClassAssertionAxiom",
              )?.[1];
              expect(recovered).toEqual(recoveryClass);
              sameMembers(row.axioms, [
                ...(marker === "declaredAs" ? [declare(cls(callback))] : []),
                ...(marker === "deprecated" && mode === "compatible"
                  ? [
                      ax(
                        "AnnotationAssertion",
                        entity("AnnotationProperty", owl + "deprecated"),
                        iri(callback),
                        [
                          "OWLLiteral",
                          "true",
                          "",
                          dt(xsdNamespace + "boolean"),
                        ],
                      ),
                    ]
                  : []),
                ax(
                  "ClassAssertion",
                  recovered,
                  entity("NamedIndividual", owner),
                ),
                sub(recovered, "D"),
              ]);
              sameMembers(row.unparsed, residual);
            },
            mode,
          );
      }
    }
  },
);

test.each(["owl:declaredAs owl:ObjectProperty", "a owl:DeprecatedProperty"])(
  "legacy nonclass marker %s cannot authorize an anonymous class assertion",
  async (marker) => {
    const item = control(
      "legacy-nonclass",
      "_:s " + marker + " . :D rdfs:subClassOf _:s . :Z a _:s .",
    );
    for (const mode of ["compatible", "noAnn"])
      await checkRows(
        item,
        (row) => {
          expect(row.failure).toMatchObject({
            code: "OWL_SYNTAX_ERROR",
            message:
              "No compatible reader for an anonymous OWL class expression",
          });
        },
        mode,
      );
  },
);

test.each(["someValuesFrom", "allValuesFrom"])(
  "object role can select %s before the property is required",
  async (predicate) => {
    const restriction = (inverse, bound) =>
      control(
        "object-role-selection",
        "_:s " +
          (inverse ? "owl:inverseOf :p; " : "") +
          (bound ? "owl:onProperty :q; " : "") +
          "owl:" +
          predicate +
          " xsd:string .",
        use,
      );
    const some = predicate === "someValuesFrom";
    for (const [inverse, bound, expected] of [
      [false, false, sub(recoveryClass)],
      [false, true, some ? dataSome() : dataAll],
      [true, true, sub(some ? objectSome(string) : objectAll(cls(string)))],
    ])
      await checkRows(restriction(inverse, bound), (row) => {
        expect(row.failure).toBeNull();
        sameMembers(row.axioms, [
          expected,
          ...(inverse
            ? [
                ax("InverseObjectProperties", [
                  ["OWLObjectInverseOf", op("p")],
                  op("p"),
                ]),
              ]
            : []),
        ]);
        expect(row.unparsed).toEqual([]);
      });
    await withReader(restriction(true, false), async (entries, _, source) => {
      for (const entry of entries)
        for (const managed of [false, true])
          await expect(
            loadAtLimit(entry, source, {}, managed),
          ).rejects.toMatchObject({
            code: "OWL_SYNTAX_ERROR",
            predicate: owl + "onProperty",
            observed: 0,
          });
    });
  },
);

test.each([":U", "_:u"])(
  "direct facets on %s apply only without a selected list",
  async (owner) => {
    const item = (fields) =>
      control(
        "direct-facets",
        sharedRule,
        "_:s owl:onProperty :p; owl:someValuesFrom [a rdfs:Datatype; owl:unionOf (" +
          owner +
          " xsd:string)] .",
        owner + " owl:onDatatype xsd:string" + fields + " .",
      );
    const rule = classAtom([
      "OWLDataSomeValuesFrom",
      [dp("p")],
      ["OWLDataUnionOf", [dt(string), restricted(dt(string))]],
    ]);
    for (const listed of [false, true]) {
      const fields = listed
        ? "; xsd:maxLength 2; " + facetList
        : "; xsd:minLength 1";
      await checkRows(item(fields), (row) => {
        expect(row.failure).toBeNull();
        sameMembers(row.axioms, [
          rule,
          ...(listed
            ? [
                ax(
                  "AnnotationAssertion",
                  entity("AnnotationProperty", xsdNamespace + "maxLength"),
                  owner === ":U"
                    ? iri("U")
                    : expect.arrayContaining(["OWLAnonymousIndividual"]),
                  ["OWLLiteral", "2", "", dt(xsdNamespace + "integer")],
                ),
              ]
            : []),
        ]);
        expect(row.unparsed).toEqual([]);
      });
    }
    for (const [fields, predicate] of [
      [
        "; xsd:minLength 1; owl:withRestrictions [rdf:first [xsd:maxLength 2]]",
        rdf + "rest",
      ],
      ["", owl + "withRestrictions"],
    ])
      await withReader(item(fields), async (entries, _, source) => {
        for (const entry of entries)
          for (const managed of [false, true])
            await expect(
              loadAtLimit(entry, source, {}, managed),
            ).rejects.toMatchObject({
              code: "OWL_SYNTAX_ERROR",
              predicate,
              observed: 0,
            });
      });
  },
);

test("literal hasValue requires a property after matching, unlike an unmatched existential", async () => {
  const restriction = (fields) =>
    control(
      "literal-selection",
      ":C rdfs:subClassOf [a owl:Restriction; " + fields + "] .",
    );
  await withReader(
    restriction('owl:hasValue "x"'),
    async (entries, _, source) => {
      for (const entry of entries)
        for (const managed of [false, true])
          await expect(
            loadAtLimit(entry, source, {}, managed),
          ).rejects.toMatchObject({
            code: "OWL_SYNTAX_ERROR",
            predicate: owl + "onProperty",
            observed: 0,
          });
    },
  );
  for (const [fields, expression] of [
    [
      'owl:onProperty :q; owl:hasValue "x"',
      ["OWLDataHasValue", dp(), typedString("x")],
    ],
    ["owl:someValuesFrom :A", recoveryClass],
  ])
    await checkRows(restriction(fields), (row) => {
      expect(row.failure).toBeNull();
      sameMembers(row.axioms, [sub(expression)]);
      expect(row.unparsed).toEqual([]);
    });
});

test.each(["_:s", "_:q", null])(
  "only the consuming rule publishes a terminator warning with owner %s",
  async (owner) => {
    const fields = "owl:someValuesFrom [a owl:Class; owl:unionOf _:l]";
    // The named owner validates the body without publishing it. A blank
    // owner additionally consumes the very same expression.
    const rules = owner
      ? cardinalityRules(owner, "ObjectProperty", "_:i", fields)
      : control(
          "detached-tail-only",
          "@prefix swrl: <http://www.w3.org/2003/11/swrl#>. :v a swrl:Variable .",
          ":r a swrl:Imp; swrl:body ([a swrl:ClassAtom; swrl:classPredicate _:i; swrl:argument1 :v]).",
          property,
          "_:i a owl:Restriction; owl:onProperty :q; " + fields + " .",
        );
    const tail =
      "_:l rdf:first :B; rdf:rest :end . _:u owl:onProperty :q; owl:someValuesFrom _:i; owl:allValuesFrom :A .";
    for (const late of [false, true]) {
      const item = {
        ...rules,
        id: "group-detached-tail",
        text: rules.text + tail + (late ? " :end rdf:first :Y ." : "") + "\n",
      };
      for (const mode of ["noAnn", "quietNoAnn"])
        await checkRows(
          item,
          (row) => {
            if (late) {
              expect(row.failure).toMatchObject({
                code: "OWL_SYNTAX_ERROR",
                message:
                  "An RDF collection must terminate in rdf:nil and use blank list nodes",
              });
              return;
            }
            expect(row.failure).toBeNull();
            expect(row.axioms).toHaveLength(owner ? 3 : 2);
            expect(
              row.diagnostics.filter(
                ({ code }) => code === "RDF_LIST_NON_NIL_TERMINATOR",
              ),
            ).toEqual(
              owner && mode === "noAnn"
                ? [expect.objectContaining({ terminator: iri("end")[1] })]
                : [],
            );
          },
          mode,
        );
    }
  },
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
            [
              declare(op("r")),
              ax("DisjointObjectProperties", [
                ...(depth ? [["OWLObjectInverseOf", op("t")]] : []),
                op("p"),
                op("q"),
                op("r"),
              ]),
              ax("SubObjectPropertyOf", op("q"), op("p")),
            ],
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
  [
    ':r "x" :q :p',
    ax("SubObjectPropertyOf", op(), op("p")),
    ax("DisjointObjectProperties", [op("p"), op(), op("r")]),
  ],
  [
    '"x" :r :q :p',
    ax("SubDataPropertyOf", dp(), dp("p")),
    ax("DisjointDataProperties", [dp("p"), dp(), dp("r")]),
  ],
  [
    ':d "x" :q :p',
    ax("SubDataPropertyOf", dp(), dp("p")),
    ax("DisjointDataProperties", [dp("d"), dp("p"), dp()]),
  ],
  [
    ':q :p "x"',
    ax("SubDataPropertyOf", dp(), dp("p")),
    ax("DisjointDataProperties", [dp("p"), dp()]),
  ],
  [':r "x"', 1, null],
  ['"x" "y"', 0, null],
])(
  "disjoint properties classify the first physical cell and count every cell in %s",
  async (members, expected, disjoint) => {
    const item = control(
      "mixed-disjoint-members",
      ":r a owl:ObjectProperty . :d a owl:DatatypeProperty .",
      `[] a owl:AllDisjointProperties; owl:members (${members}) .`,
      ":q rdfs:subPropertyOf :p .",
    );
    const length = members.split(" ").length;
    await withReader(item, async (entries, _, source) => {
      for (const entry of entries)
        for (const managed of [false, true]) {
          const load = (maxRdfListLength) =>
            loadAtLimit(
              entry,
              source,
              { maxRdfListLength },
              managed,
              (metadata) => {
                expect(metadata.getUnparsedTriples()).toEqual([]);
              },
            );
          await expect(load(length - 1)).rejects.toMatchObject({
            code: "RESOURCE_LIMIT_EXCEEDED",
            resource: "maxRdfListLength",
            observed: length,
          });
          if (typeof expected === "number") {
            await expect(load(length)).rejects.toMatchObject({
              code: "OWL_SYNTAX_ERROR",
              predicate: owl + "members",
              observed: expected,
            });
          } else {
            const ontology = await load(length);
            sameMembers(
              [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
              [declare(op("r")), declare(dp("d")), disjoint, expected],
            );
          }
        }
    });
  },
);

test("disjoint member validation counts only resource heads and retains the literal", async () => {
  const item = (members) =>
    control(
      "disjoint-overloads",
      "owl:members a owl:DatatypeProperty . :r a owl:ObjectProperty .",
      "[] a owl:AllDisjointProperties; owl:members " + members + ', "note" .',
      ":q rdfs:subPropertyOf :p .",
    );
  await checkRows(item("(:r :q :p)"), (row) => {
    expect(row.failure).toBeNull();
    // The resource head is consumed by the axiom owner. The separate literal
    // still belongs to the assertion handler on that same anonymous subject.
    sameMembers(row.axioms, [
      declare(dp(owl + "members")),
      declare(op("r")),
      ax("DisjointObjectProperties", [op("p"), op("q"), op("r")]),
      ax(
        "DataPropertyAssertion",
        dp(owl + "members"),
        expect.arrayContaining(["OWLAnonymousIndividual"]),
        typedString("note"),
      ),
      ax("SubObjectPropertyOf", op("q"), op("p")),
    ]);
    expect(row.unparsed).toEqual([]);
  });
  // JS still enforces physical resource-head cardinality even though
  // released Java takes the first resource and leaves the other pending.
  await withReader(item("(:r :q :p), (:s :t)"), async (entries, _, source) => {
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
});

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

test("explicit legacy property chain uses the list before property fallback", async () => {
  const item = control(
    "legacy-property-chain",
    ":s owl:propertyChain (:p :q); rdfs:subPropertyOf :r .",
  );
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
});

test.each([
  [
    "independent data-range acquisition",
    control(
      "independent-range-acquisition",
      '_:x a rdfs:Datatype; owl:datatypeComplementOf xsd:string; owl:oneOf ("a" "b") .',
      ":D a rdfs:Datatype; owl:equivalentClass _:x .",
      ":E a rdfs:Datatype; owl:equivalentClass _:x .",
    ),
    [
      declare(dt("D")),
      declare(dt("E")),
      ax("DatatypeDefinition", dt("D"), dataComplement),
      ax("DatatypeDefinition", dt("E"), [
        "OWLDataOneOf",
        [typedString("a"), typedString("b")],
      ]),
    ],
    "maxRdfListLength",
    2,
  ],
  ...[false, true].map((nested) => {
    const value = ["OWLDataHasValue", dp(), typedString("x")];
    return [
      nested ? "nested literal value" : "direct literal value",
      control(
        "literal-value-depth",
        ":q a owl:DatatypeProperty .",
        '_:s a owl:Restriction; owl:onProperty :q; owl:hasValue "x" .',
        use,
        ...(nested ? [":D rdfs:subClassOf [owl:complementOf _:s] ."] : []),
      ),
      [
        declaredData,
        sub(value),
        ...(nested ? [sub(complement(value), "D")] : []),
      ],
      "maxExpressionDepth",
      nested ? 2 : 1,
    ];
  }),
])(
  "%s enforces the boundary on the selected operand",
  async (_, item, expected, resource, limit) => {
    await withReader(item, async (entries, direct, source, manager) => {
      for (const entry of entries) {
        for (const row of [await direct(entry), await manager(entry)]) {
          expect(row.failure).toBeNull();
          sameMembers(row.axioms, expected);
          expect(row.unparsed).toEqual([]);
        }
        for (const managed of [false, true]) {
          await expect(
            loadAtLimit(entry, source, { [resource]: limit - 1 }, managed),
          ).rejects.toMatchObject({
            code: "RESOURCE_LIMIT_EXCEEDED",
            resource,
            observed: limit,
            limit: limit - 1,
          });
          const accepted = await loadAtLimit(
            entry,
            source,
            { [resource]: limit },
            managed,
          );
          sameMembers(
            [...accepted.getAxioms()].map((a) => a.toStructuralTuple()),
            expected,
          );
        }
      }
    });
  },
);

test.each(["i", "Z"])(
  "restriction assertion on %s shares the recovered class",
  async (owner) => {
    const item = control(
      "assertion-" + owner,
      "_:s a owl:Restriction; owl:someValuesFrom :A .",
      ":" + owner + " a _:s .",
      ":D rdfs:subClassOf [owl:complementOf _:s] .",
    );
    await withReader(item, async (entries, direct, _, manager) => {
      for (const entry of entries)
        for (const row of [await direct(entry), await manager(entry)]) {
          expect(row.failure).toBeNull();
          const recovered = row.axioms.find(
            (a) => a[0] === "OWLClassAssertionAxiom",
          )?.[1];
          expect(recovered).toEqual(recoveryClass);
          sameMembers(row.axioms, [
            ax("ClassAssertion", recovered, entity("NamedIndividual", owner)),
            sub(complement(recovered), "D"),
          ]);
          expect(row.unparsed).toEqual([]);
        }
    });
  },
);

test.each(["_:s", "_:q"])(
  "detached data Boolean validation for %s normalizes duplicate operands",
  async (owner) => {
    for (const [predicate, kind] of [
      ["unionOf", "OWLDataUnionOf"],
      ["intersectionOf", "OWLDataIntersectionOf"],
    ]) {
      const item = cardinalityRules(
        owner,
        "DatatypeProperty",
        "_:i",
        "owl:someValuesFrom [a rdfs:Datatype; owl:" +
          predicate +
          " (xsd:string xsd:string)]",
      );
      await withReader(
        item,
        async (entries, direct, _, manager) => {
          for (const entry of entries)
            for (const row of [await direct(entry), await manager(entry)]) {
              expect(row.failure).toBeNull();
              sameMembers(row.axioms, [
                declaredData,
                ["SWRLRule", [], [], []],
                classAtom([
                  "OWLDataSomeValuesFrom",
                  [dp()],
                  [kind, [dt(string)]],
                ]),
              ]);
              expect(row.unparsed).toEqual([]);
            }
        },
        "noAnn",
      );
    }
  },
);

test.each([false, true])(
  "named data member uses visit-time evidence, declared=%s",
  async (isDeclared) => {
    const item = control(
      "named-data-member",
      ...(isDeclared ? [":A a rdfs:Datatype ."] : []),
      ":D a rdfs:Datatype; owl:equivalentClass [a rdfs:Datatype; owl:unionOf (:A xsd:string)] .",
    );
    const members = isDeclared
      ? [dt(string), dt("A")]
      : [["OWLDatatype", ["IRI", errorIRI]], dt(string)];
    await withReader(item, async (entries, direct, _, manager) => {
      for (const entry of entries)
        for (const row of [await direct(entry), await manager(entry)]) {
          expect(row.failure).toBeNull();
          sameMembers(row.axioms, [
            ...(isDeclared ? [declare(dt("A"))] : []),
            declare(dt("D")),
            ax("DatatypeDefinition", dt("D"), ["OWLDataUnionOf", members]),
          ]);
          expect(row.unparsed).toEqual([]);
        }
    });
  },
);

test.each([
  [
    ":q a owl:ObjectProperty; rdfs:range [owl:onProperty :p; owl:someValuesFrom :A] .",
    "A",
    "RDF_UNCONSUMED_OWL_TRIPLE",
  ],
  [":q a owl:ObjectProperty; rdfs:range :A .", "A", "RDF_UNCONSUMED_TRIPLE"],
  [
    ":q a owl:ObjectProperty . :p rdfs:subPropertyOf :q .",
    "p",
    "RDF_UNCONSUMED_OWL_TRIPLE",
  ],
  [
    ":q a owl:DatatypeProperty . :p rdfs:subPropertyOf :q .",
    "p",
    "RDF_UNCONSUMED_OWL_TRIPLE",
  ],
])(
  "%s records only its accepted structural uses",
  async (statement, subject, expected) => {
    const item = control(
      "range-or-subproperty-evidence",
      statement,
      ":" + subject + " rdf:value :v .",
    );
    await withReader(item, async (entries, direct, source, manager) => {
      for (const entry of entries)
        for (const row of [await direct(entry), await manager(entry)]) {
          expect(row.failure).toBeNull();
          expect(row.unparsed).toEqual([pending(subject, rdf + "value", "v")]);
          expect(
            row.diagnostics.filter(({ code }) =>
              code.startsWith("RDF_UNCONSUMED"),
            ),
          ).toEqual([
            expect.objectContaining({
              code: expected,
              subject: iri(subject)[1],
            }),
          ]);
        }
    });
  },
);

const reuseWarning = expect.objectContaining({
  code: "RDF_PROPERTY_CATEGORY_REUSE",
  iri: iri("p")[1],
  existingCategories: ["data"],
  requestedCategory: "object",
});

const mergeNotice = {
  code: "RDF_DATASET_GRAPHS_MERGED",
  message: "RDF graph membership was removed by the merge policy",
  severity: "warning",
  sourceGraphCount: 1,
};

test.each([
  ["_:s", "", false],
  ["_:t", "x", false],
  ["_:t", "y", false],
  ["_:s", "", true],
])(
  "admitted class equivalence publishes effects once for %s with %s and subclass reuse %s",
  async (rhs, value, later) => {
    const input = control(
      "group-conditional-class-effects",
      ':p a owl:ReflexiveProperty . _:s a owl:Restriction; owl:onProperty :p; owl:hasValue "x"; owl:equivalentClass ' +
        rhs +
        " .",
      value
        ? '_:t a owl:Restriction; owl:onProperty :p; owl:hasValue "' +
            value +
            '" .'
        : "",
      later ? ":Z rdfs:subClassOf _:s ." : "",
    );
    const hasValue = (literal) => [
      "OWLDataHasValue",
      dp("p"),
      typedString(literal),
    ];
    const left = hasValue("x");
    const expected = [
      ax("EquivalentClasses", value === "y" ? [left, hasValue("y")] : [left]),
      ax("ReflexiveObjectProperty", op("p")),
      ...(later ? [sub(left, "Z")] : []),
    ];
    for (const mode of ["compatible", "quiet"])
      await withReader(
        input,
        async (entries, direct, source, manager) => {
          for (const entry of entries)
            for (const row of [await direct(entry), await manager(entry)]) {
              expect(row.failure).toBeNull();
              sameMembers(row.axioms, expected);
              expect(row.unparsed).toEqual([]);
              expect(row.diagnostics).toEqual(
                mode === "compatible"
                  ? [mergeNotice, reuseWarning]
                  : [mergeNotice],
              );
            }
        },
        mode,
      );
  },
);

test.each([false, true])(
  "a singleton equivalence publishes the list warning once (subclass reuse %s)",
  async (later) => {
    const item = control(
      "conditional-class-list",
      ":A rdf:value :v . _:x a owl:Class; owl:unionOf [rdf:first :A; rdf:rest :end]; owl:equivalentClass _:x .",
      later ? ":C rdfs:subClassOf _:x ." : "",
    );
    const union = ["OWLObjectUnionOf", [cls("A")]];
    const expected = [
      ax("EquivalentClasses", [union]),
      ...(later ? [sub(union)] : []),
    ];
    await withReader(item, async (entries, direct, source, manager) => {
      for (const entry of entries)
        for (const row of [await direct(entry), await manager(entry)]) {
          expect(row.failure).toBeNull();
          sameMembers(row.axioms, expected);
          expect(row.unparsed).toEqual([pending("A", rdf + "value", "v")]);
          expect(row.diagnostics).toEqual([
            mergeNotice,
            expect.objectContaining({
              code: "RDF_LIST_NON_NIL_TERMINATOR",
              terminator: iri("end")[1],
            }),
            expect.objectContaining({
              code: "RDF_UNCONSUMED_OWL_TRIPLE",
              subject: iri("A")[1],
              predicate: rdf + "value",
              object: iri("v")[1],
            }),
          ]);
        }
    });
  },
);

const modernComplement =
  "owl:datatypeComplementOf [owl:complementOf xsd:integer]";
const legacyComplement = "owl:complementOf xsd:string";
test.each([
  [modernComplement, undefined],
  [legacyComplement, undefined],
  [legacyComplement + ", xsd:string", undefined],
  [
    modernComplement + "; " + legacyComplement + ", xsd:boolean",
    "complementOf",
  ],
  [
    "owl:datatypeComplementOf xsd:string, xsd:boolean; " + legacyComplement,
    "datatypeComplementOf",
  ],
  [modernComplement + "; " + legacyComplement, undefined],
  [legacyComplement + "; " + modernComplement, undefined],
  [legacyComplement + ", xsd:boolean; " + modernComplement, "complementOf"],
  [modernComplement + "; owl:unionOf (xsd:string xsd:boolean)", "shape"],
])(
  "detached data validates complement fields in %s",
  async (fields, invalid) => {
    const item = control(
      "detached-complement-fields",
      "@prefix swrl: <http://www.w3.org/2003/11/swrl#>. :v a swrl:Variable .",
      ":r a swrl:Imp; swrl:body ([a swrl:ClassAtom; swrl:classPredicate _:s; swrl:argument1 :v]).",
      ":q a owl:DatatypeProperty . _:s a owl:Restriction; owl:onProperty :q; owl:minQualifiedCardinality 1; owl:onDataRange _:range .",
      "_:range a rdfs:Datatype; " + fields + " .",
    );
    await withReader(
      item,
      async (entries, direct, source, manager) => {
        for (const entry of entries)
          for (const row of [await direct(entry), await manager(entry)]) {
            if (invalid) {
              expect(row.failure).toMatchObject({
                code: "OWL_SYNTAX_ERROR",
                message:
                  invalid === "shape"
                    ? "An anonymous data range must have exactly one recognized OWL shape"
                    : "Expected at most one RDF triple for " + owl + invalid,
              });
            } else {
              expect(row.failure).toBeNull();
              sameMembers(row.axioms, [
                declare(dp()),
                ["SWRLRule", [], [], []],
              ]);
            }
          }
      },
      "noAnn",
    );
  },
);

const dataSource = ":q a owl:DatatypeProperty .";
const characteristic = ":p a owl:ReflexiveProperty .";
const categoryRule =
  "@prefix swrl: <http://www.w3.org/2003/11/swrl#>. :v a swrl:Variable . " +
  "_:r a swrl:Imp;swrl:body ([a swrl:ClassAtom;swrl:classPredicate _:s;swrl:argument1 :v]).";
const propertyFirst = "owl:onProperty :p; owl:someValuesFrom xsd:string";
const fillerFirst = "owl:someValuesFrom xsd:string; owl:onProperty :p";
const propagated = dataSource + " :q rdfs:subPropertyOf :p .";
test.each([
  ["propagated before filler-first", propagated, fillerFirst, 1],
  ["propagated before property-first", propagated, propertyFirst, 1],
  ["same streaming existential", "", propertyFirst, 0],
  ["filler first without self inference", "", fillerFirst, 1],
  ["replaced property slot", "", propertyFirst + "; owl:onProperty :p", 1],
  [
    "replaced filler slot",
    "",
    propertyFirst + "; owl:someValuesFrom xsd:string",
    1,
  ],
  ["declared data property", ":p a owl:DatatypeProperty .", propertyFirst, 1],
])(
  "existential origin distinguishes %s",
  async (_, prior, fields, warnings) => {
    const expected = [
      ax("ReflexiveObjectProperty", op("p")),
      [
        "SWRLRule",
        [
          [
            "SWRLClassAtom",
            ["OWLDataSomeValuesFrom", [dp("p")], dt(string)],
            ["SWRLVariable", iri("v")],
          ],
        ],
        [],
        [],
      ],
    ];
    if (prior === propagated)
      expected.push(
        declare(dp("q")),
        ax("SubDataPropertyOf", dp("q"), dp("p")),
      );
    if (prior.startsWith(":p")) expected.push(declare(dp("p")));
    const input = control(
      "group-existential-origin",
      categoryRule,
      prior,
      characteristic,
      "_:s a owl:Restriction; " + fields + " .",
    );
    for (const mode of ["compatible", "quiet"])
      await withReader(
        input,
        async (entries, direct, source, manager) => {
          for (const entry of entries)
            for (const row of [await direct(entry), await manager(entry)]) {
              expect(row.failure).toBeNull();
              sameMembers(row.axioms, expected);
              expect(row.unparsed).toEqual([]);
              expect(
                row.diagnostics.filter(
                  ({ code }) => code === "RDF_PROPERTY_CATEGORY_REUSE",
                ),
              ).toEqual(
                Array(mode === "quiet" ? 0 : warnings).fill(reuseWarning),
              );
            }
        },
        mode,
      );
  },
);

test.each([
  [false, false],
  [true, false],
  [false, true],
  [true, true],
])(
  "logical data link retains conflict with characteristic first %s and inverse %s",
  async (first, inverse) => {
    const link = ":p rdfs:subPropertyOf :q .";
    const input = control(
      "group-accepted-data-link-conflict",
      dataSource,
      first ? characteristic : link,
      first ? link : characteristic,
      inverse ? ":p owl:inverseOf :r ." : "",
    );
    const expected = [
      declare(dp()),
      ax("SubDataPropertyOf", dp("p"), dp("q")),
      ax("ReflexiveObjectProperty", op("p")),
    ];
    if (inverse)
      expected.push(ax("InverseObjectProperties", [op("p"), op("r")]));
    for (const mode of ["compatible", "quiet"])
      await withReader(
        input,
        async (entries, direct, source, manager) => {
          for (const entry of entries)
            for (const row of [await direct(entry), await manager(entry)]) {
              expect(row.failure).toBeNull();
              sameMembers(row.axioms, expected);
              expect(row.unparsed).toEqual([]);
              expect(
                row.diagnostics.filter(
                  ({ code }) => code === "RDF_PROPERTY_CATEGORY_REUSE",
                ),
              ).toEqual(
                Array(mode === "quiet" ? 0 : inverse ? 2 : 1).fill(
                  reuseWarning,
                ),
              );
            }
        },
        mode,
      );
  },
);

test.each([
  ['_:s owl:hasValue "v" .', 2],
  ["_:s owl:someValuesFrom xsd:string .", 0],
])(
  "ordinary data restriction %s retains only independent reuse evidence",
  async (restriction, warnings) => {
    const item = control(
      "ordinary-data-reuse-evidence",
      ":q owl:inverseOf :p . :p a owl:ReflexiveProperty .",
      "_:s a owl:Restriction; owl:onProperty :p .",
      restriction,
      use,
    );
    await withReader(item, async (entries, direct, source, manager) => {
      for (const entry of entries)
        for (const row of [await direct(entry), await manager(entry)]) {
          expect(row.failure).toBeNull();
          expect(row.axioms).toHaveLength(3);
          expect(row.unparsed).toEqual([]);
          const reuse = row.diagnostics.filter(
            ({ code }) => code === "RDF_PROPERTY_CATEGORY_REUSE",
          );
          expect(reuse).toHaveLength(warnings);
          if (warnings)
            expect(reuse).toEqual(
              Array(warnings).fill(
                expect.objectContaining({
                  iri: iri("p")[1],
                  existingCategories: ["data"],
                  requestedCategory: "object",
                }),
              ),
            );
        }
    });
  },
);

test.each([
  [false, false, false],
  [false, true, false],
  [true, false, false],
  [true, true, true],
])(
  "eager tail warning follows actual use (%s) and finalized links (%s)",
  async (used, late, rejects) => {
    const item = control(
      "group-finalized-tail",
      property,
      "_:s owl:oneOf _:l . _:l rdf:first :B; rdf:rest :end .",
      "_:s owl:onProperty :q; owl:allValuesFrom :T .",
      late ? ":end rdf:first :Y ." : "",
      used ? use : "",
    );
    for (const mode of ["compatible", "quiet"])
      await withReader(
        item,
        async (entries, direct, source, manager) => {
          for (const entry of entries)
            for (const row of [await direct(entry), await manager(entry)]) {
              if (rejects) {
                expect(row.failure).toMatchObject({
                  code: "OWL_SYNTAX_ERROR",
                  message:
                    "An RDF collection must terminate in rdf:nil and use blank list nodes",
                });
              } else {
                expect(row.failure).toBeNull();
                expect(row.axioms).toHaveLength(used ? 2 : 1);
                expect(
                  row.diagnostics.filter(
                    ({ code }) => code === "RDF_LIST_NON_NIL_TERMINATOR",
                  ),
                ).toEqual(
                  used && mode === "compatible"
                    ? [expect.objectContaining({ terminator: iri("end")[1] })]
                    : [],
                );
              }
            }
        },
        mode,
      );
  },
);

test("suppressed foreign subannotation consumes without a callback or factory call", async () => {
  const { OWLDataFactory, OWLOntologyLoaderConfiguration } = api;
  const { blankNode, namedNode } = rdfDataFactory;
  const dataset = rdfDatasetFactory.dataset([
    rdfDataFactory.quad(
      blankNode("foreign"),
      namedNode("http://www.w3.org/2000/01/rdf-schema#subPropertyOf"),
      namedNode(iri("p")[1]),
    ),
  ]);
  const calls = [];
  class SuppliedFactory extends OWLDataFactory {
    getOWLAnnotationProperty(term) {
      calls.push(term);
      return super.getOWLAnnotationProperty(term);
    }
  }
  const translator = new RdfToOwlTranslator({
    dataFactory: new SuppliedFactory(java),
  });
  const configuration = new OWLOntologyLoaderConfiguration({
    ...java,
    loadAnnotationAxioms: false,
  });
  const { ontology, context } = await translator.translate(dataset, {
    configuration,
    documentIRI: "urn:roles:document",
  });
  expect(calls).toEqual([]);
  expect(ontology.getAxiomCount()).toBe(0);
  expect(context.loaderMetaData.getUnparsedTriples()).toEqual([]);
});

test.each(["C", "Z", "datatype"])(
  "typed no-match for %s counts both axioms regardless of first use",
  async (owner) => {
    const data = owner === "datatype";
    const item = data
      ? control(
          "unmatched-data",
          ":D a rdfs:Datatype; owl:equivalentClass [a rdfs:Datatype] .",
        )
      : control(
          "absent-class-" + owner,
          "_:s a owl:Restriction; owl:someValuesFrom :A .",
          ":" + owner + " rdfs:subClassOf _:s .",
          ":D rdfs:subClassOf [owl:complementOf _:s] .",
        );
    function check(axioms) {
      if (data) {
        sameMembers(axioms, [
          declare(dt("D")),
          ax("DatatypeDefinition", dt("D"), ["OWLDatatype", ["IRI", errorIRI]]),
        ]);
        return;
      }
      // The generated IRI advances between loads. Within one document both
      // uses must resolve to exactly the same recovery class.
      const recovered = axioms.find((a) => a[1][1][1] === iri(owner)[1])?.[2];
      expect(recovered).toEqual(recoveryClass);
      sameMembers(axioms, [
        sub(recovered, owner),
        sub(complement(recovered), "D"),
      ]);
    }
    await withReader(item, async (entries, direct, source, manager) => {
      for (const entry of entries) {
        for (const row of [await direct(entry), await manager(entry)]) {
          expect(row.failure).toBeNull();
          expect(row.tripleCount).toBe(data ? 3 : 5);
          expect(row.unparsed).toEqual([]);
          check(row.axioms);
        }
        for (const managed of [false, true]) {
          await expect(
            loadAtLimit(entry, source, { maxAxioms: 1 }, managed),
          ).rejects.toMatchObject({
            code: "RESOURCE_LIMIT_EXCEEDED",
            resource: "maxAxioms",
            limit: 1,
          });
          const accepted = await loadAtLimit(
            entry,
            source,
            { maxAxioms: 2 },
            managed,
          );
          check([...accepted.getAxioms()].map((a) => a.toStructuralTuple()));
        }
      }
    });
  },
);

test.each([
  ["double", "1.0"],
  ["boolean", "true"],
])(
  "converted %s minimum leaves the maximum eligible",
  async (type, lexical) => {
    const item = control(
      "converted-" + type,
      property,
      ':C rdfs:subClassOf [owl:onProperty :q; owl:minCardinality "1"^^xsd:' +
        type +
        "; owl:maxCardinality 2] .",
    );
    const minimum = ax(
      "AnnotationAssertion",
      entity("AnnotationProperty", owl + "minCardinality"),
      expect.arrayContaining(["OWLAnonymousIndividual"]),
      [
        "OWLLiteral",
        lexical,
        "",
        dt("http://www.w3.org/2001/XMLSchema#" + type),
      ],
    );
    for (const mode of ["compatible", "noAnn"])
      await withReader(
        item,
        async (entries, direct, _, manager) => {
          for (const entry of entries)
            for (const row of [await direct(entry), await manager(entry)]) {
              expect(row.failure).toBeNull();
              expect(row.tripleCount).toBe(5);
              sameMembers(row.axioms, [
                declared,
                sub(["OWLObjectMaxCardinality", 2, op(), cls(thing)]),
                ...(mode === "compatible" ? [minimum] : []),
              ]);
              expect(row.unparsed).toEqual([]);
            }
        },
        mode,
      );
  },
);

test.each([
  ["unionOf", "OWLDataUnionOf"],
  ["intersectionOf", "OWLDataIntersectionOf"],
])(
  "data %s validates physical operands before normalizing the set",
  async (predicate, kind) => {
    const definition = (operands, nested) => {
      const range =
        "[a rdfs:Datatype; owl:" + predicate + " (" + operands + ")]";
      return control(
        "physical-" + predicate,
        ":D a rdfs:Datatype; owl:equivalentClass",
        nested
          ? "[a rdfs:Datatype; owl:datatypeComplementOf " + range + "] ."
          : range + " .",
      );
    };
    await withReader(
      definition("xsd:string", false),
      async (entries, _, source) => {
        for (const entry of entries)
          for (const managed of [false, true])
            await expect(
              loadAtLimit(entry, source, {}, managed),
            ).rejects.toMatchObject({
              code: "OWL_SYNTAX_ERROR",
              predicate: owl + predicate,
              observed: 1,
            });
      },
    );
    for (const [second, nested] of [
      ["integer", false],
      ["string", false],
      ["string", true],
    ]) {
      const item = definition("xsd:string xsd:" + second, nested);
      const members =
        second === "string"
          ? [dt(string)]
          : [dt("http://www.w3.org/2001/XMLSchema#integer"), dt(string)];
      const range = [kind, members];
      const expected = [
        declare(dt("D")),
        ax(
          "DatatypeDefinition",
          dt("D"),
          nested ? ["OWLDataComplementOf", range] : range,
        ),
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
              { maxRdfListLength: 2, maxExpressionDepth: depth },
              managed,
            );
            sameMembers(
              [...accepted.getAxioms()].map((a) => a.toStructuralTuple()),
              expected,
            );
            for (const [resource, observed] of [
              ["maxRdfListLength", 2],
              ["maxExpressionDepth", depth],
            ])
              await expect(
                loadAtLimit(
                  entry,
                  source,
                  { [resource]: observed - 1 },
                  managed,
                ),
              ).rejects.toMatchObject({
                code: "RESOURCE_LIMIT_EXCEEDED",
                resource,
                observed,
              });
          }
        }
      });
    }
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
  [":q a owl:AnnotationProperty .", true],
  [
    ":a owl:annotatedTarget owl:AnnotationProperty; owl:annotatedProperty rdf:type; owl:annotatedSource :q, :q .",
    true,
  ],
  [
    ":a owl:annotatedTarget owl:AnnotationProperty; owl:annotatedProperty rdf:type; owl:annotatedSource :q .",
    false,
  ],
])(
  "effective declaration from %s agrees throughout consumption",
  async (declaration, effective) => {
    const assertion = control(
      "effective-annotation-declaration",
      declaration,
      ":C a owl:Class; :q :v .",
    );
    await withReader(assertion, async (entries, direct, source, manager) => {
      for (const entry of entries)
        for (const row of [await direct(entry), await manager(entry)]) {
          expect(row.failure).toBeNull();
          const declarationAxiom = declare(entity("AnnotationProperty", "q"));
          if (effective) expect(row.axioms).toContainEqual(declarationAxiom);
          else expect(row.axioms).not.toContainEqual(declarationAxiom);
          expect(
            row.diagnostics.some(
              ({ code }) => code === "RDF_UNDECLARED_ANNOTATION_PROPERTY",
            ),
          ).toBe(!effective);
        }
    });
    const rule = control(
      "effective-rule-annotation",
      declaration,
      "@prefix swrl: <http://www.w3.org/2003/11/swrl#>. _:r a swrl:Imp; :q :x .",
    );
    await withReader(rule, async (entries, _, source) => {
      for (const entry of entries)
        for (const managed of [false, true]) {
          const result = loadAtLimit(entry, source, {}, managed);
          if (effective)
            await expect(result).rejects.toMatchObject({
              code: "UNSUPPORTED_CONSTRUCT",
            });
          else await expect(result).resolves.toBeDefined();
        }
    });
  },
);

test.each([
  [":i a _:s .", "OWLClassAssertionAxiom"],
  [":q rdfs:domain _:s .", "OWLObjectPropertyDomainAxiom"],
  [":C a owl:Class; owl:equivalentClass _:s .", "OWLEquivalentClassesAxiom"],
])(
  "accepted %s retains diagnostics from its operand",
  async (statement, kind) => {
    const item = control(
      "ordinary-accepted-use",
      property,
      ":A rdf:value :v . _:s a owl:Restriction; owl:onProperty :p; owl:someValuesFrom :A .",
      statement,
    );
    await withReader(item, async (entries, direct, source, manager) => {
      for (const entry of entries)
        for (const row of [await direct(entry), await manager(entry)]) {
          expect(row.failure).toBeNull();
          expect(row.axioms.some(([type]) => type === kind)).toBe(true);
          expect(row.diagnostics).toContainEqual(
            expect.objectContaining({
              code: "RDF_UNCONSUMED_OWL_TRIPLE",
              subject: iri("A")[1],
            }),
          );
        }
    });
  },
);

test.each([false, true])(
  "named eager enumeration diagnostics publish only on accepted use (%s)",
  async (used) => {
    const item = control(
      "group-eager-enumeration-use",
      property,
      "_:s owl:oneOf (:A :B); owl:onProperty :q; owl:allValuesFrom :T .",
      ":A rdf:value :v .",
      used ? use : "",
    );
    for (const mode of ["compatible", "quiet"])
      await withReader(
        item,
        async (entries, direct, source, manager) => {
          for (const entry of entries)
            for (const row of [await direct(entry), await manager(entry)]) {
              expect(row.failure).toBeNull();
              expect(row.unparsed).toEqual([pending("A", rdf + "value", "v")]);
              const issues = row.diagnostics.filter(({ code }) =>
                code.startsWith("RDF_UNCONSUMED"),
              );
              expect(issues.map(({ code }) => code)).toEqual(
                mode === "quiet"
                  ? []
                  : [
                      used
                        ? "RDF_UNCONSUMED_OWL_TRIPLE"
                        : "RDF_UNCONSUMED_TRIPLE",
                    ],
              );
            }
        },
        mode,
      );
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

const eagerListOwner =
  "_:s a owl:Class; owl:unionOf _:l . _:l rdf:first :B; rdf:rest rdf:nil .";
const eagerListTrigger =
  "_:u owl:onProperty :q; owl:someValuesFrom _:s; owl:allValuesFrom :A .";

test.each([
  [":X", "before", "consuming", true],
  [":X", "after", "consuming", true],
  [":X", "after", "detached", true],
  [":X", "after", "unused", false],
  [":B", "after", "consuming", false],
])(
  "eager list checks %s arriving %s for %s use",
  async (member, position, use, rejects) => {
    const row = "_:l rdf:first " + member + " .";
    const item = control(
      "eager-list-validation",
      property,
      eagerListOwner,
      ...(position === "before"
        ? [row, eagerListTrigger]
        : [eagerListTrigger, row]),
      use === "unused"
        ? ':unrelated rdfs:label "ok" .'
        : use === "detached"
          ? sharedRule.replace("_:r a", ":r a")
          : sharedRule,
    );
    await withReader(item, async (entries, _, source) => {
      for (const entry of entries)
        for (const managed of [false, true]) {
          const result = loadAtLimit(
            entry,
            source,
            { loadAnnotationAxioms: false },
            managed,
          );
          if (rejects) {
            await expect(result).rejects.toMatchObject({
              code: "OWL_SYNTAX_ERROR",
              predicate: rdf + "first",
              observed: 2,
            });
          } else {
            const ontology = await result;
            sameMembers(
              [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
              use === "unused"
                ? [declared]
                : [declared, classAtom(["OWLObjectUnionOf", [cls("B")]])],
            );
          }
        }
    });
  },
);

test("nested eager reuse validates shared physical cells once and propagates abort", async () => {
  for (const width of [32, 64, 128]) {
    const members = Array.from(
      { length: width },
      (_, index) => ":member" + index,
    );
    const uses = Array.from(
      { length: width },
      (_, index) => ":use" + index + " rdfs:subClassOf _:u .",
    );
    const item = control(
      "eager-list-work",
      property,
      "_:s a owl:Class; owl:unionOf (" + members.join(" ") + ") .",
      eagerListTrigger,
      ...uses,
    );
    await withReader(item, async (entries, _, source) => {
      for (const entry of entries)
        for (const managed of [false, true]) {
          const check = jest.spyOn(
            JavaRdfLists.prototype,
            "validateAdmittedCell",
          );
          try {
            const ontology = await loadAtLimit(entry, source, {}, managed);
            expect(ontology.getAxiomCount()).toBe(width + 1);
            expect(check).toHaveBeenCalledTimes(width);
          } finally {
            check.mockRestore();
          }
          if (width !== 32) continue;
          const controller = new AbortController();
          const reason = new Error(
            "cancel during finalized eager list validation",
          );
          const native = JavaRdfLists.prototype.validateAdmittedCell;
          const abort = jest
            .spyOn(JavaRdfLists.prototype, "validateAdmittedCell")
            .mockImplementation(function (cell) {
              controller.abort(reason);
              return native.call(this, cell);
            });
          try {
            await expect(
              loadAtLimit(
                entry,
                source,
                { signal: controller.signal },
                managed,
              ),
            ).rejects.toBe(reason);
          } finally {
            abort.mockRestore();
          }
        }
    });
  }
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
