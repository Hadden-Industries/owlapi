/* eslint-disable no-console -- Diagnostic receipt kept as run: they print their measurements. */
// Apply tokenizer micro-changes to a copy of xmlChunkTokens.js. Usage: node make-variant.mjs <file>
import { readFileSync, writeFileSync } from "node:fs";

const [path] = process.argv.slice(2);
let text = readFileSync(path, "utf8");
const once = (from, to) => {
  const first = text.indexOf(from);
  if (first < 0 || text.indexOf(from, first + 1) >= 0)
    throw new Error(`Expected one match: ${from.slice(0, 60)}`);
  text = text.slice(0, first) + to + text.slice(first + from.length);
};
once(
  `    const match = markers.exec(text);
    if (!match) return -1;
    const marker = match[0];`,
  `    // test() avoids allocating a match array; each marker is one code unit.
    if (!markers.test(text)) return -1;
    const marker = text[markers.lastIndex - 1];`,
);
once(
  `      if (!this.#markup && text[offset] !== "<") {`,
  `      if (!this.#markup && text.charCodeAt(offset) !== 0x3c) {`,
);
once(
  `        const lexical =
          text.startsWith("<!", offset) || text.startsWith("<?", offset)
            ? delimited.find(([prefix]) => text.startsWith(prefix, offset))
            : undefined;
        const kind =
          lexical?.[2] ??
          (text.startsWith("<!DOCTYPE", offset)
            ? "doctype"
            : text.startsWith("</", offset)
              ? "close"
              : text.startsWith("<!", offset)
                ? "declaration"
                : "open");`,
  `        // The code unit after "<" selects the markup kind.
        const next = text.charCodeAt(offset + 1);
        const lexical =
          next === 0x21 || next === 0x3f
            ? delimited.find(([prefix]) => text.startsWith(prefix, offset))
            : undefined;
        const kind =
          lexical?.[2] ??
          (next === 0x2f
            ? "close"
            : next !== 0x21
              ? "open"
              : text.startsWith("<!DOCTYPE", offset)
                ? "doctype"
                : "declaration");`,
);
once(
  `          subsetDepth: 0,
          parts: undefined,`,
  `          subsetDepth: 0,
          quote: undefined,
          parts: undefined,`,
);
writeFileSync(path, text);
console.log(`variant written ${path}`);
