import process from "node:process";
import { pathToFileURL } from "node:url";

const direct =
  process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (direct) {
  const { delegateParserProgram } = await import("./performance/cli.mjs");
  await delegateParserProgram("turtle");
}

const { createTurtleSyntaxAdapter } = direct
  ? {}
  : await import("../internal/parsing/rdf/n3SyntaxAdapter.js");
const { OWLManager } = direct ? {} : await import("../index.js");
const { setupRdfWorkloads } = direct
  ? {}
  : await import("./benchmarkRdfWorkloads.mjs");

export function setupTurtle(options) {
  return setupRdfWorkloads(
    {
      format: "turtle",
      label: "Turtle",
      extension: "ttl",
      path: "manager -> first conditional Turtle dependency load -> shared RDF-to-OWL",
      createAdapter: createTurtleSyntaxAdapter,
      managers: OWLManager,
    },
    options,
  );
}

export { setupTurtle as setupParserProgram };
