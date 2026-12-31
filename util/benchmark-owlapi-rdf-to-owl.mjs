import process from "node:process";
import { pathToFileURL } from "node:url";

const direct =
  process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (direct) {
  const { delegateParserProgram } = await import("./performance/cli.mjs");
  await delegateParserProgram("rdf-to-owl");
}

const { RdfToOwlTranslator } = direct
  ? {}
  : await import("../internal/mapping/rdfToOwlTranslator.js");
const { rdfDataFactory, rdfDatasetFactory } = direct
  ? {}
  : await import("../internal/rdfjs/environment.js");

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const RDFS = "http://www.w3.org/2000/01/rdf-schema#";
const OWL = "http://www.w3.org/2002/07/owl#";
const EX = "urn:owlapi-js:benchmark:rdf:";

const nn = (value) => rdfDataFactory.namedNode(value);
const bn = (value) => rdfDataFactory.blankNode(value);
const q = (...values) => rdfDataFactory.quad(...values);

const largeDeclarationDataset = () => {
  const type = nn(`${RDF}type`);
  const owlClass = nn(`${OWL}Class`);
  return rdfDatasetFactory.dataset(
    Array.from({ length: 50000 }, (_, index) =>
      q(nn(`${EX}class-${index}`), type, owlClass),
    ),
  );
};

const longListDataset = () => {
  const quads = [];
  const owner = bn("all-different");
  const itemCount = 25000;
  quads.push(q(owner, nn(`${RDF}type`), nn(`${OWL}AllDifferent`)));
  quads.push(q(owner, nn(`${OWL}members`), bn("list-0")));
  for (let index = 0; index < itemCount; index += 1) {
    const node = bn(`list-${index}`);
    const rest =
      index + 1 === itemCount ? nn(`${RDF}nil`) : bn(`list-${index + 1}`);
    quads.push(q(node, nn(`${RDF}first`), nn(`${EX}individual-${index}`)));
    quads.push(q(node, nn(`${RDF}rest`), rest));
  }
  return rdfDatasetFactory.dataset(quads);
};

const deepExpressionDataset = () => {
  const quads = [];
  const subject = nn(`${EX}DeepSubject`);
  const depth = 256;
  for (let index = 0; index < depth; index += 1) {
    const expression = bn(`expression-${index}`);
    const operand =
      index + 1 === depth ? nn(`${EX}Leaf`) : bn(`expression-${index + 1}`);
    quads.push(q(expression, nn(`${OWL}complementOf`), operand));
  }
  quads.push(q(subject, nn(`${RDFS}subClassOf`), bn("expression-0")));
  return rdfDatasetFactory.dataset(quads);
};

const generateFixtures = () =>
  Object.freeze({
    declarations: largeDeclarationDataset(),
    depth: deepExpressionDataset(),
    list: longListDataset(),
  });

export function setupRdfToOwl({
  makeFixtures = generateFixtures,
  Translator = RdfToOwlTranslator,
} = {}) {
  const fixtures = makeFixtures();
  const translate = async (dataset) => {
    await new Translator().translate(dataset);
  };

  return {
    sampling: "heap",
    protocol: {
      fixtureGenerator: "owlapi-rdf-to-owl-benchmark-v1",
      datasetConstructionIncluded: false,
    },
    workloads: [
      {
        id: "generated-rdf-declarations-large",
        unit: "input-quads",
        operation: () => translate(fixtures.declarations),
        shape: { axioms: 50000, quads: fixtures.declarations.size },
      },
      {
        id: "generated-rdf-list-long",
        unit: "input-quads",
        operation: () => translate(fixtures.list),
        shape: { listItems: 25000, quads: fixtures.list.size },
      },
      {
        id: "generated-rdf-expression-depth",
        unit: "input-quads",
        operation: () => translate(fixtures.depth),
        shape: { expressionDepth: 256, quads: fixtures.depth.size },
      },
    ],
  };
}

export { setupRdfToOwl as setupParserProgram };
