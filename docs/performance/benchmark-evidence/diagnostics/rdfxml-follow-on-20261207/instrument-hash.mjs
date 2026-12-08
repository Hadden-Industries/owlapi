/* eslint-disable no-console -- Diagnostic receipt kept as run: they print their measurements. */
// Instrument a snapshot tree's structural hashing to count work per load.
// Usage: node instrument-hash.mjs <tree>
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [tree] = process.argv.slice(2);
const edit = (relative, pairs) => {
  const path = join(tree, relative);
  let text = readFileSync(path, "utf8");
  for (const [from, to] of pairs) {
    if (!text.includes(from)) throw new Error(`${relative}: missing ${from}`);
    text = text.replace(from, to);
  }
  writeFileSync(path, text);
};
const stats =
  "(globalThis.__hashStats ??= { calls: 0, native: 0, text: 0, protocol: 0, mix: 0, iriUnits: 0, iriStrings: 0, stringUnits: 0, strings: 0, addPrepared: 0, lookup: 0, bodyIndex: 0, recentHits: 0 })";
edit("internal/collections/structuralHash.js", [
  [
    "function mix(hash, code) {\n",
    `function mix(hash, code) {\n  ${stats}.mix++;\n`,
  ],
  [
    '  if (typeof value === "string") {\n    return hashJsonString(hash, value);',
    `  if (typeof value === "string") {\n    ${stats}.stringUnits += value.length; ${stats}.strings++;\n    return hashJsonString(hash, value);`,
  ],
  [
    '    if (kind === OWLObjectKind.IRI && typeof value.value === "string") {\n',
    `    if (kind === OWLObjectKind.IRI && typeof value.value === "string") {\n      ${stats}.iriUnits += value.value.length; ${stats}.iriStrings++;\n`,
  ],
  [
    '      typeof value.iri.value === "string"\n    ) {\n',
    `      typeof value.iri.value === "string"\n    ) {\n      ${stats}.iriUnits += value.iri.value.length; ${stats}.iriStrings++;\n`,
  ],
  [
    "  let hash;\n  if (key instanceof ProtocolKey) {",
    `  let hash;\n  ${stats}.calls++;\n  ${stats}[key instanceof ProtocolKey ? "protocol" : typeof key === "string" ? "text" : "native"]++;\n  if (key instanceof ProtocolKey) {`,
  ],
]);
edit("internal/collections/structuralHashTable.js", [
  [
    "  addPrepared(value, key, replace = false) {\n",
    `  addPrepared(value, key, replace = false) {\n    ${stats}.addPrepared++;\n`,
  ],
  [
    "    const hash = this.#operations.hash(key, processSalt) >>> 0;\n    const slot = this.#buckets[this.#find(key, hash)] - 1;",
    `    ${stats}.lookup++;\n    const hash = this.#operations.hash(key, processSalt) >>> 0;\n    const slot = this.#buckets[this.#find(key, hash)] - 1;`,
  ],
  [
    "      return recent - (this.#deleted?.countBefore(recent) ?? 0);\n",
    `      ${stats}.recentHits++;\n      return recent - (this.#deleted?.countBefore(recent) ?? 0);\n`,
  ],
]);
edit("internal/collections/axiomBodyIndex.js", [
  [
    "    let slot = hashCapturedKey(key, salt, true) & mask;",
    `    ${stats}.bodyIndex++;\n    let slot = hashCapturedKey(key, salt, true) & mask;`,
  ],
]);
console.log("instrumented", tree);
