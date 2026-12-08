/* eslint-disable no-console -- Diagnostic receipt kept as run: they print their measurements. */
// Attribute a function's inclusive samples to its callers, two frames up.
// Usage: node profile-callers.mjs <file.cpuprofile> <functionName> [top]
import { readFileSync } from "node:fs";

const [path, target, topArg = "20"] = process.argv.slice(2);
const profile = JSON.parse(readFileSync(path, "utf8"));
const byId = new Map(profile.nodes.map((node) => [node.id, node]));
const parent = new Map();
for (const node of profile.nodes)
  for (const child of node.children ?? []) parent.set(child, node.id);
const label = (node) => {
  if (!node) return "(none)";
  const { functionName, url, lineNumber } = node.callFrame;
  const file = url
    .replace(/^.*\/(node_modules\/(?:@[^/]+\/)?[^/]+)/u, "$1")
    .replace(/^.*\/owlapi\/(?:\.release\/[^/]+\/)?/u, "");
  return `${functionName || "(anonymous)"} @ ${file}:${lineNumber + 1}`;
};
const counts = new Map();
let total = 0;
for (const sample of profile.samples) {
  let node = byId.get(sample);
  let found = null;
  while (node) {
    if (node.callFrame.functionName === target) found = node; // outermost occurrence
    node = byId.get(parent.get(node.id));
  }
  if (!found) continue;
  total++;
  const caller = byId.get(parent.get(found.id));
  const grand = caller ? byId.get(parent.get(caller.id)) : undefined;
  const key = `${label(caller)}  <=  ${label(grand)}`;
  counts.set(key, (counts.get(key) ?? 0) + 1);
}
console.log(`${target}: ${total} samples of ${profile.samples.length}`);
for (const [key, count] of [...counts]
  .sort((a, b) => b[1] - a[1])
  .slice(0, Number(topArg)))
  console.log(
    `${String(count).padStart(6)} ${((100 * count) / total).toFixed(1).padStart(5)}%  ${key}`,
  );
