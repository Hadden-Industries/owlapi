import { expect, jest, test } from "@jest/globals";
import { prefixes } from "../../test/fixtures/javaRdfTraversal.js";
import { compareTraversalOutcomes } from "../../util/owlapi-reference/java-traversal-comparison.mjs";
import { documentBlanks } from "../../util/owlapi-reference/java-traversal-observation.mjs";

const seam = "../behavior/javaRdfTraversal.js";
const documentIRI = "urn:roles:document";
const tail =
  ":q a owl:FunctionalProperty . [owl:inverseOf :z] owl:propertyChainAxiom (:q :p) .";

test.each([
  ["owl:someValuesFrom xsd:string", "OWLDataSomeValuesFrom"],
  ['owl:hasValue "v"', "OWLDataHasValue"],
])(
  "data operands in scoped rules use the callback IRI for %s",
  async (field, kind) => {
    jest.unstable_mockModule(seam, () => ({
      javaTraversalEnabled: () => true,
    }));
    try {
      await jest.isolateModulesAsync(async () => {
        const {
          OWLManager,
          OWLDataFactory,
          OWLOntologyLoaderConfiguration,
          StringDocumentSource,
        } = await import("../../index.js");
        const { createTurtleSyntaxAdapter } =
          await import("../parsing/rdf/n3SyntaxAdapter.js");
        const { RdfToOwlTranslator } = await import("./rdfToOwlTranslator.js");
        const profile = { behaviorProfileId: "java-owlapi-5.5.1" };
        const configuration = new OWLOntologyLoaderConfiguration({
          ...profile,
          parsingMode: "compatible",
          loadAnnotationAxioms: false,
          maxAxioms: 1,
        });
        const text =
          prefixes +
          "@prefix swrl: <http://www.w3.org/2003/11/swrl#>.\n" +
          `:v a swrl:Variable . _:r a swrl:Imp; swrl:body ([a swrl:ClassAtom; swrl:argument1 :v; swrl:classPredicate [a owl:Restriction; owl:onProperty _:p; ${field}]]).`;
        const check = (ontology) => {
          expect(ontology.getAxiomCount()).toBe(1);
          const [rule] = ontology.getAxiomsByType("SWRLRule");
          const value = rule.body[0].predicate.toStructuralTuple();
          expect(value[0]).toBe(kind);
          const property = ["OWLDataProperty", ["IRI", "_:genid-nodeid-_:p"]];
          expect(value[1]).toEqual(
            kind === "OWLDataHasValue" ? property : [property],
          );
        };
        for (const format of [undefined, "turtle"]) {
          const source = new StringDocumentSource(
            text,
            format ? { documentIRI, format } : { documentIRI },
          );
          check(
            await OWLManager.createOWLOntologyManager(
              profile,
            ).loadOntologyFromOntologyDocument(source, configuration),
          );
        }
        const source = new StringDocumentSource(text, {
          documentIRI,
          format: "turtle",
        });
        const { dataset } = await createTurtleSyntaxAdapter().parse(
          source,
          configuration,
        );
        try {
          check(
            (
              await new RdfToOwlTranslator({
                dataFactory: new OWLDataFactory(profile),
              }).translate(dataset, { configuration, documentIRI })
            ).ontology,
          );
        } finally {
          dataset.release();
        }
      });
    } finally {
      jest.unstable_unmockModule(seam);
    }
  },
);

test.each([
  ["[] a owl:DeprecatedClass . " + tail, 3, 2],
  ["[] a owl:DeprecatedProperty . " + tail, 3, 2],
  [":p a owl:AnnotationProperty; rdfs:domain _:x .", 2, 1],
  [":p a owl:AnnotationProperty; rdfs:domain [] .", 2, 1],
  ["_:x owl:declaredAs owl:Class .", 1, 1],
  ["[] owl:declaredAs owl:Class .", 1, 1],
  [
    "_:i owl:inverseOf :p; a owl:FunctionalProperty . _:r owl:onProperty _:i; owl:someValuesFrom xsd:string .",
    2,
    2,
  ],
  [":z owl:propertyChainAxiom (:p _:q) .", 1, 1],
  [':z owl:propertyChainAxiom (:p _:q) . _:q owl:inverseOf "x" .', 2, 1],
])(
  "unstable automatic callbacks use the complete native result for %s",
  async (body, on, off) => {
    jest.unstable_mockModule(seam, () => ({
      javaTraversalEnabled: () => true,
    }));
    try {
      await jest.isolateModulesAsync(async () => {
        const { OWLManager, StringDocumentSource, StreamDocumentSource } =
          await import("../../index.js");
        const { JavaRdfTraversal } = await import("./javaRdfTraversal.js");
        const attempts = jest.spyOn(JavaRdfTraversal.prototype, "interpret");
        const text = prefixes + body + "\n";
        const bytes = new TextEncoder().encode(text);
        async function load(format, stream, enabled) {
          const options = format ? { documentIRI, format } : { documentIRI };
          const source = stream
            ? new StreamDocumentSource(function* () {
                for (let i = 0; i < bytes.length; i += 7)
                  yield bytes.subarray(i, i + 7);
              }, options)
            : new StringDocumentSource(text, options);
          const manager = OWLManager.createOWLOntologyManager({
            behaviorProfileId: "java-owlapi-5.5.1",
          });

          const model = await manager.loadOntologyGraphFromOntologyDocument(
            source,
            {
              loadAnnotationAxioms: enabled,
            },
          );
          const meta = manager
            .getOntologyFormat(model.ontology)
            .getOntologyLoaderMetaData();
          return documentBlanks({
            documentIRI,
            axioms: [...model.ontology.getAxioms()].map((a) =>
              a.toStructuralTuple(),
            ),
            annotations: [...model.ontology.getAnnotations()].map((a) =>
              a.toStructuralTuple(),
            ),
            unparsed: meta.getUnparsedTriples(),
            tripleCount: meta.getTripleCount(),
            diagnostics: model.documents[0].context.diagnostics,
          });
        }
        for (const enabled of [true, false]) {
          const native = await load("turtle", false, enabled);
          expect(native.axioms).toHaveLength(enabled ? on : off);
          expect(native.unparsed).toEqual([]);
          for (const stream of [false, true]) {
            attempts.mockClear();
            const automatic = await load(undefined, stream, enabled);
            expect(attempts).toHaveBeenCalledTimes(1);
            expect(compareTraversalOutcomes(native, automatic)).toBe(true);
          }
        }
      });
    } finally {
      jest.unstable_unmockModule(seam);
    }
  },
);

test.each(["mixed", "rule-first", "label-first"])(
  "automatic Turtle retains receiver ownership in the %s compatibility case",
  async (order) => {
    jest.unstable_mockModule(seam, () => ({
      javaTraversalEnabled: () => true,
    }));
    try {
      await jest.isolateModulesAsync(async () => {
        const { OWLManager, StringDocumentSource, StreamDocumentSource } =
          await import("../../index.js");
        const callback =
          "_:x <http://www.w3.org/2002/07/owl#declaredAs> <http://www.w3.org/2002/07/owl#Class> .\n";
        const type = "a <http://www.w3.org/2003/11/swrl#Imp>";
        const label = '<http://www.w3.org/2000/01/rdf-schema#label> "hi"';
        const labelFirst = order === "label-first";
        const rule = labelFirst
          ? `<urn:rule> ${label}; ${type} .\n`
          : `<urn:rule> ${type}; ${label} .\n`;
        const text = order === "rule-first" ? rule + callback : callback + rule;
        const bytes = new TextEncoder().encode(text);
        for (const enabled of [true, false]) {
          for (const stream of [false, true]) {
            const source = stream
              ? new StreamDocumentSource(
                  function* () {
                    for (let i = 0; i < bytes.length; i += 7)
                      yield bytes.subarray(i, i + 7);
                  },
                  { documentIRI },
                )
              : new StringDocumentSource(text, { documentIRI });
            const manager = OWLManager.createOWLOntologyManager({
              behaviorProfileId: "java-owlapi-5.5.1",
            });
            const model = await manager.loadOntologyFromOntologyDocument(
              source,
              {
                loadAnnotationAxioms: enabled,
              },
            );
            const [declaration] = model.getAxiomsByType("OWLDeclarationAxiom");
            const [swrl] = model.getAxiomsByType("SWRLRule");
            expect(declaration.toStructuralTuple()).toEqual([
              "OWLDeclarationAxiom",
              ["OWLClass", ["IRI", "_:genid-nodeid-_:x"]],
              [],
            ]);
            expect(swrl.body).toEqual([]);
            expect(swrl.head).toEqual([]);
            expect(
              swrl.annotations.map((a) => [
                a.property.iri.value,
                a.value.lexicalForm,
              ]),
            ).toEqual(
              labelFirst
                ? []
                : [["http://www.w3.org/2000/01/rdf-schema#label", "hi"]],
            );
            expect(model.getAxiomCount()).toBe(labelFirst && enabled ? 3 : 2);
            const meta = manager
              .getOntologyFormat(model)
              .getOntologyLoaderMetaData();
            expect(meta.getTripleCount()).toBe(3);
            expect(meta.getUnparsedTriples()).toEqual([]);
          }
        }
      });
    } finally {
      jest.unstable_unmockModule(seam);
    }
  },
);
