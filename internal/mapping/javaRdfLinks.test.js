import { expect, jest, test } from "@jest/globals";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";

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

test.each(cases)(
  "$id agrees with released link and declaration visits",
  async ({ id, text, count, axioms, residual }) => {
    const seam = "../behavior/javaRdfTraversal.js";
    jest.unstable_mockModule(seam, () => ({
      javaTraversalEnabled: () => true,
    }));
    try {
      await jest.isolateModulesAsync(async () => {
        const { observeDirect } =
          await import("../../util/owlapi-reference/java-traversal-direct.mjs");
        const { observeManager, traversalInventory } =
          await import("../../util/owlapi-reference/java-traversal-observation.mjs");
        const entries = traversalInventory(
          [{ id, text, format: "turtle" }],
          [7],
        ).filter(
          (e) => e.request.format === "turtle" && e.mode === "compatible",
        );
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
      });
    } finally {
      jest.unstable_unmockModule(seam);
    }
  },
);
