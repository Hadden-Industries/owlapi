import process from "node:process";
import { pathToFileURL } from "node:url";

const direct =
  process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (direct) {
  const { delegateParserProgram } = await import("./performance/cli.mjs");
  await delegateParserProgram("dl");
}

const { setupParserDocuments } = direct
  ? {}
  : await import("./benchmarkParserDocuments.mjs");
const registries = direct
  ? {}
  : await import("./benchmarkParserRegistries.mjs");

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
