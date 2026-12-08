/* eslint-disable no-bitwise, no-console -- Diagnostic receipt kept as run: they halve integer counts for medians or hash as the measured code does; they print their measurements. */
// Inventory benchmark snapshot trees against a Git revision by blob identity.
// Usage: node inventory.mjs <repo> <revision> <out.json> <name>=<dir> ...
// For each tree: files that differ from the revision (changed, added, removed), plus any
// node_modules entries, so the irreplaceable part of each copy is known before it is removed.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const [repo, revision, outPath, ...specs] = process.argv.slice(2);
const head = new Map();
for (const line of execFileSync(
  "git",
  ["ls-tree", "-r", "--full-tree", revision],
  { cwd: repo, encoding: "utf8", maxBuffer: 1 << 28 },
).split("\n")) {
  if (!line) continue;
  const [meta, path] = line.split("\t");
  const [mode, type, oid] = meta.split(" ");
  if (type === "blob") head.set(path, { mode, oid });
}
const blobId = (bytes) =>
  createHash("sha1")
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest("hex");
const walk = (root, dir, files, modules) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    const path = relative(root, full).replaceAll("\\", "/");
    if (entry.isDirectory()) {
      if (entry.name === ".git") continue;
      if (entry.name === "node_modules") {
        modules.push(path);
        continue;
      }
      walk(root, full, files, modules);
    } else if (entry.isFile()) files.set(path, full);
  }
};
const result = { revision, trees: {} };
for (const spec of specs) {
  const at = spec.indexOf("=");
  const name = spec.slice(0, at);
  const root = spec.slice(at + 1);
  const files = new Map();
  const modules = [];
  walk(root, root, files, modules);
  const changed = [];
  const added = [];
  for (const [path, full] of files) {
    const bytes = readFileSync(full);
    const oid = blobId(bytes);
    const known = head.get(path);
    if (!known) added.push({ path, oid, bytes: bytes.length });
    else if (known.oid !== oid)
      changed.push({ path, oid, bytes: bytes.length });
  }
  const removed = [...head.keys()].filter((path) => !files.has(path));
  result.trees[name] = {
    root,
    createdAt: statSync(root).mtime.toISOString(),
    files: files.size,
    changed: changed.sort((a, b) => (a.path < b.path ? -1 : 1)),
    added: added.sort((a, b) => (a.path < b.path ? -1 : 1)),
    removed: removed.sort(),
    nodeModules: modules.sort(),
  };
  console.log(
    `${name.padEnd(12)} files ${String(files.size).padStart(6)} changed ${String(changed.length).padStart(4)} added ${String(added.length).padStart(4)} removed ${String(removed.length).padStart(4)} node_modules ${modules.length}`,
  );
}
writeFileSync(outPath, JSON.stringify(result, null, 1));
