import process from "node:process";
import { pathToFileURL } from "node:url";

const direct =
  process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (direct) {
  const { delegateParserProgram } = await import("./performance/cli.mjs");
  await delegateParserProgram("krss1");
}

const { setupParserDocuments } = direct
  ? {}
  : await import("./benchmarkParserDocuments.mjs");
const registries = direct
  ? {}
  : await import("./benchmarkParserRegistries.mjs");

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
