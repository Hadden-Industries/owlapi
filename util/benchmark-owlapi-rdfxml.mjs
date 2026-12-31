import { Buffer } from "node:buffer";
import { createRequire } from "node:module";
import process from "node:process";
import { pathToFileURL } from "node:url";

const direct =
  process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (direct) {
  const { delegateParserProgram } = await import("./performance/cli.mjs");
  await delegateParserProgram("rdfxml");
}

const { StringDocumentSource } = direct ? {} : await import("../io/index.js");
const { OWLManager } = direct ? {} : await import("../index.js");
const { RdfXmlSyntaxAdapter } = direct
  ? {}
  : await import("../internal/parsing/rdfxml/rdfXmlSyntaxAdapter.js");
const { sha256 } = direct
  ? {}
  : await import("./owlapi-reference/comparison-evidence.mjs");
const { loadPreparedDocument } = direct
  ? {}
  : await import("./owlapi-reference/comparison-load.mjs");

const require = createRequire(import.meta.url);

// Checkout-only syntax adapter. Generate and prepare both sources after
// quiescence, but construct a fresh adapter or manager inside each sample.
export function setupRdfXml({
  fixtures = require("./generate-owlapi-benchmark-fixtures.cjs"),
  Source = StringDocumentSource,
  Adapter = RdfXmlSyntaxAdapter,
  managers = OWLManager,
} = {}) {
  const count = 50_000;
  const firstUseText = fixtures.generateBenchmarkFixture("rdfxml", {
    count: 100,
  });
  const largeText = fixtures.generateBenchmarkFixture("rdfxml", { count });
  const firstUseSource = new Source(firstUseText, {
    documentIRI: "urn:owlapi-js:benchmark:rdfxml:first-use",
    fileName: "first-use.rdf",
  });
  const largeSource = new Source(largeText, {
    documentIRI: "urn:owlapi-js:benchmark:rdfxml:large",
    fileName: "generated-rdfxml-large.rdf",
  });

  const syntaxOnly = {
    id: "generated-rdfxml-large.syntax-to-rdf",
    unit: "quads",
    async operation() {
      const dataset = await new Adapter().parse(largeSource);
      const size = dataset.size;
      if (!Number.isSafeInteger(size) || size <= 0)
        throw new Error("The RDF/XML syntax benchmark produced no quads");
      return size;
    },
  };
  const endToEnd = (id, source) => ({
    id,
    unit: "axioms",
    async operation() {
      const ontology = await loadPreparedDocument(
        managers.createOWLOntologyManager(),
        source,
      );
      const size = ontology.getAxioms().size;
      if (!Number.isSafeInteger(size) || size <= 0)
        throw new Error("The RDF/XML end-to-end benchmark produced no axioms");
      return size;
    },
  });
  return {
    sampling: "heap-wall-last",
    inputSha256: {
      firstUse: sha256(firstUseText),
      fixture: sha256(largeText),
    },
    fixture: {
      bytes: Buffer.byteLength(largeText),
      count,
      generator: fixtures.GENERATOR_VERSION,
      id: "generated-rdfxml-large",
    },
    firstUse: {
      ...endToEnd("generated-rdfxml-first-use", firstUseSource),
      inputBytes: Buffer.byteLength(firstUseText),
      path: "manager -> first conditional RDF/XML dependency load -> shared RDF-to-OWL",
    },
    workloads: [
      syntaxOnly,
      endToEnd("generated-rdfxml-large.end-to-end", largeSource),
    ],
  };
}

export { setupRdfXml as setupParserProgram };
