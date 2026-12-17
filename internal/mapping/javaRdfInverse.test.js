import { expect, jest, test } from "@jest/globals";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";

const seam = "../behavior/javaRdfTraversal.js";
const java = "java-owlapi-5.5.1";
const inverseOf = "http://www.w3.org/2002/07/owl#inverseOf";
const iri = (name) => ["IRI", "urn:roles:" + name];
const property = (name) => ["OWLObjectProperty", iri(name)];
const inverse = (name) => ["OWLObjectInverseOf", property(name)];
const chain = (operand) =>
  `:z owl:propertyChainAxiom (:p [owl:inverseOf ${operand}]) .`;
const link = (name) => [
  "OWLSubPropertyChainOfAxiom",
  [property("p"), inverse(name)],
  property("z"),
  [],
];

// Keep lazy syntax imports in the same private assembly as the manager.
async function withReader(run) {
  jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
  try {
    await jest.isolateModulesAsync(async () => {
      const { OWLManager } = await import("../../index.js");
      const { traversalSource } =
        await import("../../util/owlapi-reference/java-traversal-observation.mjs");
      await run(
        async (body, maxExpressionDepth, loadAnnotationAxioms, transport) => {
          const source = traversalSource(
            {
              text: prefixes + body + "\n",
              documentIRI: "urn:roles:document",
              format: "turtle",
            },
            transport,
            [7],
            [],
          );
          const manager = OWLManager.createOWLOntologyManager({
            behaviorProfileId: java,
          });
          const ontology = await manager.loadOntologyFromOntologyDocument(
            source,
            {
              parsingMode: "compatible",
              maxExpressionDepth,
              loadAnnotationAxioms,
            },
          );
          const metadata = manager
            .getOntologyFormat(ontology)
            .getOntologyLoaderMetaData();
          return {
            axioms: [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
            pending: metadata.getUnparsedTriples(),
            count: metadata.getTripleCount(),
          };
        },
      );
    });
  } finally {
    jest.unstable_unmockModule(seam);
  }
}

// OWLAPI 5.5.1 returned the same complete models on explicit and automatic
// Turtle. JS counts physical statements, excluding the two Java list markers.
async function check(load, body, depth, count, model) {
  for (const transport of ["string", "stream"]) {
    for (const annotations of [true, false]) {
      const expected = model(annotations);
      const result = await load(body, depth, annotations, transport);
      expect(result.axioms).toEqual(expect.arrayContaining(expected));
      expect(result.axioms).toHaveLength(expected.length);
      expect(result.pending).toEqual([]);
      expect(result.count).toBe(count);
    }
    await expect(load(body, depth - 1, true, transport)).rejects.toMatchObject({
      code: "RESOURCE_LIMIT_EXCEEDED",
      resource: "maxExpressionDepth",
      limit: depth - 1,
      observed: depth,
    });
  }
}

const uses = [
  ["rdfs:domain :C", "ObjectPropertyDomain"],
  ["rdfs:range :C", "ObjectPropertyRange"],
  ...[
    "Functional",
    "Transitive",
    "Symmetric",
    "InverseFunctional",
    "Asymmetric",
    "Reflexive",
    "Irreflexive",
  ].map((kind) => ["a owl:" + kind + "Property", kind + "ObjectProperty"]),
];
test.each(uses)(
  "an anonymous inverse supplies %s in either order",
  (use, kind) =>
    withReader(async (load) => {
      const operands = [inverse("p")];
      if (use.startsWith("rdfs:")) operands.push(["OWLClass", iri("C")]);
      for (const rows of [
        ["owl:inverseOf :p", use],
        [use, "owl:inverseOf :p"],
      ]) {
        await check(load, "_:t " + rows.join("; ") + " .", 1, 2, () => [
          ["OWL" + kind + "Axiom", ...operands, []],
        ]);
      }
    }),
);

// The property reader consumes the first resource. The late inverse pass
// sees the remaining resource against the already translated expression.
test.each([
  [":q", "q"],
  [":a", "a"],
  [":a, :a", "a"],
  [":a, :b", "a", "b"],
  [":b, :a", "b", "a"],
])(
  "the chain member reads owl:inverseOf %s",
  (operand, first, other = undefined) =>
    withReader(async (load) => {
      const expected = [link(first)];
      if (other)
        expected.push([
          "OWLInverseObjectPropertiesAxiom",
          [inverse(first), property(other)],
          [],
        ]);
      await check(
        load,
        chain(operand),
        2,
        operand.includes(",") ? 7 : 6,
        () => expected,
      );
    }),
);

test.each([':a, "x"', '"x", :a'])(
  "literal dispatch remains independent for owl:inverseOf %s",
  (operand) =>
    withReader(async (load) => {
      const annotation = [
        "OWLAnnotationAssertionAxiom",
        ["OWLAnnotationProperty", ["IRI", inverseOf]],
        [
          "OWLAnonymousIndividual",
          expect.stringMatching(/\S/u),
          expect.stringMatching(/\S/u),
        ],
        [
          "OWLLiteral",
          "x",
          "",
          ["OWLDatatype", ["IRI", "http://www.w3.org/2001/XMLSchema#string"]],
        ],
        [],
      ];
      await check(load, chain(operand), 2, 7, (enabled) =>
        enabled ? [link("a"), annotation] : [link("a")],
      );
    }),
);

test.each([
  ["normative-v1", "compatible"],
  ["normative-v1", "strict"],
  ["normative-v1", "preserve"],
  [java, "strict"],
  [java, "preserve"],
])(
  "%s %s still requires one distinct inverse operand",
  async (behaviorProfileId, parsingMode) => {
    const { OWLManager, StringDocumentSource } = await import("../../index.js");
    const read = (operand) =>
      OWLManager.createOWLOntologyManager({
        behaviorProfileId,
      }).loadOntologyFromOntologyDocument(
        new StringDocumentSource(prefixes + chain(operand) + "\n", {
          format: "turtle",
        }),
        { parsingMode },
      );
    const valid = await read(":a, :a");
    expect([...valid.getAxioms()].map((a) => a.toStructuralTuple())).toEqual([
      link("a"),
    ]);
    for (const operand of [":a, :b", ":b, :a", ':a, "x"', '"x", :a']) {
      await expect(read(operand)).rejects.toMatchObject({
        code: "OWL_SYNTAX_ERROR",
        predicate: inverseOf,
        observed: 2,
      });
    }
  },
);

test("native blank property positions retain callback IRIs and independent roles", () =>
  withReader(async (load) => {
    const mixed =
      "_:i owl:inverseOf :p; a owl:FunctionalProperty . _:r owl:onProperty _:i; owl:someValuesFrom xsd:string .";
    await check(load, mixed, 1, 4, () => [
      ["OWLFunctionalObjectPropertyAxiom", inverse("p"), []],
      [
        "OWLFunctionalDataPropertyAxiom",
        ["OWLDataProperty", ["IRI", "_:genid-nodeid-_:i"]],
        [],
      ],
    ]);
  }));

test.each([
  ["labelled", "_:q", "_:genid-nodeid-_:q"],
  ["generated", "[]", "_:genid2147483650"],
])(
  "native inverse fallback for a %s member keeps the depth cost",
  (_kind, operand, name) =>
    withReader(async (load) => {
      await check(
        load,
        ":z owl:propertyChainAxiom (:p " + operand + ") .",
        2,
        5,
        () => [
          [
            "OWLSubPropertyChainOfAxiom",
            [
              property("p"),
              ["OWLObjectInverseOf", ["OWLObjectProperty", ["IRI", name]]],
            ],
            property("z"),
            [],
          ],
        ],
      );
    }),
);

test("a missing inverse resource leaves its literal available to the ordinary reader", () =>
  withReader(async (load) => {
    for (const enabled of [true, false]) {
      const row = await load(
        ':z owl:propertyChainAxiom (:p _:q) . _:q owl:inverseOf "x" .',
        2,
        enabled,
        "stream",
      );
      expect(row.axioms.map((a) => a[0]).sort()).toEqual(
        enabled
          ? ["OWLAnnotationAssertionAxiom", "OWLSubPropertyChainOfAxiom"]
          : ["OWLSubPropertyChainOfAxiom"],
      );
      expect(
        row.axioms.find(
          (a) => a[0] === "OWLSubPropertyChainOfAxiom",
        )[1][1][1][1],
      ).toEqual(["IRI", "_:genid-nodeid-_:q"]);
      expect(row.pending).toEqual([]);
    }
    await expect(
      load(
        ":z owl:propertyChainAxiom (:p [owl:inverseOf [owl:inverseOf :y]]) .",
        3,
        true,
        "string",
      ),
    ).rejects.toMatchObject({ code: "OWL_SYNTAX_ERROR" });
  }));

test("automatic Turtle retains determinate suppression and declaration cost without exposing an IRI", async () => {
  jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
  try {
    await jest.isolateModulesAsync(async () => {
      const { OWLManager, StringDocumentSource } =
        await import("../../index.js");
      const read = async (body) => {
        const manager = OWLManager.createOWLOntologyManager({
          behaviorProfileId: java,
        });
        const ontology = await manager.loadOntologyFromOntologyDocument(
          new StringDocumentSource(prefixes + body, {
            documentIRI: "urn:roles:document",
          }),
          {
            parsingMode: "compatible",
            maxAxioms: 0,
            loadAnnotationAxioms: false,
          },
        );
        expect(ontology.getAxiomCount()).toBe(0);
        expect(
          manager
            .getOntologyFormat(ontology)
            .getOntologyLoaderMetaData()
            .getUnparsedTriples(),
        ).toEqual([]);
      };
      await read(":p rdfs:domain _:x .");
      await expect(
        read("_:x owl:declaredAs owl:Class ."),
      ).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxAxioms",
        limit: 0,
      });
    });
  } finally {
    jest.unstable_unmockModule(seam);
  }
});
