/* eslint-disable no-console -- Diagnostic receipt kept as run: they print their measurements. */
// One cold source-through-load of a case in a fresh process; prints peak working set.
// Usage: node --expose-gc mem-worker.mjs <tree> <repo> <case.json> <cacheDir>
// process.resourceUsage().maxRSS reports the peak working set on Windows (KiB).
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { join } from "node:path";

const [tree, repo, casePath, cacheDir] = process.argv.slice(2);
const api = await import(pathToFileURL(join(tree, "index.js")).href);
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
  throw new Error("The memory probe runs offline");
};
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
const manager = api.OWLManager.createOWLOntologyManager({
  behaviorProfileId: definition.behaviorProfileId,
  iriMappers: [
    { getDocumentIRI: (iri) => api.IRI.create(ontologies.get(iri.value)) },
  ],
  documentLoader: { load: async (iri) => openSource(documents.get(iri.value)) },
});
const configuration = new api.OWLOntologyLoaderConfiguration({
  behaviorProfileId: definition.behaviorProfileId,
  parsingMode: definition.parsingMode,
  remoteImports: true,
});
globalThis.gc?.();
const before = process.resourceUsage().maxRSS;
const start = process.hrtime.bigint();
const ontology = await manager.loadOntologyFromOntologyDocument(
  openSource({
    ...definition.input,
    path: objectPath(definition.input.sha256),
  }),
  configuration,
);
const coldMs = Number(process.hrtime.bigint() - start) / 1e6;
const peakKiB = process.resourceUsage().maxRSS;
globalThis.gc?.();
const retained = process.memoryUsage();
console.log(
  JSON.stringify({
    tree: tree.split(/[\\/]/u).at(-1),
    axioms: [...manager.getImportsClosure(ontology)].reduce(
      (sum, each) => sum + each.getAxiomCount(),
      0,
    ),
    coldMs,
    peakBeforeLoadKiB: before,
    peakKiB,
    retainedHeapUsedMiB: retained.heapUsed / 2 ** 20,
    retainedRssMiB: retained.rss / 2 ** 20,
  }),
);
