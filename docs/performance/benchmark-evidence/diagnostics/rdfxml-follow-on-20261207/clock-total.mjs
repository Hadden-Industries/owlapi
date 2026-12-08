/* eslint-disable no-console -- Diagnostic receipt kept as run: they print their measurements. */
// Total performance.now() reads during a 2,000-row translation with a finite timeout.
// Usage: node clock-total.mjs <repo>
import { pathToFileURL } from "node:url";
import { join } from "node:path";

const repo = process.argv[2];
const load = (path) => import(pathToFileURL(join(repo, path)).href);
const { OWLOntologyLoaderConfiguration } = await load("index.js");
const { rdfDataFactory, rdfDatasetFactory } = await load(
  "internal/rdfjs/environment.js",
);
const { RdfToOwlTranslator } = await load(
  "internal/mapping/rdfToOwlTranslator.js",
);

const nn = (value) => rdfDataFactory.namedNode(value);
const rows = Array.from({ length: 2000 }, (_, index) =>
  rdfDataFactory.quad(
    nn(`https://example.com/Class${index}`),
    nn("http://www.w3.org/1999/02/22-rdf-syntax-ns#type"),
    nn("http://www.w3.org/2002/07/owl#Class"),
  ),
);
let reads = 0;
const original = globalThis.performance.now.bind(globalThis.performance);
globalThis.performance.now = () => {
  reads++;
  return original();
};
const { ontology } = await new RdfToOwlTranslator().translate(
  rdfDatasetFactory.dataset(rows),
  {
    configuration: new OWLOntologyLoaderConfiguration({ timeoutMs: 60000 }),
  },
);
globalThis.performance.now = original;
console.log(
  JSON.stringify({
    tree: repo.split(/[\\/]/u).at(-1),
    axioms: ontology.getAxiomCount(),
    clockReads: reads,
  }),
);
