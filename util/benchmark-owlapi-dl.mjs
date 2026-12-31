import process from "node:process";
import { pathToFileURL } from "node:url";
import { setupParserDocuments } from "./benchmarkParserDocuments.mjs";
import * as registries from "./benchmarkParserRegistries.mjs";
import { printParserProgram } from "./benchmarkSampling.mjs";

export function setupDl(options) {
  return setupParserDocuments(({ large, depth, mismatch, load, controls }) => {
    const deep = depth("dl", 256);
    const main = large("dl");
    const nested = depth("functional", 512);
    const control = large("functional");
    const invalid = mismatch();
    return [
      load(main),
      load(deep),
      ...controls(registries, 9, 10, control, nested, invalid),
    ];
  }, options);
}

export { setupDl as setupParserProgram };

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  await printParserProgram(setupDl);
