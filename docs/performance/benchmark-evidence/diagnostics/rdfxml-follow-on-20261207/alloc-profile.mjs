/* eslint-disable no-console -- Diagnostic receipt kept as run: they print their measurements. */
// Sample allocations (including objects later collected) over measured loads.
// Usage: node alloc-profile.mjs <tree> <repo> <case.json> <cacheDir> <out.heapprofile> [loads]
import { Session } from "node:inspector/promises";
import { createReadStream } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { join } from "node:path";

const [tree, repo, casePath, cacheDir, outPath, loadsArg = "3"] =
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
  await manager.loadOntologyFromOntologyDocument(
    openSource({
      ...definition.input,
      path: objectPath(definition.input.sha256),
    }),
    configuration,
  );
};
for (let i = 0; i < 3; i++) await load();
const session = new Session();
session.connect();
await session.post("HeapProfiler.startSampling", {
  samplingInterval: 4096,
  includeObjectsCollectedByMajorGC: true,
  includeObjectsCollectedByMinorGC: true,
});
for (let i = 0; i < Number(loadsArg); i++) await load();
const { profile } = await session.post("HeapProfiler.stopSampling");
await writeFile(outPath, JSON.stringify(profile));
session.disconnect();
console.log("wrote", outPath);
