import { expect, jest, test } from "@jest/globals";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";

const seam = "../behavior/javaRdfTraversal.js";
const owl = "http://www.w3.org/2002/07/owl#";
const start =
  prefixes +
  "@prefix swrl: <http://www.w3.org/2003/11/swrl#> .\n@prefix daml: <http://www.daml.org/2001/03/daml+oil#> .\n";
const name = (s) => (s.includes(":") ? s : "urn:roles:" + s);
const named = (s) => ({ termType: "NamedNode", value: name(s) });
const entity = (kind, s) => ["OWL" + kind, ["IRI", name(s)]];
const op = (s) => entity("ObjectProperty", s);
const ax = (kind, ...args) => ["OWL" + kind + "Axiom", ...args, []];

async function check(body, verify) {
  jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
  try {
    await jest.isolateModulesAsync(async () => {
      const { observeDirect } =
        await import("../../util/owlapi-reference/java-traversal-direct.mjs");
      const { observeManager, traversalInventory } =
        await import("../../util/owlapi-reference/java-traversal-observation.mjs");
      const { JavaRdfPending } = await import("./javaRdfPending.js");
      const fixture = {
        id: "streaming-evidence",
        format: "turtle",
        text: start + body + "\n",
      };
      const entries = traversalInventory([fixture]).filter(
        (e) => e.request.format === "turtle" && e.mode === "compatible",
      );
      expect(entries).toHaveLength(2);
      const add = jest.spyOn(JavaRdfPending.prototype, "add");
      try {
        for (const entry of entries) {
          add.mockClear();
          const row = await (
            entry.transport === "string" ? observeDirect : observeManager
          )(entry);
          expect(row.failure).toBeNull();
          verify(
            row,
            add.mock.calls.map(([event]) => event),
          );
        }
      } finally {
        add.mockRestore();
      }
    });
  } finally {
    jest.unstable_unmockModule(seam);
  }
}

// TripleHandlers.java 2141–2147. A version link cannot reserve a's
// position in the resource map before the colliding functional q.
const tail =
  " :q a owl:FunctionalProperty . :a owl:propertyChainAxiom (:q :p) .";
test.each([
  [":a a owl:Ontology; owl:versionIRI :v ." + tail, 8],
  [":a a owl:Ontology ." + tail, 7],
  [":a a owl:Ontology ." + tail + " :a owl:versionIRI :v .", 8],
])("the resource version finishes during streaming for %s", (body, count) =>
  check(body, (row, events) => {
    expect(
      events.some((e) => e.predicate.term.value === owl + "versionIRI"),
    ).toBe(false);
    expect(row.axioms).toEqual(
      expect.arrayContaining([
        ax("FunctionalObjectProperty", op("q")),
        ax("SubPropertyChainOf", [op("q"), op("p")], op("a")),
      ]),
    );
    expect(row.axioms).toHaveLength(2);
    expect(row.unparsed).toEqual([]);
    expect(row.tripleCount).toBe(count);
  }),
);
test("the resource version handler leaves literal dispatch intact", () =>
  check(
    'owl:versionIRI a owl:DatatypeProperty . :a owl:versionIRI "v" .',
    (row) => {
      const property = entity("DataProperty", owl + "versionIRI");
      expect(row.axioms).toEqual(
        expect.arrayContaining([
          ax("Declaration", property),
          ax(
            "DataPropertyAssertion",
            property,
            entity("NamedIndividual", "a"),
            [
              "OWLLiteral",
              "v",
              "",
              entity("Datatype", "http://www.w3.org/2001/XMLSchema#string"),
            ],
          ),
        ]),
      );
      expect(row.axioms).toHaveLength(2);
      expect(row.unparsed).toEqual([]);
    },
  ));

function expectQ(row, target, object) {
  const kind = object ? "Object" : "Data";
  const property = entity(kind + "Property", "q");
  const uses = row.axioms.filter((a) => a[1]?.[1]?.[1] === name("q"));
  expect(uses).toHaveLength(2);
  expect(uses).toEqual(
    expect.arrayContaining([
      ax(
        kind + "PropertyRange",
        property,
        entity(object ? "Class" : "Datatype", target),
      ),
      ax("Functional" + kind + "Property", property),
    ]),
  );
}
const range = (target) =>
  `rdfs:range xsd:string . :q rdfs:range :${target}; a owl:FunctionalProperty .`;
// The list owners mark D as a class before deferring the head. Check the
// actual pending link separately from its later list translation.
test.each([
  ["hasKey", "(:p)"],
  ["disjointUnionOf", "(:A :B)"],
  ["", ""],
])("list evidence from %s before the range sweep", (predicate, list) => {
  const edge = predicate ? `owl:${predicate} ${list}; ` : "";
  return check(
    ":p a owl:ObjectProperty . :D " + edge + range("D"),
    (row, events) => {
      expectQ(row, "D", !!predicate);
      expect(row.axioms).toHaveLength(predicate ? 5 : 4);
      expect(row.axioms).toEqual(
        expect.arrayContaining([
          ax("Declaration", op("p")),
          ax(
            "DataPropertyRange",
            entity("DataProperty", "D"),
            entity("Datatype", "http://www.w3.org/2001/XMLSchema#string"),
          ),
        ]),
      );
      expect(row.unparsed).toEqual([]);
      if (!predicate) {
        return;
      }
      const links = events.filter(
        (e) => e.predicate.term.value === owl + predicate,
      );
      expect(links).toHaveLength(1);
      if (predicate === "disjointUnionOf") {
        expect(row.axioms).toContainEqual(
          ax("DisjointUnion", entity("Class", "D"), [
            entity("Class", "A"),
            entity("Class", "B"),
          ]),
        );
        return;
      }
      expect(row.axioms).toContainEqual(
        ax("HasKey", entity("Class", "D"), [op("p")], []),
      );
    },
  );
});

// q is visited before z during the range sweep. A late observation cannot
// retroactively supply the role on the earlier visit.
test.each([
  [":z owl:propertyDisjointWith owl:Thing; ", "z", owl + "Thing", true],
  ["owl:Thing owl:propertyDisjointWith :z . :z ", owl + "Thing", "z", true],
  [":z owl:propertyDisjointWith :Other; ", "z", "Other", false],
  [":z ", null, null, false],
])("disjoint property evidence from %s", (head, subject, object, known) =>
  check(head + range("z"), (row) => {
    expectQ(row, "z", known);
    expect(row.unparsed).toEqual(
      subject
        ? [
            {
              subject: named(subject),
              predicate: named(owl + "propertyDisjointWith"),
              object: named(object),
            },
          ]
        : [],
    );
  }),
);
