import process from "node:process";
import { pathToFileURL } from "node:url";
import { createTriGSyntaxAdapter } from "../internal/parsing/rdf/n3SyntaxAdapter.js";
import {
  phase13Descriptors,
  phase14Descriptors,
} from "./benchmarkParserRegistries.mjs";
import { setupRdfWorkloads } from "./benchmarkRdfWorkloads.mjs";
import { printParserProgram } from "./benchmarkSampling.mjs";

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

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  await printParserProgram(setupTriG);
