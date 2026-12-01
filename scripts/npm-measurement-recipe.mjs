/** Positive identity of the reviewed native archive measurement implementation. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalJson, jsonEquals } from "./canonical-json.mjs";
import { sha256Buffer } from "./release-file-utils.mjs";
import { checkoutGitEnvironment } from "./release-git-environment.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
export const originalCommit = "e9d8633a4a81533bc89c17ce9bb8e27ba51b0f69";
export const workflowPath = ".github/workflows/extended-tests.yml";
const acquisition = "util/acquire-npm-package-evidence.mjs";
const recipePaths = [
  ".node-version",
  ".python-version",
  ".npmrc",
  ".github/actions/setup-producer/action.yml",
  ".github/actions/setup-scancode/action.yml",
  "docs/release/runtime-policy.json",
  "docs/release/development-tools.json",
  "docs/provenance/npm-package-evidence.schema.json",
  "docs/provenance/npm-package-evidence-shard.schema.json",
  "scripts/setup-workflow-runtime.mjs",
  "scripts/assert-workflow-runtime.mjs",
  "scripts/development-tool-policy.mjs",
  "scripts/record-runner.mjs",
  "scripts/ubuntu-runner.mjs",
  "scripts/windows-runner.mjs",
  "scripts/canonical-json.mjs",
  "scripts/release-file-utils.mjs",
  "util/scancode-runtime/pyproject.toml",
  "util/scancode-runtime/uv.lock",
  "util/prepare-scancode.mjs",
  acquisition,
  "util/merge-npm-package-evidence.mjs",
  "util/verify-npm-package-evidence-parity.mjs",
  "util/snapshot-npm-registry-keys.mjs",
  ...[
    "archive-evidence-policy",
    "archive-evidence",
    "blob-store",
    "digests",
    "evidence-manifest",
    "evidence-shards",
    "format",
    "lock-graph",
    "registry-signatures",
    "scancode",
  ].map((name) => "util/third-party-evidence/" + name + ".mjs"),
];

export function measurementGit(...args) {
  return execFileSync(
    "git",
    ["--no-replace-objects", "--no-lazy-fetch", ...args],
    {
      cwd: root,
      env: checkoutGitEnvironment(root),
      windowsHide: true,
      maxBuffer: 64 * 1024 * 1024,
      timeout: 30000,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
}

export function sourceBlob(commit, path) {
  assert.match(commit, /^[a-f0-9]{40}$/u);
  return measurementGit("cat-file", "blob", commit + ":" + path);
}

export function sourceTree(commit, paths) {
  assert.match(commit, /^[a-f0-9]{40}$/u);
  const tree = measurementGit(
    "ls-tree",
    "-r",
    "-z",
    commit,
    "--",
    ...paths,
  ).toString("utf8");
  return new Map(
    tree
      .split("\0")
      .filter(Boolean)
      .map((line) => {
        const match = /^100644 blob ([a-f0-9]{40})\t([^\r\n\t]+)$/u.exec(line);
        assert.ok(match, "Non-regular measurement input");
        return [match[2], match[1]];
      }),
  );
}

export const blobOid = (bytes) =>
  createHash("sha1")
    .update("blob " + bytes.length + "\0")
    .update(bytes)
    .digest("hex");

// Hash the installed closure reachable by the consumer of the archive, including
// optional and peer resolutions. A positively enabled lifecycle script can read
// the whole checkout, so that case conservatively receives a whole-tree key.
const acquisitionPackages = ["tar", "pacote", "ajv", "ajv-formats"];
function nodeClosure(packages, roots = acquisitionPackages) {
  const found = new Map();
  function visit(path) {
    if (found.has(path)) return;
    const pkg = packages[path];
    assert.ok(pkg && !pkg.link, "Unavailable archive tool dependency: " + path);
    found.set(path, pkg);
    const optional = pkg.optionalDependencies ?? {};
    for (const name of Object.keys({
      ...pkg.dependencies,
      ...optional,
      ...pkg.peerDependencies,
    })) {
      let level = path;
      let child;
      for (;;) {
        child = posix.join(level, "node_modules", name);
        if (packages[child] || !level) break;
        const cut = level.lastIndexOf("/node_modules/");
        level = cut < 0 ? "" : level.slice(0, cut);
      }
      if (packages[child]) visit(child);
      else
        assert.ok(
          Object.hasOwn(optional, name) ||
            pkg.peerDependenciesMeta?.[name]?.optional,
          "Missing archive tool dependency: " + child,
        );
    }
  }
  for (const name of roots) visit("node_modules/" + name);
  return Object.fromEntries(found);
}

/** Read the recipe only from a named Git tree. Unsupported native environments
 * keep their conservative full-tree identity and cannot enter compatibility. */
export function readNpmMeasurementRecipeInputs(commit) {
  const files = sourceTree(commit, recipePaths);
  if (recipePaths.some((path) => !files.has(path))) return null;
  // The verifier runs in cold stage/seal readers. Accept only the reviewed
  // native workflow definition here; a new workflow needs explicit review of
  // its runner, environment, commands and native execution class before reuse.
  // A diagnostic in a separate workflow is outside this measurement.
  const workflow = sourceTree(commit, [workflowPath]).get(workflowPath);
  if (workflow !== "d9bcca50c14746088abf9872b06c9ffd812badfe") return null;
  // The only reviewed bridge adds a fixed export list after the final original
  // byte. Check the entire resulting file digest, never match text patterns.
  const collector = sha256Buffer(sourceBlob(commit, acquisition));
  files.set(
    acquisition,
    collector ===
      "6480ac4051b928d350a78f5a8b3cece6ae06975c732f6a1b053cab9054780403"
      ? "b573208e25857568bfd9920e700e518691d7f3009e405a6b1b9f87e1c0903574"
      : collector,
  );
  const pkg = JSON.parse(sourceBlob(commit, "package.json"));
  const lock = JSON.parse(sourceBlob(commit, "package-lock.json"));
  const lifecycle = [
    "preinstall",
    "install",
    "postinstall",
    "prepublish",
    "preprepare",
    "prepare",
    "postprepare",
    "prerecord:runner",
    "postrecord:runner",
  ];
  const unrestricted =
    sourceBlob(commit, ".npmrc").toString("utf8").trim() !==
      "strict-allow-scripts=true" ||
    !pkg.allowScripts ||
    Object.values(pkg.allowScripts).some((value) => value !== false) ||
    lifecycle.some((name) => Object.hasOwn(pkg.scripts, name));
  if (
    unrestricted ||
    acquisitionPackages.some((name) => !lock.packages?.["node_modules/" + name])
  )
    return null;
  return { workflow, files: Object.fromEntries(files), pkg, lock };
}

function fullRecipe({ files, pkg, lock }) {
  return sha256Buffer(
    canonicalJson({
      version: 1,
      platforms: ["ubuntu-26.04/x64", "windows-2025-vs2026/x64"],
      files,
      lockfileVersion: lock.lockfileVersion,
      nodePackages: nodeClosure(lock.packages),
      runnerScript: pkg.scripts["record:runner"],
      allowScripts: pkg.allowScripts ?? null,
      npmExecution: {
        type: pkg.type ?? null,
        engines: pkg.engines ?? null,
        devEngines: pkg.devEngines ?? null,
        overrides: pkg.overrides ?? null,
      },
    }),
  );
}

export function npmMeasurementRecipeSha256(commit) {
  const inputs = readNpmMeasurementRecipeInputs(commit);
  if (inputs) return fullRecipe(inputs);
  return sha256Buffer(
    canonicalJson({
      version: 1,
      unsupportedNativeRecipeTree: measurementGit(
        "rev-parse",
        commit + "^{tree}",
      )
        .toString()
        .trim(),
    }),
  );
}

// Exact npm originals reviewed for GHSA-qxr8-q827-836c. The new archive is
// still measured fresh. These pins bound the pre-measurement registry/cache
// implementation change; they confer no authority over other archive bytes.
const originalGlob = {
  selector: "glob@>=9.0.0 <14.0.2",
  version: "14.0.4",
  integrity:
    "sha512-mMiwNKoJZ4HAIRVJxotO6LsNRReA30gQwP9E2/p94tfLv+jygCNpKDjhhSL6OLY6LE371EZm5EAf7RpYuUqlsw==",
};
const patchedGlob = {
  selector: "glob@>=9.0.0 <14.0.6",
  version: "14.0.6",
  integrity:
    "sha512-OwXjVP2svY5EyLY75Vek96C8qK43gqrt4xsZ+qSILdnaEiJPXkd62mcfUSNx/TQErQRdu5uM5kF67sfONragKw==",
};
const globPath = "node_modules/glob";

function matchesDevelopmentArchive(row, name, pin) {
  return (
    row?.version === pin.version &&
    row.resolved ===
      `https://registry.npmjs.org/${name}/-/${name}-${pin.version}.tgz` &&
    row.integrity === pin.integrity &&
    row.dev === true &&
    !row.link &&
    !row.inBundle &&
    !row.hasInstallScript
  );
}

function matchesGlobPin({ pkg, lock }, pin) {
  return (
    pkg.name === "@hadden-industries/owlapi" &&
    pkg.version === "0.1.0" &&
    pkg.overrides?.[pin.selector] === pin.version &&
    matchesDevelopmentArchive(lock.packages[globPath], "glob", pin)
  );
}

// GHSA-ghv9-86vm-4v8m also changed one development tool in this release.
// Its archive needs fresh measurement. The earlier Glob-only lock still
// qualifies, and cross-spawn must be outside every archive tool's closure.
function matchesReviewedLock(globOnlyLock, candidateLock) {
  if (jsonEquals(globOnlyLock, candidateLock)) return true;
  const path = "node_modules/cross-spawn";
  const before = globOnlyLock.packages[path];
  const after = candidateLock.packages[path];
  if (
    !matchesDevelopmentArchive(before, "cross-spawn", {
      version: "7.0.6",
      integrity:
        "sha512-uV2QOWP2nWzsy2aMp8aRibhi9dlzF5Hgh5SHaB9OiTGEyDTiJJyx0uy51QXdyWbtAHNua4XJzUKca3OzKUd3vA==",
    }) ||
    !matchesDevelopmentArchive(after, "cross-spawn", {
      version: "7.1.2",
      integrity:
        "sha512-8BPK2r+sKWC8sDinRwLwrFMq2lXTBBwzYYEB9LiCznfMurOi4FOvQflq3XOLGG+HPdMSVpe+k/s96+AtDEOgPg==",
    })
  )
    return false;
  const reviewedLock = {
    ...globOnlyLock,
    packages: {
      ...globOnlyLock.packages,
      [path]: {
        ...before,
        version: after.version,
        resolved: after.resolved,
        integrity: after.integrity,
      },
    },
  };
  // The two pinned versions differ. Equal acquisition closures therefore
  // prove that neither acquisition uses this development dependency.
  return (
    jsonEquals(candidateLock, reviewedLock) &&
    jsonEquals(
      nodeClosure(globOnlyLock.packages),
      nodeClosure(candidateLock.packages),
    )
  );
}

/** Project the post-authentication measurement inputs. Archive selection and
 * materialization use node-tar; the runner starts the locked Python scanner,
 * checks native completion, and normalizes its covered files. Keep the whole
 * controlling file roster and lifecycle policy. Registry/ZIP custody is
 * independently requalified by the current producer. */
function measurementDigest({ workflow, files, pkg, lock }) {
  return sha256Buffer(
    canonicalJson({
      version: 1,
      scope: "ubuntu-archives",
      workflow,
      files,
      platform: "ubuntu-26.04/x64",
      nodePackages: nodeClosure(lock.packages, ["tar"]),
      lockfileVersion: lock.lockfileVersion,
      runnerScript: pkg.scripts["record:runner"],
      allowScripts: pkg.allowScripts,
      engines: pkg.engines,
      type: pkg.type,
      devEngines: pkg.devEngines,
    }),
  );
}

/** Compare two recipe input records. Live and archived release admission
 * acquire both records from independently identified immutable Git trees. */
export function compareRegistryMeasurementInputs(source, candidate) {
  if (
    !source ||
    !candidate ||
    !matchesGlobPin(source, originalGlob) ||
    !matchesGlobPin(candidate, patchedGlob)
  )
    return null;
  // Reconstruct the reviewed Glob change from the original. Each approved
  // lock change pins the archive while preserving its other metadata.
  const expectedOverrides = { ...source.pkg.overrides };
  if (Object.hasOwn(expectedOverrides, patchedGlob.selector)) return null;
  delete expectedOverrides[originalGlob.selector];
  expectedOverrides[patchedGlob.selector] = patchedGlob.version;
  const expectedRoot = { ...source.pkg, overrides: expectedOverrides };
  const expectedGlob = {
    ...source.lock.packages[globPath],
    version: patchedGlob.version,
    resolved: candidate.lock.packages[globPath].resolved,
    integrity: patchedGlob.integrity,
  };
  const expectedLock = {
    ...source.lock,
    packages: { ...source.lock.packages, [globPath]: expectedGlob },
  };
  if (
    !jsonEquals(candidate.pkg, expectedRoot) ||
    !matchesReviewedLock(expectedLock, candidate.lock)
  )
    return null;
  const measurementSha256 = measurementDigest(source);
  if (measurementSha256 !== measurementDigest(candidate)) return null;
  return {
    schemaVersion: 1,
    policy: "REGISTRY_GLOB_PATCH_WITH_ARCHIVE_CENSUS",
    sourceRecipeSha256: fullRecipe(source),
    candidateRecipeSha256: fullRecipe(candidate),
    measurementSha256,
  };
}

export function qualifyNpmRegistryMeasurementPatch(
  sourceCommit,
  candidateCommit,
) {
  return compareRegistryMeasurementInputs(
    readNpmMeasurementRecipeInputs(sourceCommit),
    readNpmMeasurementRecipeInputs(candidateCommit),
  );
}
