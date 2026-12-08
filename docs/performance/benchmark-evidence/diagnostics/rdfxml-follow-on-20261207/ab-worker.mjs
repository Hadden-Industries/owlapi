/* eslint-disable no-bitwise -- Diagnostic receipt kept as run: they halve integer counts for medians. */
// One fresh-process load worker for the A/B replay.
// Usage: node ab-worker.mjs <tree> <repo> <case.json> <cacheDir> <warmups> <repetitions> <out.json> [witness]
// Loads the case root with its mapped imports through the tree's public API and
// records source-through-load times (root source opened inside the timed span).
import { createReadStream } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { join } from "node:path";

const [
  tree,
  repo,
  casePath,
  cacheDir,
  warmupsArg,
  repsArg,
  outPath,
  witnessFlag,
] = process.argv.slice(2);
const warmups = Number(warmupsArg);
const repetitions = Number(repsArg);
const api = await import(pathToFileURL(join(tree, "index.js")).href);
const { comparisonSyntaxes } = await import(
  pathToFileURL(join(repo, "util/owlapi-reference/comparison-fixtures.mjs"))
    .href
);

const definition = JSON.parse(await readFile(casePath, "utf8"));
const objectPath = (sha256) => join(cacheDir, "objects", sha256);
const documents = new Map();
const ontologies = new Map();
for (const entry of definition.imports) {
  ontologies.set(entry.ontologyIRI, entry.documentIRI);
  documents.set(entry.documentIRI, {
    ...entry,
    path: objectPath(entry.sha256),
  });
}
const root = { ...definition.input, path: objectPath(definition.input.sha256) };
let networkRequests = 0;
globalThis.fetch = async () => {
  networkRequests++;
  throw new Error("The A/B replay runs offline");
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
// Imports are mapped to pinned local files and served by the document loader
// below; remote retrieval itself stays impossible (fetch throws).
const configuration = new api.OWLOntologyLoaderConfiguration({
  behaviorProfileId: definition.behaviorProfileId,
  parsingMode: definition.parsingMode,
  remoteImports: true,
});
const createManager = () =>
  api.OWLManager.createOWLOntologyManager({
    behaviorProfileId: definition.behaviorProfileId,
    iriMappers: [
      {
        getDocumentIRI(iri) {
          const documentIRI = ontologies.get(iri.value);
          if (!documentIRI) throw new Error(`Unmapped import ${iri.value}`);
          return api.IRI.create(documentIRI);
        },
      },
    ],
    documentLoader: {
      async load(iri) {
        const document = documents.get(iri.value);
        if (!document) throw new Error(`Unmapped document ${iri.value}`);
        return openSource(document);
      },
    },
  });

const digestModel = (manager, ontology) => {
  const hash = createHash("sha256");
  const all = [...(manager.getImportsClosure?.(ontology) ?? [ontology])];
  const lines = [];
  for (const each of all) {
    const id = String(
      each.getOntologyID?.().getOntologyIRI?.()?.value ??
        each.getOntologyID?.() ??
        "",
    );
    for (const axiom of each.getAxioms()) lines.push(`${id}\t${String(axiom)}`);
  }
  lines.sort();
  for (const line of lines) hash.update(line).update("\n");
  return {
    ontologies: all.length,
    axioms: lines.length,
    rootAxioms: ontology.getAxiomCount(),
    sha256: hash.digest("hex"),
  };
};

const times = [];
let witness;
for (let index = 0; index < warmups + repetitions; index++) {
  const manager = createManager();
  const start = process.hrtime.bigint();
  const ontology = await manager.loadOntologyFromOntologyDocument(
    openSource(root),
    configuration,
  );
  const elapsed = Number(process.hrtime.bigint() - start) / 1e6;
  if (index >= warmups) times.push(elapsed);
  if (witnessFlag && index === warmups + repetitions - 1)
    witness = digestModel(manager, ontology);
}
const sorted = [...times].sort((a, b) => a - b);
const median =
  sorted.length % 2
    ? sorted[sorted.length >> 1]
    : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
await writeFile(
  outPath,
  JSON.stringify({
    tree,
    times,
    median,
    witness,
    networkRequests,
    heapLimitMiB: Math.round(
      (await import("node:v8")).getHeapStatistics().heap_size_limit / 2 ** 20,
    ),
  }),
);
