/* eslint-disable no-bitwise, no-console -- Diagnostic receipt kept as run: they halve integer counts for medians; they print their measurements. */
// Alternate cold memory probes across trees and report medians.
// Usage: node mem-run.mjs <repo> <case.json> <cacheDir> <rounds> <out.json> <tree>...
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const [repo, casePath, cacheDir, roundsArg, outPath, ...trees] =
  process.argv.slice(2);
const worker = join(dirname(fileURLToPath(import.meta.url)), "mem-worker.mjs");
const samples = Object.fromEntries(trees.map((tree) => [tree, []]));
for (let round = 0; round < Number(roundsArg); round++) {
  const order = round % 2 ? [...trees].reverse() : trees;
  for (const tree of order) {
    const line = execFileSync(
      process.execPath,
      ["--expose-gc", worker, tree, repo, casePath, cacheDir],
      {
        encoding: "utf8",
        maxBuffer: 1 << 20,
      },
    ).trim();
    samples[tree].push(JSON.parse(line.split("\n").at(-1)));
  }
}
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
};
const summary = Object.fromEntries(
  trees.map((tree) => {
    const runs = samples[tree];
    return [
      tree.split(/[\\/]/u).at(-1),
      {
        runs: runs.length,
        axioms: [...new Set(runs.map((run) => run.axioms))],
        medianPeakMiB: median(runs.map((run) => run.peakKiB / 1024)),
        medianPeakBeforeLoadMiB: median(
          runs.map((run) => run.peakBeforeLoadKiB / 1024),
        ),
        medianRetainedHeapUsedMiB: median(
          runs.map((run) => run.retainedHeapUsedMiB),
        ),
        medianColdMs: median(runs.map((run) => run.coldMs)),
      },
    ];
  }),
);
writeFileSync(outPath, JSON.stringify({ casePath, summary, samples }, null, 1));
console.log(JSON.stringify(summary, null, 1));
