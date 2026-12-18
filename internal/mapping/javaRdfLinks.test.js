import { afterAll, expect, jest, test } from "@jest/globals";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";
import { JavaRdfPunning, PropertyEvidence } from "./propertyCategoryPunning.js";

const owl = "http://www.w3.org/2002/07/owl#",
  rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const rdfs = "http://www.w3.org/2000/01/rdf-schema#",
  string = "http://www.w3.org/2001/XMLSchema#string";
const iri = (name) => ["IRI", name.includes(":") ? name : "urn:roles:" + name];
const entity = (kind, name = "q") => ["OWL" + kind, iri(name)];
const op = (name) => entity("ObjectProperty", name),
  dp = (name) => entity("DataProperty", name),
  ap = (name) => entity("AnnotationProperty", name);
const cls = (name) => entity("Class", name),
  dt = (name) => entity("Datatype", name);
const ax = (kind, ...parts) => ["OWL" + kind + "Axiom", ...parts, []];
const declare = (term) => ax("Declaration", term);
const named = (name) => ({ termType: "NamedNode", value: iri(name)[1] });
const pending = (s, p, o) => ({
  subject: named(s),
  predicate: named(p),
  object: named(o),
});
const functional = (name) =>
  pending(name, rdf + "type", owl + "FunctionalProperty");
const objectAll = ax("SubClassOf", cls("C"), [
  "OWLObjectAllValuesFrom",
  op(),
  cls(string),
]);
const dataAll = ax("SubClassOf", cls("C"), [
  "OWLDataAllValuesFrom",
  [dp()],
  dt(string),
]);
const dataSome = ax("SubClassOf", cls("C"), [
  "OWLDataSomeValuesFrom",
  [dp()],
  dt(string),
]);
const all =
  ":C rdfs:subClassOf [ owl:onProperty :q; owl:allValuesFrom xsd:string ] .";
const some = all.replace("allValuesFrom", "someValuesFrom");
const fp = ":p a owl:FunctionalProperty .",
  fq = ":q a owl:FunctionalProperty .";
const qo = ":q a owl:ObjectProperty .",
  qd = ":q a owl:DatatypeProperty .",
  qa = ":q a owl:AnnotationProperty .";

const cases = [];
// Preserve the separate archived controls' exact line and space separators.
function add(id, count, body, axioms, residual = []) {
  const text = prefixes + (Array.isArray(body) ? body.join("\n") : body) + "\n";
  cases.push({ id, count, text, axioms, residual });
}

// Reconsider the previously stored trio before storing this occurrence.
// The repeated source or property can dispatch a declaration at visit four.
const source = ":a owl:annotatedSource :q .",
  property = ":a owl:annotatedProperty rdf:type .";
const target = (type) => ":a owl:annotatedTarget " + type + " .";
const fields = (type) => [
  pending("a", owl + "annotatedSource", "q"),
  pending("a", owl + "annotatedProperty", rdf + "type"),
  pending(
    "a",
    owl + "annotatedTarget",
    type === "rdfs:Datatype" ? rdfs + "Datatype" : owl + type.slice(4),
  ),
];
const range = ":r rdfs:range :q .";
for (const [id, type, term, reader, result] of [
  [
    "class",
    "owl:Class",
    cls(),
    range,
    ax("ObjectPropertyRange", op("r"), cls()),
  ],
  [
    "datatype",
    "rdfs:Datatype",
    dt(),
    range,
    ax("DataPropertyRange", dp("r"), dt()),
  ],
  ["object", "owl:ObjectProperty", op(), all, objectAll],
  [
    "data",
    "owl:DatatypeProperty",
    dp(),
    fq,
    ax("FunctionalDataProperty", dp()),
  ],
  [
    "annotation",
    "owl:AnnotationProperty",
    ap(),
    ":q rdfs:domain :C .",
    ax("AnnotationPropertyDomain", ap(), iri("C")),
  ],
  [
    "individual",
    "owl:NamedIndividual",
    entity("NamedIndividual"),
    ":q a :C .",
    ax("ClassAssertion", cls("C"), entity("NamedIndividual")),
  ],
])
  add(
    "trio-" + id,
    reader === all ? 7 : 5,
    [target(type), property, source, source, reader],
    [declare(term), result],
    fields(type),
  );
const object = "owl:ObjectProperty",
  trio = [target(object), property, source];
add(
  "trio-object-late",
  7,
  [...trio, all, source],
  [declare(op()), dataAll],
  fields(object),
);
add("trio-object-no-repeat", 6, [...trio, all], [dataAll], fields(object));
add(
  "trio-object-property-last",
  7,
  [source, target(object), property, property, all],
  [declare(op()), objectAll],
  fields(object),
);

const sub = ":q rdfs:subPropertyOf :p .",
  eq = ":q owl:equivalentProperty :p .";
const subObject = ax("SubObjectPropertyOf", op(), op("p"));
const subData = ax("SubDataPropertyOf", dp(), dp("p"));
const subAnnotation = ax("SubAnnotationPropertyOf", ap(), ap("p"));
const fd = ax("FunctionalDataProperty", dp("p")),
  fo = ax("FunctionalObjectProperty", op());
add(
  "sub-object",
  3,
  [qo, sub, fp],
  [declare(op()), subObject, ax("FunctionalObjectProperty", op("p"))],
);
add("sub-data", 3, [qd, sub, fp], [declare(dp()), subData, fd]);
add(
  "sub-late-object",
  3,
  [sub, qo, fp],
  [declare(op()), subAnnotation],
  [functional("p")],
);
add(
  "sub-annotation-super",
  4,
  [":p a owl:AnnotationProperty .", qo, sub, fp],
  [declare(ap("p")), declare(op()), subAnnotation],
  [functional("p")],
);
add(
  "sub-dual-super",
  4,
  [":p a owl:ObjectProperty, owl:DatatypeProperty .", sub, fq],
  [declare(op("p")), declare(dp("p")), fo, subObject],
);
add("object-super", 3, ":p a owl:ObjectProperty . " + sub + " " + fq, [
  declare(op("p")),
  subObject,
  fo,
]);
add(
  "data-super",
  3,
  ":p a owl:DatatypeProperty . " + sub + " " + fq,
  [declare(dp("p")), subData],
  [functional("q")],
);
add("link-after-data", 5, [some, sub, fp].join(" "), [dataSome, subData, fd]);
add(
  "link-before-data",
  5,
  [sub, some, fp].join(" "),
  [dataSome, subAnnotation],
  [functional("p")],
);

// Equivalence requires evidence at both ends. It does not propagate like a subproperty.
for (const [id, body, term] of [
  ["object", [qo, eq, fp], op()],
  ["late-object", [eq, qo, fp], op()],
  ["data", [qd, eq, fp], dp()],
])
  add(
    "eq-" + id,
    3,
    body,
    [declare(term)],
    [functional("p"), pending("q", owl + "equivalentProperty", "p")],
  );
const pair = eq + " :p a owl:DatatypeProperty .";
const equivalent = [
  declare(dp("p")),
  dataSome,
  ax("EquivalentDataProperties", [dp("p"), dp()]),
];
add("equiv-after-data", 5, some + " " + pair, equivalent);
add("equiv-before-data", 5, pair + " " + some, equivalent);

const inverse = ":p owl:inverseOf :q .",
  transitive = ":q a owl:TransitiveProperty .";
for (const [id, input, base] of [
  ["inverse", inverse, [ax("InverseObjectProperties", [op("p"), op()])]],
  [
    "characteristic",
    transitive,
    [declare(op()), ax("TransitiveObjectProperty", op())],
  ],
]) {
  add(id + "-evidence", 4, input + " " + all, [...base, objectAll]);
  add(id + "-late", 4, [all, input], [...base, dataAll]);
  add(
    id + "-annotation",
    5,
    [qa, input, all],
    [declare(ap()), ...base, dataAll],
  );
}
add(
  "characteristic-asymmetric",
  4,
  [":q a owl:AsymmetricProperty .", all],
  [ax("AsymmetricObjectProperty", op()), objectAll],
);
add("characteristic-functional", 4, [fq, all], [dataAll], [functional("q")]);

const equivalence = ":q owl:equivalentClass :p .";
const inverseProperty = (name) => ["OWLObjectInverseOf", op(name)];
add(
  "equal-inverses-consume-their-link",
  3,
  "_:a owl:inverseOf :p; owl:equivalentProperty [owl:inverseOf :p] .",
  [],
);
add(
  "distinct-inverses-produce-an-equivalence",
  3,
  "_:a owl:inverseOf :p; owl:equivalentProperty [owl:inverseOf :t] .",
  [
    ax("EquivalentObjectProperties", [
      inverseProperty("p"),
      inverseProperty("t"),
    ]),
  ],
);
add(
  "equal-named-object-equivalence",
  2,
  ":q a owl:ObjectProperty; owl:equivalentProperty :q .",
  [declare(op())],
);
add(
  "equal-named-data-equivalence",
  2,
  ":q a owl:DatatypeProperty; owl:equivalentProperty :q .",
  [declare(dp())],
);
add(
  "streaming-equivalence-takes-previous-link",
  4,
  [equivalence, ":p a rdfs:Datatype .", equivalence, ":p a owl:Class ."],
  [
    declare(dt("p")),
    declare(cls("p")),
    ax("DatatypeDefinition", dt("q"), dt("p")),
  ],
);
add(
  "deferred-single-equivalence",
  3,
  [equivalence, ":p a rdfs:Datatype, owl:Class ."],
  [
    declare(dt("p")),
    declare(cls("p")),
    ax("EquivalentClasses", [cls("p"), cls("q")]),
  ],
);
add(
  "equal-named-equivalence-is-handled",
  2,
  ":A a owl:Class; owl:equivalentClass :A .",
  [declare(cls("A"))],
);
const objectRestriction = (filler) => [
  "OWLObjectSomeValuesFrom",
  op(),
  cls(filler),
];
for (const distinct of [false, true]) {
  const second = distinct ? "B" : "A";
  add(
    "equal-blank-equivalence-" + distinct,
    8,
    [
      qo,
      "_:x a owl:Class; owl:onProperty :q; owl:someValuesFrom :A .",
      "_:y a owl:Class; owl:onProperty :q; owl:someValuesFrom :" +
        second +
        " .",
      "_:x owl:equivalentClass _:y .",
    ],
    [
      declare(op()),
      ...(distinct
        ? [
            ax("EquivalentClasses", [
              objectRestriction("A"),
              objectRestriction("B"),
            ]),
          ]
        : []),
    ],
  );
}
add(
  "declined-equivalence-falls-through",
  2,
  "owl:equivalentClass a owl:ObjectProperty . :A owl:equivalentClass :B .",
  [
    declare(op(owl + "equivalentClass")),
    ax(
      "ObjectPropertyAssertion",
      op(owl + "equivalentClass"),
      entity("NamedIndividual", "A"),
      entity("NamedIndividual", "B"),
    ),
  ],
);
for (const predicate of ["rdfs:subPropertyOf", "owl:equivalentProperty"]) {
  const sub = predicate.startsWith("rdfs");
  add(
    "later-endpoint-evidence-" + predicate,
    6,
    [
      ":f " + predicate + " :p .",
      ":g a rdfs:Datatype; :x :f .",
      ":C rdfs:subClassOf [ owl:onProperty :s; owl:someValuesFrom :p ] .",
    ],
    [
      declare(dt("g")),
      ax("AnnotationAssertion", ap("x"), iri("g"), iri("f")),
      ax("SubClassOf", cls("C"), ["OWLDataSomeValuesFrom", [dp("s")], dt("p")]),
      ...(sub ? [ax("SubAnnotationPropertyOf", ap("f"), ap("p"))] : []),
    ],
    sub ? [] : [pending("f", owl + "equivalentProperty", "p")],
  );
}

const seam = "../behavior/javaRdfTraversal.js";
jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
const { observeDirect } =
  await import("../../util/owlapi-reference/java-traversal-direct.mjs");
const { observeManager, traversalInventory } =
  await import("../../util/owlapi-reference/java-traversal-observation.mjs");
const api = await import("../../index.js");
const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
const rdfEnvironment = await import("../rdfjs/environment.js");
afterAll(() => jest.unstable_unmockModule(seam));

test.each(cases)(
  "$id satisfies the private link and declaration contract",
  async ({ id, text, count, axioms, residual }) => {
    const entries = traversalInventory(
      [{ id, text, format: "turtle" }],
      [7],
    ).filter((e) => e.request.format === "turtle" && e.mode === "compatible");
    expect(entries.map((e) => e.transport)).toEqual(["string", "stream"]);
    const rows = [];
    for (const entry of entries)
      rows.push(await observeDirect(entry), await observeManager(entry));
    for (const row of rows) {
      expect(row.failure).toBeNull();
      expect(row.tripleCount).toBe(count);
      expect(row.axioms).toHaveLength(axioms.length);
      expect(row.axioms).toEqual(expect.arrayContaining(axioms));
      expect(row.unparsed).toHaveLength(residual.length);
      expect(row.unparsed).toEqual(expect.arrayContaining(residual));
      expect(row.annotations).toEqual([]);
      expect(row.imports).toEqual([]);
    }
  },
);

test.each([
  ["object list with both endpoints", ":r :q :p", "Object", true],
  ["object list with only one endpoint", ":r :q", "Annotation", false],
  ["data list with both endpoints", ":d :q :p", "Data", true],
  ["object list with nonmembers", ":r :a :b", "Annotation", false],
  ["unowned list", null, "Annotation", false],
])(
  "%s selects only the translated property-link role",
  async (_, members, role, streamed) => {
    const text =
      prefixes +
      [
        ...(streamed ? [some] : []),
        ":r a owl:ObjectProperty . :d a owl:DatatypeProperty .",
        members
          ? "[] a owl:AllDisjointProperties; owl:members (" + members + ") ."
          : "_:unowned rdf:first :q; rdf:rest rdf:nil .",
        ":q rdfs:subPropertyOf :p .",
      ].join(" ");
    const rows = traversalInventory([
      { id: "disjoint-member-role", text, format: "turtle" },
    ]).filter(
      (entry) =>
        entry.request.format === "turtle" && entry.mode === "compatible",
    );
    for (const entry of rows) {
      for (const result of [
        await observeDirect(entry),
        await observeManager(entry),
      ]) {
        expect(result.failure).toBeNull();
        const type = "OWLSub" + role + "PropertyOfAxiom";
        expect(
          result.axioms.filter(
            ([kind]) =>
              kind.startsWith("OWLSub") && kind.endsWith("PropertyOfAxiom"),
          ),
        ).toEqual([
          [
            type,
            entity(role + "Property", "q"),
            entity(role + "Property", "p"),
            [],
          ],
        ]);
        expect(
          result.axioms.some(([kind]) => kind.startsWith("OWLDisjoint")),
        ).toBe(false);
        expect(result.unparsed).toHaveLength(members ? 2 : 0);
      }
    }
  },
);

test.each([
  ["Data", "", ":x :y"],
  ["Object", ":r a owl:ObjectProperty . ", ":r :x :y"],
])(
  "deferred %s disjoint members authorize diagnostics only through accepted use",
  async (role, declaration, members) => {
    for (const accepted of [false, true]) {
      const text =
        prefixes +
        ":x rdf:value :v . " +
        declaration +
        "[] a owl:AllDisjointProperties; owl:members (" +
        members +
        ") . " +
        (accepted ? ":x rdfs:subPropertyOf :y ." : "");
      const entries = traversalInventory([
        { id: "group-disjoint-member-diagnostics", text, format: "turtle" },
      ]).filter(
        ({ request, mode }) =>
          request.format === "turtle" && ["compatible", "quiet"].includes(mode),
      );
      expect(entries).toHaveLength(4);
      for (const entry of entries) {
        for (const row of [
          await observeDirect(entry),
          await observeManager(entry),
        ]) {
          expect(row.failure).toBeNull();
          expect(row.axioms.map(([kind]) => kind).sort()).toEqual([
            ...(declaration ? ["OWLDeclarationAxiom"] : []),
            ...(accepted ? ["OWLSub" + role + "PropertyOfAxiom"] : []),
          ]);
          const [value] = row.unparsed.filter(
            (quad) => quad.predicate.value === rdf + "value",
          );
          expect(value).toMatchObject(pending("x", rdf + "value", "v"));
          const deferred = row.unparsed.filter(
            (quad) => quad.subject.termType === "BlankNode",
          );
          expect(row.unparsed).toHaveLength(3);
          expect(deferred).toHaveLength(2);
          expect(deferred[0].subject).toEqual(deferred[1].subject);
          expect(deferred).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                predicate: named(rdf + "type"),
                object: named(owl + "AllDisjointProperties"),
              }),
              expect.objectContaining({
                predicate: named(owl + "members"),
                object: expect.objectContaining({ termType: "BlankNode" }),
              }),
            ]),
          );
          expect(
            row.diagnostics
              .filter(({ predicate }) => predicate === rdf + "value")
              .map(({ code }) => code),
          ).toEqual(
            entry.mode === "quiet"
              ? []
              : [
                  accepted
                    ? "RDF_UNCONSUMED_OWL_TRIPLE"
                    : "RDF_UNCONSUMED_TRIPLE",
                ],
          );
        }
      }
    }
  },
);

test.each(
  ["Data", "Object"].flatMap((role) => [
    [
      role,
      ":x owl:equivalentProperty :y .",
      "Equivalent" + role + "Properties",
      true,
    ],
    [
      role,
      ":x a owl:FunctionalProperty .",
      "Functional" + role + "Property",
      false,
    ],
    [role, ":x rdfs:domain :C .", role + "PropertyDomain", false],
  ]),
)(
  "accepted %s operation %s records only its property uses",
  async (role, use, kind, pair) => {
    const object = role === "Object";
    const text =
      prefixes +
      ":x rdf:value :v . :y rdf:value :w . " +
      (object ? ":r a owl:ObjectProperty . " : "") +
      "[] a owl:AllDisjointProperties; owl:members (" +
      (object ? ":r :x :y" : ":x :y") +
      ") . " +
      use;
    const entries = traversalInventory([
      { id: "group-logical-property-acceptance", text, format: "turtle" },
    ]).filter(
      ({ request, mode }) =>
        request.format === "turtle" && ["compatible", "quiet"].includes(mode),
    );
    expect(entries).toHaveLength(4);
    for (const entry of entries) {
      for (const row of [
        await observeDirect(entry),
        await observeManager(entry),
      ]) {
        expect(row.failure).toBeNull();
        const property = (name) => entity(role + "Property", name);
        expect(row.axioms).toEqual(
          expect.arrayContaining([
            pair
              ? ax(kind, [property("x"), property("y")])
              : kind.endsWith("Domain")
                ? ax(kind, property("x"), cls("C"))
                : ax(kind, property("x")),
          ]),
        );
        expect(row.axioms).toHaveLength(object ? 2 : 1);
        expect(row.unparsed).toHaveLength(4);
        expect(row.unparsed).toEqual(
          expect.arrayContaining([
            expect.objectContaining(pending("x", rdf + "value", "v")),
            expect.objectContaining(pending("y", rdf + "value", "w")),
          ]),
        );
        expect(
          row.diagnostics
            .filter(({ predicate }) => predicate === rdf + "value")
            .map(({ subject, code }) => [subject, code])
            .sort(),
        ).toEqual(
          entry.mode === "quiet"
            ? []
            : [
                [iri("x")[1], "RDF_UNCONSUMED_OWL_TRIPLE"],
                [
                  iri("y")[1],
                  pair ? "RDF_UNCONSUMED_OWL_TRIPLE" : "RDF_UNCONSUMED_TRIPLE",
                ],
              ],
        );
      }
    }
  },
);

test.each([
  [
    "independent object role",
    ":r a owl:ObjectProperty . :x owl:inverseOf :r . :x owl:equivalentProperty :r .",
    [
      "OWLDeclarationAxiom",
      "OWLEquivalentObjectPropertiesAxiom",
      "OWLInverseObjectPropertiesAxiom",
    ],
    "RDF_UNCONSUMED_OWL_TRIPLE",
    [],
  ],
  [
    "declared data property",
    ":x a owl:DatatypeProperty, owl:FunctionalProperty .",
    ["OWLDeclarationAxiom", "OWLFunctionalDataPropertyAxiom"],
    "RDF_UNCONSUMED_OWL_TRIPLE",
    [],
  ],
  [
    "declined equivalence",
    ":x owl:equivalentProperty :y .",
    [],
    "RDF_UNCONSUMED_TRIPLE",
    [pending("x", owl + "equivalentProperty", "y")],
  ],
  [
    "annotation-only domain",
    ":x rdfs:domain :C .",
    ["OWLAnnotationPropertyDomainAxiom"],
    "RDF_UNCONSUMED_TRIPLE",
    [],
  ],
])(
  "logical acceptance preserves the %s neighbor",
  async (_, body, kinds, code, rest) => {
    const entries = traversalInventory([
      {
        id: "logical-property-neighbor",
        text: prefixes + ":x rdf:value :v . " + body,
        format: "turtle",
      },
    ]).filter(
      ({ request, mode }) =>
        request.format === "turtle" && mode === "compatible",
    );
    expect(entries).toHaveLength(2);
    for (const entry of entries) {
      for (const row of [
        await observeDirect(entry),
        await observeManager(entry),
      ]) {
        expect(row.failure).toBeNull();
        expect(row.axioms.map(([kind]) => kind).sort()).toEqual(kinds);
        expect(row.unparsed).toHaveLength(rest.length + 1);
        expect(row.unparsed).toEqual(
          expect.arrayContaining(
            [pending("x", rdf + "value", "v"), ...rest].map((quad) =>
              expect.objectContaining(quad),
            ),
          ),
        );
        expect(
          row.diagnostics.filter(
            ({ predicate }) => predicate === rdf + "value",
          ),
        ).toEqual([expect.objectContaining({ code, subject: iri("x")[1] })]);
      }
    }
  },
);

const datatypeFields =
  ":a owl:annotatedTarget rdfs:Datatype; owl:annotatedProperty rdf:type; owl:annotatedSource :A";
const rulePayload =
  ':q a owl:ObjectProperty, owl:AnnotationProperty; rdfs:range :A; rdfs:subPropertyOf rdfs:label . @prefix swrl: <http://www.w3.org/2003/11/swrl#>. _:r a swrl:Imp; :q "payload" .';

async function checkAcceptance(body, verify) {
  const entries = traversalInventory([
    { id: "group-acceptance-effects", text: prefixes + body, format: "turtle" },
  ]).filter(
    ({ request, mode }) => request.format === "turtle" && mode !== "default",
  );
  expect(entries).toHaveLength(8);
  for (const entry of entries)
    for (const row of [
      await observeDirect(entry),
      await observeManager(entry),
    ]) {
      expect(row.failure).toBeNull();
      verify(row, entry);
    }
}

test.each([
  [":A a rdfs:Datatype .", "data", false],
  [datatypeFields + ", :A .", "data", true],
  [datatypeFields + " .", "object", true],
])(
  "effective range evidence for %s",
  async (declaration, category, priorFields) => {
    await checkAcceptance(
      declaration + " :q a rdf:Property; rdfs:range :A .",
      (row, entry) => {
        const data = category === "data";
        expect(row.axioms.map(([kind]) => kind).sort()).toEqual(
          data
            ? ["OWLDataPropertyRangeAxiom", "OWLDeclarationAxiom"]
            : ["OWLObjectPropertyRangeAxiom"],
        );
        expect(row.unparsed).toHaveLength(priorFields ? 3 : 0);
        expect(
          row.diagnostics.filter(({ code }) => code === "RDF_UNTYPED_PROPERTY"),
        ).toEqual(
          entry.mode.startsWith("quiet")
            ? []
            : [
                expect.objectContaining({
                  iri: iri("q")[1],
                  resolvedCategory: category,
                }),
              ],
        );
      },
    );
    if (category !== "data") return;
    await checkAcceptance(declaration + " " + rulePayload, (row, entry) => {
      const [rule] = row.axioms.filter(([kind]) => kind === "SWRLRule");
      const annotations = rule.at(-1);
      expect(annotations).toEqual([
        expect.arrayContaining(["OWLAnnotation", ap("q")]),
      ]);
      expect(
        row.axioms.some(([kind]) => kind === "OWLAnnotationAssertionAxiom"),
      ).toBe(false);
      expect(row.unparsed).toHaveLength(priorFields ? 3 : 0);
      expect(
        row.diagnostics.filter(
          ({ code }) => code === "RDF_PROPERTY_CATEGORY_PUNNING",
        ),
      ).toEqual(
        entry.mode.startsWith("quiet")
          ? []
          : [expect.objectContaining({ resolvedCategory: "annotation" })],
      );
    });
  },
);

test.each(
  ["data", "object"].flatMap((category) =>
    [false, true].map((reversed) => [category, reversed]),
  ),
)(
  "accepted %s equivalence checks category conflict (reversed %s)",
  async (category, reversed) => {
    const data = category === "data";
    const existing = data ? "object" : "data";
    const role = data ? "Data" : "Object";
    const body = data
      ? ":p a owl:ObjectProperty; rdfs:range xsd:string . :q a owl:DatatypeProperty ."
      : ":p a owl:DatatypeProperty; rdfs:range owl:Thing . :q a owl:ObjectProperty .";
    const link = reversed
      ? ":q owl:equivalentProperty :p ."
      : ":p owl:equivalentProperty :q .";
    await checkAcceptance(body + " " + link, (row, entry) => {
      expect(row.axioms).toHaveLength(4);
      expect(row.axioms).toContainEqual(
        ax("Equivalent" + role + "Properties", [
          entity(role + "Property", "p"),
          entity(role + "Property", "q"),
        ]),
      );
      expect(row.unparsed).toEqual([]);
      expect(
        row.diagnostics.filter(
          ({ code }) => code === "RDF_PROPERTY_CATEGORY_REUSE",
        ),
      ).toEqual(
        entry.mode.startsWith("quiet")
          ? []
          : [
              expect.objectContaining({
                iri: iri("p")[1],
                existingCategories: [existing],
                requestedCategory: category,
              }),
            ],
      );
    });
  },
);

test.each([
  [
    ":p a owl:DatatypeProperty . :q a owl:DatatypeProperty .",
    ["EquivalentDataProperties"],
    [],
  ],
  [
    ":p a owl:DatatypeProperty, owl:ObjectProperty . :q a owl:DatatypeProperty, owl:ObjectProperty .",
    ["EquivalentDataProperties", "EquivalentObjectProperties"],
    ["p", "q"],
  ],
])(
  "equivalence compares only admitted categories for %s",
  async (declarations, kinds, conflicting) => {
    await checkAcceptance(
      declarations + " :p owl:equivalentProperty :q .",
      (row, entry) => {
        expect(
          row.axioms
            .map(([kind]) => kind)
            .filter((kind) => kind.includes("Equivalent"))
            .sort(),
        ).toEqual(kinds.map((kind) => "OWL" + kind + "Axiom"));
        expect(row.unparsed).toEqual([]);
        const warnings = row.diagnostics.filter(
          ({ code }) => code === "RDF_PROPERTY_CATEGORY_REUSE",
        );
        expect(
          warnings
            .map(({ iri, existingCategories, requestedCategory }) => [
              iri,
              existingCategories,
              requestedCategory,
            ])
            .sort(),
        ).toEqual(
          entry.mode.startsWith("quiet")
            ? []
            : conflicting.map((p) => [iri(p)[1], ["data"], "object"]),
        );
      },
    );
  },
);

test.each([
  ["owl:Class", "owl:unionOf (:B :C)", "Object"],
  ["rdfs:Datatype", 'owl:oneOf ("a" "b")', "Data"],
])(
  "effective anonymous %s supplies the same range evidence as a direct type",
  async (type, shape, category) => {
    for (const prior of [false, true]) {
      const declaration = prior
        ? ":a owl:annotatedTarget " +
          type +
          "; owl:annotatedProperty rdf:type; owl:annotatedSource _:s, _:s . "
        : "_:s a " + type + " . ";
      const body =
        declaration +
        ":q a owl:ObjectProperty, owl:DatatypeProperty; rdfs:range _:s . _:s " +
        shape +
        " . ";
      await checkAcceptance(body, (row, entry) => {
        expect(row.axioms.map(([kind]) => kind).sort()).toEqual(
          [
            "OWLDeclarationAxiom",
            "OWLDeclarationAxiom",
            "OWL" + category + "PropertyRangeAxiom",
          ].sort(),
        );
        expect(row.unparsed).toHaveLength(prior ? 3 : 0);
        expect(
          row.diagnostics.filter(
            ({ code }) => code === "RDF_OWL_FULL_DATA_PROPERTY_RANGE_AS_CLASS",
          ),
        ).toEqual([]);
        expect(
          row.diagnostics.filter(
            ({ code }) => code === "RDF_PROPERTY_CATEGORY_PUNNING",
          ),
        ).toEqual(
          entry.mode.startsWith("quiet")
            ? []
            : [
                expect.objectContaining({
                  iri: iri("q")[1],
                  resolvedCategory: category.toLowerCase(),
                }),
              ],
        );
      });
    }
  },
);

test.each(["direct", "prior", "incomplete"])(
  "anonymous %s class evidence selects rule annotation ownership",
  async (history) => {
    const declaration =
      history === "direct"
        ? "_:s a owl:Class . "
        : ":a owl:annotatedTarget owl:Class; owl:annotatedProperty rdf:type; owl:annotatedSource _:s" +
          (history === "prior" ? ", _:s . " : " . ");
    const body =
      declaration +
      ':q a owl:ObjectProperty, owl:AnnotationProperty; rdfs:range _:s; rdfs:subPropertyOf rdfs:label . _:s owl:unionOf (:B :C) . @prefix swrl: <http://www.w3.org/2003/11/swrl#>. _:r a swrl:Imp; :q "payload" .';
    await checkAcceptance(body, (row, entry) => {
      const [rule] = row.axioms.filter(([kind]) => kind === "SWRLRule");
      const complete = history !== "incomplete";
      expect(rule.at(-1)).toEqual(
        complete ? [] : [expect.arrayContaining(["OWLAnnotation", ap("q")])],
      );
      expect(
        row.diagnostics.filter(
          ({ code }) => code === "RDF_PROPERTY_CATEGORY_PUNNING",
        ),
      ).toEqual(
        entry.mode.startsWith("quiet")
          ? []
          : [
              expect.objectContaining({
                iri: iri("q")[1],
                resolvedCategory: complete ? "object" : "annotation",
              }),
            ],
      );
    });
  },
);

test.each([
  ["Reflexive", ":p a owl:ReflexiveProperty .", true],
  ["Asymmetric", ":p a owl:AsymmetricProperty .", true],
  ["Irreflexive", ":p a owl:IrreflexiveProperty .", true],
  ["Symmetric", ":p a owl:SymmetricProperty .", true],
  ["Transitive", ":p a owl:TransitiveProperty .", true],
  ["InverseFunctional", ":p a owl:InverseFunctionalProperty .", true],
  ["Inverse", ":p owl:inverseOf :r .", true],
  ["Reverse inverse", ":r owl:inverseOf :p .", true],
  [
    "Declared data",
    ":p a owl:DatatypeProperty, owl:ReflexiveProperty .",
    false,
  ],
  ["No independent evidence", "", false],
])(
  "accepted equivalence checks %s evidence independently",
  async (_, evidence, expected) => {
    for (const reverse of [false, true]) {
      const body =
        evidence +
        " :p rdfs:range xsd:string . :q a owl:DatatypeProperty . " +
        (reverse
          ? ":q owl:equivalentProperty :p ."
          : ":p owl:equivalentProperty :q .");
      await checkAcceptance(body, (row, entry) => {
        expect(row.axioms).toContainEqual(
          ax("EquivalentDataProperties", [dp("p"), dp("q")]),
        );
        expect(row.unparsed).toEqual([]);
        expect(
          row.diagnostics.filter(
            ({ code, requestedCategory }) =>
              code === "RDF_PROPERTY_CATEGORY_REUSE" &&
              requestedCategory === "data",
          ),
        ).toEqual(
          expected && !entry.mode.startsWith("quiet")
            ? [
                expect.objectContaining({
                  iri: iri("p")[1],
                  existingCategories: ["object"],
                  requestedCategory: "data",
                }),
              ]
            : [],
        );
      });
    }
  },
);

test.each(
  ["Object", "Data"].flatMap((category) =>
    [false, true].flatMap((late) =>
      [false, true].map((reverse) => [category, late, reverse]),
    ),
  ),
)(
  "%s subproperty evidence reaches accepted equivalence (late %s, reversed %s)",
  async (category, late, reverse) => {
    const object = category === "Object";
    const opposite = object ? "Data" : "Object";
    const declarations = object
      ? ":s a owl:ObjectProperty . :q a owl:DatatypeProperty . "
      : ":s a owl:DatatypeProperty . :q a owl:ObjectProperty . ";
    const sub = ":p rdfs:subPropertyOf :s . ";
    const eq = reverse
      ? ":q owl:equivalentProperty :p . "
      : ":p owl:equivalentProperty :q . ";
    const range = object
      ? ":p rdfs:range xsd:string . "
      : ":p rdfs:range owl:Thing . ";
    await checkAcceptance(
      declarations + (late ? range + eq + sub : sub + range + eq),
      (row, entry) => {
        const axioms = [
          declare(entity(category + "Property", "s")),
          declare(entity(opposite + "Property", "q")),
          ax(
            "Sub" + category + "PropertyOf",
            entity(category + "Property", "p"),
            entity(category + "Property", "s"),
          ),
          ax(
            opposite + "PropertyRange",
            entity(opposite + "Property", "p"),
            object ? dt(string) : cls(owl + "Thing"),
          ),
          ax("Equivalent" + opposite + "Properties", [
            entity(opposite + "Property", "p"),
            entity(opposite + "Property", "q"),
          ]),
        ];
        expect(row.axioms).toEqual(expect.arrayContaining(axioms));
        expect(row.axioms).toHaveLength(axioms.length);
        expect(row.unparsed).toEqual([]);
        expect(
          row.diagnostics.filter(
            ({ code }) => code === "RDF_PROPERTY_CATEGORY_REUSE",
          ),
        ).toEqual(
          entry.mode.startsWith("quiet")
            ? []
            : [
                expect.objectContaining({
                  iri: iri("p")[1],
                  existingCategories: [category.toLowerCase()],
                  requestedCategory: opposite.toLowerCase(),
                }),
              ],
        );
      },
    );
  },
);

test.each([
  ["no link", ":s a owl:ObjectProperty .", "", true],
  [
    "declared precedence",
    ":s a owl:ObjectProperty . :p a owl:DatatypeProperty .",
    ":p rdfs:subPropertyOf :s .",
    true,
  ],
  [
    "annotation-only link",
    ":s a owl:AnnotationProperty .",
    ":p rdfs:subPropertyOf :s .",
    false,
  ],
])(
  "subproperty warning settlement preserves the %s control",
  async (_, declaration, link, accepted) => {
    await checkAcceptance(
      declaration +
        " :q a owl:DatatypeProperty . " +
        link +
        " :p rdfs:range xsd:string . :q owl:equivalentProperty :p .",
      (row) => {
        expect(
          row.axioms.some(
            ([kind]) => kind === "OWLEquivalentDataPropertiesAxiom",
          ),
        ).toBe(accepted);
        expect(
          row.diagnostics.filter(
            ({ code }) => code === "RDF_PROPERTY_CATEGORY_REUSE",
          ),
        ).toEqual([]);
        expect(
          row.unparsed.some(
            (quad) => quad.predicate.value === owl + "equivalentProperty",
          ),
        ).toBe(!accepted);
      },
    );
  },
);

const mergeWarning = {
  code: "RDF_DATASET_GRAPHS_MERGED",
  message: "RDF graph membership was removed by the merge policy",
  severity: "warning",
  sourceGraphCount: 1,
};
const reuseDiagnostic = (name, existing, requested) => ({
  code: "RDF_PROPERTY_CATEGORY_REUSE",
  existingCategories: [existing],
  iri: iri(name)[1],
  message:
    "A property was reused in another OWL property category for this axiom",
  requestedCategory: requested,
  severity: "warning",
});
const rangeDiagnostic = {
  code: "RDF_OWL_FULL_DATA_PROPERTY_RANGE_AS_CLASS",
  message:
    "An OWL Full data-property range encoded as a class expression was reconstructed as an object-property range",
  severity: "warning",
  property: iri("p")[1],
  range: owl + "Thing",
};
const noteDiagnostic = {
  code: "RDF_UNDECLARED_ANNOTATION_PROPERTY",
  iri: iri("note")[1],
  severity: "warning",
  message:
    "A property used in an assertion was undeclared and was taken as an annotation property",
};
const note = (owner) =>
  ax("AnnotationAssertion", ap("note"), iri(owner), iri("v"));
const characteristicLink =
  ":s a owl:DatatypeProperty; rdfs:subPropertyOf :p . ";
const characteristicEquivalence =
  ":p a owl:ReflexiveProperty; owl:equivalentProperty :s . ";
const ordinaryEquivalent = ax("EquivalentClasses", [cls("A"), cls("C")]);
const ruleOnS =
  " @prefix swrl: <http://www.w3.org/2003/11/swrl#>. :v a swrl:Variable . _:r a swrl:Imp;swrl:body ([a swrl:ClassAtom;swrl:classPredicate _:s;swrl:argument1 :v]). ";
const classRule = (predicate) => [
  "SWRLRule",
  [["SWRLClassAtom", predicate, ["SWRLVariable", iri("v")]]],
  [],
  [],
];
const dataValue = [
  "OWLDataHasValue",
  dp("p"),
  ["OWLLiteral", "f", "", dt(string)],
];
const sharedValue =
  '_:s a owl:Restriction; owl:onProperty :p; owl:hasValue "f" . :p :note :v . ';
const ordinaryRange = [
  declare(op()),
  ax("ObjectPropertyRange", op(), dataValue),
];
const unionList = (i) =>
  `owl:unionOf [rdf:first :A${i}; rdf:rest [rdf:first :D; rdf:rest :end${i}]]`;
const firstUnion = `[${unionList(1)}]`;
const secondUnion = `[${unionList(2)}]`;
const eagerTrigger =
  "_:u owl:onProperty :q; owl:someValuesFrom _:s; owl:allValuesFrom :T . ";
const intersectionRule = classRule([
  "OWLObjectIntersectionOf",
  [
    ["OWLObjectUnionOf", [cls("A1"), cls("D")]],
    ["OWLObjectUnionOf", [cls("A2"), cls("D")]],
  ],
]);
const endWarning = (i) => ({
  code: "RDF_LIST_NON_NIL_TERMINATOR",
  message: "A legacy RDF list ended at an unstructured IRI instead of rdf:nil",
  severity: "warning",
  terminator: iri("end" + i)[1],
});
const literalAssertion = ':C :p "v" .';
const literalValue = ["OWLLiteral", "v", "", dt(string)];
const literalAnnotation = ax(
  "AnnotationAssertion",
  ap("p"),
  iri("C"),
  literalValue,
);
const undeclaredPredicate = { ...noteDiagnostic, iri: iri("p")[1] };
const objectLiteral = {
  code: "RDF_OWL_FULL_OBJECT_PROPERTY_LITERAL",
  message:
    "An object property was asserted with a literal object and was recovered as an annotation",
  object: "v",
  predicate: iri("p")[1],
  severity: "warning",
  subject: iri("C")[1],
};
const valuePredicate = rdf + "value";
const annotationLink = (s, o) => ax("SubAnnotationPropertyOf", ap(s), ap(o));
const annotationSuper = ":s a owl:AnnotationProperty .";
const predicateLink = ":p rdfs:subPropertyOf :s .";
const reflexiveP = ax("ReflexiveObjectProperty", op("p"));
const valueResidualWarning = (subject, significant) => ({
  code: significant ? "RDF_UNCONSUMED_OWL_TRIPLE" : "RDF_UNCONSUMED_TRIPLE",
  message: "An RDF statement could not be reconstructed and was ignored",
  severity: "warning",
  graph: "",
  object: iri("v")[1],
  predicate: valuePredicate,
  subject: iri(subject)[1],
  quad: {
    ...pending(subject, valuePredicate, "v"),
    graph: { termType: "DefaultGraph", value: "" },
  },
});
const diagnosticCases = [
  ...[
    ["Datatype", dp, "SubDataPropertyOf"],
    ["Object", op, "SubObjectPropertyOf"],
    ["Annotation", ap],
    ["unlinked"],
  ].map(([kind, property, logical]) => [
    "reserved residual predicate " + kind,
    ":C rdf:value :v ." +
      (property
        ? ` rdf:value rdfs:subPropertyOf :s . :s a owl:${kind}Property .`
        : ""),
    [
      ...(property ? [declare(property("s"))] : []),
      ...(logical
        ? [ax(logical, property(valuePredicate), property("s"))]
        : []),
    ],
    property === ap ? [annotationLink(valuePredicate, "s")] : [],
    [valueResidualWarning("C", Boolean(property))],
    [pending("C", valuePredicate, "v")],
  ]),
  ...[true, false].map((literal) => [
    "grounded predicate and subject literal=" + literal,
    `:C rdfs:subPropertyOf :s; :p ${literal ? '"v"' : ":v"} . ${predicateLink} ${annotationSuper}`,
    [declare(ap("s"))],
    [
      annotationLink("C", "s"),
      annotationLink("p", "s"),
      literal
        ? literalAnnotation
        : ax("AnnotationAssertion", ap("p"), iri("C"), iri("v")),
    ],
    [],
  ]),
  ...[false, true].map((supported) => [
    "reserved literal late support=" + supported,
    `:C rdf:value "v" . ${supported ? "rdf:value rdfs:subPropertyOf :s ." : ""} :s a owl:ObjectProperty .`,
    [
      declare(op("s")),
      ...(supported
        ? [ax("SubObjectPropertyOf", op(valuePredicate), op("s"))]
        : []),
    ],
    [ax("AnnotationAssertion", ap(valuePredicate), iri("C"), literalValue)],
    supported ? [{ ...objectLiteral, predicate: valuePredicate }] : [],
  ]),
  ...[true, false].flatMap((annotation) =>
    [true, false].map((data) => [
      `characteristic support annotation=${annotation} data=${data}`,
      `${annotation ? annotationSuper : ""} :p rdfs:subPropertyOf :s . ${data ? ":t a owl:DatatypeProperty . :p rdfs:subPropertyOf :t ." : ""} :p a owl:ReflexiveProperty .`,
      [
        reflexiveP,
        ...(annotation ? [declare(ap("s"))] : []),
        ...(data
          ? [declare(dp("t")), ax("SubDataPropertyOf", dp("p"), dp("t"))]
          : []),
      ],
      [annotationLink("p", "s")],
      data === annotation
        ? []
        : [reuseDiagnostic("p", data ? "data" : "annotation", "object")],
    ]),
  ),
  ...[true, false].flatMap((grounded) =>
    [true, false].map((reverse) => [
      `annotation residual grounded=${grounded} reverse=${reverse}`,
      `${grounded ? annotationSuper : ""} ${reverse ? ":s rdfs:subPropertyOf :p ." : predicateLink} :p rdf:value :v .`,
      grounded ? [declare(ap("s"))] : [],
      [reverse ? annotationLink("s", "p") : annotationLink("p", "s")],
      [valueResidualWarning("p", grounded)],
      [pending("p", valuePredicate, "v")],
    ]),
  ),
  ...["Object", "Data", "Annotation"].flatMap((category) => {
    const type = category === "Data" ? "Datatype" : category;
    const declaration = ":s a owl:" + type + "Property .";
    const property = (id) => entity(category + "Property", id);
    const link = ":p rdfs:subPropertyOf :s .";
    const reverse = ":s rdfs:subPropertyOf :p .";
    return [
      ["early", declaration, link, literalAssertion],
      ["late", literalAssertion, link, declaration],
      ["between", literalAssertion, declaration, link],
      ["reverse early", declaration, reverse, literalAssertion],
      ["reverse late", literalAssertion, reverse, declaration],
    ].map(([order, ...parts]) => {
      const reversed = parts.includes(reverse);
      // Reversed late links fall back to annotation even with a logical
      // declaration. Only a declared annotation endpoint supports that use.
      const fallback = order === "reverse late" && category !== "Annotation";
      const dataAssertion = order === "reverse early" && category === "Data";
      const logical = [declare(property("s"))];
      const annotations = [];
      if (dataAssertion)
        logical.push(
          ax(
            "DataPropertyAssertion",
            dp("p"),
            entity("NamedIndividual", "C"),
            literalValue,
          ),
        );
      else annotations.push(literalAnnotation);
      const endpoints = reversed ? ["s", "p"] : ["p", "s"];
      if (fallback || category === "Annotation")
        annotations.push(ax("SubAnnotationPropertyOf", ...endpoints.map(ap)));
      else
        logical.push(
          ax("Sub" + category + "PropertyOf", ...endpoints.map(property)),
        );
      return [
        "literal predicate " + category + " " + order,
        parts.join(" "),
        logical,
        annotations,
        fallback
          ? [undeclaredPredicate]
          : category === "Object"
            ? [objectLiteral]
            : [],
      ];
    });
  }),
  [
    "literal without a link",
    literalAssertion + " :s a owl:ObjectProperty .",
    [declare(op("s"))],
    [literalAnnotation],
    [undeclaredPredicate],
  ],
  [
    "literal with an ungrounded annotation link",
    literalAssertion + " :p rdfs:subPropertyOf :s .",
    [],
    [literalAnnotation, ax("SubAnnotationPropertyOf", ap("p"), ap("s"))],
    [undeclaredPredicate],
  ],
  [
    "repeated literal fallback reports its predicate once",
    ':i :q "foo", "bar" .',
    [],
    ["foo", "bar"].map((value) =>
      ax("AnnotationAssertion", ap(), iri("i"), [
        "OWLLiteral",
        value,
        "",
        dt(string),
      ]),
    ),
    [{ ...noteDiagnostic, iri: iri("q")[1] }],
  ],
  // The range visit precedes equivalence in both source orders. The
  // diagnostic position must survive waiting for a later accepted link.
  ...[false, true].flatMap((declared) =>
    [
      [
        "range first",
        ":s a owl:DatatypeProperty . :p rdfs:subPropertyOf :s; rdfs:range owl:Thing . :q a owl:ObjectProperty . :p owl:equivalentProperty :q .",
      ],
      [
        "equivalence first",
        ":s a owl:DatatypeProperty . :p rdfs:subPropertyOf :s . :q a owl:ObjectProperty . :p owl:equivalentProperty :q; rdfs:range owl:Thing .",
      ],
      [
        "link last",
        ":s a owl:DatatypeProperty . :q a owl:ObjectProperty . :p rdfs:range owl:Thing; owl:equivalentProperty :q; rdfs:subPropertyOf :s .",
      ],
      [
        "link last after equivalence first",
        ":s a owl:DatatypeProperty . :q a owl:ObjectProperty . :p owl:equivalentProperty :q; rdfs:range owl:Thing; rdfs:subPropertyOf :s .",
      ],
      [
        "no link",
        ":s a owl:DatatypeProperty . :q a owl:ObjectProperty . :p owl:equivalentProperty :q; rdfs:range owl:Thing .",
      ],
    ].map(([order, body]) => {
      const linked = order !== "no link";
      return [
        "range and equivalence " + order + " declared=" + declared,
        (declared ? ":p a owl:DatatypeProperty . " : "") + body,
        [
          ...(declared ? [declare(dp("p"))] : []),
          declare(dp("s")),
          declare(op()),
          ...(linked ? [ax("SubDataPropertyOf", dp("p"), dp("s"))] : []),
          ax("ObjectPropertyRange", op("p"), cls(owl + "Thing")),
          ax("EquivalentObjectProperties", [op("p"), op()]),
        ],
        [],
        linked || declared
          ? [rangeDiagnostic, reuseDiagnostic("p", "data", "object")]
          : [],
      ];
    }),
  ),
  ...["Range", "Domain"].map((kind) => [
    "ordinary data operand in a " + kind,
    `:q a owl:ObjectProperty; rdfs:${kind.toLowerCase()} [a owl:Restriction; owl:onProperty :p; owl:hasValue "f"] . :p :note :v .`,
    [declare(op()), ax("ObjectProperty" + kind, op(), dataValue)],
    [note("p")],
    [],
  ]),
  [
    "data operand in a consuming rule",
    sharedValue + ruleOnS,
    [classRule(dataValue)],
    [note("p")],
    [noteDiagnostic],
  ],
  [
    "data operand shared by a range and consuming rule",
    ":q a owl:ObjectProperty; rdfs:range _:s . " + sharedValue + ruleOnS,
    [...ordinaryRange, classRule(dataValue)],
    [note("p")],
    [noteDiagnostic],
  ],
  ...[
    ["siblings", "", `(${firstUnion} ${secondUnion})`, [1, 2]],
    ["reversed siblings", "", `(${secondUnion} ${firstUnion})`, [2, 1]],
    [
      "children before parent",
      "",
      `[rdf:first ${firstUnion}; rdf:rest [rdf:first ${secondUnion}; rdf:rest :end3]]`,
      [1, 2, 3],
    ],
    [
      "shared child",
      `_:a ${unionList(1)} . `,
      `(_:a ${secondUnion} _:a)`,
      [1, 2],
    ],
  ].flatMap(([name, setup, list, ends]) =>
    [false, true].map((cached) => [
      (cached ? "cached " : "fresh ") + name,
      `${qo} ${setup}_:s a owl:Class; owl:intersectionOf ${list} . ` +
        (cached ? eagerTrigger : "") +
        ruleOnS,
      [declare(op()), intersectionRule],
      [],
      ends.map(endWarning),
    ]),
  ),
  [
    "implicit category without a subproperty",
    ":p a owl:ReflexiveProperty; rdfs:range xsd:string; owl:equivalentProperty :s . :s a owl:DatatypeProperty .",
    [
      declare(dp("s")),
      ax("ReflexiveObjectProperty", op("p")),
      ax("DataPropertyRange", dp("p"), dt(string)),
      ax("EquivalentDataProperties", [dp("p"), dp("s")]),
    ],
    [],
    [reuseDiagnostic("p", "object", "data")],
  ],
  ...["Object", "Data"].flatMap((category) =>
    [false, true].map((reversed) => {
      const object = category === "Object";
      const property = (name) => entity(category + "Property", name);
      const declared = object ? "ObjectProperty" : "DatatypeProperty";
      const target = object ? "owl:Thing" : "xsd:string";
      const links = reversed ? ":t,:s" : ":s,:t";
      return [
        category + " tie reversed=" + reversed,
        ":s a owl:ObjectProperty . :t a owl:DatatypeProperty . :q a owl:" +
          declared +
          " . :p rdfs:subPropertyOf " +
          links +
          "; rdfs:range " +
          target +
          "; owl:equivalentProperty :q .",
        [
          declare(op("s")),
          declare(dp("t")),
          declare(property("q")),
          ax("SubObjectPropertyOf", op("p"), op("s")),
          ax("SubDataPropertyOf", dp("p"), dp("t")),
          ax(
            category + "PropertyRange",
            property("p"),
            object ? cls(owl + "Thing") : dt(string),
          ),
          ax("Equivalent" + category + "Properties", [
            property("p"),
            property("q"),
          ]),
        ],
        [],
        [],
      ];
    }),
  ),
  [
    "link before characteristic",
    characteristicLink + characteristicEquivalence,
    [
      declare(dp("s")),
      ax("ReflexiveObjectProperty", op("p")),
      ax("SubDataPropertyOf", dp("s"), dp("p")),
      ax("EquivalentDataProperties", [dp("p"), dp("s")]),
    ],
    [],
    [reuseDiagnostic("p", "data", "object")],
  ],
  [
    "characteristic before link",
    characteristicEquivalence + characteristicLink,
    [
      declare(dp("s")),
      ax("ReflexiveObjectProperty", op("p")),
      ax("SubObjectPropertyOf", op("s"), op("p")),
      ax("EquivalentObjectProperties", [op("p"), op("s")]),
    ],
    [],
    [reuseDiagnostic("s", "data", "object")],
  ],
  ...[false, true].map((reversed) => [
    "class range reversed=" + reversed,
    reversed
      ? ":p rdfs:range owl:Thing; rdfs:subPropertyOf :s . :s a owl:DatatypeProperty ."
      : ":s a owl:DatatypeProperty . :p rdfs:subPropertyOf :s; rdfs:range owl:Thing .",
    [
      declare(dp("s")),
      ax("SubDataPropertyOf", dp("p"), dp("s")),
      ax("ObjectPropertyRange", op("p"), cls(owl + "Thing")),
    ],
    [],
    [rangeDiagnostic],
  ]),
  ...["Object", "Data", "Annotation"].flatMap((category) =>
    [false, true].map((reversed) => {
      const type = category === "Data" ? "Datatype" : category;
      const property = (id) => entity(category + "Property", id);
      const link =
        ":s a owl:" + type + "Property . :p rdfs:subPropertyOf :s . ";
      const axiom = ax(
        "Sub" + category + "PropertyOf",
        property("p"),
        property("s"),
      );
      return [
        "resource annotation " + category + " reversed=" + reversed,
        reversed ? link + ":p :note :v ." : ":p :note :v . " + link,
        [declare(property("s")), ...(category === "Annotation" ? [] : [axiom])],
        [note("p"), ...(category === "Annotation" ? [axiom] : [])],
        [noteDiagnostic],
      ];
    }),
  ),
  [
    "annotation without a link",
    ":p :note :v . :s a owl:ObjectProperty .",
    [declare(op("s"))],
    [note("p")],
    [],
  ],
  [
    "untyped annotation subproperty",
    ":p :note :v . :p rdfs:subPropertyOf :s .",
    [],
    [note("p"), ax("SubAnnotationPropertyOf", ap("p"), ap("s"))],
    [],
  ],
  [
    "ordinary equivalence early",
    ":A :note :v . :C a owl:Class; owl:equivalentClass :A .",
    [declare(cls("C")), ordinaryEquivalent],
    [note("A")],
    [],
  ],
  [
    "ordinary equivalence late",
    ":A :note :v . :C owl:equivalentClass :A; a owl:Class .",
    [declare(cls("C")), ordinaryEquivalent],
    [note("A")],
    [],
  ],
  [
    "ordinary self-equivalence",
    ":A :note :v . :A a owl:Restriction; owl:equivalentClass :A .",
    [],
    [note("A")],
    [],
  ],
  [
    "named class predicate of a consuming rule",
    ":A :note :v . @prefix swrl: <http://www.w3.org/2003/11/swrl#>. :v a swrl:Variable . _:r a swrl:Imp;swrl:body ([a swrl:ClassAtom;swrl:classPredicate :A;swrl:argument1 :v]).",
    [
      [
        "SWRLRule",
        [["SWRLClassAtom", cls("A"), ["SWRLVariable", iri("v")]]],
        [],
        [],
      ],
    ],
    [note("A")],
    [],
  ],
];

test.each(diagnosticCases)(
  "settles complete diagnostics for %s",
  async (_, body, logical, annotations, warnings, residual = []) => {
    await checkAcceptance(body, (row, entry) => {
      const expected = [
        ...logical,
        ...(entry.request.loadAnnotationAxioms ? annotations : []),
      ];
      expect(row.axioms).toEqual(expect.arrayContaining(expected));
      expect(row.axioms).toHaveLength(expected.length);
      expect(row.unparsed).toEqual(residual);
      expect(row.diagnostics).toEqual([
        mergeWarning,
        ...(entry.mode.startsWith("quiet") ? [] : warnings),
      ]);
    });
  },
);

test("effective range facts are local to the term kind and document", async () => {
  const index = new PropertyEvidence();
  const blank = { termType: "BlankNode", value: "urn:roles:same" };
  const sharedName = named("same");
  index.entry(named("p")).ranges.push(blank);
  index.entry(named("q")).ranges.push(sharedName);
  const make = () => {
    const execution = {
      checkEach() {},
      check() {},
      cooperate() {},
      cooperateBatch() {},
    };
    const punning = new JavaRdfPunning({
      configuration: { parsingMode: "compatible", collectWarnings: false },
      diagnostics: [],
      execution,
      readPropertyEvidence: () => index,
    });
    for (const owner of ["p", "q"]) {
      punning.declareEffective({ term: named(owner) }, owl + "ObjectProperty");
      punning.declareEffective(
        { term: named(owner) },
        owl + "DatatypeProperty",
      );
    }
    return punning;
  };
  const first = make();
  first.declareEffective({ term: { ...blank } }, owl + "Class");
  first.declareEffective({ term: { ...sharedName } }, rdfs + "Datatype");
  await first.report();
  expect(first.ruleCategory(iri("p")[1])).toBe("object");
  expect(first.ruleCategory(iri("q")[1])).toBe("data");
  const second = make();
  second.declareEffective({ term: { ...blank } }, rdfs + "Datatype");
  second.declareEffective({ term: { ...sharedName } }, owl + "Class");
  await second.report();
  expect(second.ruleCategory(iri("p")[1])).toBe("data");
  expect(second.ruleCategory(iri("q")[1])).toBe("object");
  expect(first.ruleCategory(iri("p")[1])).toBe("object");
  expect(index.BlankNode.has(blank.value)).toBe(false);
  expect(index.NamedNode.has(sharedName.value)).toBe(false);
});

test("declaration-field vocabulary identity requires named terms", async () => {
  const { OWLDataFactory, OWLOntologyLoaderConfiguration } = api;
  const { rdfDataFactory, rdfDatasetFactory } = rdfEnvironment;
  const { namedNode, blankNode } = rdfDataFactory;
  const quad = rdfDataFactory.quad.bind(rdfDataFactory);
  const owner = namedNode("urn:roles:a"),
    q = namedNode("urn:roles:q");
  const type = rdf + "type",
    declaration = owl + "ObjectProperty";
  const field = (predicate, object) =>
    quad(owner, namedNode(owl + predicate), object);
  for (const [property, target, valid] of [
    [namedNode(type), namedNode(declaration), true],
    [namedNode(type), blankNode("ordinary"), false],
    [namedNode(type), blankNode(declaration), false],
    [blankNode(type), namedNode(declaration), false],
  ]) {
    const dataset = rdfDatasetFactory.dataset([
      field("annotatedTarget", target),
      field("annotatedProperty", property),
      field("annotatedSource", q),
      field("annotatedSource", namedNode("urn:roles:other")),
      quad(q, namedNode(type), namedNode(owl + "FunctionalProperty")),
    ]);
    const options = {
      behaviorProfileId: "java-owlapi-5.5.1",
      parsingMode: "compatible",
    };
    const translator = new RdfToOwlTranslator({
      dataFactory: new OWLDataFactory(options),
    });
    const { ontology, context } = await translator.translate(dataset, {
      configuration: new OWLOntologyLoaderConfiguration(options),
      documentIRI: "urn:roles:document",
    });
    expect([...ontology.getAxioms()].map((a) => a.toStructuralTuple())).toEqual(
      valid ? [declare(op()), ax("FunctionalObjectProperty", op())] : [],
    );
    expect(context.loaderMetaData.getUnparsedTriples()).toHaveLength(
      valid ? 4 : 5,
    );
  }
});
