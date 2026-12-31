import assert from "node:assert/strict";
import {
  lstat,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { npmSemver } from "../../scripts/npm-semver.mjs";
import {
  assertPackageIdentity,
  assertRegistryTarballUrl,
  NPM_REGISTRY,
  PACKAGE_NAME,
} from "../../scripts/package-identity.mjs";
import { readGzipTarFile } from "../../scripts/release-artifacts.mjs";
import {
  assertInstalledCampaignFiles,
  pinnedConsumerLock,
} from "../owlapi-reference/comparison-campaign.mjs";
import {
  comparisonIdentity,
  sha256,
} from "../owlapi-reference/comparison-evidence.mjs";
import {
  captureSourceIdentity,
  installCandidate,
} from "../owlapi-reference/comparison-subject.mjs";
import {
  readConsumerControls,
  verifiedRuntimeFiles,
} from "./runtime-index.mjs";
import { inspectPackageTarball } from "../third-party-evidence/archive-evidence.mjs";
import { verifyResolution } from "./resolution.mjs";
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
  if (source === "npm") {
    const support = JSON.parse(
      await readFile(
        new URL("../../docs/release/support-designation.json", import.meta.url),
        "utf8",
      ),
    );
    if (version === support.stable)
      assert.equal(
        digest,
        support.tarballSha256,
        "Stable npm archive digest mismatch",
      );
  }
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

/** Reopen a measured candidate without replacing its original consumer lock.
 * Only installed occurrences need archives. Never refresh the npm cache here. */
export async function admitInstalledCandidate(
  consumerDirectory,
  controls,
  path,
  coordinate,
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
        assert.ok(
          process.env.npm_config_cache,
          "Missing npm cache for candidate authentication",
        );
        const data = await npm("cacache").get.byDigest(
          join(process.env.npm_config_cache, "_cacache"),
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
