/** DEC-177 compares runtime content after the caller authenticates each input. */
import assert from "node:assert/strict";
import { npmSemver } from "../../../scripts/npm-semver.mjs";
import { assertPackageIdentity } from "../../../scripts/package-identity.mjs";
import {
  embeddedBuildManifest as provider,
  readGzipTarEntries,
} from "../../../scripts/release-artifacts.mjs";
import { sha256 } from "../../owlapi-reference/comparison-evidence.mjs";
import { validatePins } from "../dependency-pins.mjs";

function manifest(bytes) {
  const text = bytes.toString("utf8");
  assert.ok(Buffer.from(text).equals(bytes), "Invalid manifest UTF-8");
  const value = JSON.parse(text);
  // JSON.parse validates syntax but drops duplicate keys. Visit complete
  // string tokens so escaped names compare by value and braces in data vanish.
  const scopes = [];
  for (const [token] of text.matchAll(/[{}]|"(?:[^"\\]|\\.)*"(?:\s*:)?/gu)) {
    if (token === "{") scopes.push(new Set());
    else if (token === "}") scopes.pop();
    else if (token.endsWith(":")) {
      const key = JSON.parse(token.slice(0, -1));
      const keys = scopes.at(-1);
      assert.ok(!keys.has(key), "Duplicate manifest key");
      keys.add(key);
    }
  }
  return value;
}

export function inspectCandidate(bytes) {
  const files = new Map();
  const names = new Map();
  for (const { path, content } of readGzipTarEntries(bytes)) {
    let prefix = "";
    for (const part of path.split("/")) {
      assert.ok(
        !/[<>:"|?*\p{Cc}\uFFFD]|[. ]$/u.test(part) &&
          !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(part),
        "Unsafe packed path",
      );
      prefix = prefix ? prefix + "/" + part : part;
      const key = prefix.normalize().toUpperCase();
      const prior = names.get(key);
      assert.ok(
        !prior || (prior === prefix && prefix !== path && !files.has(prefix)),
        "Duplicate or colliding packed path",
      );
      names.set(key, prefix);
    }
    files.set(path, content);
  }
  assert.ok(files.has("package.json"), "Missing package.json");
  const pkg = manifest(files.get("package.json"));
  const version = pkg?.version;
  assert.ok(
    typeof version === "string" && npmSemver.valid(version) === version,
    "Invalid packed version",
  );
  assertPackageIdentity(pkg, version);
  return { name: pkg.name, version, archive: sha256(bytes), files };
}

function builderLock(bytes) {
  const lock = manifest(bytes)?.builder?.packageLockSha256;
  assert.match(lock, /^[a-f0-9]{64}$/u, "Invalid builder lock");
  return lock;
}

function checkMetadata(previous, next) {
  const from = builderLock(previous);
  const to = builderLock(next);
  assert.notEqual(from, to, "Unreviewed provider change");
  // A changed parsed field with unique keys must be the one substitution.
  // Compare the original bytes, including whitespace and number spellings.
  const copy = Buffer.from(previous);
  let first = 0;
  while (first < copy.length && copy[first] === next[first]) first++;
  const start = copy.lastIndexOf(0x22, first) + 1;
  assert.ok(
    start > 0 &&
      copy[start + 64] === 0x22 &&
      copy.subarray(start, start + 64).equals(Buffer.from(from)),
    "Expected a literal builder lock",
  );
  copy.write(to, start);
  assert.ok(copy.equals(next), "Unreviewed provider change");
}

export function assertRuntimeMatch(measured, candidate) {
  validatePins(measured.dependencies);
  validatePins(candidate.dependencies);
  assert.deepEqual(
    measured.dependencies,
    candidate.dependencies,
    "Runtime dependencies changed",
  );
  const fileCount = measured.files.size;
  assert.equal(candidate.files.size, fileCount, "Packed file count changed");
  const changedFiles = [];
  for (const [path, previous] of measured.files) {
    const next = candidate.files.get(path);
    assert.ok(next, "Packed path changed");
    if (previous.equals(next)) continue;
    assert.equal(path, provider, "Packed bytes changed");
    checkMetadata(previous, next);
    changedFiles.push({
      path,
      previousSha256: sha256(previous),
      candidateSha256: sha256(next),
      onlyChangedJsonField: "builder.packageLockSha256",
    });
  }
  return {
    fileCount,
    byteIdenticalFileCount: fileCount - changedFiles.length,
    changedFiles,
  };
}
