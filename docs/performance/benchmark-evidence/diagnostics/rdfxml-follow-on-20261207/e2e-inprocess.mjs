/* eslint-disable no-bitwise, no-console -- Diagnostic receipt kept as run: they halve integer counts for medians or hash as the measured code does; they print their measurements. */
// Interleave full source-through-load runs of two trees in one process, alternating A/B order per
// round, so both arms share machine state within milliseconds. Robust to background load.
// Usage: node e2e-inprocess.mjs <treeA> <treeB> <repo> <case.json> <cacheDir> <warmups> <rounds>
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { join } from "node:path";

const [treeA, treeB, repo, casePath, cacheDir, warmupsArg, roundsArg] =
  process.argv.slice(2);
const { comparisonSyntaxes } = await import(
  pathToFileURL(join(repo, "util/owlapi-reference/comparison-fixtures.mjs"))
    .href
);
const definition = JSON.parse(await readFile(casePath, "utf8"));
const objectPath = (sha256) => join(cacheDir, "objects", sha256);
const documents = new Map(
  definition.imports.map((entry) => [
    entry.documentIRI,
    { ...entry, path: objectPath(entry.sha256) },
  ]),
);
const ontologies = new Map(
  definition.imports.map((entry) => [entry.ontologyIRI, entry.documentIRI]),
);
globalThis.fetch = async () => {
  throw new Error("offline");
};
const arm = async (tree) => {
  const api = await import(pathToFileURL(join(tree, "index.js")).href);
  const openSource = (document) => {
    const { format, mime } = comparisonSyntaxes[document.syntax];
    return new api.StreamDocumentSource(
      async function* (signal) {
        for await (const bytes of createReadStream(document.path, { signal }))
          yield bytes;
      },
      {
        documentIRI: api.IRI.create(document.documentIRI),
        contentType: mime,
        format: api.OWLDocumentFormats[format],
      },
    );
  };
  const configuration = new api.OWLOntologyLoaderConfiguration({
    behaviorProfileId: definition.behaviorProfileId,
    parsingMode: definition.parsingMode,
    remoteImports: true,
  });
  return async () => {
    const manager = api.OWLManager.createOWLOntologyManager({
      behaviorProfileId: definition.behaviorProfileId,
      iriMappers: [
        { getDocumentIRI: (iri) => api.IRI.create(ontologies.get(iri.value)) },
      ],
      documentLoader: {
        load: async (iri) => openSource(documents.get(iri.value)),
      },
    });
    const start = performance.now();
    const ontology = await manager.loadOntologyFromOntologyDocument(
      openSource({
        ...definition.input,
        path: objectPath(definition.input.sha256),
      }),
      configuration,
    );
    const elapsed = performance.now() - start;
    let axioms = 0;
    for (const each of manager.getImportsClosure(ontology))
      axioms += each.getAxiomCount();
    return { elapsed, axioms };
  };
};
const runs = { A: await arm(treeA), B: await arm(treeB) };
for (let i = 0; i < Number(warmupsArg); i++)
  for (const key of ["A", "B"]) await runs[key]();
const ratios = [];
const times = { A: [], B: [] };
const axioms = new Set();
for (let round = 0; round < Number(roundsArg); round++) {
  const order = round % 2 ? ["A", "B"] : ["B", "A"];
  const result = {};
  for (const key of order) {
    const { elapsed, axioms: count } = await runs[key]();
    result[key] = elapsed;
    times[key].push(elapsed);
    axioms.add(`${key}:${count}`);
  }
  ratios.push(result.B / result.A);
}
const logs = ratios.map(Math.log);
const mean = logs.reduce((a, b) => a + b, 0) / logs.length;
const sd = Math.sqrt(
  logs.reduce((a, b) => a + (b - mean) ** 2, 0) / (logs.length - 1),
);
const half = (1.96 * sd) / Math.sqrt(logs.length);
const median = (values) =>
  [...values].sort((a, b) => a - b)[values.length >> 1];
console.log(
  JSON.stringify({
    rounds: ratios.length,
    medianA: +median(times.A).toFixed(1),
    medianB: +median(times.B).toFixed(1),
    geometricMean: +Math.exp(mean).toFixed(4),
    interval95: [
      +Math.exp(mean - half).toFixed(4),
      +Math.exp(mean + half).toFixed(4),
    ],
    axioms: [...axioms],
  }),
);
