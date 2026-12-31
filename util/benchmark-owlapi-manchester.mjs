import process from "node:process";
import { pathToFileURL } from "node:url";
import { setupParserDocuments } from "./benchmarkParserDocuments.mjs";
import { printParserProgram } from "./benchmarkSampling.mjs";

export function setupManchester(options) {
  return setupParserDocuments(({ large, mismatch, load }) => {
    return [load(large("manchester")), load(mismatch())];
  }, options);
}

export { setupManchester as setupParserProgram };

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  await printParserProgram(setupManchester);
