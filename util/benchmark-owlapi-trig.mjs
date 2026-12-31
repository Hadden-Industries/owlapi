import process from "node:process";
import { pathToFileURL } from "node:url";

const direct =
  process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (direct) {
  const { delegateParserProgram } = await import("./performance/cli.mjs");
  await delegateParserProgram("trig");
}

const { createTriGSyntaxAdapter } = direct
  ? {}
  : await import("../internal/parsing/rdf/n3SyntaxAdapter.js");
const { phase13Descriptors, phase14Descriptors } = direct
  ? {}
  : await import("./benchmarkParserRegistries.mjs");
const { setupRdfWorkloads } = direct
  ? {}
  : await import("./benchmarkRdfWorkloads.mjs");

export function setupTriG(options) {
  return setupRdfWorkloads(
    {
      format: "trig",
      label: "TriG",
      extension: "trig",
      path: "manager -> first conditional N3.js load -> TriG -> graph policy -> shared RDF-to-OWL",
      createAdapter: createTriGSyntaxAdapter,
      control: { phase: 13, descriptors: phase13Descriptors },
      current: { phase: 14, descriptors: phase14Descriptors },
    },
    options,
  );
}

export { setupTriG as setupParserProgram };
