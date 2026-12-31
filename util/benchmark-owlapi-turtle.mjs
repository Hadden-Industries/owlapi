import process from "node:process";
import { pathToFileURL } from "node:url";
import { createTurtleSyntaxAdapter } from "../internal/parsing/rdf/n3SyntaxAdapter.js";
import { OWLManager } from "../index.js";
import { setupRdfWorkloads } from "./benchmarkRdfWorkloads.mjs";
import { printParserProgram } from "./benchmarkSampling.mjs";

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

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  await printParserProgram(setupTurtle);
