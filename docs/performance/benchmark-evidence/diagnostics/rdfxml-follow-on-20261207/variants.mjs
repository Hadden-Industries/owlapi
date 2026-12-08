/* eslint-disable no-bitwise, no-console -- Diagnostic receipt kept as run: they halve integer counts for medians or hash as the measured code does; they print their measurements. */
// Store every distinct file version of the benchmark snapshots as one unified diff from its
// nearest relative, rooted at a Git revision, then rebuild every version to prove the set.
// Usage: node variants.mjs <repo> <revision> <inventory.json> <outDir> <workDir>
// Writes <outDir>/<oid>.patch per version and <outDir>/../variants.json (blob table and trees).
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [repo, revision, inventoryPath, outDir, workDir] = process.argv.slice(2);
const inventory = JSON.parse(readFileSync(inventoryPath, "utf8"));
mkdirSync(outDir, { recursive: true });
mkdirSync(workDir, { recursive: true });
const blobId = (bytes) =>
  createHash("sha1")
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest("hex");
const EMPTY = Buffer.alloc(0);
const headBlob = (path) => {
  const result = spawnSync("git", ["cat-file", "blob", `${revision}:${path}`], {
    cwd: repo,
    maxBuffer: 1 << 28,
  });
  return result.status === 0 ? result.stdout : undefined;
};
// Collect versions per path: the revision's blob (or empty for an added file) is the root.
const versions = new Map();
for (const tree of Object.values(inventory.trees)) {
  for (const entry of [...tree.changed, ...tree.added]) {
    let byPath = versions.get(entry.path);
    if (!byPath) {
      const head = headBlob(entry.path);
      byPath = {
        root: head ?? EMPTY,
        rootId: head ? blobId(head) : "empty",
        blobs: new Map(),
      };
      versions.set(entry.path, byPath);
    }
    if (!byPath.blobs.has(entry.oid)) {
      const bytes = readFileSync(join(tree.root, entry.path));
      if (blobId(bytes) !== entry.oid)
        throw new Error(`Changed since inventory: ${tree.root} ${entry.path}`);
      byPath.blobs.set(entry.oid, bytes);
    }
  }
}
let counter = 0;
const scratchFile = (bytes) => {
  const path = join(workDir, `f${counter++}`);
  writeFileSync(path, bytes);
  return path;
};
const unified = (path, base, target) => {
  const result = spawnSync(
    "diff",
    [
      "-u",
      "--label",
      `a/${path}`,
      "--label",
      `b/${path}`,
      scratchFile(base),
      scratchFile(target),
    ],
    { maxBuffer: 1 << 28 },
  );
  if (result.status !== 1)
    throw new Error(`diff exited ${result.status} for ${path}`);
  return result.stdout;
};
const table = {};
let patchBytes = 0;
for (const [path, { root, rootId, blobs }] of [...versions].sort((a, b) =>
  a[0] < b[0] ? -1 : 1,
)) {
  // Prim's minimum spanning tree over diff sizes, grown from the root version.
  const nodes = new Map([[rootId, root], ...blobs]);
  const placed = new Set([rootId]);
  const pending = new Set([...blobs.keys()].filter((oid) => oid !== rootId));
  const cache = new Map();
  const cost = (from, to) => {
    const key = `${from}>${to}`;
    if (!cache.has(key))
      cache.set(key, unified(path, nodes.get(from), nodes.get(to)));
    return cache.get(key);
  };
  while (pending.size) {
    let best;
    for (const to of pending)
      for (const from of placed) {
        const patch = cost(from, to);
        if (!best || patch.length < best.patch.length)
          best = { from, to, patch };
      }
    pending.delete(best.to);
    placed.add(best.to);
    writeFileSync(join(outDir, `${best.to}.patch`), best.patch);
    patchBytes += best.patch.length;
    table[best.to] = {
      path,
      base:
        best.from === rootId
          ? rootId === "empty"
            ? "empty"
            : `${revision}:${path}`
          : best.from,
      bytes: nodes.get(best.to).length,
    };
  }
}
// Rebuild every version from the revision and the patches alone, following each chain.
const rebuilt = new Map();
const rebuild = (oid) => {
  if (rebuilt.has(oid)) return rebuilt.get(oid);
  const { path, base } = table[oid];
  const baseBytes =
    base === "empty"
      ? EMPTY
      : base.includes(":")
        ? headBlob(path)
        : rebuild(base);
  const input = scratchFile(baseBytes);
  const output = join(workDir, `out${counter++}`);
  const result = spawnSync("patch", [
    "--quiet",
    "--no-backup-if-mismatch",
    "-o",
    output,
    input,
    join(outDir, `${oid}.patch`),
  ]);
  if (result.status !== 0)
    throw new Error(`patch failed for ${oid}: ${result.stderr}`);
  const bytes = readFileSync(output);
  if (blobId(bytes) !== oid)
    throw new Error(`Rebuilt ${path} as ${blobId(bytes)}, expected ${oid}`);
  rebuilt.set(oid, bytes);
  return bytes;
};
for (const oid of Object.keys(table)) rebuild(oid);
const trees = {};
for (const [name, tree] of Object.entries(inventory.trees)) {
  for (const entry of [...tree.changed, ...tree.added])
    if (!table[entry.oid])
      throw new Error(
        `${name}: ${entry.path} ${entry.oid} has no stored version`,
      );
  trees[name] = {
    createdAt: tree.createdAt,
    files: Object.fromEntries(
      [...tree.changed, ...tree.added].map(({ path, oid }) => [path, oid]),
    ),
    ...(tree.removed.length ? { removed: tree.removed } : {}),
  };
}
writeFileSync(
  join(outDir, "..", "variants.json"),
  JSON.stringify({ revision, blobs: table, trees }, null, 2) + "\n",
);
console.log(
  `${Object.keys(table).length} versions over ${versions.size} paths, ${patchBytes} patch bytes, all rebuilt and verified`,
);
