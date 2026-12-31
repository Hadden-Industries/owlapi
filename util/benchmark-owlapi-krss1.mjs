import process from "node:process";
import { pathToFileURL } from "node:url";
import { setupParserDocuments } from "./benchmarkParserDocuments.mjs";
import * as registries from "./benchmarkParserRegistries.mjs";
import { printParserProgram } from "./benchmarkSampling.mjs";

export function setupKrss1(options) {
  return setupParserDocuments(({ large, depth, mismatch, load, controls }) => {
    const control = large("functional");
    const deep = depth("krss1", 256, "benchmark.krss");
    const main = large("krss1", "benchmark.krss");
    // Preserve the historical parse wrapper inside the refusal boundary.
    const invalid = mismatch("parser registry", { viaParse: true });
    return [
      load(main),
      load(deep),
      ...controls(registries, 16, 17, control, invalid),
    ];
  }, options);
}

export { setupKrss1 as setupParserProgram };

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  await printParserProgram(setupKrss1);
