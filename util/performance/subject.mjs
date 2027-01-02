import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { npmSemver } from "../../scripts/npm-semver.mjs";
import {
  assertPackageIdentity,
  assertRegistryTarballUrl,
  NPM_REGISTRY,
  PACKAGE_NAME,
} from "../../scripts/package-identity.mjs";
import { readReleaseSourcePatches } from "../../scripts/release-source-patches.mjs";
import { verifySha512Sri } from "../third-party-evidence/digests.mjs";
import { jsonEquals } from "../../scripts/canonical-json.mjs";
import { indexRegistryOccurrences } from "../third-party-evidence/lock-graph.mjs";
import { readGzipTarFile } from "../../scripts/release-artifacts.mjs";
import {
  assertInstalledCampaignFiles,
  pinnedConsumerLock,
} from "../owlapi-reference/comparison-campaign.mjs";
import {
  comparisonIdentity,
  sha256,
  signedInstallationFiles,
  signedPackageLocation,
} from "../owlapi-reference/comparison-evidence.mjs";
import {
  captureSourceIdentity,
  installCandidate,
} from "../owlapi-reference/comparison-subject.mjs";
import {
  readConsumerControls,
  webVowlRuntimeFiles,
  verifiedRuntimeFiles,
} from "./runtime-index.mjs";
import { inspectPackageTarball } from "../third-party-evidence/archive-evidence.mjs";
import { applicationSources } from "./profile-application.mjs";
import { verifyResolution, verifyWebVowlResolution } from "./resolution.mjs";
import {
  checkPinnedGraph,
  dependencyPins,
  validatePins,
} from "./dependency-pins.mjs";

/** Only the checkout containing these workers may supply parser internals.
 * Bind the actual tree (including local edits) as well as its Git revision. */
export async function admitCheckoutParserStudy(
  repository,
  entries,
  environment,
  memory,
) {
  assert.ok(
    isAbsolute(repository ?? "") &&
      (await realpath(repository)) ===
        (await realpath(new URL("../../", import.meta.url))) &&
      !process.env.GIT_DIR &&
      !process.env.GIT_WORK_TREE &&
      !process.env.GIT_INDEX_FILE &&
      [
        "candidateDirectory",
        "packageDirectory",
        "consumerDirectory",
        "registryVersion",
        "campaignDirectory",
        "campaignAttempt",
        "campaignRevision",
        "campaignLock",
        "campaignPacked",
      ].every((key) => environment[key] === undefined),
    "Expected only the local parser study checkout",
  );
  // A copied source tree nested inside another Git project must not borrow
  // its parent's revision. Linked checkouts have a .git file.
  const git = await lstat(join(repository, ".git"));
  assert.ok(git.isDirectory() || git.isFile(), "Missing Git checkout");
  assert.ok(
    !Object.keys(environment.performanceProtocol ?? {}).length &&
      !Object.keys(environment.benchmarkParameters ?? {}).length,
    "Parser studies require the original worker options",
  );
  const timeoutMs = environment.timeoutMs ?? 1_200_000;
  assert.ok(
    Number.isSafeInteger(timeoutMs) &&
      timeoutMs > 0 &&
      timeoutMs <= 2_147_483_647,
    "Invalid parser study timeout",
  );
  assert.ok(
    entries.length &&
      new Set(entries.map(({ definition }) => definition.input)).size ===
        entries.length,
    "Expected distinct parser study workers",
  );
  const { head, files, contentSha256 } =
    await captureSourceIdentity(repository);
  assert.match(head, /^[a-f0-9]{40}$/u);
  const inputs = new Map(files.map(({ path, sha256 }) => [path, sha256]));
  const packageLockSha256 = inputs.get("package-lock.json");
  assert.ok(
    packageLockSha256 && inputs.get("index.js"),
    "Missing parser study checkout inputs",
  );
  const workers = entries.map(({ worker, definition, caseId }) => {
    const path = `util/benchmark-owlapi-${definition.input}.mjs`;
    assert.ok(
      definition.scenario === "format-performance" &&
        definition.engine === "javascript" &&
        caseId === comparisonIdentity(definition) &&
        fileURLToPath(worker) === join(repository, path) &&
        inputs.get(path) &&
        inputs.get(path) === definition.workerSha256,
      "Parser study worker differs from the selected checkout",
    );
    return { path, caseId };
  });
  return {
    mode: "CHECKOUT_PARSER_STUDY",
    comparison: "diagnostic-only",
    releaseEligible: false,
    head,
    contentSha256,
    packageLockSha256,
    workers,
    memory,
    node: process.version,
    nodeArguments: process.execArgv.filter((flag) => flag === "--expose-gc"),
    timeoutMs,
  };
}

function exactVersion(version) {
  assert.ok(
    typeof version === "string" && npmSemver.valid(version) === version,
    "Expected an exact package coordinate",
  );
}

export async function checkRegistryDigest(version, digest) {
  const support = await supportedRelease();
  if (version === support.stable)
    assert.equal(
      digest,
      support.tarballSha256,
      "Stable npm archive digest mismatch",
    );
}

export async function supportedRelease() {
  return JSON.parse(
    await readFile(
      new URL("../../docs/release/support-designation.json", import.meta.url),
      "utf8",
    ),
  );
}

/** Reuse the registry and release identity checks for the unmodified input
 * of a hosted sensitivity study. Never install from a caller-selected URL. */
export async function stableArchive(directory) {
  const { stable } = await supportedRelease();
  const npm = createRequire(process.env.npm_execpath);
  const { bytes } = await registryBytes(npm, directory, PACKAGE_NAME, stable);
  await checkRegistryDigest(stable, sha256(bytes));
  return bytes;
}

/** Reopen a retained, already installed candidate without installing,
 * resolving or running it. Bind both its lock occurrences and actual bytes. */
export async function retainedCandidateFiles(consumer, candidate, tarball) {
  const controls = await readConsumerControls(consumer);
  const { packages } = JSON.parse(controls.resolved);
  const pin = "sha512-" + createHash("sha512").update(tarball).digest("base64");
  assert.equal(
    packages[signedPackageLocation]?.integrity,
    pin,
    "Retained consumer belongs to a different archive",
  );
  const files = await verifiedRuntimeFiles(consumer, controls.digest);
  const prefix = signedPackageLocation + "/";
  const packed = files.filter(
    ([path]) =>
      path.startsWith(prefix) && !path.startsWith(prefix + "node_modules/"),
  );
  const expected = signedInstallationFiles(
    [...candidate.files].map(([path, bytes]) => ({
      path,
      sha256: sha256(bytes),
    })),
  );
  assertInstalledCampaignFiles(packed, expected);
  return { files, dependencies: dependencyPins(packages) };
}

/**
 * Install in caller-owned empty scratch. A saved identity binds the subject
 * unless standalone --like selects different archive bytes. Only identity is
 * public run data.
 */
export async function installSubject(
  { source, name = PACKAGE_NAME, version, archive },
  directory,
  prior,
  intent = "frozen",
) {
  assert.ok(intent === "frozen" || intent === "like", "Invalid subject intent");
  assert.ok(
    name === PACKAGE_NAME &&
      ((source === "npm" && archive === undefined) ||
        (source === "archive" &&
          typeof archive === "string" &&
          archive.endsWith(".tgz"))),
    "Invalid subject coordinate",
  );
  if (source === "npm" || version !== undefined) exactVersion(version);
  if (prior) {
    assert.equal(source, prior.source, "Unexpected saved source");
    assert.equal(name, prior.name, "Unexpected saved name");
    if (source === "npm")
      assert.equal(version, prior.version, "Unexpected saved version");
  }
  assert.equal(
    (await readdir(directory)).length,
    0,
    "Subject scratch must be empty",
  );
  const npm = createRequire(process.env.npm_execpath);
  const bytes =
    source === "npm"
      ? (await registryBytes(npm, directory, name, version)).bytes
      : await readFile(archive);
  const digest = sha256(bytes);
  const replay =
    prior &&
    (intent === "frozen" || source === "npm" || prior.archive === digest);
  if (replay)
    assert.equal(digest, prior.archive, "Package differs from saved plan");
  if (replay || version === undefined) {
    const manifest = JSON.parse(readGzipTarFile(bytes, "package.json"));
    version ??= manifest.version;
    exactVersion(version);
    if (replay) {
      if (source === "archive")
        assert.equal(version, prior.version, "Unexpected saved version");
      assertPackageIdentity(manifest, version);
    }
  }
  if (source === "npm") await checkRegistryDigest(version, digest);
  const fileName = "package.tgz";
  const path = join(directory, fileName);
  await writeFile(path, bytes, { flag: "wx" });
  const inventory = await inspectPackageTarball(path, { name, version });
  const expected = archiveFiles(npm, inventory, "node_modules/owlapi");
  await writeFile(
    join(directory, "candidate-manifest.json"),
    JSON.stringify({
      package: { name, version },
      tarball: { fileName, sha256: digest },
    }),
    { flag: "wx" },
  );
  // Authenticate the full graph before replay. A fresh install obtains its
  // graph from npm first, then passes through the same authentication.
  const authenticate = (pins) =>
    authenticateGraph(
      npm,
      directory,
      inventory.packageMetadata,
      npm("ssri")
        .fromData(bytes, { algorithms: ["sha512"] })
        .toString(),
      pins,
    );
  let graph = replay ? await authenticate(prior.dependencies) : undefined;
  const physicalDirectory = await realpath(directory);
  const { consumerDirectory, packageDirectory } = await installCandidate(
    physicalDirectory,
    physicalDirectory,
    {
      expectedVersion: version,
      consumerLock: graph?.lock,
      measurement: true,
    },
  );
  const controls = await readConsumerControls(consumerDirectory);
  const resolved = JSON.parse(controls.resolved.toString("utf8"));
  const dependencies = dependencyPins(resolved.packages);
  if (replay)
    assert.deepEqual(
      dependencies,
      prior.dependencies,
      "Dependency graph changed",
    );
  else graph = await authenticate(dependencies);
  for (const location of graph.files.keys())
    assert.equal(
      resolved.packages[location].resolved,
      graph.lock.packages[location].resolved,
      "Unexpected dependency URL",
    );

  const admission = await admitInstallation(
    consumerDirectory,
    controls,
    expected,
    graph.lock,
    (location) => graph.files.get(location),
  );
  const { installed } = admission;
  if (replay)
    assert.equal(
      installed,
      prior.installed,
      "Installed content changed for the saved package",
    );
  return {
    runtimeEdges: admission.runtimeEdges,
    controlDigest: admission.controlDigest,
    verify: admission.verify,
    consumerDirectory,
    packageDirectory,
    identity: {
      source,
      name,
      version,
      archive: digest,
      installed,
      dependencies,
    },
  };
}

// Read immutable local objects only. Never invoke checkout filters, export
// substitutions or a shell. The caller selected the exact signed revision.
function sourceGit(args, input) {
  return execFileSync(
    "git",
    ["--no-lazy-fetch", "--no-replace-objects", ...args],
    {
      cwd: fileURLToPath(new URL("../../", import.meta.url)),
      input,
      stdio: "pipe",
      windowsHide: true,
      maxBuffer: 32 * 1024 * 1024,
    },
  );
}

/** Resolve the exact local tree before scheduling. Admission repeats the check. */
export function signedSourceCoordinate(commit) {
  assert.equal(typeof commit, "string");
  assert.match(commit, /^[a-f0-9]{40}$/u);
  assert.ok(
    !Object.keys(process.env).some((name) =>
      /^GIT_(?:DIR|WORK_TREE|COMMON_DIR|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE)$/iu.test(
        name,
      ),
    ),
    "Unexpected source repository override",
  );
  assert.equal(
    sourceGit(["rev-parse", "--verify", commit + "^{commit}"])
      .toString()
      .trim(),
    commit,
    "Unexpected signed revision",
  );
  sourceGit(["verify-commit", commit]);
  const tree = sourceGit(["rev-parse", "--verify", commit + "^{tree}"])
    .toString()
    .trim();
  assert.match(tree, /^[a-f0-9]{40}$/u);
  return { source: "signed-source", commit, tree };
}

function signedTree(commit, tree) {
  assert.equal(typeof tree, "string");
  assert.match(tree, /^[a-f0-9]{40}$/u);
  assert.equal(
    signedSourceCoordinate(commit).tree,
    tree,
    "Unexpected signed tree",
  );
  const bytes = sourceGit(["ls-tree", "-rlz", tree]);
  const entries = new TextDecoder("utf-8", { fatal: true })
    .decode(bytes)
    .split("\0");
  assert.equal(entries.pop(), "");
  const names = new Set();
  return entries.map((entry) => {
    const match = /^(100644|100755) blob ([a-f0-9]{40}) +([0-9]+)\t(.+)$/u.exec(
      entry,
    );
    assert.ok(match, "Expected only regular signed blobs");
    const [, mode, oid, length, path] = match;
    const size = Number(length);
    assert.ok(
      size <= 16 * 1024 * 1024 &&
        !names.has(path.toLowerCase()) &&
        path
          .split("/")
          .every(
            (part) =>
              part &&
              !/[\\:<>|"*?\p{Cc}]|[. ]$/u.test(part) &&
              !/^(?:\.git|node_modules)$/iu.test(part) &&
              !/^(?:con|prn|aux|nul|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])(?:\.|$)/iu.test(
                part,
              ),
          ),
      "Unsafe signed source path or blob size",
    );
    names.add(path.toLowerCase());
    return { path, mode, oid, size };
  });
}

// Batch large trees without retaining the whole export in controller memory.
// Hash the bytes we actually write against each signed Git blob identifier.
async function exportBlobs(entries, root) {
  const files = [];
  for (let start = 0; start < entries.length;) {
    let end = start;
    let size = 0;
    while (end < entries.length && size < 8 * 1024 * 1024)
      size += entries[end++].size + 64;
    const batch = entries.slice(start, end);
    const bytes = sourceGit(
      ["cat-file", "--batch"],
      batch.map(({ oid }) => oid + "\n").join(""),
    );
    let offset = 0;
    for (const entry of batch) {
      const { path, oid, size } = entry;
      const header = oid + " blob " + size + "\n";
      assert.equal(
        bytes.toString("utf8", offset, offset + header.length),
        header,
      );
      offset += header.length;
      const data = bytes.subarray(offset, offset + size);
      offset += size;
      assert.equal(bytes[offset++], 10);
      assert.equal(
        createHash("sha1")
          .update("blob " + size + "\0")
          .update(data)
          .digest("hex"),
        oid,
        "Signed blob mismatch",
      );
      if (root !== undefined) {
        const file = join(root, path);
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, data, { flag: "wx" });
      }
      files.push({ ...entry, sha256: sha256(data) });
    }
    assert.equal(offset, bytes.length);
    start = end;
  }
  return files;
}

/** The signed correction has no runtime packages. Preserve its entire
 * development lock and native patches as evidence without installing tools
 * or granting dev edges to workers. Refuse any other runtime graph. */
async function sourceInputs(root) {
  const read = (file) => readFile(join(root, file));
  const lockBytes = await read("package-lock.json");
  const lock = JSON.parse(lockBytes);
  const manifest = JSON.parse(await read("package.json"));
  const { name, version } = manifest;
  exactVersion(version);
  assertPackageIdentity(manifest, version);
  assertPackageIdentity(lock, version);
  assertPackageIdentity(lock.packages[""], version);
  assert.equal(manifest.exports?.["."], "./index.js");
  assert.equal(manifest.type, "module");
  for (const pkg of [manifest, lock.packages[""]]) {
    for (const field of [
      "dependencies",
      "optionalDependencies",
      "peerDependencies",
      "bundledDependencies",
      "bundleDependencies",
      "workspaces",
    ])
      assert.equal(
        pkg[field],
        undefined,
        "Unsupported signed runtime dependencies",
      );
  }
  assert.deepEqual(manifest.devDependencies, lock.packages[""].devDependencies);
  const pins = dependencyPins(lock.packages);
  const locations = validatePins(pins);
  assert.equal(locations.size, Object.keys(lock.packages).length - 1);
  for (const [dependency, range] of Object.entries(
    manifest.devDependencies ?? {},
  )) {
    const pin = locations.get("node_modules/" + dependency);
    assert.ok(
      pin && !pin.name && npmSemver.satisfies(pin.version, range),
      "Missing or incompatible signed development pin",
    );
  }
  indexRegistryOccurrences(lock.packages);
  const patches = readReleaseSourcePatches(manifest, lock, true);
  const targets = new Set(Object.keys(manifest.patchedDependencies ?? {}));
  assert.equal(lock.packages[""].patched, undefined, "Unexpected root patch");
  for (const [location, pin] of locations) {
    const pkg = lock.packages[location];
    assert.ok(
      pkg.dev === true && !pkg.link && !pkg.inBundle,
      "Expected only locked dev dependencies",
    );
    const key = (pin.name ?? pin.slots.at(-1)) + "@" + pin.version;
    assert.equal(
      pkg.patched?.path,
      manifest.patchedDependencies?.[key],
      "Wrong signed patch target",
    );
    targets.delete(key);
  }
  assert.equal(targets.size, 0, "Missing signed patch target");
  for (const [path, integrity] of patches)
    verifySha512Sri(await read(path), integrity);
  const sourceNode = (await read(".node-version")).toString().trim();
  exactVersion(sourceNode);
  return {
    lockBytes,
    pins,
    identity: {
      name,
      version,
      sourceNode,
      node: process.versions.node,
      packageLockSha256: sha256(lockBytes),
      developmentPinsSha256: comparisonIdentity(pins),
      patches: [...patches],
      dependencies: [],
    },
  };
}

/** For signed scheduled loads. The runner supplies a
 * separate empty sibling per slot. Never pack a tree or run package scripts.
 * Retain evidence privately and put only its compact identity in the plan. */
export async function admitSignedSource(coordinate, directory, prior) {
  return signedInstallation(coordinate, directory, prior, false);
}

/** Rebuild the byte oracle from Git on drain, without modifying the export. */
export async function reopenSignedSource(coordinate, directory, prior) {
  assert.equal(prior?.source, "signed-source");
  return signedInstallation(coordinate, directory, prior, true);
}

async function signedInstallation(coordinate, directory, prior, reopen) {
  const { source, commit, tree } = coordinate;
  assert.deepEqual(
    coordinate,
    { source: "signed-source", commit, tree },
    "Invalid signed source coordinate",
  );
  const pin = new URL("../../.node-version", import.meta.url);
  assert.equal(
    process.versions.node,
    (await readFile(pin, "utf8")).trim(),
    "Unexpected measurement Node",
  );
  const consumerDirectory = join(await realpath(directory), "consumer");
  if (!reopen)
    assert.equal(
      (await readdir(directory)).length,
      0,
      "Subject scratch must be empty",
    );
  const entries = signedTree(commit, tree);
  for (const required of [
    "package.json",
    "package-lock.json",
    "index.js",
    ".node-version",
  ])
    assert.ok(
      entries.some(({ path }) => path === required),
      "Missing source entry " + required,
    );
  const location = signedPackageLocation;
  const packageDirectory = join(consumerDirectory, location);
  if (!reopen) await mkdir(consumerDirectory);
  const files = await exportBlobs(
    entries,
    reopen ? undefined : packageDirectory,
  );
  const expected = signedInstallationFiles(files);
  const retained = reopen && (await readConsumerControls(consumerDirectory));
  if (retained)
    assertInstalledCampaignFiles(
      await verifiedRuntimeFiles(consumerDirectory, retained.digest),
      expected,
    );
  const inputs = await sourceInputs(packageDirectory);
  const sourceSha256 = comparisonIdentity(files);
  const { name, version } = inputs.identity;
  // Private controls for the existing runtime index. Neither the source
  // lock nor these controls are a consumer tarball or an npm resolution.
  const packages = {
    [location]: { name, version, source, commit, tree, sourceSha256 },
  };
  const control = async (file, value) => {
    const path = join(consumerDirectory, file);
    const bytes = Buffer.from(JSON.stringify(value));
    if (reopen)
      assert.ok(
        bytes.equals(await readFile(path)),
        "Changed signed consumer control",
      );
    else await writeFile(path, bytes, { flag: "wx" });
  };
  await control("package.json", {
    name: "owlapi-signed-source",
    private: true,
    type: "module",
    dependencies: { owlapi: "npm:" + name + "@" + version },
  });
  await control("package-lock.json", { packages });
  await control("node_modules/.package-lock.json", { packages });
  const controls = await readConsumerControls(consumerDirectory);
  assert.deepEqual(JSON.parse(controls.hidden), { packages });
  assert.deepEqual(JSON.parse(controls.resolved), { packages });
  if (retained) assert.equal(controls.digest, retained.digest);
  const admission = await admitInstallation(
    consumerDirectory,
    controls,
    expected,
    { packages },
    () => assert.fail("Unexpected signed runtime dependency"),
  );
  const identity = {
    source,
    commit,
    tree,
    sourceSha256,
    ...inputs.identity,
    installed: admission.installed,
  };
  if (prior)
    assert.ok(
      jsonEquals(identity, prior),
      "Signed source differs from saved plan",
    );
  return {
    consumerDirectory,
    packageDirectory,
    runtimeEdges: admission.runtimeEdges,
    controlDigest: admission.controlDigest,
    identity,
    evidence: { files, lock: inputs.lockBytes, developmentPins: inputs.pins },
    async verify() {
      assert.deepEqual(
        signedTree(commit, tree),
        entries,
        "Signed tree changed",
      );
      return admission.verify();
    },
  };
}

/** The approved omit-dev install keeps one tracked file: dependency as
 * metadata only. It must not be a worker edge, link or registry archive. */
export function webVowlProductionPackages(manifest, lock, hidden, vendor) {
  const metadata = "tooling/vendor/deepmerge";
  const omitted = "node_modules/deepmerge";
  assert.equal(manifest.devDependencies.deepmerge, "file:" + metadata);
  assert.equal(manifest.overrides.deepmerge, "$deepmerge");
  assert.deepEqual(lock.packages[omitted], { resolved: metadata, link: true });
  assert.equal(vendor.name, "@hadden-industries/webvowl-deepmerge");
  assert.equal(vendor.private, true);
  assert.deepEqual(lock.packages[metadata], {
    name: vendor.name,
    version: vendor.version,
    dev: true,
    license: vendor.license,
  });
  const expected = Object.fromEntries(
    Object.entries(lock.packages).filter(
      ([location, entry]) => location && location !== omitted && !entry.dev,
    ),
  );
  assert.deepEqual(
    hidden,
    {
      name: lock.name,
      version: lock.version,
      lockfileVersion: 3,
      requires: true,
      packages: { ...expected, [metadata]: lock.packages[metadata] },
    },
    "Unexpected production installation lock",
  );
  assert.deepEqual(expected["node_modules/vowl"], {
    resolved: "packages/vowl",
    link: true,
  });
  assert.equal(expected["node_modules/owlapi"]?.name, PACKAGE_NAME);
  return expected;
}

/** Authenticate the chosen pinned application, never a caller's inventory.
 * Replay only local cache objects against the independent Git lock. */
export async function admitWebVowlInstallation(
  web,
  cache = process.env.npm_config_cache,
) {
  const sources = await applicationSources(web);
  assert.ok(cache && isAbsolute(cache), "Missing local WebVOWL npm cache");
  const npm = createRequire(process.env.npm_execpath);
  const controls = await readConsumerControls(web);
  const { lock, capture } = sources;
  const lockSha256 = sha256(controls.resolved);
  assert.equal(lockSha256, sources.files.get("package-lock.json"));
  const manifest = JSON.parse(await capture("package.json"));
  const workspace = "packages/vowl";
  const member = JSON.parse(await capture(workspace + "/package.json"));
  const link = "node_modules/vowl";
  const subject = "node_modules/owlapi";
  assert.equal(manifest.name, "webvowl");
  assert.equal(member.name, "vowl");
  assert.deepEqual(manifest.workspaces, [workspace]);
  for (const [location, pkg] of [
    ["", manifest],
    [workspace, member],
  ]) {
    assert.ok(pkg.private && pkg.type === "module");
    for (const field of [
      "version",
      "dependencies",
      "devDependencies",
      "optionalDependencies",
      "peerDependencies",
      "workspaces",
    ])
      assert.deepEqual(lock.packages[location][field], pkg[field]);
  }
  assert.equal(lock.name, manifest.name);
  assert.equal(lock.version, manifest.version);
  assert.equal(lock.lockfileVersion, 3);
  assert.equal(lock.requires, true);
  const vendor = JSON.parse(
    await capture("tooling/vendor/deepmerge/package.json"),
  );
  const present = webVowlProductionPackages(
    manifest,
    lock,
    JSON.parse(controls.hidden),
    vendor,
  );
  const registry = { ...present };
  delete registry[link];
  delete registry[workspace];
  validatePins(dependencyPins(registry));
  indexRegistryOccurrences(registry);
  const locations = Object.keys(registry).sort();
  for (const location of locations) {
    const entry = registry[location];
    const name = entry.name ?? location.split("node_modules/").at(-1);
    exactVersion(entry.version);
    assert.ok(!entry.link && !entry.inBundle && !entry.patched && !entry.dev);
    assert.equal(
      entry.resolved,
      NPM_REGISTRY +
        name +
        "/-/" +
        name.split("/").at(-1) +
        "-" +
        entry.version +
        ".tgz",
    );
  }
  const scratch = await mkdtemp(join(tmpdir(), "owlapi-web-"));
  const archive = join(scratch, "package.tgz");
  const expected = [];
  try {
    for (const location of locations) {
      const entry = registry[location];
      const name = entry.name ?? location.split("node_modules/").at(-1);
      const bytes = await npm("cacache").get.byDigest(
        join(cache, "_cacache"),
        entry.integrity,
      );
      verifySha512Sri(bytes, entry.integrity);
      if (location === subject)
        await checkRegistryDigest(entry.version, sha256(bytes));
      await writeFile(archive, bytes);
      const inspected = await inspectPackageTarball(archive, {
        name,
        version: entry.version,
      });
      for (const pair of archiveFiles(npm, inspected, location))
        expected.push(pair);
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  const inventory = () => webVowlRuntimeFiles(web, locations, controls.digest);
  const files = await inventory();
  const installed = assertInstalledCampaignFiles(files, expected);
  const { runtimeEdges, recheck } = await verifyWebVowlResolution(web, present);
  const original = [...sources.files];
  for (const value of [files, runtimeEdges]) {
    for (const item of value) Object.freeze(item);
    Object.freeze(value);
  }
  return Object.freeze({
    consumerDirectory: web,
    lockSha256,
    installed,
    files,
    runtimeEdges,
    sources,
    async verify() {
      const current = await applicationSources(web);
      assert.equal(current.contract, sources.contract);
      assert.deepEqual([...current.files], original);
      const digest = assertInstalledCampaignFiles(await inventory(), expected);
      await recheck();
      return digest;
    },
  });
}

/** Reopen a measured candidate without replacing its original consumer lock.
 * Only installed occurrences need archives. Never refresh the npm cache here. */
export async function admitInstalledCandidate(
  consumerDirectory,
  controls,
  path,
  coordinate,
  cache = process.env.npm_config_cache,
) {
  exactVersion(coordinate.version);
  assertPackageIdentity(coordinate, coordinate.version);
  const npm = createRequire(process.env.npm_execpath);
  const inventory = await inspectPackageTarball(path, coordinate);
  const expected = archiveFiles(npm, inventory, "node_modules/owlapi");
  const lock = JSON.parse(controls.resolved);
  const pins = validatePins(dependencyPins(lock.packages));
  let scratch;
  try {
    return await admitInstallation(
      consumerDirectory,
      controls,
      expected,
      lock,
      async (location) => {
        const { name, slots, version, integrity } = pins.get(location);
        assert.ok(cache, "Missing npm cache for candidate authentication");
        const data = await npm("cacache").get.byDigest(
          join(cache, "_cacache"),
          integrity,
        );
        scratch ??= await mkdtemp(join(tmpdir(), "owlapi-candidate-"));
        const file = join(scratch, "dependency.tgz");
        await writeFile(file, data);
        const inspected = await inspectPackageTarball(file, {
          name: name ?? slots.at(-1),
          version,
        });
        return archiveFiles(npm, inspected, location);
      },
    );
  } finally {
    if (scratch) await rm(scratch, { recursive: true, force: true });
  }
}

/** Both fresh and retained installations need the same byte and lookup proof. */
async function admitInstallation(
  consumerDirectory,
  controls,
  expected,
  pinnedLock,
  dependencyFiles,
) {
  // npm's hidden lock describes the installed tree, excluding skipped optional
  // dependencies. Only use it to locate occurrences, never as the byte oracle.
  const lock = JSON.parse(controls.hidden.toString("utf8"));
  const subject = "node_modules/owlapi";
  if (pinnedLock.packages[subject].source === "signed-source")
    assert.deepEqual(lock.packages[subject], pinnedLock.packages[subject]);
  else
    assert.equal(
      lock.packages[subject]?.integrity,
      pinnedLock.packages[subject].integrity,
      "Unexpected subject integrity",
    );
  for (const [location, entry] of Object.entries(pinnedLock.packages)) {
    if (location && !entry.optional)
      assert.ok(
        Object.hasOwn(lock.packages, location),
        "Missing required installed dependency: " + location,
      );
  }
  for (const [location, entry] of Object.entries(lock.packages)) {
    if (location === "node_modules/owlapi" || !location) continue;
    const pinned = pinnedLock.packages[location];
    assert.ok(pinned, "Unrecorded installed dependency");
    for (const field of ["version", "integrity", "resolved"])
      assert.equal(
        entry[field],
        pinned[field],
        "Installed dependency differs from lock",
      );
    assert.equal(
      entry.name ?? location.split("node_modules/").at(-1),
      pinned.name ?? location.split("node_modules/").at(-1),
    );
    for (const pair of await dependencyFiles(location)) expected.push(pair);
  }

  const controlDigest = controls.digest;
  const verifyFiles = async () =>
    assertInstalledCampaignFiles(
      await verifiedRuntimeFiles(consumerDirectory, controlDigest),
      expected,
    );
  const installed = await verifyFiles();
  // Only authenticated manifests can define the graph. Ancestor lookups can
  // change independently of the files inside the consumer.
  const { runtimeEdges, recheck } = await verifyResolution(
    consumerDirectory,
    lock.packages,
  );
  return {
    runtimeEdges,
    controlDigest,
    installed,
    async verify() {
      const digest = await verifyFiles();
      await recheck();
      return digest;
    },
  };
}

/** Map archive paths to the actual alias or nested dependency location. */
function archiveFiles(
  npm,
  { archiveRoot, entries, packageMetadata },
  location,
) {
  for (const field of [
    "dependencies",
    "optionalDependencies",
    "peerDependencies",
  ]) {
    for (const [dependency, spec] of Object.entries(
      packageMetadata[field] ?? {},
    )) {
      assert.ok(
        typeof spec === "string" &&
          npm("npm-package-arg").resolve(dependency, spec).registry,
        "Expected a registry dependency",
      );
    }
  }
  const files = entries
    .filter((entry) => entry.type === "FILE")
    .map(({ path, sha256 }) => [
      location + "/" + path.slice(archiveRoot.length + 1),
      sha256,
    ]);
  // Embedded graphs could replace the authenticated registry selection.
  assert.ok(
    !files.some(
      ([file]) =>
        file === location + "/npm-shrinkwrap.json" ||
        file.startsWith(location + "/node_modules/"),
    ),
    "Unsupported embedded dependency graph",
  );
  return files;
}

/** Rebuild npm's transient lock solely from byte-verified package manifests. */
async function authenticateGraph(npm, directory, manifest, integrity, pins) {
  const entries = {};
  const files = new Map();
  for (const [location, pin] of validatePins(pins)) {
    const name = pin.name ?? pin.slots.at(-1);
    const { version, integrity } = pin;
    const { bytes, tarball } = await registryBytes(
      npm,
      directory,
      name,
      version,
      integrity,
    );
    const file = join(directory, "dependency.tgz");
    await writeFile(file, bytes);
    const inspected = await inspectPackageTarball(file, { name, version });
    files.set(location, archiveFiles(npm, inspected, location));
    const entry = { name, version, integrity, resolved: tarball };
    for (const field of [
      "dependencies",
      "optionalDependencies",
      "peerDependencies",
      "peerDependenciesMeta",
      "os",
      "cpu",
      "libc",
      "engines",
      "license",
    ]) {
      if (Object.hasOwn(inspected.packageMetadata, field))
        entry[field] = inspected.packageMetadata[field];
    }
    entries[location] = entry;
  }
  const lock = pinnedConsumerLock({ manifest, entries }, integrity);
  if (manifest.peerDependenciesMeta)
    lock.packages["node_modules/owlapi"].peerDependenciesMeta =
      manifest.peerDependenciesMeta;
  checkPinnedGraph(npm, directory, lock);
  return { lock, files };
}

/** Authenticate against the public registry even when the install used a local cache. */
async function registryBytes(npm, directory, name, version, expectedIntegrity) {
  exactVersion(version);
  const spec = npm("npm-package-arg").resolve(name, version);
  assert.ok(
    spec.type === "version" && spec.name === name,
    "Expected a registry package coordinate",
  );
  const options = {
    registry: NPM_REGISTRY,
    cache:
      process.env.npm_config_offline === "true" && process.env.npm_config_cache
        ? join(process.env.npm_config_cache, "_cacache")
        : join(directory, "cache"),
    offline: process.env.npm_config_offline === "true",
    ignoreScripts: true,
  };
  const pacote = npm("pacote");
  const manifest = await pacote.manifest(spec, options);
  assert.equal(manifest.name, name);
  assert.equal(manifest.version, version);
  const { tarball, integrity } = manifest.dist;
  if (expectedIntegrity !== undefined) {
    assert.equal(
      expectedIntegrity,
      integrity,
      "Unexpected dependency integrity",
    );
    const url = new URL(tarball);
    assert.ok(
      tarball.startsWith(NPM_REGISTRY) &&
        !url.search &&
        !url.hash &&
        url.pathname.startsWith("/" + name + "/-/") &&
        url.href === tarball,
      "Expected a public registry dependency",
    );
  } else assertRegistryTarballUrl(tarball);
  assert.match(integrity, /^sha512-/u);
  const bytes = await pacote.tarball(tarball, { ...options, integrity });
  assert.ok(
    npm("ssri").checkData(bytes, integrity),
    "Registry archive integrity mismatch",
  );
  return { bytes, tarball };
}
