import process from "node:process";
import { pathToFileURL } from "node:url";
import { createNQuadsSyntaxAdapter } from "../internal/parsing/rdf/n3SyntaxAdapter.js";
import {
  phase12Descriptors,
  phase13Descriptors,
} from "./benchmarkParserRegistries.mjs";
import { setupRdfWorkloads } from "./benchmarkRdfWorkloads.mjs";
import { printParserProgram } from "./benchmarkSampling.mjs";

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

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  await printParserProgram(setupNQuads);
