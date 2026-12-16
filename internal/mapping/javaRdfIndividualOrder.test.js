import { expect, jest, test } from "@jest/globals";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";
const seam = "../behavior/javaRdfTraversal.js";
const java = { behaviorProfileId: "java-owlapi-5.5.1" };
const tail =
  " :q a owl:FunctionalProperty . [owl:inverseOf :z] owl:propertyChainAxiom (:q :p) .";

// One fresh released native reader per input. The first translated anonymous
// individual advances the same counter as generated chain and list nodes.
test.each([
  ["[] a :C .", false],
  ["[] a :C, :D .", false],
  ["_:a a :C . _:a a :D .", true],
  [":x a :C .", true],
  [":x owl:sameAs [] .", false],
  ["[] owl:differentFrom :x .", false],
  ["[] owl:sameAs [] .", false],
  ["", true],
])(
  "a fresh parser interleaves consumer allocations after %s",
  async (before, functional) => {
    jest.unstable_mockModule(seam, () => ({
      javaTraversalEnabled: () => true,
    }));
    try {
      await jest.isolateModulesAsync(async () => {
        const { OWLManager, StringDocumentSource } =
          await import("../../index.js");
        const manager = OWLManager.createOWLOntologyManager(java);
        const text = prefixes + before + tail + (before ? "" : " [] a :C .");
        const ontology = await manager.loadOntologyFromOntologyDocument(
          new StringDocumentSource(text, {
            format: "turtle",
            documentIRI: "urn:roles:document",
          }),
        );
        const [chain] = ontology.getAxiomsByType("OWLSubPropertyChainOfAxiom");
        expect(chain.toStructuralTuple()[1].map((p) => p[1][1])).toEqual([
          "urn:roles:q",
          "urn:roles:p",
        ]);
        const first = [
          ...ontology.getAxiomsByType("OWLFunctionalObjectPropertyAxiom"),
        ];
        expect(first.map((a) => a.property.iri.value)).toEqual(
          functional ? ["urn:roles:q"] : [],
        );
        const pending = manager
          .getOntologyFormat(ontology)
          .getOntologyLoaderMetaData()
          .getUnparsedTriples();
        expect(
          pending.map((q) => [
            q.subject.value,
            q.predicate.value,
            q.object.value,
          ]),
        ).toEqual(
          functional
            ? []
            : [
                [
                  "urn:roles:q",
                  "http://www.w3.org/1999/02/22-rdf-syntax-ns#type",
                  "http://www.w3.org/2002/07/owl#FunctionalProperty",
                ],
              ],
        );
        const uses = [...ontology.getAxiomsByType("OWLClassAssertionAxiom")];
        if (before.includes(":D")) {
          expect(uses).toHaveLength(2);
          expect(uses[0].individual.kind).toBe("OWLAnonymousIndividual");
          expect(uses[0].individual).toEqual(uses[1].individual);
        }
      });
    } finally {
      jest.unstable_unmockModule(seam);
    }
  },
);
