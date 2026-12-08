/* eslint-disable no-console -- Diagnostic receipt kept as run: they print their measurements. */
// Measure zero-delay timer yields during warm loads: count per load and wall delay each.
// Usage: node yield-delays.mjs <tree> <repo> <case.json> <cacheDir> <loads>
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { join } from "node:path";

const [tree, repo, casePath, cacheDir, loadsArg] = process.argv.slice(2);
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
  throw new Error("offline");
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
const configuration = new api.OWLOntologyLoaderConfiguration({
  behaviorProfileId: definition.behaviorProfileId,
  parsingMode: definition.parsingMode,
  remoteImports: true,
});
let delays = [];
const sites = new Set();
const nativeSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (callback, ms, ...rest) => {
  if (ms === 0 || ms === undefined) {
    const scheduled = performance.now();
    const site = new Error().stack
      .split("\n")[2]
      ?.trim()
      .replace(/\(.*[\\/]/u, "(");
    return nativeSetTimeout(() => {
      delays.push(performance.now() - scheduled);
      sites.add(site);
      callback(...rest);
    }, ms);
  }
  return nativeSetTimeout(callback, ms, ...rest);
};
const summary = [];
for (let index = 0; index < Number(loadsArg); index++) {
  delays = [];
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
  await manager.loadOntologyFromOntologyDocument(
    openSource({
      ...definition.input,
      path: objectPath(definition.input.sha256),
    }),
    configuration,
  );
  const wall = performance.now() - start;
  summary.push({
    wall: +wall.toFixed(1),
    yields: delays.length,
    waited: +delays.reduce((a, b) => a + b, 0).toFixed(2),
    each: delays.map((d) => +d.toFixed(2)),
  });
}
for (const row of summary) console.log(JSON.stringify(row));
console.log("sites", [...sites]);
