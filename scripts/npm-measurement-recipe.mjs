/** Positive identity of the reviewed native archive measurement implementation. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalJson } from "./canonical-json.mjs";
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
function nodeClosure(packages) {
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
  for (const name of ["tar", "pacote", "ajv", "ajv-formats"])
    visit("node_modules/" + name);
  return Object.fromEntries(found);
}

export function npmMeasurementRecipeSha256(commit) {
  const files = sourceTree(commit, recipePaths);
  const unknownRecipe = () =>
    sha256Buffer(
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
  if (recipePaths.some((path) => !files.has(path))) return unknownRecipe();
  // The verifier runs in cold stage/seal readers. Accept only the reviewed
  // native workflow definition here; a new workflow needs explicit review of
  // its runner, environment, commands and native execution class before reuse.
  // A diagnostic in a separate workflow is outside this measurement.
  if (
    sourceTree(commit, [workflowPath]).get(workflowPath) !==
    "d9bcca50c14746088abf9872b06c9ffd812badfe"
  )
    return unknownRecipe();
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
    ["tar", "pacote", "ajv", "ajv-formats"].some(
      (name) => !lock.packages?.["node_modules/" + name],
    )
  )
    return unknownRecipe();
  return sha256Buffer(
    canonicalJson({
      version: 1,
      platforms: ["ubuntu-26.04/x64", "windows-2025-vs2026/x64"],
      files: Object.fromEntries(files),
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
