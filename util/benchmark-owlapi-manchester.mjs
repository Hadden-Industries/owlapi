import process from "node:process";
import { pathToFileURL } from "node:url";

const direct =
  process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (direct) {
  const { delegateParserProgram } = await import("./performance/cli.mjs");
  await delegateParserProgram("manchester");
}

const { setupParserDocuments } = direct
  ? {}
  : await import("./benchmarkParserDocuments.mjs");

export function setupManchester(options) {
  return setupParserDocuments(({ large, mismatch, load }) => {
    return [load(large("manchester")), load(mismatch())];
  }, options);
}

export { setupManchester as setupParserProgram };
