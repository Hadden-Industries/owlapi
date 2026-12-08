/* eslint-disable no-bitwise -- Diagnostic receipt kept as run: they halve integer counts for medians. */
// One fresh-process load worker that records wall time per load and CPU time over the timed loads.
// Usage: node ab-worker2.mjs <tree> <repo> <case.json> <cacheDir> <warmups> <repetitions> <out.json> [witness]
// Same loading path as ab-worker.mjs. CPU totals span all timed loads because Windows
// reports thread and process CPU time in scheduler ticks of about 15.6 ms.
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
  const lines = [];
  const all = [...manager.getImportsClosure(ontology)];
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
const cpuMs = (usage) => (usage.user + usage.system) / 1000;
const times = [];
let threadCpu = 0;
let processCpu = 0;
let witness;
for (let index = 0; index < warmups + repetitions; index++) {
  const manager = createManager();
  const thread0 = process.threadCpuUsage();
  const process0 = process.cpuUsage();
  const start = process.hrtime.bigint();
  const ontology = await manager.loadOntologyFromOntologyDocument(
    openSource(root),
    configuration,
  );
  const elapsed = Number(process.hrtime.bigint() - start) / 1e6;
  if (index >= warmups) {
    times.push(elapsed);
    threadCpu += cpuMs(process.threadCpuUsage(thread0));
    processCpu += cpuMs(process.cpuUsage(process0));
  }
  if (witnessFlag && index === warmups + repetitions - 1)
    witness = digestModel(manager, ontology);
}
const sorted = [...times].sort((a, b) => a - b);
const median =
  sorted.length % 2
    ? sorted[sorted.length >> 1]
    : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
const wallTotal = times.reduce((a, b) => a + b, 0);
await writeFile(
  outPath,
  JSON.stringify({
    tree,
    times,
    median,
    meanWallMs: wallTotal / repetitions,
    meanThreadCpuMs: threadCpu / repetitions,
    meanProcessCpuMs: processCpu / repetitions,
    witness,
    networkRequests,
  }),
);
