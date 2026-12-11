import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

function patchFilePath(root, path, createDirectories = false) {
  const parts = path.split("/");
  const file = parts.pop();
  let directory = root;
  for (const part of parts) {
    directory = join(directory, part);
    if (createDirectories) {
      try {
        mkdirSync(directory);
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
      }
    }
    assert.ok(
      lstatSync(directory).isDirectory() &&
        realpathSync(directory) === directory,
      "Producer patch directory must be canonical under patches/",
    );
  }
  return join(directory, file);
}

/** Match project-local patch paths to their independent lockfile digests. */
export function readReleaseSourcePatches(manifest, lock, producer) {
  const declared = manifest.patchedDependencies;
  const entries = Object.values(lock.packages);
  if (lock.lockfileVersion === 3) {
    assert.ok(
      declared === undefined &&
        entries.every((entry) => entry?.patched === undefined),
      "Native npm patches require a version 4 producer lock",
    );
    return new Map();
  }
  assert.ok(
    producer && lock.lockfileVersion === 4,
    "Expected a version 3 lock or a patched version 4 producer lock",
  );
  assert.ok(
    declared && typeof declared === "object" && !Array.isArray(declared),
    "Missing producer patch declarations",
  );
  const paths = new Set(Object.values(declared));
  assert.ok(
    paths.size > 0 &&
      [...paths].every(
        (path) =>
          typeof path === "string" &&
          path.startsWith("patches/") &&
          path.endsWith(".patch") &&
          !/[\\:<>|"*?\p{Cc}]/u.test(path) &&
          path.split("/").every((part) => part && !/[. ]$/u.test(part)),
      ),
    "Invalid producer patch path",
  );
  const locked = new Map();
  for (const entry of entries) {
    if (entry?.patched === undefined) continue;
    const { path, integrity } = entry.patched;
    assert.ok(paths.has(path), "Undeclared patch in the producer lock");
    assert.match(integrity, /^sha512-[A-Za-z0-9+/]{86}==$/u);
    if (locked.has(path))
      assert.equal(locked.get(path), integrity, "Conflicting patch digests");
    locked.set(path, integrity);
  }
  assert.equal(locked.size, paths.size, "Producer patch is missing from lock");
  return locked;
}

/** Seed the isolated npm ci with the exact bytes named by the source lock. */
export function writeReleaseSourcePatches(subject, readPatch) {
  const readJson = (name) =>
    JSON.parse(readFileSync(join(subject, name), "utf8"));
  const patches = readReleaseSourcePatches(
    readJson("package.json"),
    readJson("package-lock.json"),
    true,
  );
  const root = realpathSync(subject);
  for (const [path, integrity] of patches) {
    const bytes = readPatch(path);
    assert.equal(
      "sha512-" + createHash("sha512").update(bytes).digest("base64"),
      integrity,
      "Producer patch bytes differ from the lock",
    );
    writeFileSync(patchFilePath(root, path, true), bytes, { flag: "wx" });
  }
}

export function copyReleaseSourcePatches(source, subject) {
  const root = realpathSync(source);
  writeReleaseSourcePatches(subject, (path) => {
    const file = patchFilePath(root, path);
    assert.ok(
      lstatSync(file).isFile() && realpathSync(file) === file,
      "Producer patch must be a canonical regular file under patches/",
    );
    return readFileSync(file);
  });
}
