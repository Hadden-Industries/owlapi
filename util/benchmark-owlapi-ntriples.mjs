import process from "node:process";
import { pathToFileURL } from "node:url";
import { createNTriplesSyntaxAdapter } from "../internal/parsing/rdf/n3SyntaxAdapter.js";
import {
  phase11Descriptors,
  phase12Descriptors,
} from "./benchmarkParserRegistries.mjs";
import { setupRdfWorkloads } from "./benchmarkRdfWorkloads.mjs";
import { printParserProgram } from "./benchmarkSampling.mjs";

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

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  await printParserProgram(setupNTriples);
