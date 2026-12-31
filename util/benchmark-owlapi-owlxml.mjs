import process from "node:process";
import { pathToFileURL } from "node:url";

const direct =
  process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (direct) {
  const { delegateParserProgram } = await import("./performance/cli.mjs");
  await delegateParserProgram("owlxml");
}

const { setupParserDocuments } = direct
  ? {}
  : await import("./benchmarkParserDocuments.mjs");

export function setupOwlXml(options) {
  return setupParserDocuments(({ large, mismatch, load }) => {
    const invalid = mismatch();
    return [load(large("owlxml")), load(invalid)];
  }, options);
}

export { setupOwlXml as setupParserProgram };
