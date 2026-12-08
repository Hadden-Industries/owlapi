/* eslint-disable no-console -- Diagnostic receipt kept as run: they print their measurements. */
// Split a function's inclusive samples across its direct callees (and its own self time).
// Usage: node profile-children.mjs <file.cpuprofile> <functionName substring> [top]
import { readFileSync } from "node:fs";

const [path, target, topArg = "25"] = process.argv.slice(2);
const profile = JSON.parse(readFileSync(path, "utf8"));
const byId = new Map(profile.nodes.map((node) => [node.id, node]));
const parent = new Map();
for (const node of profile.nodes)
  for (const child of node.children ?? []) parent.set(child, node.id);
const label = (node) => {
  const { functionName, url, lineNumber } = node.callFrame;
  const file = url
    .replace(/^.*\/(node_modules\/(?:@[^/]+\/)?[^/]+)/u, "$1")
    .replace(/^.*\/owlapi\/(?:\.release\/[^/]+\/)?/u, "");
  return `${functionName || "(anonymous)"} @ ${file}:${lineNumber + 1}`;
};
const counts = new Map();
let total = 0;
for (const sample of profile.samples) {
  // Walk from the leaf to the root, remembering the frame just below the outermost target frame.
  let node = byId.get(sample);
  let below = null;
  let hit = null;
  let previous = null;
  while (node) {
    if (
      node.callFrame.functionName === target ||
      label(node).startsWith(target.includes(" @ ") ? target : `${target} @`)
    ) {
      hit = node;
      below = previous;
    }
    previous = node;
    node = byId.get(parent.get(node.id));
  }
  if (!hit) continue;
  total++;
  const key = below ? label(below) : "(self)";
  counts.set(key, (counts.get(key) ?? 0) + 1);
}
console.log(
  `${target}: ${total} samples of ${profile.samples.length} (${((100 * total) / profile.samples.length).toFixed(1)}%)`,
);
for (const [key, count] of [...counts]
  .sort((a, b) => b[1] - a[1])
  .slice(0, Number(topArg)))
  console.log(
    `${String(count).padStart(6)} ${((100 * count) / total).toFixed(1).padStart(5)}%  ${key}`,
  );
