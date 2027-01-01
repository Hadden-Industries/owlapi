/** Private comparison-load/1 subjects. Never use a retained pilot, the
 * release consumer or a shared campaign installation as a timed worker. */
import assert from "node:assert/strict";
import { lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  replayMeasurementConsumer,
  verifyRegistryInstallation,
} from "../../scripts/public-registry-consumer.mjs";
import {
  campaignSubject,
  retainedCampaignSubject,
} from "../owlapi-reference/comparison-campaign.mjs";
import {
  comparisonIdentity,
  sha256,
} from "../owlapi-reference/comparison-evidence.mjs";
import {
  assertRegistryQualificationOutputDirectory,
  installCandidate,
} from "../owlapi-reference/comparison-subject.mjs";
import { verifySha512Sri } from "../third-party-evidence/digests.mjs";
import { dependencyPins, validatePins } from "./dependency-pins.mjs";
import { canonicalJson, jsonEquals } from "../../scripts/canonical-json.mjs";
import { assertBalancedRoster } from "./pairing.mjs";
import { readConsumerControls } from "./runtime-index.mjs";
import { admitInstalledCandidate, checkRegistryDigest } from "./subject.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const cache = (directory) => join(directory, "npm-cache", "_cacache");
const archive = (directory) => join(directory, "package.tgz");

async function seedCache(source, destination, integrities) {
  const cacache = createRequire(process.env.npm_execpath)("cacache");
  for (const integrity of new Set(integrities)) {
    assert.ok(source, "Missing private comparison cache");
    const data = await cacache.get.byDigest(
      join(source, "_cacache"),
      integrity,
    );
    verifySha512Sri(data, integrity);
    await cacache.put(join(destination, "_cacache"), integrity, data);
  }
}

async function registryProbe(directory, metadata, expected, path) {
  const identity = verifyRegistryInstallation({
    directory,
    metadata,
    dependencyName: "owlapi",
  });
  const controls = await readConsumerControls(directory);
  const bytes = await readFile(path);
  verifySha512Sri(bytes, identity.integrity);
  const digest = sha256(bytes);
  await checkRegistryDigest(identity.package.version, digest);
  const admission = await admitInstalledCandidate(
    directory,
    controls,
    path,
    identity.package,
    join(directory, "npm-cache"),
  );
  assert.ok(
    jsonEquals(
      {
        ...identity,
        lockSha256: sha256(controls.resolved),
        contentSha256: admission.installed,
      },
      expected,
    ),
    "Changed registry recipient",
  );
  return { admission, controls, digest, coordinate: identity.package };
}

async function probe(directory, root, expected, metadata, capture) {
  const consumerDirectory = join(directory, "consumer");
  const registry = expected.mode === "PUBLIC_REGISTRY";
  let facts;
  if (registry) {
    facts = await registryProbe(
      consumerDirectory,
      metadata,
      expected,
      archive(directory),
    );
  } else {
    const candidate = { ...expected };
    delete candidate.sourceCommit;
    assert.equal(candidate.mode, "INSTALLED_CANDIDATE");
    const admissions = new Map();
    const actual = await capture(
      root,
      consumerDirectory,
      admissions,
      join(directory, "npm-cache"),
    );
    assert.ok(jsonEquals(actual, candidate), "Changed comparison package");
    facts = {
      admission: admissions.get(consumerDirectory),
      controls: await readConsumerControls(consumerDirectory),
      digest: actual.tarballSha256,
      coordinate: actual.candidate.package,
    };
  }
  const { admission, controls, digest, coordinate } = facts;
  assert.ok((await lstat(archive(directory))).isFile());
  assert.equal(
    sha256(await readFile(archive(directory))),
    digest,
    "Changed staged archive",
  );
  assert.equal(controls.digest, admission.controlDigest);
  assert.equal(await admission.verify(), expected.contentSha256);
  return {
    consumerDirectory,
    packageDirectory: join(consumerDirectory, "node_modules", "owlapi"),
    ...(registry
      ? { registryMetadata: metadata }
      : { candidateDirectory: root }),
    runtimeEdges: admission.runtimeEdges,
    controlDigest: admission.controlDigest,
    identity: {
      source: registry ? "npm" : "archive",
      name: coordinate.name,
      version: coordinate.version,
      archive: digest,
      installed: expected.contentSha256,
      dependencies: dependencyPins(JSON.parse(controls.resolved).packages),
    },
  };
}

/** Resolve the original campaign again, bypassing cached acquisition state.
 * Only copy the original consumer lock after verifying its installed graph. */
async function packedRoots(options, candidate, capture) {
  const {
    candidateDirectory,
    campaignDirectory,
    campaignRevision,
    campaignLock,
    balanced,
  } = options;
  assert.ok(candidateDirectory, "Missing comparison candidate directory");
  if (!campaignDirectory) {
    assert.equal(candidate.sourceCommit, undefined);
    assert.equal(balanced, undefined);
    return [
      { root: candidateDirectory, lock: options.consumerLock, candidate },
    ];
  }
  assert.equal(candidate.sourceCommit, campaignRevision);
  const observe = (root, consumer) =>
    capture(root, consumer, new Map(), options.privateCache ?? null);
  const current = await campaignSubject(
    { candidateDirectory, campaignDirectory, campaignRevision, campaignLock },
    repository,
    observe,
    false,
  );
  assert.ok(
    jsonEquals(
      { ...current.identity, sourceCommit: campaignRevision },
      candidate,
    ),
  );
  const pin = async (consumer, root, candidate) => ({
    candidate,
    root,
    lock: JSON.parse((await readConsumerControls(consumer)).resolved),
  });
  const first = await pin(
    current.consumerDirectory,
    current.candidateDirectory,
    candidate,
  );
  if (balanced) assertBalancedRoster(balanced.plan);
  if (balanced?.plan.kind !== "js-js") {
    assert.ok(!balanced?.baseline);
    return [first];
  }
  if (balanced.plan.mode === "confirmation")
    assert.ok(balanced.baseline, "Missing pilot baseline");
  else assert.equal(balanced.baseline, undefined);
  const baseline = balanced.baseline ?? candidate;
  if (baseline.sourceCommit === candidate.sourceCommit) {
    assert.deepEqual(baseline, candidate, "Changed pilot subject");
    return [first, first];
  }
  let original;
  const retained = await retainedCampaignSubject(
    campaignDirectory,
    JSON.parse(canonicalJson(baseline)),
    (root, consumer) => {
      original = root;
      return observe(root, consumer);
    },
  );
  return [first, await pin(retained.consumerDirectory, original, baseline)];
}

/** Seed only digest-addressed bytes from the original public recipient.
 * No writable cache or npm installation is shared between workers. */
async function registryRoot(options, candidate, scratch, reopen) {
  const {
    registryMetadata: metadata,
    registryVersion,
    outputDirectory,
  } = options;
  assert.ok(metadata && registryVersion && outputDirectory);
  assertRegistryQualificationOutputDirectory(scratch);
  assertRegistryQualificationOutputDirectory(outputDirectory);
  assert.equal(registryVersion, metadata.version);
  assert.equal(
    metadata.dist.tarball,
    candidate.resolved,
    "Changed registry tarball",
  );
  assert.equal(
    metadata.dist.integrity,
    candidate.integrity,
    "Changed registry integrity",
  );
  assert.ok(
    !options.candidateDirectory &&
      !options.campaignDirectory &&
      !options.campaignPacked &&
      !options.balanced &&
      !options.consumerLock &&
      !options.campaignLock,
  );
  const directory = join(outputDirectory, "consumer");
  const cacache = createRequire(process.env.npm_execpath)("cacache");
  const bytes = await cacache.get.byDigest(
    cache(directory),
    metadata.dist.integrity,
  );
  const path = join(scratch, "registry.tgz");
  // The controller owns this copy. Drain must not restore a missing file.
  if (!reopen) await writeFile(path, bytes, { flag: "wx" });
  assert.ok((await lstat(path)).isFile());
  const { controls } = await registryProbe(
    directory,
    metadata,
    candidate,
    path,
  );
  assert.ok(bytes.equals(await readFile(path)));
  const original = {
    manifest: await readFile(join(directory, "package.json")),
    lock: controls.resolved,
  };
  return {
    candidate,
    metadata,
    async install(folder) {
      const consumer = join(folder, "consumer");
      const offlineCache = join(folder, "offline-cache");
      await seedCache(
        join(directory, "npm-cache"),
        offlineCache,
        Object.values(JSON.parse(controls.hidden).packages).map(
          (pin) => pin.integrity,
        ),
      );
      await writeFile(archive(folder), bytes, { flag: "wx" });
      replayMeasurementConsumer({ directory: consumer, metadata, original });
    },
  };
}

async function installPackedArm(arm, directory, privateCache) {
  const lock =
    arm.lock ??
    JSON.parse(
      await readFile(join(arm.root, "lockless-consumer-package-lock.json")),
    );
  const pins = dependencyPins(lock.packages);
  validatePins(pins);
  const measurementCache = join(directory, "npm-cache");
  await seedCache(
    privateCache,
    measurementCache,
    pins.map((pin) => pin.integrity),
  );
  const file = arm.candidate.candidate.tarball.fileName;
  assert.match(file, /^[A-Za-z0-9_.-]+\.tgz$/u);
  const bytes = await readFile(join(arm.root, file));
  assert.equal(sha256(bytes), arm.candidate.tarballSha256);
  await writeFile(archive(directory), bytes, { flag: "wx" });
  await installCandidate(arm.root, directory, {
    consumerLock: lock,
    offline: true,
    measurement: true,
    measurementCache,
  });
}

// The original consumer supplies the lock and graph. Only its independently
// installed and authenticated offline copy is available to the timed worker.
export async function admitBatchPacked(options, selected, directory, capture) {
  const { candidate } = selected.identity;
  const privateCache = process.env.npm_config_cache;
  const [arm] = await packedRoots(
    {
      ...options,
      privateCache,
      consumerLock: JSON.parse(
        (await readConsumerControls(selected.consumerDirectory)).resolved,
      ),
    },
    candidate,
    capture,
  );
  await installPackedArm(arm, directory, privateCache);
  return verifiedArm(directory, arm.root, candidate, capture, "batch");
}

async function verifiedArm(directory, root, candidate, capture, protocol) {
  const inspect = () => probe(directory, root, candidate, undefined, capture);
  const slot = await inspect();
  return {
    ...slot,
    async verify() {
      assert.ok(
        jsonEquals(slot, await inspect()),
        `Changed ${protocol} candidate`,
      );
      return slot.identity.installed;
    },
  };
}

/** Supply normalized campaign options, the verified start, and the original
 * attempt candidate. Caller retains these and the returned slots for drain. */
export async function admitBlockPacked(
  start,
  candidate,
  options,
  scratch,
  capture,
  priorSlots,
) {
  ({ start, candidate, options, priorSlots } = structuredClone({
    start,
    candidate,
    options,
    priorSlots,
  }));
  assert.equal(await realpath(scratch), scratch);
  const reopen = priorSlots !== undefined;
  const registry = candidate.mode === "PUBLIC_REGISTRY";
  assert.equal(start.packed, !registry);
  // Only javaRdfLoad launches carry a separate schedule digest. For ordinary
  // envelopes the attempt binds the schedule and the start binds its roster.
  const ordinary = ["standard", "constrainedHost"].includes(
    start.envelope?.name,
  );
  if (ordinary) assert.ok(jsonEquals(start.envelope, options.envelope));
  assert.equal(
    start.balancedSha256,
    !ordinary && options.balanced
      ? comparisonIdentity(options.balanced)
      : undefined,
    "Unexpected balanced launch digest",
  );
  let arms;
  if (registry) {
    arms = [await registryRoot(options, candidate, scratch, reopen)];
  } else {
    assert.equal(options.registryVersion, undefined);
    assert.equal(options.registryMetadata, undefined);
    assert.equal(candidate.mode, "INSTALLED_CANDIDATE");
    if (options.campaignDirectory)
      assert.equal(options.campaignRevision, start.requestedSubject);
    arms = await packedRoots(options, candidate, capture);
  }
  const slots = [arms[0], ...arms];
  if (reopen) assert.equal(priorSlots.length, slots.length);
  const installations = [];
  for (const [i, arm] of slots.entries()) {
    const directory = join(scratch, "arm-" + i);
    if (!reopen) {
      await mkdir(directory);
      if (registry) await arm.install(directory);
      else await installPackedArm(arm, directory, options.privateCache);
    }
    assert.equal(await realpath(directory), directory);
    const slot = await probe(
      directory,
      arm.root,
      arm.candidate,
      arm.metadata,
      capture,
    );
    if (reopen)
      assert.ok(jsonEquals(slot, priorSlots[i]), "Changed comparison slot");
    installations.push(slot);
  }
  assert.deepEqual(installations[0].identity, installations[1].identity);
  return {
    installations: structuredClone(installations),
    async verify() {
      await admitBlockPacked(
        start,
        candidate,
        options,
        scratch,
        capture,
        installations,
      );
    },
  };
}

/** Stage one isolated arm using the same offline lock and private cache as a block. */
export async function isolatedCandidate(
  root,
  directory,
  privateCache,
  capture,
) {
  assert.equal(await realpath(root), root);
  assert.equal(await realpath(privateCache), privateCache);
  const manifest = JSON.parse(
    await readFile(join(root, "candidate-manifest.json"), "utf8"),
  );
  const digest = manifest.tarball.sha256;
  await installPackedArm(
    { root, candidate: { candidate: manifest, tarballSha256: digest } },
    directory,
    privateCache,
  );
  const candidate = await capture(
    root,
    join(directory, "consumer"),
    new Map(),
    join(directory, "npm-cache"),
  );
  assert.deepEqual(candidate.candidate, manifest);
  assert.equal(candidate.tarballSha256, digest);
  return verifiedArm(directory, root, candidate, capture, "isolated");
}
