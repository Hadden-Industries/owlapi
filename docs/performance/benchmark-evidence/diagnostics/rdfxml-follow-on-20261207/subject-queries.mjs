/* eslint-disable no-console -- Diagnostic receipt kept as run: they print their measurements. */
// Count compact-graph row queries per load: subject-only queries, distinct subjects and rows visited.
// Usage: node subject-queries.mjs <tree> <repo> <case.json> <cacheDir>
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { join } from "node:path";

const [tree, repo, casePath, cacheDir] = process.argv.slice(2);
const { CompactRdfGraph } = await import(
  pathToFileURL(join(tree, "internal/rdfjs/compactRdfGraph.js")).href
);
const counts = {
  forEachMatchingRow: 0,
  subjectOnly: 0,
  otherShapes: 0,
  firstObjectId: 0,
  rowsVisited: 0,
};
const perGraphSubjects = new Map();
const original = CompactRdfGraph.prototype.forEachMatchingRow;
CompactRdfGraph.prototype.forEachMatchingRow = function (
  subject,
  predicate,
  object,
  graph,
  visit,
) {
  counts.forEachMatchingRow++;
  if (
    subject !== undefined &&
    predicate === undefined &&
    object === undefined &&
    graph === undefined
  ) {
    counts.subjectOnly++;
    let subjects = perGraphSubjects.get(this);
    if (!subjects) perGraphSubjects.set(this, (subjects = new Set()));
    subjects.add(subject);
  } else counts.otherShapes++;
  return original.call(this, subject, predicate, object, graph, (...args) => {
    counts.rowsVisited++;
    return visit(...args);
  });
};
const firstObject = CompactRdfGraph.prototype.firstObjectId;
CompactRdfGraph.prototype.firstObjectId = function (...args) {
  counts.firstObjectId++;
  return firstObject.apply(this, args);
};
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
const manager = api.OWLManager.createOWLOntologyManager({
  behaviorProfileId: definition.behaviorProfileId,
  iriMappers: [
    { getDocumentIRI: (iri) => api.IRI.create(ontologies.get(iri.value)) },
  ],
  documentLoader: { load: async (iri) => openSource(documents.get(iri.value)) },
});
await manager.loadOntologyFromOntologyDocument(
  openSource({
    ...definition.input,
    path: objectPath(definition.input.sha256),
  }),
  new api.OWLOntologyLoaderConfiguration({
    behaviorProfileId: definition.behaviorProfileId,
    parsingMode: definition.parsingMode,
    remoteImports: true,
  }),
);
const distinct = [...perGraphSubjects.values()].reduce(
  (sum, set) => sum + set.size,
  0,
);
console.log(
  JSON.stringify({
    ...counts,
    graphs: perGraphSubjects.size,
    distinctSubjects: distinct,
    queriesPerSubject: +(counts.subjectOnly / distinct).toFixed(2),
  }),
);
