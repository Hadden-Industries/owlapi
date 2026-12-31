import process from "node:process";
import { pathToFileURL } from "node:url";
import { setupParserDocuments } from "./benchmarkParserDocuments.mjs";
import { printParserProgram } from "./benchmarkSampling.mjs";

export function setupOwlXml(options) {
  return setupParserDocuments(({ large, mismatch, load }) => {
    const invalid = mismatch();
    return [load(large("owlxml")), load(invalid)];
  }, options);
}

export { setupOwlXml as setupParserProgram };

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  await printParserProgram(setupOwlXml);
