import { expect, jest, test } from "@jest/globals";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";

const java = { behaviorProfileId: "java-owlapi-5.5.1" };
const seam = "../behavior/javaRdfTraversal.js";
const owl = "http://www.w3.org/2002/07/owl#";
const type = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const iri = (name) => ["IRI", "urn:roles:" + name];
const cls = (name) => ["OWLClass", iri(name)];
const declaration = ["OWLDeclarationAxiom", cls("s"), []];
const named = (value) => ({ termType: "NamedNode", value });

async function withReader(run) {
  jest.unstable_mockModule(seam, () => ({ javaTraversalEnabled: () => true }));
  try {
    await jest.isolateModulesAsync(async () => {
      const { OWLManager } = await import("../../index.js");
      const { traversalSource } =
        await import("../../util/owlapi-reference/java-traversal-observation.mjs");
      await run(async (body, transport, settings = {}) => {
        const source = traversalSource(
          {
            text: prefixes + body + "\n",
            format: "turtle",
            documentIRI: "urn:roles:document",
          },
          transport,
          [7],
          [],
        );
        const manager = OWLManager.createOWLOntologyManager(java);
        const { ontology, documents } =
          await manager.loadOntologyGraphFromOntologyDocument(source, settings);
        const metadata = manager
          .getOntologyFormat(ontology)
          .getOntologyLoaderMetaData();
        return {
          axioms: [...ontology.getAxioms()].map((a) => a.toStructuralTuple()),
          pending: metadata.getUnparsedTriples(),
          count: metadata.getTripleCount(),
          warnings: documents[0].context.diagnostics.filter((d) =>
            d.code.startsWith("RDF_UNCONSUMED_"),
          ),
        };
      });
    });
  } finally {
    jest.unstable_unmockModule(seam);
  }
}

// OWLAPI 5.5.1 TripleHandlers.java 2186–2187 and 2225 decline without
// a members resource. The inferred class role cannot bypass line 418.
const missing = ["AllDisjointClasses", "AllDifferent"].flatMap((kind) => [
  [kind, ":s a owl:Class, owl:" + kind + " .", true],
  [kind, ":s a owl:" + kind + ", owl:Class .", true],
  [kind, ":s a owl:" + kind + " .", false],
]);
test.each(missing)("%s stays pending for %s", (kind, body, declared) =>
  withReader(async (load) => {
    const marker = {
      subject: named("urn:roles:s"),
      predicate: named(type),
      object: named(owl + kind),
    };
    for (const transport of ["string", "stream"]) {
      const row = await load(body, transport);
      expect(row.axioms).toEqual(declared ? [declaration] : []);
      expect(row.count).toBe(declared ? 2 : 1);
      expect(row.pending).toEqual([marker]);
      expect(row.warnings).toEqual([
        expect.objectContaining({
          code: "RDF_UNCONSUMED_OWL_TRIPLE",
          quad: expect.objectContaining(marker),
        }),
      ]);
    }
  }),
);

test.each(missing.filter(([, , declared]) => declared))(
  "%s cannot spend a second axiom on %s",
  (kind, body) =>
    withReader(async (load) => {
      for (const transport of ["string", "stream"]) {
        const row = await load(body, transport, {
          maxAxioms: 1,
          loadAnnotationAxioms: false,
          collectWarnings: false,
        });
        expect(row.axioms).toEqual([declaration]);
        expect(row.pending.map((t) => t.object)).toEqual([named(owl + kind)]);
        expect(row.warnings).toEqual([]);
      }
    }),
);

test("the ordinary class neighbor still constructs and charges its assertion", () =>
  withReader(async (load) => {
    const body = ":s a owl:Class, :K .";
    for (const transport of ["string", "stream"]) {
      const row = await load(body, transport, { maxAxioms: 2 });
      expect(row.axioms).toHaveLength(2);
      expect(row.axioms).toEqual(
        expect.arrayContaining([
          declaration,
          [
            "OWLClassAssertionAxiom",
            cls("K"),
            ["OWLNamedIndividual", iri("s")],
            [],
          ],
        ]),
      );
      expect(row.pending).toEqual([]);
      await expect(
        load(body, transport, { maxAxioms: 1 }),
      ).rejects.toMatchObject({
        code: "RESOURCE_LIMIT_EXCEEDED",
        resource: "maxAxioms",
        limit: 1,
      });
    }
  }));

// The other three registered families refuse missing fields in the
// released annotated pass. Exercise their complete programs here, so
// the fallback guard never specifies successful recovery from that error.
const owners = [
  [
    "AllDisjointProperties",
    ":s a owl:Class, owl:AllDisjointProperties; owl:members (:p :q) .",
  ],
  [
    "NegativePropertyAssertion",
    ":s a owl:Class, owl:NegativePropertyAssertion; owl:sourceIndividual :a; owl:assertionProperty :p; owl:targetIndividual :b .",
  ],
  [
    "Axiom",
    ':A rdfs:subClassOf :B . :s a owl:Class, owl:Axiom; owl:annotatedSource :A; owl:annotatedProperty rdfs:subClassOf; owl:annotatedTarget :B; rdfs:label "hi" .',
  ],
];
test.each(owners)(
  "%s is ineligible for class assertion fallback",
  (_kind, body) =>
    withReader(async (load) => {
      for (const transport of ["string", "stream"]) {
        const row = await load(body, transport);
        expect(row.axioms).toContainEqual(declaration);
        expect(
          row.axioms.filter((a) => a[0] === "OWLClassAssertionAxiom"),
        ).toEqual([]);
      }
    }),
);
