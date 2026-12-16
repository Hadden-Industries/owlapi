import { createHash } from "node:crypto";
import { expect, jest, test } from "@jest/globals";
import { compareTraversalOutcomes as same } from "./java-traversal-comparison.mjs";
import {
  mappedNamedRuleView,
  namedRuleDigest,
  namedRuleModel,
  namedRuleText,
  verifyNamedRuleProof,
} from "./java-traversal-named-rule.mjs";

test("the supplemental approval requires the exact input and original observations", () => {
  expect(createHash("sha256").update(namedRuleText).digest("hex")).toBe(
    namedRuleDigest,
  );
  expect(() => verifyNamedRuleProof(namedRuleText, [])).toThrow();
  expect(() => verifyNamedRuleProof(namedRuleText + "\n", [])).toThrow();
});

test("the joint check rejects disjoint scopes and detached complement identities", () => {
  const expected = namedRuleModel(true);
  for (const [part, replacement] of [
    [1, "urn:foreign:document"],
    [2, "unrelated"],
  ]) {
    const changed = namedRuleModel(true);
    // Keep the entire residual chain coherent while detaching it from the
    // classPredicate value. Separate set comparisons would both succeed.
    const detached = [...changed.unparsed[0].object];
    detached[part] = replacement;
    changed.unparsed[0].object = detached;
    changed.unparsed[1].subject = detached;
    expect(same(expected, changed)).toBe(false);
  }
});

test("the finding's axiom must identify the same complement as the mapped residuals", () => {
  // Keep one distinguishing finding on one of the otherwise symmetric
  // classPredicate assertions. Both atoms have the same variable argument.
  const model = namedRuleModel(true);
  const observed = (role) => {
    const axiom = model.axioms.find((a) => a[3]?.[2] === role);
    const finding = {
      type: "org.semanticweb.owlapi.profiles.violations.UseOfUndeclaredAnnotationProperty",
      expression: axiom[1],
      axiom,
      ontology: {
        documentIRI: model.documentIRI,
        ontologyIRI: null,
        versionIRI: null,
      },
    };
    return { ...model, loadAnnotationAxioms: true, profileFindings: [finding] };
  };
  const inner = observed("inner"),
    outer = observed("outer");
  expect(same({ ...inner, unparsed: [] }, { ...outer, unparsed: [] })).toBe(
    true,
  );
  expect(
    same({ ...inner, profileFindings: [] }, { ...outer, profileFindings: [] }),
  ).toBe(true);
  expect(same(mappedNamedRuleView(inner), mappedNamedRuleView(outer))).toBe(
    false,
  );
});

const seam = "../../internal/behavior/javaRdfTraversal.js";
const java = { behaviorProfileId: "java-owlapi-5.5.1" };
for (const route of ["direct", "manager"]) {
  test.each([true, false])(
    `named Turtle rules through ${route} with loadAnnotationAxioms=%s`,
    async (enabled) => {
      jest.unstable_mockModule(seam, () => ({
        javaTraversalEnabled: () => true,
      }));
      try {
        await jest.isolateModulesAsync(async () => {
          const { OWLDataFactory, OWLManager, OWLOntologyLoaderConfiguration } =
            await import("../../index.js");
          const { traversalSource, documentBlanks, traversalIdentity } =
            await import("./java-traversal-observation.mjs");
          const { createTurtleSyntaxAdapter } =
            await import("../../internal/parsing/rdf/n3SyntaxAdapter.js");
          const { RdfToOwlTranslator } =
            await import("../../internal/mapping/rdfToOwlTranslator.js");
          const { JavaRdfTraversal } =
            await import("../../internal/mapping/javaRdfTraversal.js");
          const expected = namedRuleModel(enabled);
          const { documentIRI } = expected;
          const config = new OWLOntologyLoaderConfiguration({
            ...java,
            parsingMode: "compatible",
            loadAnnotationAxioms: enabled,
          });
          const reader = jest.spyOn(JavaRdfTraversal.prototype, "interpret");
          try {
            for (const transport of ["string", "stream"]) {
              reader.mockClear();
              const reads = [];
              const source = traversalSource(
                { text: namedRuleText, documentIRI, format: "turtle" },
                transport,
                [7],
                reads,
              );
              let ontology, metadata, document;
              if (route === "direct") {
                const { dataset } = await createTurtleSyntaxAdapter().parse(
                  source,
                  config,
                );
                try {
                  expect(dataset.capturesJavaOccurrences).toBe(true);
                  const { ontology: o, context } = await new RdfToOwlTranslator(
                    {
                      dataFactory: new OWLDataFactory(java),
                    },
                  ).translate(dataset, { configuration: config, documentIRI });
                  ontology = o;
                  metadata = context.loaderMetaData;
                  document = context.documentIRI;
                } finally {
                  dataset.release();
                }
              } else {
                const manager = OWLManager.createOWLOntologyManager(java);
                const graph =
                  await manager.loadOntologyGraphFromOntologyDocument(
                    source,
                    config,
                  );
                ontology = graph.ontology;
                metadata = manager
                  .getOntologyFormat(ontology)
                  .getOntologyLoaderMetaData();
                document = graph.documents[0].context.documentIRI;
                expect(graph.importsClosure).toEqual([ontology]);
              }
              expect(reader).toHaveBeenCalledTimes(1);
              expect([...new Set(reads)]).toEqual([namedRuleDigest]);
              const tuple = (o) => o.toStructuralTuple();
              const actual = documentBlanks({
                ...traversalIdentity(ontology, document.value),
                axioms: [...ontology.getAxioms()].map(tuple),
                annotations: [...ontology.getAnnotations()].map(tuple),
                imports: [...ontology.getImportsDeclarations()].map(
                  (d) => d.iri.value,
                ),
                headerState: metadata.getHeaderState(),
                tripleCount: metadata.getTripleCount(),
                unparsed: metadata.getUnparsedTriples(),
                guessedDeclarations: metadata.getGuessedDeclarations(),
              });
              expect(actual.axioms).toContainEqual(["SWRLRule", [], [], []]);
              expect(actual.unparsed).toHaveLength(2);
              expect(same(expected, actual)).toBe(true);
            }
          } finally {
            reader.mockRestore();
          }
        });
      } finally {
        jest.unstable_unmockModule(seam);
      }
    },
  );
}
