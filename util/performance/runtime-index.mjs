import assert from "node:assert/strict";
import {
  lstat,
  readFile,
  readdir,
  readlink,
  realpath,
  writeFile,
} from "node:fs/promises";
import { join, posix } from "node:path";
import { sha256 } from "../owlapi-reference/comparison-evidence.mjs";
import { installedContentFiles } from "../owlapi-reference/comparison-subject.mjs";

/** The unscoped inventory rejects links below node_modules. Check the two
 * roots that the directory walk would otherwise follow implicitly, too. */
async function checkRoots(consumerDirectory) {
  for (const root of [
    consumerDirectory,
    join(consumerDirectory, "node_modules"),
  ]) {
    assert.ok(
      (await lstat(root)).isDirectory() && (await realpath(root)) === root,
      "Unexpected physical installation root",
    );
  }
}

/** Bind npm's private, host-specific controls to this installation. Parse
 * the very bytes fingerprinted here when selecting dependency occurrences. */
export async function readConsumerControls(consumerDirectory) {
  await checkRoots(consumerDirectory);
  const entries = [];
  async function capture(name) {
    const path = join(consumerDirectory, name);
    const stat = await lstat(path, { bigint: true });
    assert.ok(stat.isFile(), "Unexpected consumer control entry");
    const bytes = await readFile(path);
    entries.push([name, String(stat.dev), String(stat.ino), sha256(bytes)]);
    return bytes;
  }
  await capture("package.json");
  const resolved = await capture("package-lock.json");
  const hidden = await capture("node_modules/.package-lock.json");
  return { resolved, hidden, digest: sha256(JSON.stringify(entries)) };
}

/** Verify the private installation before returning its portable inventory. */
export async function verifiedRuntimeFiles(consumerDirectory, controlDigest) {
  assert.equal(
    (await readConsumerControls(consumerDirectory)).digest,
    controlDigest,
    "Installed content changed in consumer controls",
  );
  return installedContentFiles(consumerDirectory, undefined, {
    rejectBinEntries: true,
  });
}

/** The one application link must point directly to the pinned workspace.
 * An intermediate alias that happens to resolve there is not equivalent. */
export async function webVowlRuntimeFiles(web, locations, controlDigest) {
  assert.equal((await readConsumerControls(web)).digest, controlDigest);
  const target = join(web, "packages/vowl");
  const link = join(web, "node_modules/vowl");
  for (const dir of [join(web, "packages"), target]) {
    assert.ok(
      (await lstat(dir)).isDirectory() && (await realpath(dir)) === dir,
    );
    await lstat(join(dir, "node_modules")).then(
      () => assert.fail("Unpinned workspace node_modules"),
      (error) => assert.equal(error.code, "ENOENT"),
    );
  }
  assert.ok((await lstat(link)).isSymbolicLink(), "Expected workspace link");
  const raw = await readlink(link);
  assert.ok(
    raw === target || raw === join("..", "packages", "vowl"),
    "Unexpected workspace link text",
  );
  assert.equal(
    await realpath(link),
    target,
    "Unexpected workspace link target",
  );

  // A scoped inventory deliberately skips each package's node_modules.
  // Account for those directories separately before walking authenticated roots.
  const allowed = new Set(locations);
  const visited = new Set();
  async function visit(path, scope = false) {
    for (const item of await readdir(join(web, path), {
      withFileTypes: true,
    })) {
      const file = path + "/" + item.name;
      if (
        file === "node_modules/vowl" ||
        file === "node_modules/.package-lock.json"
      )
        continue;
      assert.ok(item.isDirectory(), "Unexpected application entry " + file);
      if (!scope && item.name.startsWith("@")) {
        assert.ok(
          locations.some((location) => location.startsWith(file + "/")),
          "Unrecorded dependency scope",
        );
        await visit(file, true);
      } else {
        assert.ok(
          allowed.has(file),
          "Unrecorded application dependency " + file,
        );
        visited.add(file);
        const nested = join(web, file, "node_modules");
        const stat = await lstat(nested).catch((error) => {
          if (error.code !== "ENOENT") throw error;
        });
        if (stat) {
          assert.ok(stat.isDirectory(), "Unexpected nested installation link");
          assert.ok(
            locations.some((location) =>
              location.startsWith(file + "/node_modules/"),
            ),
            "Unrecorded nested installation",
          );
          await visit(file + "/node_modules");
        }
      }
    }
  }
  await visit("node_modules");
  assert.deepEqual(visited, allowed);
  return installedContentFiles(web, locations, { rejectBinEntries: true });
}

/** Write once to private invocation scratch after checking the inventory
 * digest. Group basenames by directory so workers need no digest roster,
 * directory traversal or module preload. Unknown packages have no authority. */
export async function writeRuntimeIndex(path, files, runtimeEdges) {
  const packages = new Set(["node_modules/owlapi"]);
  for (const { from, to } of runtimeEdges) {
    if (from) packages.add(from);
    if (to) packages.add(to);
  }
  const directories = new Map();
  function directory(dir) {
    if (directories.has(dir)) return directories.get(dir);
    if (dir === "." || posix.basename(dir) === "node_modules") return;
    const root = packages.has(dir) ? dir : directory(posix.dirname(dir))?.root;
    if (!root) return;
    const entry = { dir, root, names: [] };
    directories.set(dir, entry);
    return entry;
  }
  for (const [file] of files) {
    directory(posix.dirname(file))?.names.push(posix.basename(file));
  }
  const bytes = Buffer.from(
    JSON.stringify({ runtimeEdges, directories: [...directories.values()] }),
  );
  await writeFile(path, bytes, { flag: "wx" });
  return { path, sha256: sha256(bytes) };
}
