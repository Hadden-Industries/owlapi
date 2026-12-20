import { afterAll, expect, jest, test } from "@jest/globals";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";

const seam = "../behavior/javaRdfTraversal.js";
jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
afterAll(() => jest.unstable_unmockModule(seam));
const { IRI, OWLManager, OWLOntologyLoaderConfiguration } =
  await import("../../index.js");
const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
const { createTurtleSyntaxAdapter } =
  await import("../parsing/rdf/n3SyntaxAdapter.js");
const { traversalSource } =
  await import("../../util/owlapi-reference/java-traversal-observation.mjs");

const ns = "urn:roles:";
const java = { behaviorProfileId: "java-owlapi-5.5.1" };
const config = {
  remoteImports: true,
  missingImportHandling: "throw",
  parsingMode: "compatible",
};
const declaration = "[] owl:declaredAs owl:Class .";
const xmlLeaf =
  '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:owl="http://www.w3.org/2002/07/owl#"><owl:Ontology rdf:about="urn:roles:leaf"/><rdf:Description><owl:declaredAs rdf:resource="http://www.w3.org/2002/07/owl#Class"/></rdf:Description></rdf:RDF>';

// Released 5.5.1 native Turtle and XML. The first delta belongs before
// the import, the second is all local allocations across the root. DEC-145
// keeps automatic Rio's varying provider labels outside these exact IRIs.
const rows = [
  ["before", "_:i a :C . ", "", 1, 1],
  ["repeated", "_:i a :C . _:i a :D . ", "", 1, 1],
  ["separate", "_:i a :C . _:j a :D . ", "", 2, 2],
  ["after", "", " _:i a :C .", 0, 1],
  ["no subject", "", "", 0, 0],
  ["straddling", "_:i a :C . ", " _:i a :D .", 1, 1],
  ["generated", "[] a :C . ", "", 2, 2],
  ["named", ":i a :C . ", "", 0, 0],
];

const negative = (source, owner = "n") =>
  `:${owner} owl:sourceIndividual ${source}; owl:assertionProperty :p; owl:targetValue "y"; a <http://www.w3.org/2006/12/owl11#NegativeDataPropertyAssertion> . `;
const op = ":p a owl:ObjectProperty . ";
const assertion = op + "_:i :p :a . ";
const deferred = "_:i a _:c . _:c a owl:Class; owl:complementOf :C . ";

const seeAlso = "http://www.w3.org/2000/01/rdf-schema#seeAlso";
const label = "http://www.w3.org/2000/01/rdf-schema#label";
const note = ns + "note";
const annotatedNegative = (source, fields) =>
  negative(source)
    .replace("; a <", "; " + fields + "; a <")
    .trimEnd();
const payload = annotatedNegative(":s", "rdfs:seeAlso _:i");
const custom = annotatedNegative(":s", ":note _:i");
const declared = ":note a owl:AnnotationProperty . ";
const logical = ":note a owl:ObjectProperty . ";

// The released legacy marker maps each eligible annotation value through
// the same provider as the negative source. The offsets measure allocations
// before the callback and at root completion, excluding the callback itself.
const legacyPayloads = [
  ["fresh", payload, "", 1, 1, [seeAlso]],
  [
    "distinct",
    annotatedNegative("_:s", "rdfs:seeAlso _:i"),
    "",
    2,
    2,
    [seeAlso],
  ],
  ["same", annotatedNegative("_:i", "rdfs:seeAlso _:i"), "", 1, 1, [seeAlso]],
  ["prior", "_:i a :C . " + payload, "", 1, 1, [seeAlso]],
  ["named", annotatedNegative(":s", "rdfs:seeAlso :i"), "", 0, 0, [seeAlso]],
  ["none", negative(":s").trimEnd(), "", 0, 0, []],
  [
    "generated",
    annotatedNegative(":s", "rdfs:seeAlso []"),
    "",
    2,
    2,
    [seeAlso],
  ],
  [
    "same value",
    annotatedNegative(":s", "rdfs:seeAlso _:i; rdfs:label _:i"),
    "",
    1,
    1,
    [seeAlso, label],
  ],
  [
    "other value",
    annotatedNegative(":s", "rdfs:seeAlso _:i; rdfs:label _:j"),
    "",
    2,
    2,
    [seeAlso, label],
  ],
  ["undeclared", custom, "", 1, 1, [note]],
  ["annotation before", declared + custom, "", 1, 1, [note]],
  ["annotation after", custom + " " + declared, "", 1, 1, [note]],
  ["annotation later", custom, declared, 1, 1, [note]],
  ["object before", logical + custom, "", 0, 1, []],
  ["object after", custom + " " + logical, "", 1, 1, [note]],
  ["object later", custom, logical, 1, 1, [note]],
];

// The released legacy handler requests its source at the marker. Ordinary
// property assertions and anonymous class expressions request individuals
// during endModel. Only first uses spend an ID, across both phases.
const negativeRows = [
  ["source", negative("_:i"), "", 1, 1],
  ["marker after import", "", negative("_:i"), 0, 1],
  ["named", negative(":i"), "", 0, 0],
  ["repeated", negative("_:i") + negative("_:i", "m"), "", 1, 1],
  ["separate", negative("_:i") + negative("_:j", "m"), "", 2, 2],
  ["generated", negative("[]"), "", 2, 2],
  ["prior class", "_:i a :C . " + negative("_:i"), "", 1, 1],
];
const postRows = [
  ["assertion", assertion, 1, 2],
  ["streamed class", assertion + "_:i a :C .", 1, 3],
  ["streamed identity", assertion + "_:i owl:sameAs :n .", 1, 3],
  ["two positions", op + "_:i :p _:j .", 2, 2],
  ["same positions", op + "_:i :p _:i .", 1, 2],
  ["two assertions", assertion + "_:i :p :b .", 1, 3],
  ["object only", op + ":a :p _:j .", 1, 2],
  ["data", ':p a owl:DatatypeProperty . _:i :p "x" .', 1, 2],
  ["deferred class", deferred, 1, 1],
  ["deferred reuse", deferred + "_:i a :C .", 1, 2],
  ["deferred distinct", deferred + "_:j a :C .", 2, 2],
  [
    "anonymous expression only",
    ":i a _:c . _:c a owl:Class; owl:complementOf :C . ",
    0,
    1,
  ],
];

function assertRoot(
  manager,
  root,
  expectedCount,
  individualCount,
  pending = [],
) {
  expect(root.getAxiomCount()).toBe(expectedCount);
  expect(
    manager
      .getOntologyFormat(root)
      .getOntologyLoaderMetaData()
      .getUnparsedTriples(),
  ).toEqual(pending);
  const anonymous = new Set();
  function visit(term) {
    if (!Array.isArray(term)) return;
    if (term[0] === "OWLAnonymousIndividual")
      // json-identity-contract: ordered-tuple; owner: manager offset tests; reason: The kind, document scope and local identifier together identify one anonymous individual.
      anonymous.add(JSON.stringify(term));
    else term.forEach(visit);
  }
  for (const axiom of root.getAxioms()) visit(axiom.toStructuralTuple());
  expect(anonymous.size).toBe(individualCount);
}

function setup(form, route, ending = "", roles) {
  const source = (id, text, format = "turtle") =>
    traversalSource(
      { documentIRI: ns + id, text: text + ending, format },
      form,
      [7],
      [],
    );
  const leaf = () =>
    route === "rdfxml"
      ? source("leaf", xmlLeaf, "rdfxml")
      : source("leaf", prefixes + ":leaf a owl:Ontology . " + declaration);
  const load = jest.fn(({ value }) =>
    value === ns + "roles"
      ? source(
          "roles",
          prefixes + ":roles a owl:Ontology ." + (roles ? " " + roles : ""),
        )
      : leaf(),
  );
  const manager = OWLManager.createOWLOntologyManager({
    ...java,
    documentLoader: {
      authorize: (iri) =>
        iri.value === ns + "leaf" ||
        (roles !== undefined && iri.value === ns + "roles"),
      load,
    },
  });
  const document = (id, text) =>
    manager.loadOntologyFromOntologyDocument(
      source(id, prefixes + text),
      config,
    );
  const read = (id, body) =>
    document(id, ":" + id + " a owl:Ontology . " + body);
  const lookup = () =>
    manager.getOntology(
      manager.getOWLDataFactory().getOWLOntologyID(IRI.create(ns + "leaf")),
    );
  const check = (ontology, offset, declaredProperty = false) => {
    expect(
      manager
        .getOntologyFormat(ontology)
        .getOntologyLoaderMetaData()
        .getUnparsedTriples(),
    ).toEqual([]);
    const declarations = [...ontology.getAxioms()].filter(
      (a) => a.kind === "OWLDeclarationAxiom",
    );
    const expected = [
      [
        "OWLDeclarationAxiom",
        ["OWLClass", ["IRI", "_:genid" + (2147483648 + offset)]],
        [],
      ],
    ];
    if (declaredProperty)
      expected.push([
        "OWLDeclarationAxiom",
        ["OWLObjectProperty", ["IRI", ns + "p"]],
        [],
      ]);
    expect(declarations).toHaveLength(expected.length);
    expect(declarations.map((a) => a.toStructuralTuple())).toEqual(
      expect.arrayContaining(expected),
    );
  };
  return {
    read,
    document,
    load,
    manager,
    lookup,
    check,
    preload: () => manager.loadOntologyFromOntologyDocument(leaf(), config),
  };
}

const higher = ":higher a owl:ObjectProperty .";
const edge = ":root owl:imports :roles . ";
const link = ":note rdfs:subPropertyOf :higher . ";
const header = ":root a owl:Ontology . ";
const marker = custom + " ";
// Native 5.5.1: both the inverse link and the existential leave the note
// for ordinary handling. A literal beside the onProperty slot exposes
// both values to the legacy marker. Streaming declaredAs leaves neither.
const callbackLeads = [
  ["inverse", "_:pi owl:inverseOf :q; rdfs:subPropertyOf :note .", marker],
  [
    "datatype",
    ":T owl:equivalentClass xsd:string . _:r owl:onProperty :note; owl:someValuesFrom :T . :X rdfs:subClassOf _:r .",
    marker,
  ],
  ["direct", logical, marker],
  [
    "slot",
    "owl:onProperty a owl:AnnotationProperty . ",
    marker.replace(":note _:i", 'owl:onProperty _:i, "z"'),
  ],
  [
    "consumed",
    "owl:declaredAs a owl:AnnotationProperty . ",
    marker.replace(":note", "owl:declaredAs"),
  ],
  ["reserved", logical, marker.replace(":note", "owl:declaredAs")],
];

function negativeModel(kind, late = false, inverse = undefined) {
  const iri = (value) => ["IRI", value];
  const entity = (type, value) => ["OWL" + type, iri(value)];
  const object = (value) => entity("ObjectProperty", ns + value);
  const individual = (value) => entity("NamedIndividual", ns + value);
  const string = entity("Datatype", "http://www.w3.org/2001/XMLSchema#string");
  const literal = (value) => ["OWLLiteral", value, "", string];
  const blank = [
    "OWLAnonymousIndividual",
    expect.any(String),
    expect.any(String),
  ];
  const declare = (value) => ["OWLDeclarationAxiom", value, []];
  const annotations = [];
  const result = [
    [
      "OWLNegativeDataPropertyAssertionAxiom",
      entity("DataProperty", ns + "p"),
      individual("s"),
      literal("y"),
      annotations,
    ],
  ];
  if (["datatype", "blank complement", "named complement"].includes(kind)) {
    const data =
      kind === "blank complement"
        ? ["OWLDataComplementOf", string]
        : entity("Datatype", ns + "T");
    if (kind === "datatype")
      result.push(["OWLDatatypeDefinitionAxiom", data, string, []]);
    if (late)
      annotations.push([
        "OWLAnnotation",
        entity("AnnotationProperty", note),
        blank,
        [],
      ]);
    else
      result.push([
        "OWLAnnotationAssertionAxiom",
        entity("AnnotationProperty", note),
        iri(ns + "n"),
        blank,
        [],
      ]);
    result.push([
      "OWLSubClassOfAxiom",
      entity("Class", ns + "X"),
      ["OWLDataSomeValuesFrom", [entity("DataProperty", note)], data],
      [],
    ]);
  } else if (["intersection", "literal", "nonmatching"].includes(kind)) {
    const t = entity("Class", ns + "T");
    annotations.push([
      "OWLAnnotation",
      entity("AnnotationProperty", note),
      blank,
      [],
    ]);
    result.push([
      "OWLSubClassOfAxiom",
      entity("Class", ns + "X"),
      ["OWLObjectSomeValuesFrom", object("note"), t],
      [],
    ]);
    if (kind === "literal")
      result.push([
        "OWLAnnotationAssertionAxiom",
        entity(
          "AnnotationProperty",
          "http://www.w3.org/2002/07/owl#datatypeComplementOf",
        ),
        iri(ns + "T"),
        literal("ignored"),
        [],
      ]);
    if (kind === "intersection")
      result.push([
        "OWLEquivalentClassesAxiom",
        [
          t,
          [
            "OWLObjectIntersectionOf",
            ["integer", "string"].map((name) =>
              entity("Class", "http://www.w3.org/2001/XMLSchema#" + name),
            ),
          ],
        ],
        [],
      ]);
  } else if (kind === "slot" || kind === "consumed") {
    const property = entity(
      "AnnotationProperty",
      "http://www.w3.org/2002/07/owl#" +
        (kind === "slot" ? "onProperty" : "declaredAs"),
    );
    result.push(declare(property));
    if (kind === "slot")
      annotations.push(
        ["OWLAnnotation", property, blank, []],
        ["OWLAnnotation", property, literal("z"), []],
      );
  } else {
    result.push(
      kind === "inverse"
        ? [
            "OWLSubObjectPropertyOfAxiom",
            inverse ?? ["OWLObjectInverseOf", object("q")],
            object("note"),
            [],
          ]
        : declare(object("note")),
    );
    if (kind !== "reserved")
      result.push([
        "OWLObjectPropertyAssertionAxiom",
        object("note"),
        individual("n"),
        blank,
        [],
      ]);
  }
  return result;
}
const propagation = [
  [
    "import then link",
    higher,
    ":root a owl:Ontology; owl:imports :roles . " + link + marker,
    true,
  ],
  ["link then import", higher, header + link + edge + marker, false],
  ["late import", higher, header + link + marker + edge, false],
  ["late import then link", higher, header + marker + edge + link, false],
  ["absent import", undefined, header + link + marker, false],
  ["unseeded import then link", "", header + edge + link + marker, false],
  ["link then unseeded import", "", header + link + edge + marker, false],
];

const datatypeD = ":D a rdfs:Datatype . ";
const classHead = "_:h a owl:Class . ";
const cell = "_:h rdf:first :A; rdf:rest rdf:nil . ";
const intersection = ":D owl:intersectionOf _:h . ";
const equivalent = ":D owl:equivalentClass :C .";
const mixed =
  datatypeD +
  "_:h a owl:Class; rdf:first :A; rdf:rest rdf:nil . " +
  intersection;
const namedEntity = (kind, name) => ["OWL" + kind, ["IRI", ns + name]];
const cls = (name) => namedEntity("Class", name);
const type = (name) => namedEntity("Datatype", name);
const decl = (entity) => ["OWLDeclarationAxiom", entity, []];
const definition = (classes) =>
  classes
    ? ["OWLEquivalentClassesAxiom", [cls("C"), cls("D")], []]
    : ["OWLDatatypeDefinitionAxiom", type("D"), type("C"), []];
const classEvidence = [
  [
    "subclass",
    ":C rdfs:subClassOf :E . ",
    ["OWLSubClassOfAxiom", cls("C"), cls("E"), []],
  ],
  [
    "disjoint",
    ":C owl:disjointWith :E . ",
    ["OWLDisjointClassesAxiom", [cls("C"), cls("E")], []],
  ],
  [
    "assertion",
    ":i a :C . ",
    [
      "OWLClassAssertionAxiom",
      cls("C"),
      namedEntity("NamedIndividual", "i"),
      [],
    ],
  ],
  ["declared", ":C a owl:Class . ", decl(cls("C"))],
  ["absent", "", undefined],
];

function classModel(evidence, early, objectFiller = Boolean(evidence)) {
  const anonymous = [
    "OWLAnonymousIndividual",
    expect.any(String),
    expect.any(String),
  ];
  const annotationProperty = namedEntity("AnnotationProperty", "note");
  const attached = early
    ? [["OWLAnnotation", annotationProperty, anonymous, []]]
    : [];
  const result = [
    decl(type("D")),
    definition(early),
    [
      "OWLNegativeDataPropertyAssertionAxiom",
      namedEntity("DataProperty", "p"),
      namedEntity("NamedIndividual", "s"),
      [
        "OWLLiteral",
        "y",
        "",
        ["OWLDatatype", ["IRI", "http://www.w3.org/2001/XMLSchema#string"]],
      ],
      attached,
    ],
    [
      "OWLSubClassOfAxiom",
      cls("X"),
      objectFiller
        ? [
            "OWLObjectSomeValuesFrom",
            namedEntity("ObjectProperty", "note"),
            cls("C"),
          ]
        : [
            "OWLDataSomeValuesFrom",
            [namedEntity("DataProperty", "note")],
            type("C"),
          ],
      [],
    ],
  ];
  if (evidence) result.push(evidence);
  if (!early)
    result.push([
      "OWLAnnotationAssertionAxiom",
      annotationProperty,
      ["IRI", ns + "n"],
      anonymous,
      [],
    ]);
  return result;
}

// Released TPAllValuesFromHandler gives the named filler class evidence
// at the eligible universal, even when no later axiom refers to that owner.
const objectU = ":u a owl:ObjectProperty . ";
const dataU = ":u a owl:DatatypeProperty . ";
const universal = "_:u owl:onProperty :u; owl:allValuesFrom :C . ";
const refer = ":A rdfs:subClassOf _:u . ";
const use = ":D a rdfs:Datatype; owl:equivalentClass :C . ";
const allC = universal + refer;
const universals = [
  ["early", objectU + allC + use, "C", true],
  ["imported early", edge + allC + use, "C", true],
  ["imported late", allC + edge + use, null, false],
  ["unreferenced", objectU + universal + use, undefined, true],
  ["late", objectU + use + allC, "C", false],
  ["different filler", objectU + allC.replace(":C", ":E") + use, "E", false],
  ["late declaration", allC + objectU + use, null, false],
  [
    "reversed slots",
    objectU + "_:u owl:allValuesFrom :C; owl:onProperty :u . " + refer + use,
    null,
    false,
  ],
  ["data", dataU + allC + use, null, false],
  ["dual", objectU + dataU + allC + use, null, false],
  [
    "annotation",
    objectU + ":u a owl:AnnotationProperty . " + allC + use,
    null,
    false,
  ],
];

// In the released reader the universal triggers translation of the owner.
// The earlier existential wins and can request an individual in its child.
// A completed owner, a completed child and a known individual are separate
// reasons why the trigger need not spend another provider ID.
const oneOf = "_:c a owl:Class; owl:oneOf (_:i) . ";
const hasValue =
  "_:c a owl:Restriction; owl:onProperty :p; owl:hasValue _:i . ";
const selected =
  "_:r owl:onProperty :p; owl:someValuesFrom _:c; owl:allValuesFrom :T . :X rdfs:subClassOf _:r .";
const priorOwner =
  "_:prior owl:onProperty :p; owl:someValuesFrom _:c; owl:allValuesFrom :U . :Y rdfs:subClassOf _:prior . ";
const eagerChildren = [oneOf, hasValue].flatMap((child) => [
  ["selected", child, selected],
  ["no trigger", child, selected.replace("; owl:allValuesFrom :T", "")],
  ["prior individual", child, "_:i a :B . " + selected],
  ["shared child", child, priorOwner + selected],
  [
    "cached owner",
    child,
    "_:r owl:onProperty :p; owl:allValuesFrom :U . " + selected,
  ],
]);
eagerChildren.push(
  ["duplicate", oneOf.replace("(_:i)", "(_:i _:i)"), selected],
  [
    "unselected",
    oneOf.replace("(_:i) .", "(_:i); owl:onProperty :p; owl:hasValue _:j ."),
    selected,
  ],
  [
    "forward",
    hasValue,
    selected.replace(
      "_:r owl:onProperty :p; owl:someValuesFrom _:c;",
      "_:forward a owl:Restriction; owl:onProperty :p; owl:someValuesFrom _:c . _:r owl:onProperty :p; owl:someValuesFrom _:forward;",
    ),
  ],
  [
    "shared leaf",
    hasValue,
    hasValue.replace("_:c", "_:d") +
      priorOwner.replace("_:c", "_:d") +
      selected,
  ],
);

function unusedOperand(manager, root, kind, enumeration) {
  if (kind !== "cached owner" && kind !== "unselected") return [];
  const [row] = manager
    .getOntologyFormat(root)
    .getOntologyLoaderMetaData()
    .getUnparsedTriples();
  // Only the fresh document scope varies. The two endpoints must share it.
  const scope = row.subject.value.match(/^(doc_[a-f0-9]+_)a_c$/)?.[1];
  expect(scope).toBeDefined();
  const cell = enumeration && kind === "cached owner";
  return [
    {
      subject: { termType: "BlankNode", value: scope + "a_c" },
      predicate: {
        termType: "NamedNode",
        value: "http://www.w3.org/2002/07/owl#" + (cell ? "oneOf" : "hasValue"),
      },
      object: {
        termType: "BlankNode",
        value: scope + (cell ? "g_1" : kind === "unselected" ? "a_j" : "a_i"),
      },
    },
  ];
}

// Released 5.5.1 records the role of a translated blank property even
// without an inverse operand. That role can affect the next eager visit.
const firstInverse =
  op +
  "_:c a owl:Restriction; owl:onProperty _:inv; owl:hasValue :named . _:r owl:onProperty :p; owl:someValuesFrom _:c; owl:allValuesFrom :T . ";
const secondInverse =
  "_:d a owl:Restriction; owl:onProperty :p; owl:hasValue _:i . _:r2 owl:onProperty _:inv; owl:someValuesFrom _:d; owl:allValuesFrom :U . ";
const inverseUse =
  ":X rdfs:subClassOf _:r . " + secondInverse + ":Y rdfs:subClassOf _:r2 .";
const explicitInverse = "_:inv owl:inverseOf :q .";
const noTrigger = firstInverse.replace("; owl:allValuesFrom :T", "");
const inverseCases = [
  ["selected", firstInverse + inverseUse, 1],
  ["later inverse", firstInverse + secondInverse + explicitInverse, 1],
  [
    "subproperty",
    firstInverse + "_:inv rdfs:subPropertyOf :note . " + marker,
    0,
  ],
  ["no trigger", noTrigger + inverseUse, 0],
  ["explicit", explicitInverse + " " + firstInverse + inverseUse, 1],
  [
    "cached",
    firstInverse.replace(
      "_:r owl:onProperty :p;",
      "_:r owl:onProperty :p; owl:allValuesFrom :Prior . _:r owl:onProperty :p;",
    ) + inverseUse,
    0,
  ],
  ["late", noTrigger + inverseUse + " " + explicitInverse, 0],
];

// Native 5.5.1 converts the legacy self types into live literals. A prior
// negative assertion may take a literal before the eager restriction sees it.
const negativeFields =
  'owl:sourceIndividual :s; owl:assertionProperty :q; owl:targetValue "y"; a <http://www.w3.org/2006/12/owl11#NegativeDataPropertyAssertion>';
const selfLiteral = "owl:hasSelf true";
const minimumLiteral = "owl:minQualifiedCardinality 1";
const trigger =
  "_:r owl:onProperty :p; owl:someValuesFrom _:c; owl:allValuesFrom :T . ";
const selfChild = (term) =>
  op + "_:c a owl:Restriction; owl:onProperty _:inv; " + term + " . ";
const inverseLink = "_:inv rdfs:subPropertyOf :note . ";
const noteMarker =
  ':n owl:sourceIndividual :s; owl:assertionProperty :q; owl:targetValue "y"; :note _:i; a <http://www.w3.org/2006/12/owl11#NegativeDataPropertyAssertion> . ';
const drainChild = (property, term) =>
  (property ? "owl:" + property + " a owl:AnnotationProperty . " : "") +
  op +
  "_:c a owl:Restriction; owl:onProperty " +
  term +
  "; " +
  negativeFields +
  " . ";
const drainedLink = (property) =>
  drainChild(property, "_:inv; " + selfLiteral) +
  " " +
  trigger +
  inverseLink +
  ":n :note _:i; " +
  negativeFields +
  " . ";
const minimumChild = (self, property, again = "") =>
  drainChild(
    property,
    ":p; " +
      (self ? selfLiteral + "; " : "") +
      minimumLiteral +
      "; owl:onClass _:d",
  ) +
  (again ? "_:c " + again + " . " : "") +
  " _:d a owl:Restriction; owl:onProperty :p; owl:hasValue _:i . " +
  trigger +
  ":X rdfs:subClassOf _:r . ";
// Body, observed selection, drained predicate, allocations before import.
const selfCases = [
  ...[
    selfLiteral,
    "a owl:SelfRestriction",
    "a <http://www.w3.org/2006/12/owl11#SelfRestriction>",
  ].map((term) => [
    term,
    selfChild(term) + trigger + inverseUse + " ",
    "inverse",
    "",
    1,
  ]),
  [
    "explicit",
    explicitInverse + " " + selfChild(selfLiteral) + trigger + inverseUse + " ",
    "explicit",
    "",
    1,
  ],
  ...[selfLiteral, "a owl:SelfRestriction"].map((term) => [
    "link " + term,
    selfChild(term) + trigger + inverseLink + noteMarker,
    "logical",
    "",
    0,
  ]),
  [
    "late trigger",
    selfChild(selfLiteral) +
      "_:r owl:onProperty :p; owl:someValuesFrom _:c . " +
      inverseLink +
      noteMarker +
      "_:r owl:allValuesFrom :T . ",
    "annotation",
    "",
    1,
  ],
  ["link after drain", drainedLink("hasSelf"), "annotation", "hasSelf", 1],
  ["link without drain", drainedLink(""), "logical", "", 0],
  ["self drained", minimumChild(true, "hasSelf"), "minimum", "hasSelf", 1],
  ["self held", minimumChild(true, ""), "self", "", 0],
  [
    "self reinserted",
    minimumChild(true, "hasSelf", selfLiteral),
    "self",
    "hasSelf",
    0,
  ],
  [
    "minimum drained",
    minimumChild(false, "minQualifiedCardinality"),
    "error",
    "minQualifiedCardinality",
    0,
  ],
  ["minimum held", minimumChild(false, ""), "minimum", "", 1],
  [
    "minimum reinserted",
    minimumChild(false, "minQualifiedCardinality", minimumLiteral),
    "minimum",
    "minQualifiedCardinality",
    1,
  ],
  [
    "unselected",
    minimumChild(true, "hasSelf").replace(
      "owl:someValuesFrom _:c",
      "owl:someValuesFrom :C",
    ),
    "universal",
    "hasSelf",
    0,
  ],
];

function selfModel(selection, drained) {
  const p = namedEntity("ObjectProperty", "p");
  const inverseIRI = ["IRI", "_:genid-nodeid-_:inv"];
  const inverse = [
    "OWLObjectInverseOf",
    selection === "explicit"
      ? namedEntity("ObjectProperty", "q")
      : ["OWLObjectProperty", inverseIRI],
  ];
  const individual = (name) => [
    "OWLAnonymousIndividual",
    expect.any(String),
    expect.stringMatching(new RegExp("_a_" + name + "$")),
  ];
  const value = ["OWLObjectHasValue", p, individual("i")];
  const owl = "http://www.w3.org/2002/07/owl#";
  const annotation = (name) => ["OWLAnnotationProperty", ["IRI", owl + name]];
  const literal = (text, kind) => [
    "OWLLiteral",
    text,
    "",
    ["OWLDatatype", ["IRI", "http://www.w3.org/2001/XMLSchema#" + kind]],
  ];
  const minimum = literal("1", "integer");
  const assertion = (annotations) => [
    "OWLNegativeDataPropertyAssertionAxiom",
    namedEntity("DataProperty", "q"),
    namedEntity("NamedIndividual", "s"),
    literal("y", "string"),
    annotations,
  ];
  const expected = [decl(p)];
  if (drained)
    expected.push(
      decl(annotation(drained)),
      assertion([
        [
          "OWLAnnotation",
          annotation(drained),
          drained === "hasSelf" ? literal("true", "boolean") : minimum,
          [],
        ],
      ]),
    );
  if (selection === "inverse" || selection === "explicit") {
    expected.push(
      [
        "OWLSubClassOfAxiom",
        cls("X"),
        ["OWLObjectSomeValuesFrom", p, ["OWLObjectHasSelf", inverse]],
        [],
      ],
      [
        "OWLSubClassOfAxiom",
        cls("Y"),
        ["OWLObjectSomeValuesFrom", inverse, value],
        [],
      ],
    );
  } else if (selection === "logical") {
    const property = namedEntity("ObjectProperty", "note");
    expected.push(
      assertion([]),
      [
        "OWLObjectPropertyAssertionAxiom",
        property,
        namedEntity("NamedIndividual", "n"),
        individual("i"),
        [],
      ],
      ["OWLSubObjectPropertyOfAxiom", inverse, property, []],
    );
  } else if (selection === "annotation") {
    const property = namedEntity("AnnotationProperty", "note");
    expected.push(
      assertion([["OWLAnnotation", property, individual("i"), []]]),
      [
        "OWLSubAnnotationPropertyOfAxiom",
        ["OWLAnnotationProperty", inverseIRI],
        property,
        [],
      ],
    );
  } else {
    if (!drained) expected.push(assertion([]));
    if (selection === "self" || selection === "universal")
      expected.push([
        "OWLAnnotationAssertionAxiom",
        annotation("minQualifiedCardinality"),
        individual("c"),
        minimum,
        [],
      ]);
    const filler = {
      minimum: ["OWLObjectMinCardinality", 1, p, value],
      self: ["OWLObjectHasSelf", p],
      error: [
        "OWLClass",
        [
          "IRI",
          expect.stringMatching(
            /^http:\/\/org\.semanticweb\.owlapi\/error#Error\d+$/,
          ),
        ],
      ],
    };
    expected.push([
      "OWLSubClassOfAxiom",
      cls("X"),
      selection === "universal"
        ? ["OWLObjectAllValuesFrom", p, cls("T")]
        : ["OWLObjectSomeValuesFrom", p, filler[selection]],
      [],
    ]);
  }
  return expected;
}

const pendingHasValue = [
  {
    subject: { termType: "BlankNode", value: expect.stringMatching(/_a_d$/) },
    predicate: {
      termType: "NamedNode",
      value: "http://www.w3.org/2002/07/owl#hasValue",
    },
    object: { termType: "BlankNode", value: expect.stringMatching(/_a_i$/) },
  },
];

for (const form of ["string", "stream"]) {
  for (const nested of [false, true]) {
    test.each([
      ['"1"^^xsd:boolean', 0],
      ["true", 0],
      ["1", 1],
    ])(
      form +
        " " +
        (nested ? "nested" : "inline") +
        " converted qualified minimum %s",
      async (term, before) => {
        const { manager, read, document, load, lookup, check } = setup(
          form,
          "turtle",
          " \n",
        );
        const root = await read(
          "root",
          op +
            "_:c a owl:Restriction; owl:onProperty :p; owl:minQualifiedCardinality " +
            term +
            "; owl:onClass _:d . _:d a owl:Restriction; owl:onProperty :p; owl:hasValue _:i .  " +
            trigger +
            ":X rdfs:subClassOf _:r . " +
            (nested ? " :root owl:imports :leaf . " : "") +
            " " +
            declaration,
        );
        expect(
          [...root.getAxioms()]
            .filter((a) => a.entity?.kind === "OWLClass")
            .map((a) => a.entity.iri.value),
        ).toEqual(["_:genid" + (2147483648 + before + Number(nested))]);
        // The rejected minimum is retained as a blank-owner annotation.
        // Its individual is allocated after the import rather than in _:d.
        assertRoot(
          manager,
          root,
          before ? 3 : 4,
          1,
          before ? [] : pendingHasValue,
        );
        if (nested) check(lookup(), before);
        expect(load).toHaveBeenCalledTimes(Number(nested));
        check(await document("next", declaration), 2 + Number(nested));
      },
    );
    test.each(selfCases)(
      form + " " + (nested ? "nested" : "inline") + " live restriction %s",
      async (_, body, selection, drained, before) => {
        const { manager, read, document, load, lookup, check } = setup(
          form,
          "turtle",
          "\n",
        );
        const root = await read(
          "root",
          body +
            " " +
            (nested ? ":root owl:imports :leaf ." : "") +
            " " +
            declaration,
        );
        const expected = selfModel(selection, drained);
        expected.push(
          decl([
            "OWLClass",
            ["IRI", "_:genid" + (2147483648 + before + Number(nested))],
          ]),
        );
        const pending = ["self", "universal", "error"].includes(selection)
          ? pendingHasValue
          : [];
        const count = Number(selection !== "error");
        assertRoot(manager, root, expected.length, count, pending);
        expect([...root.getAxioms()].map((a) => a.toStructuralTuple())).toEqual(
          expect.arrayContaining(expected),
        );
        if (nested) {
          const leaf = lookup();
          assertRoot(manager, leaf, 1, 0);
          check(leaf, before);
        }
        check(await document("next", declaration), 1 + count + Number(nested));
        expect(load).toHaveBeenCalledTimes(Number(nested));
      },
    );
    test.each(inverseCases)(
      form + " " + (nested ? "nested" : "inline") + " inverse property %s",
      async (kind, body, offset) => {
        const { manager, read, document, load, lookup, check } = setup(
          form,
          "turtle",
          " \n",
        );
        const root = await read(
          "root",
          body +
            " " +
            (nested ? ":root owl:imports :leaf . " : "") +
            declaration,
        );
        const p = namedEntity("ObjectProperty", "p");
        const q = namedEntity("ObjectProperty", "q");
        const inverse = [
          "OWLObjectInverseOf",
          kind === "explicit" || kind === "late"
            ? q
            : ["OWLObjectProperty", ["IRI", "_:genid-nodeid-_:inv"]],
        ];
        const expected = [
          decl(p),
          decl([
            "OWLClass",
            ["IRI", "_:genid" + (2147483648 + offset + Number(nested))],
          ]),
        ];
        if (kind === "later inverse")
          expected.push(["OWLInverseObjectPropertiesAxiom", [inverse, q], []]);
        else if (kind === "subproperty")
          expected.push(...negativeModel("inverse", false, inverse));
        else {
          const blank = [
            "OWLAnonymousIndividual",
            expect.any(String),
            expect.stringMatching(/_a_i$/),
          ];
          expected.push(
            [
              "OWLSubClassOfAxiom",
              cls("X"),
              kind === "cached"
                ? ["OWLObjectAllValuesFrom", p, cls("Prior")]
                : [
                    "OWLObjectSomeValuesFrom",
                    p,
                    [
                      "OWLObjectHasValue",
                      inverse,
                      namedEntity("NamedIndividual", "named"),
                    ],
                  ],
              [],
            ],
            [
              "OWLSubClassOfAxiom",
              cls("Y"),
              [
                "OWLObjectSomeValuesFrom",
                inverse,
                ["OWLObjectHasValue", p, blank],
              ],
              [],
            ],
          );
        }
        const pending =
          kind === "cached"
            ? [
                {
                  subject: {
                    termType: "BlankNode",
                    value: expect.stringMatching(/_a_c$/),
                  },
                  predicate: {
                    termType: "NamedNode",
                    value: "http://www.w3.org/2002/07/owl#hasValue",
                  },
                  object: { termType: "NamedNode", value: ns + "named" },
                },
              ]
            : [];
        assertRoot(
          manager,
          root,
          expected.length,
          Number(kind !== "later inverse"),
          pending,
        );
        expect([...root.getAxioms()].map((a) => a.toStructuralTuple())).toEqual(
          expect.arrayContaining(expected),
        );
        expect(load).toHaveBeenCalledTimes(Number(nested));
        if (nested) check(lookup(), offset);
        check(await document("next", declaration), 2 + Number(nested));
      },
    );
    test.each(eagerChildren)(
      form + " " + (nested ? "nested" : "inline") + " eager %s (#%#)",
      async (kind, child, owner) => {
        const { manager, read, document, load, lookup, check } = setup(
          form,
          "turtle",
          "\n",
        );
        const root = await read(
          "root",
          op +
            child +
            owner +
            " " +
            (nested ? ":root owl:imports :leaf . " : "") +
            declaration +
            " ",
        );
        const enumeration = child.includes("owl:oneOf");
        const cached = kind === "cached owner";
        const cells = kind === "duplicate" ? 2 : Number(enumeration);
        const offset = cells + Number(!cached && kind !== "no trigger");
        const property = namedEntity("ObjectProperty", "p");
        const individual = [
          "OWLAnonymousIndividual",
          expect.any(String),
          expect.stringMatching(/_a_i$/),
        ];
        const filler = enumeration
          ? ["OWLObjectOneOf", [individual]]
          : ["OWLObjectHasValue", property, individual];
        const some = (value) => ["OWLObjectSomeValuesFrom", property, value];
        const expression = cached
          ? ["OWLObjectAllValuesFrom", property, cls("U")]
          : some(kind === "forward" ? some(filler) : filler);
        const expected = [
          decl(property),
          decl([
            "OWLClass",
            ["IRI", "_:genid" + (2147483648 + offset + Number(nested))],
          ]),
          ["OWLSubClassOfAxiom", cls("X"), expression, []],
        ];
        if (kind === "prior individual")
          expected.push(["OWLClassAssertionAxiom", cls("B"), individual, []]);
        if (kind === "shared child" || kind === "shared leaf")
          expected.push(["OWLSubClassOfAxiom", cls("Y"), some(filler), []]);
        assertRoot(
          manager,
          root,
          expected.length,
          Number(!cached),
          unusedOperand(manager, root, kind, enumeration),
        );
        expect([...root.getAxioms()].map((a) => a.toStructuralTuple())).toEqual(
          expect.arrayContaining(expected),
        );
        expect(load).toHaveBeenCalledTimes(Number(nested));
        if (nested) check(lookup(), offset);
        check(
          await document("next", declaration),
          cells + Number(!cached) + Number(nested) + 1,
        );
      },
    );
  }
  // Class membership of the list head can supply the owner even when
  // that owner already has independent datatype membership.
  test.each([
    ["mixed", mixed, true],
    ["renamed", mixed.replaceAll("_:h", "_:list"), true],
    ["untyped", datatypeD + cell + intersection, false],
    ["late class", datatypeD + cell + intersection + classHead, false],
    ["class first", classHead + cell + datatypeD + intersection, true],
    ["late owner", classHead + cell + intersection + datatypeD, true],
  ])(form + " intersection precedence for %s", async (_, body, classes) => {
    const request = {
      documentIRI: ns + "root",
      format: "turtle",
      text: prefixes + header + body + equivalent + "\n",
    };
    const source = () => traversalSource(request, form, [7], []);
    const expected = [
      decl(type("D")),
      definition(classes),
      [
        "OWLEquivalentClassesAxiom",
        [cls("D"), ["OWLObjectIntersectionOf", [cls("A")]]],
        [],
      ],
    ];
    const check = (o, metadata) => {
      expect(o.getAxiomCount()).toBe(3);
      expect([...o.getAxioms()].map((a) => a.toStructuralTuple())).toEqual(
        expect.arrayContaining(expected),
      );
      expect(metadata.getUnparsedTriples()).toEqual([]);
    };
    const configuration = new OWLOntologyLoaderConfiguration({
      ...java,
      ...config,
    });
    const { dataset } = await createTurtleSyntaxAdapter().parse(
      source(),
      configuration,
    );
    try {
      const { ontology, context } = await new RdfToOwlTranslator().translate(
        dataset,
        { configuration },
      );
      check(ontology, context.loaderMetaData);
    } finally {
      dataset.release();
    }
    const manager = OWLManager.createOWLOntologyManager(java);
    const ontology = await manager.loadOntologyFromOntologyDocument(
      source(),
      config,
    );
    check(
      ontology,
      manager.getOntologyFormat(ontology).getOntologyLoaderMetaData(),
    );
  });
  for (const placement of ["inline", "nested", "both"]) {
    test.each(universals)(
      form + " " + placement + " universal filler with %s evidence",
      async (kind, before, objectClass, early) => {
        const imported = kind.startsWith("imported");
        const { manager, read, document, lookup, load, check } = setup(
          form,
          "turtle",
          " \n",
          imported ? objectU.trimEnd() : undefined,
        );
        const existential =
          "_:r owl:onProperty :note; owl:someValuesFrom :C . :X rdfs:subClassOf _:r . ";
        const callback =
          placement === "inline"
            ? declaration
            : placement === "nested"
              ? ":root owl:imports :leaf ."
              : ":root owl:imports :leaf . " + declaration;
        const root = await read(
          "root",
          before + existential + marker + callback,
        );
        const expected = classModel(
          undefined,
          early,
          early || objectClass === "C",
        );
        if (!imported && kind !== "data")
          expected.push(decl(namedEntity("ObjectProperty", "u")));
        if (kind === "data" || kind === "dual")
          expected.push(decl(namedEntity("DataProperty", "u")));
        if (kind === "annotation")
          expected.push(decl(namedEntity("AnnotationProperty", "u")));
        if (objectClass !== undefined)
          expected.push([
            "OWLSubClassOfAxiom",
            cls("A"),
            objectClass
              ? [
                  "OWLObjectAllValuesFrom",
                  namedEntity("ObjectProperty", "u"),
                  cls(objectClass),
                ]
              : [
                  "OWLDataAllValuesFrom",
                  [namedEntity("DataProperty", "u")],
                  type("C"),
                ],
            [],
          ]);
        if (placement !== "nested")
          expected.push(
            decl([
              "OWLClass",
              [
                "IRI",
                "_:genid" +
                  (2147483648 + Number(early) + Number(placement === "both")),
              ],
            ]),
          );
        assertRoot(manager, root, expected.length, 1);
        expect([...root.getAxioms()].map((a) => a.toStructuralTuple())).toEqual(
          expect.arrayContaining(expected),
        );
        expect(load.mock.calls.map(([iri]) => iri.value)).toEqual([
          ...(imported ? [ns + "roles"] : []),
          ...(placement === "inline" ? [] : [ns + "leaf"]),
        ]);
        if (imported) {
          const roles = manager.getOntology(
            manager
              .getOWLDataFactory()
              .getOWLOntologyID(IRI.create(ns + "roles")),
          );
          assertRoot(manager, roles, 1, 0);
          expect([...roles.getAxioms()][0].toStructuralTuple()).toEqual(
            decl(namedEntity("ObjectProperty", "u")),
          );
        }
        if (placement !== "inline") check(lookup(), Number(early));
        check(
          await document("next", declaration),
          2 + Number(placement === "both"),
        );
      },
    );
    // At the equivalentClass link the released handler honors current class
    // evidence before datatype evidence. A subsequent class use can still
    // affect the filler without changing that earlier decision.
    test.each(
      classEvidence.flatMap(([kind, text, model]) =>
        text
          ? [
              [kind, "before", text, model],
              [kind, "after", text, model],
            ]
          : [[kind, "none", text, model]],
      ),
    )(
      form + " " + placement + " class role from %s (%s link)",
      async (_, when, text, model) => {
        const { manager, read, lookup, load, check } = setup(
          form,
          "turtle",
          " \n",
        );
        const early = when === "before";
        const use = ":D a rdfs:Datatype; owl:equivalentClass :C . ";
        const restriction =
          "_:r owl:onProperty :note; owl:someValuesFrom :C . :X rdfs:subClassOf _:r . ";
        const suffix =
          placement === "inline"
            ? declaration
            : placement === "nested"
              ? ":root owl:imports :leaf ."
              : ":root owl:imports :leaf . " + declaration;
        const root = await read(
          "root",
          (early ? text + use : use + text) + restriction + marker + suffix,
        );
        const expected = classModel(model, early);
        if (placement !== "nested")
          expected.push(
            decl([
              "OWLClass",
              [
                "IRI",
                "_:genid" +
                  (2147483648 + Number(early) + Number(placement === "both")),
              ],
            ]),
          );
        assertRoot(manager, root, expected.length, 1);
        expect([...root.getAxioms()].map((a) => a.toStructuralTuple())).toEqual(
          expect.arrayContaining(expected),
        );
        expect(load).toHaveBeenCalledTimes(placement === "inline" ? 0 : 1);
        if (placement !== "inline") check(lookup(), Number(early));
        check(
          await read("next", declaration),
          2 + Number(placement === "both"),
        );
      },
    );
    // Both complement endpoints gain datatype membership at the link.
    // A later link cannot change the prior streaming existential decision.
    const complement = "owl:datatypeComplementOf xsd:string";
    const complements = [
      ["blank complement", "_:T", complement, 0],
      ["named complement", ":T", complement, 0],
      ["blank complement", "_:T", complement, 1, true],
      ["named complement", ":T", complement, 1, true],
      ["literal", ":T", 'owl:datatypeComplementOf "ignored"', 1],
      ["nonmatching", ":T", complement, 1],
    ];
    if (placement !== "both")
      complements.push(
        ["datatype", ":T", "owl:equivalentClass xsd:string", 0],
        [
          "intersection",
          ":T",
          "owl:intersectionOf (xsd:string xsd:integer)",
          3,
        ],
      );
    test.each(complements)(
      form + " " + placement + " existential using %s (#%#)",
      async (kind, term, expression, offset, late = false) => {
        const { manager, read, document, lookup, load, check } = setup(
          form,
          "turtle",
          " \n",
        );
        const definition =
          (kind === "nonmatching" ? ":Other" : term) + " " + expression + " . ";
        const restriction =
          "_:r owl:onProperty :note; owl:someValuesFrom " + term + " . ";
        const body =
          (late ? restriction + definition : definition + restriction) +
          ":X rdfs:subClassOf _:r . " +
          marker +
          " ";
        const suffix =
          placement === "inline"
            ? declaration
            : placement === "nested"
              ? ":root owl:imports :leaf ."
              : ":root owl:imports :leaf . " + declaration;
        const root = await read("root", body + suffix);
        const expected = negativeModel(kind, late);
        if (placement !== "nested")
          expected.push([
            "OWLDeclarationAxiom",
            [
              "OWLClass",
              [
                "IRI",
                "_:genid" +
                  (2147483648 + offset + Number(placement === "both")),
              ],
            ],
            [],
          ]);
        const named = (value) => ({ termType: "NamedNode", value });
        const pending =
          kind === "named complement" || kind === "nonmatching"
            ? [
                {
                  subject: named(ns + (kind === "nonmatching" ? "Other" : "T")),
                  predicate: named(
                    "http://www.w3.org/2002/07/owl#datatypeComplementOf",
                  ),
                  object: named("http://www.w3.org/2001/XMLSchema#string"),
                },
              ]
            : [];
        assertRoot(manager, root, expected.length, 1, pending);
        expect([...root.getAxioms()].map((a) => a.toStructuralTuple())).toEqual(
          expect.arrayContaining(expected),
        );
        expect(load).toHaveBeenCalledTimes(placement === "inline" ? 0 : 1);
        if (placement !== "inline") check(lookup(), offset);
        const next = await document("next", declaration);
        check(
          next,
          kind === "intersection" ? 4 : 2 + Number(placement === "both"),
        );
      },
    );
    test.each(placement === "both" ? callbackLeads.slice(0, 3) : callbackLeads)(
      form + " " + placement + " callback with %s evidence",
      async (kind, before, negativeBody) => {
        const { manager, read, lookup, load, check } = setup(
          form,
          "turtle",
          " ",
        );
        const body =
          (placement === "both" ? before.trimEnd() : before) +
          " " +
          negativeBody;
        const imp = ":root owl:imports :leaf .";
        const root = await read(
          "root",
          body +
            (placement === "inline"
              ? declaration
              : placement === "nested"
                ? imp
                : imp + " " + declaration),
        );
        const offset = kind === "slot" ? 1 : 0;
        const expected = negativeModel(kind);
        if (placement !== "nested")
          expected.push([
            "OWLDeclarationAxiom",
            [
              "OWLClass",
              [
                "IRI",
                "_:genid" +
                  (2147483648 + offset + Number(placement === "both")),
              ],
            ],
            [],
          ]);
        const anonymous = kind === "consumed" || kind === "reserved" ? 0 : 1;
        assertRoot(manager, root, expected.length, anonymous);
        expect([...root.getAxioms()].map((a) => a.toStructuralTuple())).toEqual(
          expect.arrayContaining(expected),
        );
        expect(load).toHaveBeenCalledTimes(placement === "inline" ? 0 : 1);
        if (placement !== "inline") {
          const child = lookup();
          check(child, offset);
          expect(child.getAxiomCount()).toBe(1);
          expect(manager.getImportsClosure(root)).toEqual(
            new Set([root, child]),
          );
        }
        check(
          await read("next", declaration),
          anonymous + 1 + Number(placement === "both"),
        );
      },
    );
  }
  test.each([true, false])(
    form + " imported object-property evidence before the negative marker %s",
    async (early) => {
      const { manager, read, lookup, check, load } = setup(
        form,
        "turtle",
        "\n",
        ":note a owl:ObjectProperty .",
      );
      const edge = ":root owl:imports :roles . ";
      const marker = custom + " ";
      const root = await read(
        "root",
        (early ? edge + marker : marker + edge) + ":root owl:imports :leaf .",
      );
      const axioms = [...root.getAxioms()];
      assertRoot(manager, root, early ? 2 : 1, 1);
      const negativeAxiom = axioms.find(
        (a) => a.kind === "OWLNegativeDataPropertyAssertionAxiom",
      );
      expect(
        negativeAxiom.annotations.map((a) => a.property.iri.value),
      ).toEqual(early ? [] : [note]);
      expect(
        axioms.some((a) => a.kind === "OWLObjectPropertyAssertionAxiom"),
      ).toBe(early);
      expect(load.mock.calls.map(([iri]) => iri.value)).toEqual([
        ns + "roles",
        ns + "leaf",
      ]);
      check(lookup(), early ? 0 : 1);
      check(await read("next", declaration), 2);
    },
  );
  test(
    form + " a literal header annotation leaves the first callback unshifted",
    async () => {
      const manager = OWLManager.createOWLOntologyManager(java);
      const text =
        prefixes +
        ':root a owl:Ontology; rdfs:label "hi" . ' +
        declaration +
        "\n";
      const root = await manager.loadOntologyFromOntologyDocument(
        traversalSource(
          { documentIRI: ns + "root", text, format: "turtle" },
          form,
          [7],
          [],
        ),
        config,
      );
      expect(
        [...root.getAnnotations()].map((a) => a.value.lexicalForm),
      ).toEqual(["hi"]);
      expect([...root.getAxioms()].map((a) => a.entity.iri.value)).toEqual([
        "_:genid2147483648",
      ]);
      assertRoot(manager, root, 1, 0);
    },
  );
  test.each(postRows)(
    form + " post-stream allocation for %s",
    async (_, body, total, count) => {
      const { manager, read, check, load } = setup(form, "inline");
      const root = await read("root", body);
      assertRoot(manager, root, count, total);
      check(await read("next", declaration), total);
      expect(load).not.toHaveBeenCalled();
    },
  );
  for (const route of ["inline", "turtle", "rdfxml"]) {
    // Streaming propagation occurs at the link. A later import can change
    // its eventual axiom without changing the earlier marker's payload.
    test.each(propagation)(
      form + " " + route + " negative annotation with %s",
      async (_, roles, text, propagated) => {
        const { manager, document, lookup, load, read, check } = setup(
          form,
          route,
          "\n",
          roles,
        );
        const inline = route === "inline";
        const root = await document(
          "root",
          text + (inline ? declaration : ":root owl:imports :leaf ."),
        );
        assertRoot(manager, root, 2 + Number(propagated) + Number(inline), 1);
        const axioms = [...root.getAxioms()];
        const kind = roles ? "ObjectProperty" : "AnnotationProperty";
        expect(axioms.map((a) => a.toStructuralTuple())).toContainEqual([
          "OWLSub" + kind + "OfAxiom",
          ["OWL" + kind, ["IRI", note]],
          ["OWL" + kind, ["IRI", ns + "higher"]],
          [],
        ]);
        const negative = axioms.find(
          (a) => a.kind === "OWLNegativeDataPropertyAssertionAxiom",
        );
        expect(negative.annotations.map((a) => a.property.iri.value)).toEqual(
          propagated ? [] : [note],
        );
        const assertion = axioms.find(
          (a) => a.kind === "OWLObjectPropertyAssertionAxiom",
        );
        if (propagated) {
          expect(assertion.property.iri.value).toBe(note);
          expect(assertion.subject.iri.value).toBe(ns + "n");
        } else expect(assertion).toBeUndefined();
        expect(load.mock.calls.map(([iri]) => iri.value)).toEqual([
          ...(roles === undefined ? [] : [ns + "roles"]),
          ...(inline ? [] : [ns + "leaf"]),
        ]);
        check(inline ? root : lookup(), propagated ? 0 : 1);
        check(await read("next", declaration), 2);
      },
    );

    // None of these resource fields is available to the annotation drain.
    // The negative assertion's own property slot exposes a named callback IRI.
    test.each(["onProperty", "versionIRI", "assertionProperty"])(
      form + " " + route + " consumed or reserved owl:%s",
      async (field) => {
        const { manager, read, lookup, load, check } = setup(form, route, "\n");
        const inline = route === "inline";
        const own = field === "assertionProperty";
        const predicate = "owl:" + field;
        const body = own
          ? negative(":s").replace(
              "owl:assertionProperty :p",
              "owl:assertionProperty _:i",
            )
          : marker.replace(":note", predicate);
        const root = await read(
          "root",
          predicate +
            " a owl:AnnotationProperty . " +
            body +
            (inline ? declaration : ":root owl:imports :leaf ."),
        );
        assertRoot(manager, root, 2 + Number(inline), 0);
        const df = manager.getOWLDataFactory();
        const expected = [
          df.getOWLDeclarationAxiom(
            df.getOWLAnnotationProperty(
              IRI.create("http://www.w3.org/2002/07/owl#" + field),
            ),
          ),
          df.getOWLNegativeDataPropertyAssertionAxiom(
            df.getOWLDataProperty(
              IRI.create(own ? "_:genid-nodeid-_:i" : ns + "p"),
            ),
            df.getOWLNamedIndividual(IRI.create(ns + "s")),
            df.getOWLLiteral("y"),
          ),
        ];
        if (inline)
          expected.push(
            df.getOWLDeclarationAxiom(
              df.getOWLClass(IRI.create("_:genid2147483648")),
            ),
          );
        else check(lookup(), 0);
        expect([...root.getAxioms()].map((a) => a.toStructuralTuple())).toEqual(
          expect.arrayContaining(expected.map((a) => a.toStructuralTuple())),
        );
        expect(load).toHaveBeenCalledTimes(inline ? 0 : 1);
        check(await read("next", declaration), 1);
      },
    );
    test.each(legacyPayloads)(
      form + " " + route + " negative annotation allocation for %s",
      async (kind, before, after, atImport, total, properties) => {
        const { manager, read, lookup, check, load } = setup(form, route, "\n");
        const inline = route === "inline";
        const root = await read(
          "root",
          before +
            " " +
            (inline ? declaration : ":root owl:imports :leaf .") +
            " " +
            after,
        );
        const target = inline ? root : lookup();
        const classes = [...target.getAxioms()].filter(
          (a) =>
            a.kind === "OWLDeclarationAxiom" && a.entity.kind === "OWLClass",
        );
        expect(classes.map((a) => a.entity.iri.value)).toEqual([
          "_:genid" + (2147483648 + atImport),
        ]);
        if (!inline) check(target, atImport);
        const axioms = [...root.getAxioms()];
        const axiom = axioms.find(
          (a) => a.kind === "OWLNegativeDataPropertyAssertionAxiom",
        );
        expect(axiom.property.iri.value).toBe(ns + "p");
        expect(axiom.value.lexicalForm).toBe("y");
        if (kind === "same" || kind === "distinct") {
          expect(axiom.subject.kind).toBe("OWLAnonymousIndividual");
          expect(axiom.subject.equals(axiom.annotations[0].value)).toBe(
            kind === "same",
          );
        } else expect(axiom.subject.iri.value).toBe(ns + "s");
        if (kind === "prior")
          expect(
            axioms
              .find((a) => a.kind === "OWLClassAssertionAxiom")
              .individual.equals(axiom.annotations[0].value),
          ).toBe(true);
        expect(
          axiom.annotations.map((a) => a.property.iri.value).sort(),
        ).toEqual([...properties].sort());
        for (const annotation of axiom.annotations)
          if (kind === "named") expect(annotation.value.value).toBe(ns + "i");
          else expect(annotation.value.kind).toBe("OWLAnonymousIndividual");
        const hasDeclaration =
          kind.startsWith("annotation ") || kind.startsWith("object ");
        const independent = kind === "object before" || kind === "prior";
        assertRoot(
          manager,
          root,
          1 + Number(hasDeclaration) + Number(independent) + Number(inline),
          kind === "generated" ? 1 : total,
        );
        expect(
          axioms.some((a) => a.kind === "OWLObjectPropertyAssertionAxiom"),
        ).toBe(kind === "object before");
        expect(load).toHaveBeenCalledTimes(inline ? 0 : 1);
        check(await read("next", declaration), total + 1);
      },
    );
    test(
      form +
        " " +
        route +
        " deferred hasValue spends its ID after the callback",
      async () => {
        const { manager, read, lookup, check } = setup(form, route, "\n");
        const inline = route === "inline";
        const body =
          op +
          "_:c a owl:Restriction; owl:onProperty :p; owl:hasValue _:i . _:r owl:onProperty :p; owl:allValuesFrom _:c . :X rdfs:subClassOf _:r . ";
        const root = await read(
          "root",
          body + (inline ? declaration : ":root owl:imports :leaf .") + " ",
        );
        assertRoot(manager, root, inline ? 3 : 2, 1);
        check(inline ? root : lookup(), 0, inline);
        check(await read("next", declaration), 2);
      },
    );
    test.each(negativeRows)(
      form + " " + route + " negative data assertion %s",
      async (kind, before, after, atImport, total) => {
        const { manager, read, lookup, check, load } = setup(form, route);
        const inline = route === "inline";
        const root = await read(
          "root",
          before +
            (inline ? declaration : ":root owl:imports :leaf .") +
            (after ? " " + after : ""),
        );
        const negatives = [...root.getAxioms()].filter(
          (a) => a.kind === "OWLNegativeDataPropertyAssertionAxiom",
        );
        expect(negatives).toHaveLength(kind === "separate" ? 2 : 1);
        for (const axiom of negatives)
          expect(axiom.toStructuralTuple()).toEqual([
            "OWLNegativeDataPropertyAssertionAxiom",
            ["OWLDataProperty", ["IRI", ns + "p"]],
            kind === "named"
              ? ["OWLNamedIndividual", ["IRI", ns + "i"]]
              : [
                  "OWLAnonymousIndividual",
                  expect.any(String),
                  expect.any(String),
                ],
            [
              "OWLLiteral",
              "y",
              "",
              [
                "OWLDatatype",
                ["IRI", "http://www.w3.org/2001/XMLSchema#string"],
              ],
            ],
            [],
          ]);
        assertRoot(
          manager,
          root,
          negatives.length + Number(inline) + Number(kind === "prior class"),
          kind === "named" ? 0 : negatives.length,
        );
        check(inline ? root : lookup(), atImport);
        check(await read("next", declaration), total + 1);
        expect(load).toHaveBeenCalledTimes(inline ? 0 : 1);
      },
    );
    test.each([
      ["deferred class", deferred, 0, 1],
      ["streamed class first", "_:i a :C . " + deferred, 1, 2],
      ["pending property", assertion, 0, 2],
    ])(
      form + " " + route + " callback before final use of %s",
      async (_, body, atImport, count) => {
        const { manager, read, lookup, check, load } = setup(form, route);
        const inline = route === "inline";
        const root = await read(
          "root",
          body + (inline ? declaration : ":root owl:imports :leaf ."),
        );
        assertRoot(manager, root, count + Number(inline), 1);
        check(inline ? root : lookup(), atImport, inline && body === assertion);
        check(await read("next", declaration), 2);
        expect(load).toHaveBeenCalledTimes(inline ? 0 : 1);
      },
    );
    test.each(rows)(
      form + " " + route + " callback with %s subject timing",
      async (kind, before, after, atImport, total) => {
        const { manager, read, lookup, check, load } = setup(form, route);
        const inline = route === "inline";
        const root = await read(
          "root",
          before + (inline ? declaration : ":root owl:imports :leaf .") + after,
        );
        const target = inline ? root : lookup();
        expect(load).toHaveBeenCalledTimes(inline ? 0 : 1);
        expect(manager.getImportsClosure(root)).toEqual(
          new Set([root, target]),
        );
        check(target, atImport);
        const assertions = [...root.getAxioms()].filter(
          (a) => a.kind === "OWLClassAssertionAxiom",
        );
        const expected =
          kind === "no subject"
            ? []
            : ["repeated", "separate", "straddling"].includes(kind)
              ? ["C", "D"]
              : ["C"];
        expect(
          assertions.map((a) => a.classExpression.iri.value).sort(),
        ).toEqual(expected.map((k) => ns + k));
        expect(root.getAxiomCount()).toBe(expected.length + Number(inline));
        for (const { individual } of assertions)
          expect(individual.kind).toBe(
            kind === "named" ? "OWLNamedIndividual" : "OWLAnonymousIndividual",
          );
        if (assertions.length === 2)
          expect(
            assertions[0].individual.equals(assertions[1].individual),
          ).toBe(kind !== "separate");
        if (!inline) {
          expect(target.getAxiomCount()).toBe(1);
          expect(
            manager
              .getOntologyFormat(root)
              .getOntologyLoaderMetaData()
              .getUnparsedTriples(),
          ).toEqual([]);
        }
        // Observe the completed count through another public callback. The
        // consumer prefix must not also be charged at final reconstruction.
        check(await read("next", declaration), total + 1);
      },
    );
    if (route === "inline") continue;
    test.each([false, true])(
      form + " " + route + " prior successful load, preloaded leaf %s",
      async (managed) => {
        const { read, load, preload, lookup, check } = setup(form, route);
        const prior = managed
          ? await preload()
          : await read("prior", declaration);
        check(prior, 0);
        await read("root", "_:i a :C . :root owl:imports :leaf .");
        expect(load).toHaveBeenCalledTimes(managed ? 0 : 1);
        if (managed) expect(lookup()).toBe(prior);
        check(lookup(), managed ? 0 : 2);
        check(await read("next", declaration), managed ? 2 : 3);
      },
    );
  }
}
