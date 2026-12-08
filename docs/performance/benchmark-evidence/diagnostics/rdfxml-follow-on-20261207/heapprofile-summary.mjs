/* eslint-disable no-console -- Diagnostic receipt kept as run: they print their measurements. */
// Summarize a V8 sampling .heapprofile: allocated bytes by allocating function (self) and by
// first-party frame on the stack (first frame whose URL matches the filter).
// Usage: node heapprofile-summary.mjs <file.heapprofile> [top] [urlFilter]
import { readFileSync } from "node:fs";

const [path, topArg = "30", filter = "/.release/"] = process.argv.slice(2);
const profile = JSON.parse(readFileSync(path, "utf8"));
const self = new Map();
const firstParty = new Map();
let total = 0;
const label = (frame) => {
  const url = frame.url.replace(
    /^.*[\\/](internal|model|io|node_modules|manager|formats)[\\/]/,
    "$1/",
  );
  return `${frame.functionName || "(anonymous)"} @ ${url}:${frame.lineNumber + 1}`;
};
const walk = (node, stack) => {
  const frames = [...stack, node.callFrame];
  const bytes = node.selfSize;
  if (bytes) {
    total += bytes;
    const own = label(node.callFrame);
    self.set(own, (self.get(own) ?? 0) + bytes);
    let owner;
    for (let i = frames.length - 1; i >= 0; i--) {
      if (frames[i].url.replaceAll("\\", "/").includes(filter)) {
        owner = label(frames[i]);
        break;
      }
    }
    owner ??= own;
    firstParty.set(owner, (firstParty.get(owner) ?? 0) + bytes);
  }
  for (const child of node.children ?? []) walk(child, frames);
};
walk(profile.head, []);
const top = Number(topArg);
const print = (title, map) => {
  console.log(`[${title}] of ${(total / 2 ** 20).toFixed(1)} MiB sampled`);
  for (const [name, bytes] of [...map]
    .sort((a, b) => b[1] - a[1])
    .slice(0, top))
    console.log(
      `${(bytes / 2 ** 20).toFixed(2).padStart(8)} MiB ${((100 * bytes) / total).toFixed(1).padStart(5)}%  ${name}`,
    );
};
print("self", self);
print("nearest first-party frame", firstParty);
