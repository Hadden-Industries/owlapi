/* eslint-disable no-bitwise, no-console -- Diagnostic receipt kept as run: they halve integer counts for medians; they print their measurements. */
// Compare two tokenizer copies over the UO RDF/XML documents in 64 KiB chunks.
// Usage: node bench.mjs <case.json> <cacheDir> <base.js> <variant.js>
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [casePath, cacheDir, basePath, variantPath] = process.argv.slice(2);
const definition = JSON.parse(readFileSync(casePath, "utf8"));
const docs = [definition.input, ...definition.imports].filter(
  (entry) => entry.syntax === "rdfxml",
);
const texts = docs.map((entry) =>
  readFileSync(join(cacheDir, "objects", entry.sha256), "utf8"),
);
const Base = (await import(pathToFileURL(basePath).href)).XmlChunkTokens;
const Variant = (await import(pathToFileURL(variantPath).href)).XmlChunkTokens;
const run = (Tokens) => {
  const kinds = [];
  let chars = 0;
  for (const text of texts) {
    const tokens = new Tokens();
    for (let i = 0; i < text.length; i += 65536)
      for (const token of tokens.read(text.slice(i, i + 65536), false)) {
        kinds.push(token.kind);
        chars += token.text.length;
      }
    for (const token of tokens.read("", true)) {
      kinds.push(token.kind);
      chars += token.text.length;
    }
  }
  return `${kinds.length}/${chars}/${kinds.join("").length}`;
};
const a = run(Base);
const b = run(Variant);
if (a !== b) throw new Error(`token mismatch ${a} vs ${b}`);
const ms = { base: [], variant: [] };
for (let round = 0; round < 40; round++) {
  const order =
    round % 2
      ? [
          ["base", Base],
          ["variant", Variant],
        ]
      : [
          ["variant", Variant],
          ["base", Base],
        ];
  for (const [name, Tokens] of order) {
    const start = process.hrtime.bigint();
    run(Tokens);
    ms[name].push(Number(process.hrtime.bigint() - start) / 1e6);
  }
}
const median = (values) =>
  values.sort((x, y) => x - y)[values.length >> 1].toFixed(3);
console.log(
  `tokens ${a}; base median ${median(ms.base)} ms; variant median ${median(ms.variant)} ms`,
);
