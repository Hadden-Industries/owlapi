import process from "node:process";
import { pathToFileURL } from "node:url";

const direct =
  process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (direct) {
  const { delegateParserProgram } = await import("./performance/cli.mjs");
  await delegateParserProgram("nquads");
}

const { createNQuadsSyntaxAdapter } = direct
  ? {}
  : await import("../internal/parsing/rdf/n3SyntaxAdapter.js");
const { phase12Descriptors, phase13Descriptors } = direct
  ? {}
  : await import("./benchmarkParserRegistries.mjs");
const { setupRdfWorkloads } = direct
  ? {}
  : await import("./benchmarkRdfWorkloads.mjs");

export function setupNQuads(options) {
  return setupRdfWorkloads(
    {
      format: "nquads",
      label: "N-Quads",
      extension: "nq",
      path: "manager -> first conditional N3.js load -> N-Quads -> graph policy -> shared RDF-to-OWL",
      createAdapter: createNQuadsSyntaxAdapter,
      control: { phase: 12, descriptors: phase12Descriptors },
      current: { phase: 13, descriptors: phase13Descriptors },
    },
    options,
  );
}

export { setupNQuads as setupParserProgram };
