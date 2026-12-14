import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { cpus } from "node:os";
import { basename, dirname, join, posix, resolve } from "node:path";
import { readControllerBlob } from "../../scripts/release-controller-blob.mjs";
import { readGzipTarEntries } from "../../scripts/release-artifacts.mjs";
import {
  inspectPackageTarball,
  materializePackageForScan,
} from "../third-party-evidence/archive-evidence.mjs";
import {
  acquireComparisonLock,
  comparisonIdentity,
  publishComparisonJson,
  sha256,
} from "./comparison-evidence.mjs";
import { comparisonMeasurementHost } from "./comparison-performance.mjs";
import {
  archivedReportPath,
  reportDirectoryPath,
  reportFiles,
} from "./comparison-report-git.mjs";
import {
  publishPinnedBytes,
  verifyPinnedFile,
} from "./comparison-fixtures.mjs";
import { retainedDependencyGraphIdentity } from "./comparison-release-evidence.mjs";
import {
  assertSourceQualificationOutputDirectory,
  installCandidate,
  installedContentFiles,
} from "./comparison-subject.mjs";

const keyPattern = /^[a-f0-9]{40}$/u;
const readJson = async (file) => JSON.parse(await readFile(file, "utf8"));

function git(repository, args, opts = {}) {
  return execFileSync(
    "git",
    ["--no-replace-objects", "--no-lazy-fetch", ...args],
    {
      cwd: repository,
      windowsHide: true,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      ...opts,
    },
  );
}

/** Use a reachable tree at the acquisition revision, including pre-migration checkouts. */
export function currentReportTree(repository, revision = "HEAD") {
  const row = git(repository, [
    "ls-tree",
    revision,
    "--",
    reportDirectoryPath,
  ]).trim();
  if (!row) return null;
  const tree = row.split(/\s+/u)[2];
  const leaves = git(repository, [
    "ls-tree",
    "--name-only",
    "-z",
    tree,
    "--",
    ...reportFiles,
  ])
    .split("\0")
    .filter(Boolean);
  if (leaves.length) {
    assert.equal(
      leaves.length,
      reportFiles.length,
      "Incomplete committed comparison report",
    );
    return tree;
  }
  const previous = git(repository, [
    "ls-tree",
    tree,
    "--",
    basename(archivedReportPath),
  ]).trim();
  return previous ? previous.split(/\s+/u)[2] : null;
}

/** Resolve the effective Git subject before the native launcher starts. */
export function currentComparisonRevision(repository) {
  return git(repository, ["rev-parse", "HEAD"]).trim();
}

/** Identify repeat acquisitions within one campaign without publishing a machine identifier. */
async function campaignMeasurementHost(workspace) {
  const facts = {
    ...comparisonMeasurementHost(),
    cpuModel: cpus()[0]?.model ?? null,
  };
  let machine;
  let boot;
  try {
    if (process.platform === "win32") {
      const reg = join(process.env.SystemRoot, "System32", "reg.exe");
      const value = execFileSync(
        reg,
        [
          "query",
          "HKLM\\SOFTWARE\\Microsoft\\Cryptography",
          "/v",
          "MachineGuid",
        ],
        { encoding: "utf8", windowsHide: true },
      );
      machine = /MachineGuid\s+REG_SZ\s+([a-f0-9-]{36})/iu.exec(value)?.[1];
      const powershell = join(
        process.env.SystemRoot,
        "System32",
        "WindowsPowerShell",
        "v1.0",
        "powershell.exe",
      );
      boot = execFileSync(
        powershell,
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "(Get-CimInstance Win32_OperatingSystem).LastBootUpTime.ToUniversalTime().Ticks",
        ],
        { encoding: "utf8", windowsHide: true, timeout: 5000 },
      ).trim();
      if (!/^\d+$/u.test(boot)) boot = undefined;
    } else if (process.platform === "linux") {
      machine = (await readFile("/etc/machine-id", "utf8")).trim();
      boot = (await readFile("/proc/sys/kernel/random/boot_id", "utf8")).trim();
    }
  } catch {
    /* A same-execution comparison still has a common host. */
  }
  if (!machine) return facts;
  const file = join(workspace, "measurement-cohort.json");
  try {
    await publishComparisonJson(workspace, "measurement-cohort.json", {
      salt: randomUUID(),
    });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  const { salt } = await readJson(file);
  assert.match(salt, /^[0-9a-f-]{36}$/u);
  return {
    ...facts,
    cohort: createHmac("sha256", salt).update(machine).digest("hex"),
    ...(boot
      ? {
          bootCohort: createHmac("sha256", salt)
            .update("boot:" + boot)
            .digest("hex"),
        }
      : {}),
  };
}

/** Match the host facts that the pilot could attest. */
export function matchingPilotHost(host, pilot) {
  if (!host || !pilot.host || (pilot.timingEligible && !host.cohort))
    return false;
  const comparable = { ...host };
  if (!pilot.timingEligible)
    for (const key of ["cohort", "bootCohort"])
      if (!Object.hasOwn(pilot.host, key)) delete comparable[key];
  return comparisonIdentity(comparable) === comparisonIdentity(pilot.host);
}

/** Resolve the attempt for both the worker and the launcher, including pre-admission refusal. */
export function comparisonCampaignPaths(environment, repository) {
  const workspace = resolve(
    repository,
    environment.campaignDirectory ?? ".release/java-js-comparison",
  );
  assertSourceQualificationOutputDirectory(repository, workspace);
  const name = environment.campaignAttempt;
  if (name)
    assert.ok(
      /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/u.test(name),
      "Invalid campaign attempt name",
    );
  if (name && environment.outputDirectory)
    throw Error("Select --attempt or --output for a campaign");
  const output =
    environment.outputDirectory ??
    (name ? join(workspace, "runs", name) : undefined);
  if (output) assertSourceQualificationOutputDirectory(repository, output);
  return { workspace, name, output };
}

/** Project dependency patch scope from the selected lock, independent of the installed tree. */
export function campaignToolchain(repository, commit, installed) {
  const lock = JSON.parse(
    readControllerBlob(commit, "package-lock.json", repository),
  );
  const manifest = JSON.parse(
    readControllerBlob(commit, "package.json", repository),
  );
  const npm = process.env.npm_execpath
    ? createRequire(resolve(process.env.npm_execpath))("../package.json")
        .version
    : null;
  const patchedDependencies = Object.entries(manifest.patchedDependencies ?? {})
    .map(([dependency, path]) => {
      const separator = dependency.lastIndexOf("@");
      const name = dependency.slice(0, separator);
      const version = dependency.slice(separator + 1);
      const entries = Object.entries(lock.packages).filter(
        ([location, entry]) =>
          (location === "node_modules/" + name ||
            location.endsWith("/node_modules/" + name)) &&
          entry.version === version,
      );
      return {
        dependency,
        scope: entries.some(([, entry]) => !entry.dev)
          ? "runtime"
          : entries.length
            ? "development"
            : "unknown",
        sha256: sha256(readControllerBlob(commit, path, repository)),
        appliedToCandidate:
          !installed && entries.some(([, entry]) => Boolean(entry.patched)),
      };
    })
    .sort((a, b) => a.dependency.localeCompare(b.dependency, "en"));
  return { node: process.version, npm, patchedDependencies };
}

/** Route report work through the existing comparator using checkout-local, ignored storage. */
export async function campaignEnvironment(request, environment, repository) {
  if (!environment.campaignDirectory && !environment.campaignAttempt) {
    if (
      environment.campaignPacked ||
      environment.campaignLock ||
      environment.campaignRevision
    )
      throw Error(
        "Select --attempt or --campaign for a Git-pinned report subject",
      );
    return environment;
  }
  assert.ok(
    ["paired-corpus", "api-benchmarks", "api-semantics"].includes(
      request.suite,
    ),
    "A report campaign requires a shared ontology or API benchmark suite",
  );
  assert.ok(
    environment.registryVersion === undefined,
    "Public registry qualification retains its separate consumer",
  );
  const { workspace, name, output } = comparisonCampaignPaths(
    environment,
    repository,
  );
  const options = {
    ...environment,
    campaignDirectory: workspace,
    cacheDirectory: environment.cacheDirectory ?? join(workspace, "cache"),
    javaBuildCacheDirectory:
      environment.javaBuildCacheDirectory ?? join(workspace, "java-helpers"),
    outputDirectory: request.action === "prepare" && name ? undefined : output,
  };
  if (request.suite === "api-benchmarks") options.benchmarkMode ??= "live";
  if (request.action === "list") return options;
  if (["run", "verify"].includes(request.action))
    assert.ok(output, "Select a campaign --attempt or an explicit --output");
  if (request.action !== "verify") {
    await mkdir(workspace, { recursive: true });
    if (name) await mkdir(join(workspace, "runs"), { recursive: true });
  }
  assert.equal(
    await realpath(workspace),
    workspace,
    "Campaign workspace must be a real directory",
  );
  const head = currentComparisonRevision(repository);
  const commit = environment.campaignRevision ?? head;
  assert.match(commit, keyPattern);
  options.campaignRevision = commit;
  if (environment.campaignPacked) {
    assert.ok(
      !environment.candidateDirectory,
      "Select one packed subject source",
    );
    options.candidateDirectory = await packCampaignCheckout(
      workspace,
      repository,
      commit,
      request.action === "verify",
    );
  }
  if (request.action === "run") {
    options.campaignBinding = {
      sourceCommit: commit,
      harnessCommit: head,
      startedAt: new Date().toISOString(),
      predecessor: currentReportTree(repository),
      host: await campaignMeasurementHost(workspace),
    };
  } else if (request.action === "verify") {
    assert.ok(output, "A campaign verification needs the original attempt");
    const name =
      request.suite === "paired-corpus"
        ? "attempt.json"
        : request.suite === "api-benchmarks"
          ? "benchmarks.json"
          : "api-semantics.json";
    const raw = await readJson(join(output, name));
    options.campaignBinding =
      raw.protocols?.reportCampaign ?? raw.subject?.reportCampaign;
    assert.ok(
      options.campaignBinding &&
        options.campaignBinding.sourceCommit === commit,
      "Campaign revision differs from the original run",
    );
  }
  return options;
}

async function packCampaignCheckout(workspace, repository, commit, verifyOnly) {
  const parent = join(workspace, "packed"),
    destination = join(parent, commit);
  const existing = await lstat(
    join(destination, "candidate-manifest.json"),
  ).catch((e) => {
    if (e.code !== "ENOENT") throw e;
  });
  if (existing) {
    assert.ok(existing.isFile());
    return destination;
  }
  if (verifyOnly) throw Error("The captured campaign package is missing");
  assert.ok(process.env.npm_execpath, "Run package acquisition through npm");
  await mkdir(parent, { recursive: true });
  const pending = await mkdtemp(join(parent, commit + ".pending-"));
  try {
    const output = execFileSync(
      process.execPath,
      [
        process.env.npm_execpath,
        "pack",
        "--ignore-scripts",
        "--json",
        "--pack-destination",
        pending,
      ],
      {
        cwd: repository,
        encoding: "utf8",
        windowsHide: true,
        maxBuffer: 8 * 1024 * 1024,
      },
    );
    const records = JSON.parse(output),
      record = Array.isArray(records) ? records[0] : Object.values(records)[0];
    assert.ok(
      record && basename(record.filename) === record.filename,
      "Unsafe packed candidate filename",
    );
    const bytes = await readFile(join(pending, record.filename));
    await verifyPackedCommit(repository, commit, bytes);
    await publishCampaignRecord(pending, "candidate-manifest.json", {
      schemaVersion: 2,
      sourceState: "GIT_PINNED_CAMPAIGN",
      package: { name: record.name, version: record.version },
      tarball: {
        fileName: record.filename,
        bytes: bytes.length,
        sha256: sha256(bytes),
        integrity: record.integrity,
      },
    });
    try {
      await rename(pending, destination);
    } catch (e) {
      if (!["EEXIST", "ENOTEMPTY", "EPERM"].includes(e.code)) throw e;
      await readJson(join(destination, "candidate-manifest.json"));
    }
    return destination;
  } finally {
    if (dirname(pending) === parent)
      await rm(pending, { recursive: true, force: true });
  }
}

/** Read npm's own virtual dependency edges. Only runtime-reachable locked occurrences enter a report subject. */
export async function pinnedCampaignDependencies(repository, commit) {
  assert.match(commit, keyPattern);
  const sourceLock = readControllerBlob(
      commit,
      "package-lock.json",
      repository,
    ),
    manifestBytes = readControllerBlob(commit, "package.json", repository);
  assert.ok(
    (await readFile(join(repository, "package-lock.json"))).equals(sourceLock),
    "Checkout dependency lock differs from the selected Git revision",
  );
  assert.ok(
    (await readFile(join(repository, "package.json"))).equals(manifestBytes),
    "Checkout manifest differs from the selected Git revision",
  );
  assert.ok(
    process.env.npm_execpath,
    "Run the campaign through npm to select its resolver",
  );
  const npm = createRequire(resolve(process.env.npm_execpath)),
    Arborist = npm("@npmcli/arborist");
  const tree = await new Arborist({ path: repository }).loadVirtual(),
    queue = [tree],
    visited = new Set([tree]),
    entries = {},
    edges = [];
  const lock = JSON.parse(sourceLock),
    manifest = JSON.parse(manifestBytes);
  for (let i = 0; i < queue.length; i++) {
    for (const edge of queue[i].edgesOut.values()) {
      if (edge.type === "dev") continue;
      edges.push({
        from: queue[i].location,
        name: edge.name,
        to: edge.to?.location ?? null,
      });
      if (!edge.to && edge.optional) continue;
      assert.ok(
        edge.to && edge.valid && !edge.to.isLink,
        "Unresolved or linked Git-pinned runtime dependency " + edge.name,
      );
      if (visited.has(edge.to)) continue;
      visited.add(edge.to);
      queue.push(edge.to);
      const location = edge.to.location,
        entry = lock.packages[location];
      assert.ok(
        location.startsWith("node_modules/") &&
          !location.split("/").includes("..") &&
          entry?.version,
        "Invalid Git lock occurrence",
      );
      entries[location] = { ...entry };
      delete entries[location].dev;
      delete entries[location].devOptional;
    }
  }
  return {
    manifest,
    entries,
    edges,
    lockSha256: sha256(sourceLock),
    npmVersion: npm("../package.json").version,
  };
}

async function checkInstalledRuntime(directory, entries) {
  const hidden = await readJson(
      join(directory, "node_modules", ".package-lock.json"),
    ),
    locations = [];
  for (const [location, entry] of Object.entries(entries)) {
    let installed;
    try {
      installed = await readJson(join(directory, location, "package.json"));
    } catch (error) {
      if (error.code === "ENOENT" && entry.optional) continue;
      throw error;
    }
    assert.equal(
      installed.version,
      entry.version,
      "Installed runtime version changed at " + location,
    );
    assert.equal(
      hidden.packages[location]?.integrity,
      entry.integrity,
      "Installed runtime archive differs at " + location,
    );
    locations.push(location);
  }
  return locations;
}

/** Verify the physical lookup locations as well as the versions that Arborist resolved from the committed lock. */
export async function assertCampaignResolutions(repository, edges, present) {
  const seen = new Map();
  const root = await realpath(repository);
  for (const { from, name, to } of edges) {
    if (from.startsWith("node_modules/") && present && !present.has(from))
      continue;
    let found = null;
    for (const search of createRequire(
      join(repository, from, "package.json"),
    ).resolve.paths(name + "/package.json") ?? []) {
      const path = join(search, name);
      if (!seen.has(path))
        seen.set(
          path,
          await realpath(path).catch((e) => {
            if (e.code === "ENOENT") return null;
            throw e;
          }),
        );
      if (seen.get(path)) {
        found = seen.get(path);
        break;
      }
    }
    assert.equal(
      found,
      to === null || (present && !present.has(to)) ? null : resolve(root, to),
      "Runtime dependency resolves outside the pinned occurrence: " +
        name +
        " from " +
        from,
    );
  }
}

const archiveInventories = new WeakMap();
const runtimeInventoryKey = ({ integrity, patched }) =>
  `${integrity}\0${patched?.integrity ?? ""}`;
/** Compare the installed bytes with the integrity-checked npm archives without creating a second installation. */
async function verifySourceRuntime(repository, locked, locations, options) {
  const present = new Set(locations);
  await assertCampaignResolutions(repository, locked.edges, present);
  for (const parent of present) {
    const modules = parent + "/node_modules";
    const children = await readdir(join(repository, modules), {
      withFileTypes: true,
    }).catch((e) => {
      if (e.code === "ENOENT") return [];
      throw e;
    });
    for (const child of children) {
      if (child.name === ".bin" && child.isDirectory()) continue;
      const placement = modules + "/" + child.name;
      if (child.name.startsWith("@") && child.isDirectory()) {
        for (const scoped of await readdir(join(repository, placement)))
          assert.ok(
            present.has(placement + "/" + scoped),
            "Unpinned nested runtime package at " + placement + "/" + scoped,
          );
      } else
        assert.ok(
          present.has(placement),
          "Unpinned nested runtime package at " + placement,
        );
    }
  }
  const callers = new Set(
    git(repository, [
      "ls-files",
      "--cached",
      "--others",
      "--exclude-standard",
      "-z",
    ])
      .split("\0")
      .filter(
        (path) =>
          /\.(?:mjs|cjs|js)$/u.test(path) &&
          packingInput(locked.manifest, path),
      )
      .map((path) => posix.dirname(path)),
  );
  const roots = locked.edges.filter((edge) => !edge.from);
  const checked = new Set(["."]);
  for (const caller of callers)
    for (let dir = caller; !checked.has(dir); dir = posix.dirname(dir)) {
      checked.add(dir);
      if (
        await lstat(join(repository, dir, "node_modules")).catch((error) => {
          if (error.code === "ENOENT") return null;
          throw error;
        })
      ) {
        await assertCampaignResolutions(
          repository,
          roots.map((edge) => ({ ...edge, from: dir })),
          present,
        );
      }
    }
  const actual = await installedContentFiles(repository, locations);
  let inventories = archiveInventories.get(locked);
  if (!inventories) {
    const npm = createRequire(resolve(process.env.npm_execpath)),
      pacote = npm("pacote"),
      tar = npm("tar");
    const distinct = new Map();
    await mkdir(options.cacheDirectory, { recursive: true });
    const parent = await realpath(options.cacheDirectory),
      scratch = await mkdtemp(join(parent, "runtime-integrity-")),
      archive = join(scratch, "package.tgz");
    try {
      for (const location of locations) {
        const entry = locked.entries[location];
        const key = runtimeInventoryKey(entry);
        if (distinct.has(key)) continue;
        const bytes = await pacote.tarball(entry.resolved, {
          integrity: entry.integrity,
          offline: options.offline,
          preferOffline: true,
          ...(process.env.npm_config_cache
            ? { cache: join(process.env.npm_config_cache, "_cacache") }
            : {}),
        });
        assert.ok(
          npm("ssri").checkData(bytes, entry.integrity),
          "Pinned runtime archive integrity mismatch",
        );
        await writeFile(archive, bytes);
        const name = entry.name ?? location.split("node_modules/").at(-1);
        const inspected = await inspectPackageTarball(
          archive,
          { name, version: entry.version },
          { list: tar.list },
        );
        if (entry.patched) {
          const patch = readControllerBlob(
            options.campaignRevision,
            entry.patched.path,
            repository,
          );
          // Replay the pinned patch with the same implementation npm installs.
          const { applyPatchToDir, patchIntegrity } = npm(
            "@npmcli/arborist/lib/patch.js",
          );
          assert.equal(
            patchIntegrity(patch),
            entry.patched.integrity,
            "Pinned runtime patch integrity mismatch",
          );
          const destination = "patched-" + distinct.size;
          const packageRoot = await materializePackageForScan(
            archive,
            inspected,
            join(scratch, destination),
          );
          await applyPatchToDir({ patch, cwd: packageRoot });
          const relativeRoot = destination + "/" + inspected.archiveRoot;
          const files = await installedContentFiles(scratch, [relativeRoot]);
          distinct.set(
            key,
            files.map(([path, digest]) => [
              path.slice(relativeRoot.length + 1),
              digest,
            ]),
          );
          continue;
        }
        distinct.set(
          key,
          inspected.entries
            .filter((file) => file.type === "FILE")
            .map((file) => [
              file.path.slice(inspected.archiveRoot.length + 1),
              file.sha256,
            ]),
        );
      }
    } finally {
      await rm(archive, { force: true });
      await rm(scratch, { recursive: true, force: true });
    }
    inventories = distinct;
    archiveInventories.set(locked, distinct);
  }
  const expected = locations.flatMap((location) =>
    inventories
      .get(runtimeInventoryKey(locked.entries[location]))
      .map(([path, sha]) => [location + "/" + path, sha]),
  );
  return assertInstalledCampaignFiles(actual, expected);
}

/** Authenticate every measured file and reject extra, missing or altered runtime bytes. */
export function assertInstalledCampaignFiles(actual, archiveFiles) {
  const expected = new Map(archiveFiles);
  assert.equal(
    expected.size,
    archiveFiles.length,
    "Duplicate pinned runtime archive path",
  );
  for (const [path, digest] of actual) {
    assert.equal(
      digest,
      expected.get(path),
      "Installed content differs from the Git-pinned npm artifact: " + path,
    );
    expected.delete(path);
  }
  assert.equal(
    expected.size,
    0,
    "Missing file from Git-pinned npm dependency: " +
      expected.keys().next().value,
  );
  return comparisonIdentity(actual);
}

/** Bind an isolated local package alias to the same versions and integrity pins as the source revision. */
export function pinnedConsumerLock({ manifest, entries }, integrity) {
  assert.ok(
    !Object.hasOwn(entries, "node_modules/owlapi"),
    "The local package alias conflicts with a pinned runtime dependency",
  );
  const root = { name: "owlapi-release-consumer", version: "0.0.0" };
  const consumerEntries = Object.fromEntries(
    Object.entries(entries).map(([location, entry]) => {
      const consumerEntry = { ...entry };
      delete consumerEntry.patched;
      return [location, consumerEntry];
    }),
  );
  return {
    ...root,
    lockfileVersion: 3,
    requires: true,
    packages: {
      "": { ...root, dependencies: { owlapi: "file:package.tgz" } },
      "node_modules/owlapi": {
        name: manifest.name,
        version: manifest.version,
        resolved: "file:package.tgz",
        integrity,
        license: manifest.license,
        ...(manifest.dependencies
          ? { dependencies: manifest.dependencies }
          : {}),
        engines: manifest.engines,
        ...(manifest.optionalDependencies
          ? { optionalDependencies: manifest.optionalDependencies }
          : {}),
        ...(manifest.peerDependencies
          ? { peerDependencies: manifest.peerDependencies }
          : {}),
      },
      ...consumerEntries,
    },
  };
}

/** Confirm that the actual package member set and bytes belong to the Git checkout being measured. */
async function verifyPackedCommit(repository, commit, bytes) {
  const { shippedInventory } =
    await import("../../scripts/dependency-graph.mjs");
  const { files, manifest } = shippedInventory(repository);
  const sourceManifest = readControllerBlob(commit, "package.json", repository);
  const pinnedManifest = JSON.parse(sourceManifest);
  assert.deepEqual(
    manifest,
    pinnedManifest,
    "Packed manifest differs from its Git revision",
  );
  const archive = readGzipTarEntries(bytes);
  assert.deepEqual(
    archive.map((e) => e.path).sort(),
    files,
    "Candidate file roster differs from npm packing this checkout",
  );
  const algorithm = git(repository, [
    "rev-parse",
    "--show-object-format",
  ]).trim();
  const tree = new Map(
    git(repository, ["ls-tree", "-r", "-z", commit])
      .split("\0")
      .filter(Boolean)
      .map((row) => {
        const split = row.indexOf("\t");
        return [row.slice(split + 1), row.slice(0, split).split(" ")[2]];
      }),
  );
  const deleted = git(repository, [
    "diff",
    "--no-renames",
    "--diff-filter=D",
    "--name-only",
    "-z",
    commit,
    "--",
  ])
    .split("\0")
    .filter(Boolean);
  assertCommittedPackingInputs(pinnedManifest, deleted);
  // Ignore files can hide a committed member without changing that member's bytes.
  const parents = new Set(["."]);
  for (const name of tree.keys())
    if (packingInput(pinnedManifest, name)) {
      for (
        let parent = posix.dirname(name);
        !parents.has(parent);
        parent = posix.dirname(parent)
      )
        parents.add(parent);
    }
  for (const parent of parents)
    for (const name of [".npmignore", ".gitignore"]) {
      const path = posix.join(parent, name),
        oid = tree.get(path);
      const content = await readFile(join(repository, path)).catch((e) => {
        if (e.code === "ENOENT") return null;
        throw e;
      });
      assert.equal(
        content === null
          ? undefined
          : createHash(algorithm)
              .update("blob " + content.length + "\0")
              .update(content)
              .digest("hex"),
        oid,
        "Packing rules differ from the measured Git revision at " + path,
      );
    }
  for (const { path, content } of archive) {
    if (
      path === "package.json" &&
      Object.hasOwn(pinnedManifest, "patchedDependencies")
    ) {
      // npm strips the source-root patch declaration when it packs the package.
      const npm = createRequire(resolve(process.env.npm_execpath));
      const published = npm("json-parse-even-better-errors")(sourceManifest);
      delete published.patchedDependencies;
      const indentation = published[Symbol.for("indent")];
      const newline = published[Symbol.for("newline")];
      const expected =
        `${JSON.stringify(published, null, indentation)}\n`.replaceAll(
          "\n",
          newline,
        );
      assert.ok(
        content.equals(Buffer.from(expected)),
        "Packed manifest differs from its Git source after npm normalization",
      );
      continue;
    }
    const blob = createHash(algorithm)
      .update("blob " + content.length + "\0")
      .update(content)
      .digest("hex");
    assert.equal(
      blob,
      tree.get(path),
      "Packed file differs from its Git source: " + path,
    );
  }
}

function packingInput(manifest, path) {
  if (
    !path.includes("/") &&
    /^(?:package\.json|readme(?:\..*)?|licen[sc]e(?:\..*)?)$/iu.test(path)
  )
    return true;
  const applies = (pattern) =>
    posix.matchesGlob(path, pattern) ||
    path.startsWith(pattern.replace(/\/$/u, "") + "/");
  return (
    manifest.files.some(
      (pattern) => !pattern.startsWith("!") && applies(pattern),
    ) &&
    !manifest.files.some(
      (pattern) => pattern.startsWith("!") && applies(pattern.slice(1)),
    )
  );
}
/** An omitted shipped file cannot be verified by checking only surviving archive members. */
export function assertCommittedPackingInputs(manifest, deleted) {
  for (const path of deleted)
    assert.ok(
      !packingInput(manifest, path),
      "Committed package input is missing from this checkout: " + path,
    );
}

export async function publishCampaignRecord(directory, name, value) {
  try {
    await publishComparisonJson(directory, name, value);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    assert.deepEqual(
      await readJson(join(directory, name)),
      value,
      "Campaign identity collision",
    );
  }
}

/** Freeze the package location once so npm's file alias remains valid across sibling attempts. */
async function campaignPackage(options, repository, locked) {
  const candidate = await readJson(
      join(options.candidateDirectory, "candidate-manifest.json"),
    ),
    file = candidate.tarball.fileName;
  assert.ok(
    /^[a-z0-9_.-]+\.tgz$/iu.test(file) && basename(file) === file,
    "Unsafe candidate filename",
  );
  const original = join(options.candidateDirectory, file),
    bytes = await readFile(original),
    digest = sha256(bytes);
  assert.equal(digest, candidate.tarball.sha256);
  assert.equal(bytes.length, candidate.tarball.bytes);
  await verifyPackedCommit(repository, options.campaignRevision, bytes);
  const integrity =
    "sha512-" + createHash("sha512").update(bytes).digest("base64");
  const lock = options.campaignLock
    ? JSON.parse(
        readControllerBlob(
          options.campaignRevision,
          options.campaignLock,
          repository,
        ),
      )
    : pinnedConsumerLock(locked, integrity);
  const graph = retainedDependencyGraphIdentity(lock, {
    tarballSha256: digest,
    integrity,
  });
  const key = comparisonIdentity({
    tarball: digest,
    graph,
    platform: process.platform,
    architecture: process.arch,
    node: process.version,
    npm: locked.npmVersion,
    installScripts: false,
  });
  const canonical = join(options.campaignDirectory, "packages", digest),
    archive = join(canonical, "package.tgz");
  if (options.campaignVerifyOnly) {
    assert.ok(
      await verifyPinnedFile(archive, {
        id: "campaign package",
        sha256: digest,
        byteLength: bytes.length,
      }),
      "Missing campaign package",
    );
  } else {
    await mkdir(canonical, { recursive: true });
    try {
      await link(original, archive);
    } catch (error) {
      if (error.code === "EXDEV")
        await publishPinnedBytes(
          archive,
          { id: "campaign package", sha256: digest, byteLength: bytes.length },
          () => createReadStream(original),
        );
      else if (error.code !== "EEXIST") throw error;
    }
    assert.ok(
      await verifyPinnedFile(archive, {
        id: "campaign package",
        sha256: digest,
        byteLength: bytes.length,
      }),
    );
    await publishCampaignRecord(canonical, "candidate-manifest.json", {
      package: candidate.package,
      schemaVersion: 2,
      sourceState: "GIT_PINNED_CAMPAIGN",
      tarball: { fileName: "package.tgz", bytes: bytes.length, sha256: digest },
    });
  }
  return {
    canonical,
    lock,
    graph,
    key,
    location: join(options.campaignDirectory, "subjects", key),
  };
}

const inProgress = new Map();

/** Reopen the original installation without regenerating the pilot's consumer lock. */
export async function retainedCampaignSubject(workspace, expected, observe) {
  const { sourceCommit, ...identity } = expected;
  assert.match(sourceCommit, keyPattern);
  assert.match(identity.tarballSha256, /^[a-f0-9]{64}$/u);
  const root = join(workspace, "subjects");
  const canonical = join(workspace, "packages", identity.tarballSha256);
  const folders = (await readdir(root, { withFileTypes: true })).filter(
    (entry) => entry.isDirectory() && /^[a-f0-9]{64}$/u.test(entry.name),
  );
  for (const { name } of folders) {
    const location = join(root, name);
    const marker = await readJson(join(location, "subject.json")).catch(
      (error) => {
        if (error.code !== "ENOENT") throw error;
        return null;
      },
    );
    if (comparisonIdentity(marker) !== comparisonIdentity(identity)) continue;
    const consumerDirectory = join(location, "consumer");
    const actual = await observe(canonical, consumerDirectory);
    assert.deepEqual(actual, identity, "Retained pilot installation changed");
    return {
      identity: actual,
      consumerDirectory,
      packageDirectory: join(consumerDirectory, "node_modules", "owlapi"),
    };
  }
  throw Error("The original installed pilot subject is unavailable");
}
async function prepareSharedSubject(selected, options, observe) {
  const { location, canonical, graph, lock } = selected,
    root = dirname(location);
  if (!options.campaignVerifyOnly) await mkdir(root, { recursive: true });
  const marker = join(location, "subject.json");
  async function readExisting() {
    let prior;
    try {
      prior = await readJson(marker);
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
    const consumerDirectory = join(location, "consumer"),
      identity = await observe(canonical, consumerDirectory);
    assert.equal(
      identity.dependencyGraphSha256,
      graph,
      "Shared npm graph drifted",
    );
    const occurrences = Object.fromEntries(
      Object.entries(lock.packages).filter(([path]) =>
        path.startsWith("node_modules/"),
      ),
    );
    await checkInstalledRuntime(consumerDirectory, occurrences);
    assert.deepEqual(identity, prior, "Shared installed bytes changed");
    return {
      consumerDirectory,
      packageDirectory: join(consumerDirectory, "node_modules", "owlapi"),
      identity,
      candidateDirectory: canonical,
    };
  }
  const existing = await readExisting();
  if (existing) return existing;
  if (options.campaignVerifyOnly)
    throw Error("Verified campaign installation is missing");
  const release = await acquireComparisonLock(
    join(root, selected.key + ".install.sqlite"),
    120000,
  );
  let stage;
  try {
    const completed = await readExisting();
    if (completed) return completed;
    stage = await mkdtemp(join(root, selected.key + ".pending-"));
    const installed = await installCandidate(canonical, stage, {
      consumerLock: lock,
      offline: options.offline,
    });
    const identity = await observe(canonical, installed.consumerDirectory);
    assert.equal(identity.dependencyGraphSha256, graph);
    await publishCampaignRecord(stage, "subject.json", identity);
    try {
      await rename(stage, location);
      stage = null;
    } catch (e) {
      if (!["EEXIST", "ENOTEMPTY", "EPERM"].includes(e.code)) throw e;
    }
    const final = await readExisting();
    assert.ok(final, "Could not publish verified campaign installation");
    return final;
  } finally {
    if (stage && dirname(await realpath(stage)) === (await realpath(root)))
      await rm(stage, { recursive: true, force: true });
    release();
  }
}

/** Resolve one campaign subject per acquisition. Recheck the actual selected installation at verification. */
export async function campaignSubject(options, repository, observe, install) {
  const locked = (options.campaignRuntime ??= await pinnedCampaignDependencies(
    repository,
    options.campaignRevision,
  ));
  if (!options.candidateDirectory) {
    const locations = await checkInstalledRuntime(repository, locked.entries);
    const runtimeContentSha256 = await verifySourceRuntime(
      repository,
      locked,
      locations,
      options,
    );
    return {
      source: true,
      dependencyGraphSha256: comparisonIdentity(locked.entries),
      lockSha256: locked.lockSha256,
      runtimeContentSha256,
    };
  }
  const settings = { ...options, campaignVerifyOnly: !install };
  const selected = (options.campaignCandidate ??= await campaignPackage(
    settings,
    repository,
    locked,
  ));
  const key = selected.location;
  if (!install) return prepareSharedSubject(selected, settings, observe);
  if (!inProgress.has(key))
    inProgress.set(
      key,
      prepareSharedSubject(selected, settings, observe).finally(() =>
        inProgress.delete(key),
      ),
    );
  return inProgress.get(key);
}
