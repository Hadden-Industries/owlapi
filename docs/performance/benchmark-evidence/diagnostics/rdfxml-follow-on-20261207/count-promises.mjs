/* eslint-disable no-console -- Diagnostic receipt kept as run: they print their measurements. */
// Count promises created during one measured load and attribute a sample of them
// to their creating first-party frames.
// Usage: node count-promises.mjs <tree> <repo> <case.json> <cacheDir> [sampleEvery]
import { createHook } from "node:async_hooks";
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { join } from "node:path";

const [tree, repo, casePath, cacheDir, sampleArg = "97"] =
  process.argv.slice(2);
const sampleEvery = Number(sampleArg);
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
let promises = 0;
const sites = new Map();
const treeMarker = tree.replaceAll("\\", "/");
const hook = createHook({
  init(_id, type) {
    if (type !== "PROMISE") return;
    promises++;
    if (promises % sampleEvery) return;
    const saved = Error.stackTraceLimit;
    Error.stackTraceLimit = 6;
    const stack = new Error().stack.split("\n").slice(2);
    Error.stackTraceLimit = saved;
    const frame =
      stack.find(
        (line) =>
          line.replaceAll("\\", "/").includes(treeMarker) ||
          line.includes("node_modules"),
      ) ??
      stack[0] ??
      "?";
    const site = frame
      .trim()
      .replace(/^at /, "")
      .replace(/\(.*[\\/](internal|model|io|node_modules)[\\/]/, "($1/");
    sites.set(site, (sites.get(site) ?? 0) + 1);
  },
});
hook.enable();
const axioms = await load();
hook.disable();
console.log(JSON.stringify({ axioms, promises }));
for (const [site, count] of [...sites].sort((a, b) => b[1] - a[1]).slice(0, 30))
  console.log(String(count * sampleEvery).padStart(8), site);
