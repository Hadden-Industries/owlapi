import { expect, jest, test } from "@jest/globals";
import {
  prefixes,
  traversalCases,
} from "../../test/fixtures/javaRdfTraversal.js";

const seam = "../behavior/javaRdfTraversal.js";
const owl = "http://www.w3.org/2002/07/owl#";
const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const header =
  prefixes +
  "@prefix swrl: <http://www.w3.org/2003/11/swrl#> .\n@prefix daml: <http://www.daml.org/2001/03/daml+oil#>.\n";
const name = (x) => (x.includes(":") ? x : "urn:roles:" + x);
const named = (x) => ({ termType: "NamedNode", value: name(x) });
const entity = (kind, x) => ["OWL" + kind, ["IRI", name(x)]];
const op = (x) => entity("ObjectProperty", x);
const individual = (x) => entity("NamedIndividual", x);
const ax = (kind, ...args) => ["OWL" + kind + "Axiom", ...args, []];
const literal = [
  "OWLLiteral",
  "v",
  "",
  entity("Datatype", "http://www.w3.org/2001/XMLSchema#string"),
];

async function check(text, verify) {
  jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
  try {
    await jest.isolateModulesAsync(async () => {
      const { observeDirect } =
        await import("../../util/owlapi-reference/java-traversal-direct.mjs");
      const { observeManager, traversalInventory } =
        await import("../../util/owlapi-reference/java-traversal-observation.mjs");
      const entries = traversalInventory([
        { id: "registered", format: "turtle", text },
      ]).filter((e) => e.request.format === "turtle" && e.mode !== "default");
      expect(entries).toHaveLength(4);
      for (const entry of entries) {
        const row = await (
          entry.transport === "string" ? observeDirect : observeManager
        )(entry);
        expect(row.failure).toBeNull();
        verify(row);
      }
    });
  } finally {
    jest.unstable_unmockModule(seam);
  }
}

const fields =
  ':i owl:sourceIndividual :a; owl:assertionProperty :p; owl:targetValue "v"; ';
const marker = "<http://www.w3.org/2006/12/owl2#NegativeDataPropertyAssertion>";
const legacy = fields + "a " + marker + " .";
const negative = ax(
  "NegativeDataPropertyAssertion",
  entity("DataProperty", "p"),
  individual("a"),
  literal,
);

// One alias step reaches TypeNegativeDataPropertyAssertionHandler. The
// already stored fields must be consumed before J10's pending-map growth.
test("the legacy negative assertion leaves J10's functional type pending", () => {
  const j10 = traversalCases.find((f) => f.id === "J10-none").text;
  return check(prefixes + legacy + "\n" + j10.slice(prefixes.length), (row) => {
    expect(row.tripleCount).toBe(21);
    expect(row.axioms).toHaveLength(13);
    expect(row.axioms).toContainEqual(negative);
    expect(row.axioms).toContainEqual(
      ax("SubPropertyChainOf", [op("q"), op("p")], op("z")),
    );
    expect(row.unparsed).toEqual([
      {
        subject: named("q"),
        predicate: named(rdf + "type"),
        object: named(owl + "FunctionalProperty"),
      },
    ]);
  });
});
test.each([
  legacy,
  legacy.replace("owl2#", "owl11#"),
  ':i rdf:subject :a; rdf:predicate :p; rdf:object "v"; a ' + marker + " .",
])("consume the negative assertion's own fields for %s", (body) =>
  check(header + body + "\n", (row) => {
    expect(row.axioms).toEqual([negative]);
    expect(row.unparsed).toEqual([]);
  }),
);

test.each([
  ["annotatedSource", "annotatedSource"],
  ["annotatedProperty", "annotatedProperty"],
  ["annotatedTarget", "annotatedTarget"],
  ["annotatedSource", "subject"],
])(
  "a declaration does not release owl:%s to fallback for owl:%s",
  (predicate, spelling) =>
    check(
      header +
        `owl:${predicate} a owl:ObjectProperty . :s owl:${spelling} :C .\n`,
      (row) => {
        expect(row.axioms).toEqual([ax("Declaration", op(owl + predicate))]);
        expect(row.unparsed).toEqual([
          {
            subject: named("s"),
            predicate: named(owl + predicate),
            object: named("C"),
          },
        ]);
      },
    ),
);

test.each([
  [
    "hasKey",
    ":p a owl:ObjectProperty . :D owl:hasKey (:p) .",
    "OWLHasKeyAxiom",
  ],
  [
    "disjointUnionOf",
    ":D owl:disjointUnionOf (:A :B) .",
    "OWLDisjointUnionAxiom",
  ],
])(
  "the deferred owl:%s list stays with its typed owner",
  (predicate, body, kind) =>
    check(
      header + `owl:${predicate} a owl:ObjectProperty . ${body}\n`,
      (row) => {
        expect(row.axioms).toContainEqual(
          ax("Declaration", op(owl + predicate)),
        );
        expect(
          row.axioms.some((a) => a[0] === "OWLObjectPropertyAssertionAxiom"),
        ).toBe(false);
        if (row.axioms.some((a) => a[0] === kind))
          expect(row.unparsed).toEqual([]);
        else
          expect(row.unparsed).toEqual([
            {
              subject: named("D"),
              predicate: named(owl + predicate),
              object: { termType: "BlankNode", value: expect.any(String) },
            },
          ]);
      },
    ),
);

// Registration is not a blanket vocabulary ban. A literal follows its own
// handler, and a declined disjoint-property test permits ordinary use.
test.each(["sourceIndividual", "hasValue", "propertyDisjointWith"])(
  "owl:%s can still have an ordinary resource assertion",
  (predicate) => {
    const [s, o] =
      predicate === "propertyDisjointWith" ? ["q", "r"] : ["s", "C"];
    const property = op(owl + predicate);
    return check(
      header +
        `owl:${predicate} a owl:ObjectProperty . :${s} owl:${predicate} :${o} .\n`,
      (row) => {
        expect(row.axioms).toHaveLength(2);
        expect(row.axioms).toEqual(
          expect.arrayContaining([
            ax("Declaration", property),
            ax(
              "ObjectPropertyAssertion",
              property,
              individual(s),
              individual(o),
            ),
          ]),
        );
        expect(row.unparsed).toEqual([]);
      },
    );
  },
);
test("a declared literal annotatedTarget is still a data assertion", () =>
  check(
    header +
      'owl:annotatedTarget a owl:DatatypeProperty . :s owl:annotatedTarget "v" .\n',
    (row) => {
      const property = entity("DataProperty", owl + "annotatedTarget");
      expect(row.axioms).toHaveLength(2);
      expect(row.axioms).toEqual(
        expect.arrayContaining([
          ax("Declaration", property),
          ax("DataPropertyAssertion", property, individual("s"), literal),
        ]),
      );
      expect(row.unparsed).toEqual([]);
    },
  ));
