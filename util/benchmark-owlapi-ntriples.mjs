import process from "node:process";
import { pathToFileURL } from "node:url";

const direct =
  process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (direct) {
  const { delegateParserProgram } = await import("./performance/cli.mjs");
  await delegateParserProgram("ntriples");
}

const { createNTriplesSyntaxAdapter } = direct
  ? {}
  : await import("../internal/parsing/rdf/n3SyntaxAdapter.js");
const { phase11Descriptors, phase12Descriptors } = direct
  ? {}
  : await import("./benchmarkParserRegistries.mjs");
const { setupRdfWorkloads } = direct
  ? {}
  : await import("./benchmarkRdfWorkloads.mjs");

export function setupNTriples(options) {
  return setupRdfWorkloads(
    {
      format: "ntriples",
      label: "N-Triples",
      extension: "nt",
      path: "manager -> first conditional N3.js load -> N-Triples -> shared RDF-to-OWL",
      createAdapter: createNTriplesSyntaxAdapter,
      control: { phase: 11, descriptors: phase11Descriptors },
      current: { phase: 12, descriptors: phase12Descriptors },
    },
    options,
  );
}

export { setupNTriples as setupParserProgram };
