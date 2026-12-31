import process from "node:process";
import { pathToFileURL } from "node:url";

const direct =
  process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (direct) {
  const { delegateParserProgram } = await import("./performance/cli.mjs");
  await delegateParserProgram("functional");
}

const { setupParserDocuments } = direct
  ? {}
  : await import("./benchmarkParserDocuments.mjs");

export function setupFunctional(options) {
  return setupParserDocuments(({ large, depth, mismatch, load }) => {
    const main = large("functional");
    const deep = depth("functional", 512);
    const invalid = mismatch("Functional parser");
    return [load(main), load(deep), load(invalid)];
  }, options);
}

export { setupFunctional as setupParserProgram };
