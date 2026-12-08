/* eslint-disable no-bitwise, no-console -- Diagnostic receipt kept as run: they halve integer counts for medians or hash as the measured code does; they print their measurements. */
// Rebuild every tree in a bundled variants/index.json from Git and the bundled patches alone,
// and check each rebuilt file against its recorded blob id.
// Usage: node verify-archive.mjs <repo> <variantsDir> <workDir>
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [repo, dir, work] = process.argv.slice(2);
mkdirSync(work, { recursive: true });
const archive = JSON.parse(readFileSync(join(dir, "index.json"), "utf8"));
const blobId = (bytes) =>
  createHash("sha1")
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest("hex");
let counter = 0;
const built = new Map();
const build = (oid) => {
  if (built.has(oid)) return built.get(oid);
  const { path, base } = archive.blobs[oid];
  let baseBytes;
  if (base === "empty") baseBytes = Buffer.alloc(0);
  else if (base.includes(":")) {
    const result = spawnSync("git", ["cat-file", "blob", base], {
      cwd: repo,
      maxBuffer: 1 << 28,
    });
    if (result.status !== 0) throw new Error(`Missing ${base}`);
    baseBytes = result.stdout;
  } else baseBytes = build(base);
  const input = join(work, `in${counter}`);
  const output = join(work, `out${counter++}`);
  writeFileSync(input, baseBytes);
  const result = spawnSync("patch", [
    "--quiet",
    "--no-backup-if-mismatch",
    "-o",
    output,
    input,
    join(dir, `${oid}.patch`),
  ]);
  if (result.status !== 0)
    throw new Error(`patch failed for ${oid}: ${result.stderr}`);
  const bytes = readFileSync(output);
  if (blobId(bytes) !== oid)
    throw new Error(`${path}: rebuilt ${blobId(bytes)}, expected ${oid}`);
  built.set(oid, bytes);
  return bytes;
};
let files = 0;
for (const [name, tree] of Object.entries(archive.trees))
  for (const [path, oid] of Object.entries(tree.files)) {
    if (archive.blobs[oid]?.path !== path)
      throw new Error(`${name}: ${path} names ${oid} for another path`);
    build(oid);
    files++;
  }
console.log(
  `${Object.keys(archive.trees).length} trees, ${files} tree files, ${built.size} versions rebuilt from ${archive.revision} and verified`,
);
