import process from "node:process";
import { pathToFileURL } from "node:url";

const direct =
  process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (direct) {
  const { delegateParserProgram } = await import("./performance/cli.mjs");
  await delegateParserProgram("krss2");
}

const { setupParserDocuments } = direct
  ? {}
  : await import("./benchmarkParserDocuments.mjs");
const registries = direct
  ? {}
  : await import("./benchmarkParserRegistries.mjs");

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
