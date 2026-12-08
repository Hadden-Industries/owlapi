/* eslint-disable no-console -- Diagnostic receipt kept as run: they print their measurements. */
// Summarize a V8 .cpuprofile: top self and inclusive functions (each sample counted
// once per function per stack). Usage: node cpuprofile-summary.mjs <file.cpuprofile> [top] [filter]
import { readFileSync } from "node:fs";

const [path, topArg = "30", filter = ""] = process.argv.slice(2);
const profile = JSON.parse(readFileSync(path, "utf8"));
const byId = new Map(profile.nodes.map((node) => [node.id, node]));
const parent = new Map();
for (const node of profile.nodes)
  for (const child of node.children ?? []) parent.set(child, node.id);
const keyOf = (node) => {
  const { functionName, url, lineNumber } = node.callFrame;
  const file = url
    .replace(
      /^.*\/(node_modules\/(?:@[^/]+\/)?[^/]+|internal|model|io|util|index\.js)/,
      "$1",
    )
    .replace(/^file:\/\/\/.*\/owlapi\//, "");
  return `${functionName || "(anonymous)"} @ ${file}:${lineNumber + 1}`;
};
const self = new Map();
const inclusive = new Map();
let total = 0;
for (const sample of profile.samples) {
  total++;
  let node = byId.get(sample);
  const leaf = keyOf(node);
  self.set(leaf, (self.get(leaf) ?? 0) + 1);
  const seen = new Set();
  while (node) {
    const key = keyOf(node);
    if (!seen.has(key)) {
      seen.add(key);
      inclusive.set(key, (inclusive.get(key) ?? 0) + 1);
    }
    node = byId.get(parent.get(node.id));
  }
}
const top = Number(topArg);
const show = (label, map) => {
  console.log(`[${label}] of ${total} samples`);
  for (const [key, count] of [...map]
    .filter(([key]) => key.includes(filter))
    .sort((a, b) => b[1] - a[1])
    .slice(0, top))
    console.log(
      `${String(count).padStart(6)} ${((100 * count) / total).toFixed(1).padStart(5)}%  ${key.slice(0, 130)}`,
    );
};
show("self", self);
show("inclusive", inclusive);
