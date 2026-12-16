import { expect, jest, test } from "@jest/globals";
import {
  prefixes,
  traversalCases,
} from "../../test/fixtures/javaRdfTraversal.js";

const seam = "../behavior/javaRdfTraversal.js";
const owl = "http://www.w3.org/2002/07/owl#";
const xsd = "http://www.w3.org/2001/XMLSchema#";
const iri = (name) => ["IRI", name.includes(":") ? name : "urn:roles:" + name];
const entity = (kind, name) => ["OWL" + kind, iri(name)];
const op = (name) => entity("ObjectProperty", name);
const cls = (name) => entity("Class", name);
const ax = (kind, ...args) => ["OWL" + kind + "Axiom", ...args, []];
const j10 = traversalCases.find((f) => f.id === "J10-none");
const named = (value) => ({ termType: "NamedNode", value });

async function withReader(run) {
  jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
  try {
    await jest.isolateModulesAsync(async () => {
      const { observeDirect } =
        await import("../../util/owlapi-reference/java-traversal-direct.mjs");
      const { traversalInventory, observeManager } =
        await import("../../util/owlapi-reference/java-traversal-observation.mjs");
      const { JavaRdfPending } = await import("./javaRdfPending.js");
      const inserted = jest.spyOn(JavaRdfPending.prototype, "add");
      try {
        await run(async (text, enabled, expected, count, pending = []) => {
          const fixture =
            text === j10.text
              ? j10
              : { id: "stream-effect", text, format: "turtle" };
          const entries = traversalInventory([fixture]).filter(
            (e) =>
              e.request.format === "turtle" &&
              e.mode === (enabled ? "compatible" : "noAnn"),
          );
          expect(entries).toHaveLength(2);
          for (const entry of entries) {
            inserted.mockClear();
            const row = await (
              entry.transport === "string" ? observeDirect : observeManager
            )(entry);
            expect(row.failure).toBeNull();
            expect(row.axioms).toEqual(expect.arrayContaining(expected));
            expect(row.axioms).toHaveLength(expected.length);
            expect(row.unparsed).toEqual(pending);
            expect(row.tripleCount).toBe(count);
            const events = inserted.mock.calls.map(([event]) => event);
            expect(
              events.some(
                (e) => e.predicate.term.value === owl + "disjointWith",
              ),
            ).toBe(false);
            if (text.startsWith(j10.text) && text !== j10.text) {
              const added = events.filter(
                (e) => e.subject.term.value === "urn:roles:a",
              );
              expect(added).toHaveLength(1);
              expect(added[0].predicate.term.value).toBe(owl + "hasSelf");
              expect(added[0].object.term).toMatchObject({
                termType: "Literal",
                value: "true",
                datatype: { value: xsd + "boolean" },
              });
            }
          }
        });
      } finally {
        inserted.mockRestore();
      }
    });
  } finally {
    jest.unstable_unmockModule(seam);
  }
}

const pair = ":C owl:disjointWith :D .";
const range = ":q rdfs:range :C, xsd:string; a owl:FunctionalProperty .";
const dp = entity("DataProperty", "q");
const data = [
  ax("DataPropertyRange", dp, entity("Datatype", xsd + "string")),
  ax("FunctionalDataProperty", dp),
];
const disjoint = ax("DisjointClasses", [cls("C"), cls("D")]);
const both = [
  disjoint,
  ...data,
  ax("ObjectPropertyRange", op("q"), cls("C")),
  ax("FunctionalObjectProperty", op("q")),
];

// TripleHandlers.java 1352–1369 marks both endpoints before dispatch.
test.each([
  [range, [...data, ax("DataPropertyRange", dp, entity("Datatype", "C"))], 3],
  [range + " " + pair, both, 4],
  [range + " :D owl:disjointWith :C .", both, 4],
  [pair + " " + range, both, 4],
  [range + " :C <http://www.w3.org/2006/12/owl2#disjointWith> :D .", both, 4],
  [pair, [disjoint], 1],
  [pair + " " + pair, [disjoint], 2],
])(
  "named disjointness is observed during streaming for %s",
  (body, expected, count) =>
    withReader((check) => check(prefixes + body + "\n", true, expected, count)),
);

const modern = ":a a owl:SelfRestriction .";
const draft = ":a a <http://www.w3.org/2006/12/owl2#SelfRestriction> .";
const old = ":a a <http://www.w3.org/2006/12/owl11#SelfRestriction> .";
const boolean = ["OWLLiteral", "true", "", entity("Datatype", xsd + "boolean")];
const annotation = (subject) =>
  ax(
    "AnnotationAssertion",
    entity("AnnotationProperty", owl + "hasSelf"),
    subject,
    boolean,
  );
const self = annotation(iri("a"));
const chain = [
  ax("SubPropertyChainOf", [op("q"), op("p")], op("z")),
  ...Array.from({ length: 11 }, (_, i) =>
    ax("ObjectPropertyRange", op("f" + i), cls("C")),
  ),
];
const functional = {
  subject: named("urn:roles:q"),
  predicate: named("http://www.w3.org/1999/02/22-rdf-syntax-ns#type"),
  object: named(owl + "FunctionalProperty"),
};

// The synthesized literal must not hit the 13-subject resource root,
// even when annotation output is suppressed (TripleHandlers.java 3041–3044).
test.each(["", draft, old, modern])(
  "J10 keeps its pending functional type after %s",
  (marker) =>
    withReader(async (check) => {
      const text = j10.text + (marker ? marker + "\n" : "");
      for (const enabled of [false, true])
        await check(
          text,
          enabled,
          marker && enabled ? [...chain, self] : chain,
          marker ? 18 : 17,
          [functional],
        );
    }),
);

test.each([
  [modern, 1],
  [draft + " " + modern, 2],
  [":a owl:hasSelf true .", 1],
  [draft + " :a owl:hasSelf true .", 2],
])(
  "a generated hasSelf literal shares ordinary dispatch for %s",
  (body, count) =>
    withReader(async (check) => {
      for (const enabled of [true, false])
        await check(
          prefixes + body + "\n",
          enabled,
          enabled ? [self] : [],
          count,
        );
    }),
);

test("the marker works for a blank subject and respects ordinary predicate typing", () =>
  withReader(async (check) => {
    await check(
      prefixes + "_:a a owl:SelfRestriction .\n",
      true,
      [
        annotation([
          "OWLAnonymousIndividual",
          expect.any(String),
          expect.any(String),
        ]),
      ],
      1,
    );
    await check(prefixes + ":a a owl:Restriction .\n", true, [], 1);
    const property = entity("DataProperty", owl + "hasSelf");
    await check(
      prefixes + "owl:hasSelf a owl:DatatypeProperty . " + draft + "\n",
      false,
      [
        ax("Declaration", property),
        ax(
          "DataPropertyAssertion",
          property,
          entity("NamedIndividual", "a"),
          boolean,
        ),
      ],
      2,
    );
  }));
