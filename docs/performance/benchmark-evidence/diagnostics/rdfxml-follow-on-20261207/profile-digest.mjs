/* eslint-disable no-console -- Diagnostic receipt kept as run: they print their measurements. */
// Reduce a V8 .cpuprofile or sampling .heapprofile to function-level aggregates that keep every
// self, inclusive and caller-to-callee total, plus the raw file's identity.
// Usage: node profile-digest.mjs <profile> <out.json> [out.json of the timed run]
// CPU: counts are samples (inclusive counts a function once per sampled stack).
// Heap: counts are sampled bytes; nearest is the bytes whose nearest first-party frame it is.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const [path, outPath, runPath] = process.argv.slice(2);
const raw = readFileSync(path);
const profile = JSON.parse(raw);
const sanitize = (url) =>
  url
    .replace(/^file:\/\/\//u, "")
    .replaceAll("\\", "/")
    .replace(/^.*\/\.release\/[^/]+\//u, "<tree>/")
    .replace(/^.*\/owlapi\//u, "<repo>/")
    .replace(/^.*\/scratchpad\//u, "<scratch>/");
const keys = new Map();
const functions = [];
const keyOf = (frame) => {
  const key = `${frame.functionName || "(anonymous)"}\u0000${sanitize(frame.url)}\u0000${frame.lineNumber + 1}`;
  if (!keys.has(key)) {
    keys.set(key, functions.length);
    functions.push([
      frame.functionName || "(anonymous)",
      sanitize(frame.url),
      frame.lineNumber + 1,
      0,
      0,
      0,
    ]);
  }
  return keys.get(key);
};
const edges = new Map();
const firstParty = (index) =>
  /^<tree>\/|^<repo>\/(?!node_modules)/u.test(functions[index][1]) &&
  !functions[index][1].includes("node_modules");
let total = 0;
const credit = (stack, amount) => {
  total += amount;
  functions[stack.at(-1)][3] += amount;
  for (const index of new Set(stack)) functions[index][4] += amount;
  for (let i = stack.length - 1; i >= 0; i--)
    if (firstParty(stack[i])) {
      functions[stack[i]][5] += amount;
      break;
    }
  const seen = new Set();
  for (let i = 1; i < stack.length; i++) {
    const edge = `${stack[i - 1]},${stack[i]}`;
    if (seen.has(edge)) continue;
    seen.add(edge);
    edges.set(edge, (edges.get(edge) ?? 0) + amount);
  }
};
let kind;
if (profile.nodes) {
  kind = "cpu";
  const byId = new Map(profile.nodes.map((node) => [node.id, node]));
  const parent = new Map();
  for (const node of profile.nodes)
    for (const child of node.children ?? []) parent.set(child, node.id);
  const stackCache = new Map();
  const stackOf = (id) => {
    if (stackCache.has(id)) return stackCache.get(id);
    const up = parent.get(id);
    const stack = [
      ...(up === undefined ? [] : stackOf(up)),
      keyOf(byId.get(id).callFrame),
    ];
    stackCache.set(id, stack);
    return stack;
  };
  const hits = new Map();
  for (const id of profile.samples) hits.set(id, (hits.get(id) ?? 0) + 1);
  for (const [id, count] of hits) credit(stackOf(id), count);
} else {
  kind = "heap";
  const walk = (node, stack) => {
    const here = [...stack, keyOf(node.callFrame)];
    if (node.selfSize) credit(here, node.selfSize);
    for (const child of node.children ?? []) walk(child, here);
  };
  walk(profile.head, []);
}
const order = functions
  .map((_, index) => index)
  .sort(
    (a, b) =>
      functions[b][4] - functions[a][4] || functions[b][3] - functions[a][3],
  );
const remap = new Map(order.map((index, at) => [index, at]));
const run =
  runPath && existsSync(runPath)
    ? JSON.parse(readFileSync(runPath, "utf8"))
    : undefined;
const digest = {
  kind,
  source: {
    file: path.replaceAll("\\", "/").split("/").slice(-2).join("/"),
    byteLength: raw.length,
    sha256: createHash("sha256").update(raw).digest("hex"),
  },
  ...(kind === "cpu"
    ? {
        samples: profile.samples.length,
        durationMs: Math.round((profile.endTime - profile.startTime) / 1000),
      }
    : { sampledBytes: total }),
  ...(run ? { timedLoadsMs: run.times, tree: sanitize(run.tree ?? "") } : {}),
  columns: [
    "function",
    "url",
    "line",
    "self",
    "inclusive",
    kind === "cpu" ? "nearestFirstPartySelf" : "nearestFirstPartyBytes",
  ],
  functions: order.map((index) => functions[index]),
  edgeColumns: ["caller", "callee", kind === "cpu" ? "samples" : "bytes"],
  edges: [...edges]
    .map(([edge, amount]) => {
      const [from, to] = edge.split(",").map(Number);
      return [remap.get(from), remap.get(to), amount];
    })
    .sort((a, b) => b[2] - a[2]),
};
writeFileSync(outPath, JSON.stringify(digest));
console.log(
  `${kind} ${digest.source.file}: ${functions.length} functions, ${edges.size} edges, ${JSON.stringify(digest).length} bytes (raw ${raw.length})`,
);
