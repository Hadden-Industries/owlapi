/* eslint-disable no-console -- Diagnostic receipt kept as run: they print their measurements. */
// Count the RDF/XML provider's IRI work during one load of a case.
// Usage: node count-iri-work.mjs <tree> <repo> <case.json> <cacheDir>
// Wraps the CommonJS exports that rdfxml-streaming-parser calls at run time.
import { createRequire } from "node:module";
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { join } from "node:path";

const [tree, repo, casePath, cacheDir] = process.argv.slice(2);
const parserRequire = createRequire(
  join(repo, "node_modules/rdfxml-streaming-parser/lib/RdfXmlParser.js"),
);
// The package entry points re-export through getters that read these modules.
const resolver = parserRequire("relative-to-absolute-iri/lib/Resolve.js");
const validator = parserRequire("validate-iri/lib/Validate.js");
const counts = { resolve: 0, validateIri: 0, namedNode: 0 };
const resolve = resolver.resolve;
resolver.resolve = (...args) => (counts.resolve++, resolve(...args));
const validateIri = validator.validateIri;
validator.validateIri = (...args) => (
  counts.validateIri++,
  validateIri(...args)
);

const api = await import(pathToFileURL(join(tree, "index.js")).href);
const { rdfDataFactory } = await import(
  pathToFileURL(join(tree, "internal/rdfjs/environment.js")).href
);
const namedNode = rdfDataFactory.namedNode.bind(rdfDataFactory);
rdfDataFactory.namedNode = (...args) => (
  counts.namedNode++,
  namedNode(...args)
);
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
const ontology = await manager.loadOntologyFromOntologyDocument(
  openSource({
    ...definition.input,
    path: objectPath(definition.input.sha256),
  }),
  configuration,
);
console.log(
  JSON.stringify({
    tree: tree.split(/[\\/]/).slice(-1)[0],
    rootAxioms: ontology.getAxiomCount(),
    ...counts,
  }),
);
