/* eslint-disable no-bitwise, no-console -- Diagnostic receipt kept as run: they halve integer counts for medians; they print their measurements. */
// In-process interleaved comparison of stock and patched saxes and rdfxml-streaming-parser
// over the UO RDF/XML documents. Usage:
// node tp-micro.mjs <repo> <case.json> <cacheDir> <stockRoot> <patchedRoot> <rounds>
// <stockRoot>/<patchedRoot> each hold node_modules/{rdfxml-streaming-parser,@rubensworks/saxes}.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [repo, casePath, cacheDir, stockRoot, patchedRoot, roundsArg] =
  process.argv.slice(2);
const definition = JSON.parse(readFileSync(casePath, "utf8"));
const docs = [definition.input, ...definition.imports].filter(
  (entry) => entry.syntax === "rdfxml",
);
const inputs = docs.map((entry) => ({
  iri: entry.documentIRI,
  text: readFileSync(join(cacheDir, "objects", entry.sha256), "utf8"),
}));
const { memoizedRdfXmlParser } = await import(
  pathToFileURL(join(repo, "internal/parsing/rdfxml/memoizedRdfXmlParser.js"))
    .href
);
const load = (root) => {
  const require = createRequire(
    join(root, "node_modules", "rdfxml-streaming-parser", "index.js"),
  );
  return {
    Saxes: require("@rubensworks/saxes").SaxesParser,
    Parser: memoizedRdfXmlParser(
      require("rdfxml-streaming-parser").RdfXmlParser,
    ),
    saxesPath: require.resolve("@rubensworks/saxes"),
  };
};
const arms = { stock: load(stockRoot), patched: load(patchedRoot) };
console.log(
  Object.fromEntries(Object.entries(arms).map(([k, v]) => [k, v.saxesPath])),
);

const saxesPass = ({ Saxes }) => {
  let events = 0;
  for (const { text } of inputs) {
    const parser = new Saxes({ xmlns: true, position: true });
    parser.on("opentag", () => events++);
    parser.on("closetag", () => events++);
    parser.on("text", () => events++);
    for (let i = 0; i < text.length; i += 65536)
      parser.write(text.slice(i, i + 65536));
    parser.close();
  }
  return events;
};
const parserPass = async ({ Parser }) => {
  let quads = 0;
  for (const { iri, text } of inputs) {
    const parser = new Parser({
      baseIRI: iri,
      trackPosition: true,
      strict: true,
      validateUri: true,
    });
    await new Promise((resolve, reject) => {
      parser.on("data", () => quads++);
      parser.on("error", reject);
      parser.on("end", resolve);
      for (let i = 0; i < text.length; i += 65536)
        parser.write(text.slice(i, i + 65536));
      parser.end();
    });
  }
  return quads;
};
const measure = async (label, pass) => {
  const results = { stock: [], patched: [] };
  const counts = new Set();
  for (let round = 0; round < Number(roundsArg); round++) {
    const order = round % 2 ? ["stock", "patched"] : ["patched", "stock"];
    for (const arm of order) {
      const start = process.hrtime.bigint();
      counts.add(`${arm}:${await pass(arms[arm])}`);
      results[arm].push(Number(process.hrtime.bigint() - start) / 1e6);
    }
  }
  const median = (values) =>
    [...values].sort((a, b) => a - b)[values.length >> 1];
  const ratios = results.stock.map((s, i) => results.patched[i] / s).slice(3);
  const logs = ratios.map(Math.log);
  const mean = logs.reduce((a, b) => a + b, 0) / logs.length;
  const sd = Math.sqrt(
    logs.reduce((a, b) => a + (b - mean) ** 2, 0) / (logs.length - 1),
  );
  const half = (1.96 * sd) / Math.sqrt(logs.length);
  console.log(
    `${label}: stock median ${median(results.stock).toFixed(2)} ms, patched median ${median(results.patched).toFixed(2)} ms, ` +
      `geomean ratio ${Math.exp(mean).toFixed(4)} [${Math.exp(mean - half).toFixed(4)}, ${Math.exp(mean + half).toFixed(4)}] counts ${[...counts].join(" ")}`,
  );
};
await measure("saxes only", saxesPass);
await measure("parser + saxes", parserPass);
