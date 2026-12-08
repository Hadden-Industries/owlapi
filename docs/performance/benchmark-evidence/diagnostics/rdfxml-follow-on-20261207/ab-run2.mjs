/* eslint-disable no-bitwise, no-console -- Diagnostic receipt kept as run: they halve integer counts for medians; they print their measurements. */
// Alternating AB/BA replay of two trees in fresh workers, comparing wall and CPU time.
// Usage: node ab-run2.mjs <treeA> <treeB> <repo> <case.json> <cacheDir> <blocks> <warmups> <reps> <outDir> [heapMiB]
// Per block and metric: ratio = B / A. Reports the geometric mean and a 95% t-interval on log ratios
// for the median wall time, mean wall time, main-thread CPU and process CPU per timed load.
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
const worker = join(dirname(fileURLToPath(import.meta.url)), "ab-worker2.mjs");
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
// Two-sided 95% Student t quantiles by degrees of freedom.
const tQuantile = (df) =>
  ({
    1: 12.706,
    2: 4.303,
    3: 3.182,
    4: 2.776,
    5: 2.571,
    6: 2.447,
    7: 2.365,
    8: 2.306,
    9: 2.262,
    10: 2.228,
    11: 2.201,
    12: 2.179,
    13: 2.16,
    14: 2.145,
    15: 2.131,
    16: 2.12,
    17: 2.11,
    18: 2.101,
    19: 2.093,
    20: 2.086,
    21: 2.08,
    22: 2.074,
    23: 2.069,
    24: 2.064,
    25: 2.06,
    26: 2.056,
    27: 2.052,
    28: 2.048,
    29: 2.045,
    30: 2.042,
    31: 2.04,
  })[df] ?? 1.96;
const metrics = ["median", "meanWallMs", "meanThreadCpuMs", "meanProcessCpuMs"];
const blocks = [];
for (let block = 0; block < Number(blocksArg); block++) {
  const order = block % 2 === 0 ? ["A", "B"] : ["B", "A"];
  const results = {};
  for (const label of order)
    results[label] = run(
      label === "A" ? treeA : treeB,
      label,
      block,
      block === 0,
    );
  const entry = {
    order: order.join(""),
    witnessA: results.A.witness,
    witnessB: results.B.witness,
    network: results.A.networkRequests + results.B.networkRequests,
  };
  for (const metric of metrics)
    entry[metric] = {
      a: results.A[metric],
      b: results.B[metric],
      ratio: results.B[metric] / results.A[metric],
    };
  blocks.push(entry);
  process.stderr.write(
    `block ${block} ${entry.order} ` +
      metrics.map((m) => `${m}=${entry[m].ratio.toFixed(4)}`).join(" ") +
      "\n",
  );
}
const stats = (values) => {
  const logs = values.map(Math.log);
  const n = logs.length;
  const mean = logs.reduce((s, v) => s + v, 0) / n;
  const sd = Math.sqrt(logs.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1));
  const half = (tQuantile(n - 1) * sd) / Math.sqrt(n);
  return {
    geometricMean: Math.exp(mean),
    interval95: [Math.exp(mean - half), Math.exp(mean + half)],
  };
};
const summary = {
  treeA,
  treeB,
  casePath,
  blocks: blocks.length,
  warmups: Number(warmups),
  repetitions: Number(reps),
  heapMiB: Number(heap),
  modelsMatch: blocks[0].witnessA?.sha256 === blocks[0].witnessB?.sha256,
  witness: blocks[0].witnessA,
  networkRequests: blocks.reduce((s, b) => s + b.network, 0),
  metrics: Object.fromEntries(
    metrics.map((m) => [
      m,
      {
        ...stats(blocks.map((b) => b[m].ratio)),
        medianA: blocks.map((b) => b[m].a).sort((x, y) => x - y)[
          blocks.length >> 1
        ],
        medianB: blocks.map((b) => b[m].b).sort((x, y) => x - y)[
          blocks.length >> 1
        ],
      },
    ]),
  ),
};
writeFileSync(
  join(outDir, "summary.json"),
  JSON.stringify({ summary, blocks }, null, 1),
);
console.log(
  JSON.stringify(summary.metrics, null, 1),
  "modelsMatch",
  summary.modelsMatch,
  "network",
  summary.networkRequests,
);
