/* eslint-disable no-console -- Diagnostic receipt kept as run: they print their measurements. */
// Load the case once (after one warm-up) from one tree and print globalThis.__hashStats
// (or any other global counters) collected during the measured load.
// Usage: node count-load.mjs <tree> <repo> <case.json> <cacheDir> [globalName]
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { join } from "node:path";

const [tree, repo, casePath, cacheDir, globalName = "__hashStats"] =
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
const load = async () => {
  const manager = api.OWLManager.createOWLOntologyManager({
    behaviorProfileId: definition.behaviorProfileId,
    iriMappers: [
      { getDocumentIRI: (iri) => api.IRI.create(ontologies.get(iri.value)) },
    ],
    documentLoader: {
      load: async (iri) => openSource(documents.get(iri.value)),
    },
  });
  const ontology = await manager.loadOntologyFromOntologyDocument(
    openSource({
      ...definition.input,
      path: objectPath(definition.input.sha256),
    }),
    configuration,
  );
  let axioms = 0;
  for (const each of manager.getImportsClosure(ontology))
    axioms += each.getAxiomCount();
  return axioms;
};
await load();
globalThis.__iriSet = new Set();
const before = structuredClone(globalThis[globalName] ?? {});
const axioms = await load();
const after = globalThis[globalName] ?? {};
const delta = Object.fromEntries(
  Object.entries(after).map(([k, v]) => [
    k,
    typeof v === "number" ? v - (before[k] ?? 0) : v,
  ]),
);
const set = globalThis.__iriSet;
let units = 0;
if (set) {
  for (const s of set) units += s.length;
}
console.log(
  JSON.stringify({
    axioms,
    ...delta,
    distinctIris: set?.size,
    distinctIriUnits: units,
  }),
);
