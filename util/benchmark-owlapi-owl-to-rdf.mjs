import process from "node:process";
import { pathToFileURL } from "node:url";

const direct =
  process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (direct) {
  const { delegateParserProgram } = await import("./performance/cli.mjs");
  await delegateParserProgram("owl-to-rdf");
}

const { IRI, OWLDataFactory, OWLOntology } = direct
  ? {}
  : await import("../model/index.js");
const { OwlToRdfTranslator } = direct
  ? {}
  : await import("../internal/mapping/owlToRdfTranslator.js");
const { rdfDatasetFactory } = direct
  ? {}
  : await import("../internal/rdfjs/environment.js");

const HEAP_SAMPLE_INTERVAL_QUADS = 256;
const EX = "urn:owlapi-js:benchmark:owl-to-rdf:";

const declarationOntology = () => {
  const factory = new OWLDataFactory();
  return new OWLOntology({
    axioms: Array.from({ length: 50000 }, (_, index) =>
      factory.getOWLDeclarationAxiom(
        factory.getOWLClass(IRI.create(`${EX}class-${index}`)),
      ),
    ),
    ontologyID: factory.getOWLOntologyID(IRI.create(`${EX}declarations`)),
  });
};

const longListOntology = () => {
  const factory = new OWLDataFactory();
  const individuals = Array.from({ length: 25000 }, (_, index) =>
    factory.getOWLNamedIndividual(IRI.create(`${EX}individual-${index}`)),
  );
  return new OWLOntology({
    axioms: [factory.getOWLDifferentIndividualsAxiom(individuals)],
    ontologyID: factory.getOWLOntologyID(IRI.create(`${EX}list`)),
  });
};

const deepExpressionOntology = () => {
  const factory = new OWLDataFactory();
  let expression = factory.getOWLClass(IRI.create(`${EX}leaf`));
  for (let depth = 0; depth < 256; depth += 1) {
    expression = factory.getOWLObjectComplementOf(expression);
  }
  return new OWLOntology({
    axioms: [
      factory.getOWLSubClassOfAxiom(
        factory.getOWLClass(IRI.create(`${EX}subject`)),
        expression,
      ),
    ],
    ontologyID: factory.getOWLOntologyID(IRI.create(`${EX}depth`)),
  });
};

const generateFixtures = () =>
  Object.freeze({
    declarations: declarationOntology(),
    depth: deepExpressionOntology(),
    list: longListOntology(),
  });

export function setupOwlToRdf({
  makeFixtures = generateFixtures,
  Translator = OwlToRdfTranslator,
} = {}) {
  const fixtures = makeFixtures();
  const translate = (ontology, observeHeap) => {
    const datasetFactory = {
      dataset() {
        const dataset = rdfDatasetFactory.dataset();
        const add = dataset.add.bind(dataset);
        let additions = 0;
        dataset.add = (quad) => {
          // A timer cannot run while this synchronous translator owns the event
          // loop. Sampling at the allocation seam measures live heap without
          // introducing cooperative yields into the production implementation.
          if (additions % HEAP_SAMPLE_INTERVAL_QUADS === 0) {
            observeHeap();
          }
          additions += 1;
          add(quad);
          return dataset;
        };
        return dataset;
      },
    };
    return new Translator({ datasetFactory }).translate(ontology).size;
  };

  return {
    sampling: "observed-heap",
    protocol: {
      fixtureGenerator: "owlapi-owl-to-rdf-benchmark-v1",
      heapSamplingIntervalQuads: HEAP_SAMPLE_INTERVAL_QUADS,
      ontologyConstructionIncluded: false,
    },
    workloads: [
      {
        id: "generated-owl-declarations-large",
        unit: "quads",
        operation: (observeHeap) =>
          translate(fixtures.declarations, observeHeap),
        shape: { axioms: 50000 },
      },
      {
        id: "generated-owl-list-long",
        unit: "quads",
        operation: (observeHeap) => translate(fixtures.list, observeHeap),
        shape: { listItems: 25000 },
      },
      {
        id: "generated-owl-expression-depth",
        unit: "quads",
        operation: (observeHeap) => translate(fixtures.depth, observeHeap),
        shape: { expressionDepth: 256 },
      },
    ],
  };
}

export { setupOwlToRdf as setupParserProgram };
