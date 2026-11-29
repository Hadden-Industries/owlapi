import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  unlink,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { readControllerBlob } from "../../scripts/release-controller-blob.mjs";
import { readGzipTarEntries } from "../../scripts/release-artifacts.mjs";
import {
  comparisonIdentity,
  publishComparisonJson,
  sha256,
} from "./comparison-evidence.mjs";
import { comparisonMeasurementHost } from "./comparison-performance.mjs";
import {
  publishPinnedBytes,
  verifyPinnedFile,
} from "./comparison-fixtures.mjs";
import { retainedDependencyGraphIdentity } from "./comparison-release-evidence.mjs";
import {
  assertSourceQualificationOutputDirectory,
  installCandidate,
  installedContentDigest,
} from "./comparison-subject.mjs";

const keyPattern = /^[a-f0-9]{40}$/u;
const reportTreePath = "docs/performance/java-js-comparison";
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

/** Observe the committed report subtree. Its identity covers every selected shard and the HTML. */
export function currentReportTree(repository) {
  const row = git(repository, ["ls-tree", "HEAD", "--", reportTreePath]).trim();
  return row ? row.split(/\s+/u)[2] : null;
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
  if (output) assertSourceQualificationOutputDirectory(repository, output);
  if (request.action !== "verify") {
    await mkdir(workspace, { recursive: true });
    if (name) await mkdir(join(workspace, "runs"), { recursive: true });
  }
  assert.equal(
    await realpath(workspace),
    workspace,
    "Campaign workspace must be a real directory",
  );
  const head = git(repository, ["rev-parse", "HEAD"]).trim();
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
      host: comparisonMeasurementHost(),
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
    entries = {};
  const lock = JSON.parse(sourceLock),
    manifest = JSON.parse(manifestBytes);
  for (let i = 0; i < queue.length; i++) {
    for (const edge of queue[i].edgesOut.values()) {
      if (edge.type === "dev") continue;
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

/** Bind an isolated local package alias to the same versions and integrity pins as the source revision. */
export function pinnedConsumerLock({ manifest, entries }, integrity) {
  assert.ok(
    !Object.hasOwn(entries, "node_modules/owlapi"),
    "The local package alias conflicts with a pinned runtime dependency",
  );
  const root = { name: "owlapi-release-consumer", version: "0.0.0" };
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
        dependencies: manifest.dependencies,
        engines: manifest.engines,
        ...(manifest.optionalDependencies
          ? { optionalDependencies: manifest.optionalDependencies }
          : {}),
        ...(manifest.peerDependencies
          ? { peerDependencies: manifest.peerDependencies }
          : {}),
      },
      ...entries,
    },
  };
}

/** Confirm that the actual package member set and bytes belong to the Git checkout being measured. */
async function verifyPackedCommit(repository, commit, bytes) {
  const { shippedInventory } =
    await import("../../scripts/dependency-graph.mjs");
  const { files } = shippedInventory(repository);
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
  for (const { path, content } of archive) {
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
  const claim = location + ".lock",
    nonce = randomUUID(),
    ticket = join(root, selected.key + "." + nonce + ".ticket");
  let owned = false,
    stage;
  try {
    await writeFile(ticket, JSON.stringify({ pid: process.pid, nonce }), {
      flag: "wx",
    });
    // A hard link publishes the entire owner record atomically. Workers never read a half-installed tree.
    for (let attempt = 0; attempt < 1200 && !owned; attempt++) {
      try {
        await link(ticket, claim);
        owned = true;
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
        const available = await readExisting();
        if (available) return available;
        let owner;
        try {
          owner = await readJson(claim);
        } catch (e) {
          if (e.code === "ENOENT") continue;
          throw e;
        }
        assert.ok(
          Number.isSafeInteger(owner.pid) && owner.pid > 0,
          "Invalid campaign preparation owner",
        );
        try {
          process.kill(owner.pid, 0);
        } catch (e) {
          if (e.code !== "ESRCH" && e.code !== "EPERM") throw e;
          if (e.code === "ESRCH") {
            // Unique staging and no-replace publication protect a racing recovery, even after a process crash.
            const orphan = claim + "." + nonce + ".abandoned";
            try {
              await rename(claim, orphan);
              await unlink(orphan);
            } catch (moved) {
              if (moved.code !== "ENOENT") throw moved;
            }
            continue;
          }
        }
        await delay(100);
      }
    }
    if (!owned)
      throw Error(
        "Campaign installation is still being prepared; retry this attempt",
      );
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
    if (owned) {
      const current = await readJson(claim).catch((e) => {
        if (e.code !== "ENOENT") throw e;
      });
      if (current?.nonce === nonce) await unlink(claim);
    }
    await rm(ticket, { force: true });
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
    const runtimeContentSha256 = await installedContentDigest(
      repository,
      locations,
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
