/* eslint-disable no-console -- Diagnostic receipt kept as run: they print their measurements. */
// Attribute V8 .cpuprofile self ticks to source lines (positionTicks), filtered by URL substring.
// Usage: node cpuprofile-lines.mjs <file.cpuprofile> <urlFilter> [top]
import { readFileSync } from "node:fs";

const [path, filter, topArg = "40"] = process.argv.slice(2);
const profile = JSON.parse(readFileSync(path, "utf8"));
const total = profile.samples.length;
const byLine = new Map();
const byFunction = new Map();
for (const node of profile.nodes) {
  const { url, functionName } = node.callFrame;
  if (!url.includes(filter)) continue;
  const file = url
    .replace(/^.*\/owlapi\//, "")
    .replace(/^.*\/(node_modules\/)/, "$1");
  const fn = `${functionName || "(anonymous)"} @ ${file}`;
  byFunction.set(fn, (byFunction.get(fn) ?? 0) + (node.hitCount ?? 0));
  for (const { line, ticks } of node.positionTicks ?? []) {
    const key = `${file}:${line} ${functionName || "(anonymous)"}`;
    byLine.set(key, (byLine.get(key) ?? 0) + ticks);
  }
}
const top = Number(topArg);
const show = (label, map) => {
  const sum = [...map.values()].reduce((a, b) => a + b, 0);
  console.log(
    `[${label}] ${sum} of ${total} samples (${((100 * sum) / total).toFixed(1)}%)`,
  );
  for (const [key, count] of [...map].sort((a, b) => b[1] - a[1]).slice(0, top))
    console.log(
      `${String(count).padStart(6)} ${((100 * count) / total).toFixed(2).padStart(6)}%  ${key}`,
    );
};
show("functions", byFunction);
show("lines", byLine);
