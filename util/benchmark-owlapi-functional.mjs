import process from "node:process";
import { pathToFileURL } from "node:url";
import { setupParserDocuments } from "./benchmarkParserDocuments.mjs";
import { printParserProgram } from "./benchmarkSampling.mjs";

export function setupFunctional(options) {
  return setupParserDocuments(({ large, depth, mismatch, load }) => {
    const main = large("functional");
    const deep = depth("functional", 512);
    const invalid = mismatch("Functional parser");
    return [load(main), load(deep), load(invalid)];
  }, options);
}

export { setupFunctional as setupParserProgram };

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  await printParserProgram(setupFunctional);
