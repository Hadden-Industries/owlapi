import { expect, jest, test } from "@jest/globals";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";
import { compareTraversalOutcomes as same } from "../../util/owlapi-reference/java-traversal-comparison.mjs";

const seam = "../behavior/javaRdfTraversal.js";
const swrl = "http://www.w3.org/2003/11/swrl#";
const owl = "http://www.w3.org/2002/07/owl#";
const rdfs = "http://www.w3.org/2000/01/rdf-schema#";
const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const iri = (name) => ["IRI", name.includes(":") ? name : "urn:roles:" + name];
const op = (name) => ["OWLObjectProperty", iri(name)];
const ax = (kind, ...args) => ["OWL" + kind + "Axiom", ...args, []];
const chain = (name) =>
  ax(
    "SubPropertyChainOf",
    [op(name), op("p")],
    ["OWLObjectInverseOf", op("z")],
  );
const functional = (name) => ax("FunctionalObjectProperty", op(name));
const named = (value) => ({ termType: "NamedNode", value });
const pending = (name) => [
  {
    subject: named("urn:roles:" + name),
    predicate: named(rdf + "type"),
    object: named(owl + "FunctionalProperty"),
  },
];
const literal = (text, type) => [
  "OWLLiteral",
  text,
  "",
  ["OWLDatatype", iri("http://www.w3.org/2001/XMLSchema#" + type)],
];
const ap = (p) => ["OWLAnnotationProperty", iri(p)];
const assertion = (p, s, o) => ax("AnnotationAssertion", ap(p), s, o);
const blank = (id) => ["blank", "urn:roles:document", id];

// Each expectation comes from a fresh native 5.5.1 load. Never use an
// automatic Turtle observation to choose a generated native IRI.
async function check(text, count, expected, unparsed = []) {
  const format = text.startsWith("<rdf:RDF") ? "rdfxml" : "turtle";
  jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
  try {
    await jest.isolateModulesAsync(async () => {
      const { traversalInventory, observeManager, documentBlanks } =
        await import("../../util/owlapi-reference/java-traversal-observation.mjs");
      const { observeDirect } =
        await import("../../util/owlapi-reference/java-traversal-direct.mjs");
      const entries = traversalInventory([
        { id: "owner-allocation", text, format },
      ]).filter((e) => e.request.format === format && e.mode !== "default");
      expect(entries).toHaveLength(4);
      for (const entry of entries) {
        const row = await (
          entry.transport === "string" ? observeDirect : observeManager
        )(entry);
        expect(row.failure).toBeNull();
        const model = documentBlanks(row);
        expect(model.unparsed).toEqual(unparsed);
        expect(model.tripleCount).toBe(count);
        expect(
          same(
            { axioms: expected(entry.request.loadAnnotationAxioms) },
            { axioms: model.axioms },
          ),
        ).toBe(true);
      }
    });
  } finally {
    jest.unstable_unmockModule(seam);
  }
}

const xml = (content) =>
  `<rdf:RDF xmlns:rdf="${rdf}" xmlns:rdfs="${rdfs}" xmlns:owl="${owl}" xmlns:swrl="${swrl}">${content}</rdf:RDF>`;
const tail =
  '<owl:FunctionalProperty rdf:about="urn:roles:f9"/><rdf:Description><owl:inverseOf rdf:resource="urn:roles:z"/><owl:propertyChainAxiom rdf:parseType="Collection"><rdf:Description rdf:about="urn:roles:f9"/><rdf:Description rdf:about="urn:roles:p"/></owl:propertyChainAxiom></rdf:Description>';
const empty = '<swrl:Imp rdf:about="urn:roles:r"/>';
const rule = ["SWRLRule", [], [], []];
test.each([
  ["absent", tail, [chain("f9")], pending("f9"), 9],
  ["early", empty + tail, [chain("f9"), rule, functional("f9")], [], 10],
  ["late", tail + empty, [chain("f9"), rule], pending("f9"), 10],
])(
  "native XML applies the %s named owner allocation at its own visit",
  (_name, content, axioms, left, count) =>
    check(xml(content), count, () => axioms, left),
);

const type = `<rdf:type rdf:resource="${swrl}Imp"/>`;
const label = "<rdfs:label>hi</rdfs:label>";
const variable = '<swrl:Variable rdf:about="urn:roles:v"/>';
const body =
  '<swrl:body rdf:parseType="Collection"><swrl:ClassAtom><swrl:classPredicate rdf:resource="urn:roles:C"/><swrl:argument1 rdf:resource="urn:roles:v"/></swrl:ClassAtom></swrl:body>';
const owner = (content) =>
  `<rdf:Description rdf:about="urn:roles:r">${content}</rdf:Description>`;
const after = (content) =>
  `<swrl:Imp rdf:about="urn:roles:r">${content}</swrl:Imp>`;
const atom = [
  "SWRLClassAtom",
  ["OWLClass", iri("C")],
  ["SWRLVariable", iri("v")],
];
const hi = literal("hi", "string");
const annotation = ["OWLAnnotation", ap(rdfs + "label"), hi, []];
const labelled = ["SWRLRule", [atom], [], [annotation]];
const beforeBody = [
  assertion(swrl + "body", iri("r"), blank("list")),
  assertion(swrl + "classPredicate", blank("atom"), iri("C")),
  assertion(swrl + "argument1", blank("atom"), iri("v")),
];
test.each([
  [
    "label before",
    owner(label + type),
    2,
    rule,
    [assertion(rdfs + "label", iri("r"), hi)],
  ],
  ["label after", after(label), 2, ["SWRLRule", [], [], [annotation]], []],
  ["body before", variable + owner(body + type), 9, rule, beforeBody],
  ["body after", variable + after(body), 9, ["SWRLRule", [atom], [], []], []],
  ["both after", variable + after(body + label), 10, labelled, []],
  [
    "later description",
    variable + empty + owner(body + label),
    10,
    labelled,
    [],
  ],
])(
  "native XML redirects only statements after the rule type: %s",
  (_id, content, count, logical, ordinary) =>
    check(xml(content), count, (enabled) =>
      enabled ? [logical, ...ordinary] : [logical],
    ),
);

const turtle = (marker) =>
  prefixes +
  marker +
  " :q a owl:FunctionalProperty . [owl:inverseOf :z] owl:propertyChainAxiom (:q :p) .\n";
test.each([
  ["[] a owl:DeprecatedClass .", "_:genid2147483648"],
  ["[] a owl:DeprecatedProperty .", "_:genid2147483648"],
  [":x a owl:DeprecatedClass .", "x"],
  [":x a owl:DeprecatedProperty .", "x"],
  ["_:x a owl:DeprecatedProperty .", "_:genid-nodeid-_:x"],
])(
  "deprecated marker uses the original subject IRI without an individual allocation for %s",
  (marker, subject) =>
    check(turtle(marker), 8, (enabled) => [
      chain("q"),
      functional("q"),
      ...(enabled
        ? [
            assertion(
              owl + "deprecated",
              iri(subject),
              literal("true", "boolean"),
            ),
          ]
        : []),
    ]),
);
test("an ordinary anonymous individual still spends its allocation", () =>
  check(
    turtle("[] a :C ."),
    8,
    () => [
      chain("q"),
      ax("ClassAssertion", ["OWLClass", iri("C")], blank("individual")),
    ],
    pending("q"),
  ));
