/* eslint-disable no-bitwise, no-console -- Diagnostic receipt kept as run: they halve integer counts for medians; they print their measurements. */
// Alternating AB/BA replay of two source trees in fresh worker processes.
// Usage: node ab-run.mjs <treeA> <treeB> <repo> <case.json> <cacheDir> <blocks> <warmups> <reps> <outDir> [heapMiB]
// Ratio per block = median(B) / median(A). Prints median, range, geometric mean and a
// 95% t-interval on log ratios. Both arms also produce a model digest (untimed).
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const [
  treeA,
  treeB,
  repo,
  casePath,
  cacheDir,
  blocksArg,
  warmups,
  reps,
  outDir,
  heap = "384",
] = process.argv.slice(2);
const worker = join(dirname(fileURLToPath(import.meta.url)), "ab-worker.mjs");
mkdirSync(outDir, { recursive: true });
const run = (tree, label, block, witness) => {
  const out = join(outDir, `${label}-${block}.json`);
  const result = spawnSync(
    process.execPath,
    [
      `--max-old-space-size=${heap}`,
      worker,
      tree,
      repo,
      casePath,
      cacheDir,
      warmups,
      reps,
      out,
      witness ? "1" : "",
    ],
    { stdio: ["ignore", "inherit", "inherit"] },
  );
  if (result.status !== 0)
    throw new Error(
      `Worker ${label} block ${block} failed with ${result.status}`,
    );
  return JSON.parse(readFileSync(out, "utf8"));
};

const blocks = [];
for (let block = 0; block < Number(blocksArg); block++) {
  const witness = block === 0;
  const order = block % 2 === 0 ? ["A", "B"] : ["B", "A"];
  const results = {};
  for (const label of order)
    results[label] = run(label === "A" ? treeA : treeB, label, block, witness);
  blocks.push({
    order: order.join(""),
    a: results.A.median,
    b: results.B.median,
    ratio: results.B.median / results.A.median,
    witnessA: results.A.witness,
    witnessB: results.B.witness,
    networkA: results.A.networkRequests,
    networkB: results.B.networkRequests,
  });
  process.stderr.write(
    `block ${block} ${order.join("")} A=${results.A.median.toFixed(2)} B=${results.B.median.toFixed(2)} ratio=${(results.B.median / results.A.median).toFixed(4)}\n`,
  );
}
const ratios = blocks.map((b) => b.ratio).sort((x, y) => x - y);
const logs = blocks.map((b) => Math.log(b.ratio));
const n = logs.length;
const mean = logs.reduce((s, v) => s + v, 0) / n;
const sd = Math.sqrt(logs.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1));
const tTable = {
  2: 12.706,
  3: 4.303,
  4: 3.182,
  5: 2.776,
  6: 2.571,
  7: 2.447,
  8: 2.365,
  9: 2.306,
  10: 2.262,
  11: 2.228,
  12: 2.201,
  16: 2.131,
  20: 2.093,
};
const t = tTable[n] ?? 2.0;
const half = (t * sd) / Math.sqrt(n);
const median = n % 2 ? ratios[n >> 1] : (ratios[n / 2 - 1] + ratios[n / 2]) / 2;
const witnessA = blocks[0].witnessA,
  witnessB = blocks[0].witnessB;
const summary = {
  treeA,
  treeB,
  casePath,
  blocks: n,
  warmups: Number(warmups),
  repetitions: Number(reps),
  heapMiB: Number(heap),
  medianA: blocks.map((b) => b.a),
  medianB: blocks.map((b) => b.b),
  ratioMedian: median,
  ratioMin: ratios[0],
  ratioMax: ratios[n - 1],
  geometricMean: Math.exp(mean),
  interval95: [Math.exp(mean - half), Math.exp(mean + half)],
  modelsMatch: witnessA?.sha256 === witnessB?.sha256,
  witnessA,
  witnessB,
  networkRequests: blocks.reduce((s, b) => s + b.networkA + b.networkB, 0),
};
writeFileSync(
  join(outDir, "summary.json"),
  JSON.stringify({ summary, blocks }, null, 1),
);
console.log(JSON.stringify(summary, null, 1));
