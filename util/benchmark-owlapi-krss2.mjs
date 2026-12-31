import process from "node:process";
import { pathToFileURL } from "node:url";
import { setupParserDocuments } from "./benchmarkParserDocuments.mjs";
import * as registries from "./benchmarkParserRegistries.mjs";
import { printParserProgram } from "./benchmarkSampling.mjs";

export function setupKrss2(options) {
  return setupParserDocuments(({ large, depth, mismatch, load, controls }) => {
    const nested = depth("functional", 512);
    const control = large("functional");
    const deep = depth("krss2", 256);
    const main = large("krss2");
    const invalid = mismatch();
    return [
      load(main),
      load(deep),
      ...controls(registries, 10, 11, control, nested, invalid),
    ];
  }, options);
}

export { setupKrss2 as setupParserProgram };

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  await printParserProgram(setupKrss2);
