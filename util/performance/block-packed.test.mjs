import { jest } from "@jest/globals";
import { canonicalJson } from "../../scripts/canonical-json.mjs";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  PACKAGE_NAME,
  PACKAGE_VERSION,
  PUBLIC_SUBPATHS,
} from "../../scripts/package-identity.mjs";
import {
  installRegistryConsumer,
  replayMeasurementConsumer,
  verifyRegistryInstallation,
} from "../../scripts/public-registry-consumer.mjs";
import { captureInstalledIdentity } from "../owlapi-reference/compare-java-js.mjs";
import { pinnedConsumerLock } from "../owlapi-reference/comparison-campaign.mjs";
import {
  sha256,
  comparisonIdentity,
} from "../owlapi-reference/comparison-evidence.mjs";
import {
  installCandidate,
  installedContentDigest,
} from "../owlapi-reference/comparison-subject.mjs";
import { balancedLoadPlan } from "./pairing.mjs";
import * as campaign from "../owlapi-reference/comparison-campaign.mjs";
// Only the signed checkout lookup is simulated. Reopen the retained pilot,
// authenticate its lock, and install each subject using the real owners.
jest.unstable_mockModule("../owlapi-reference/comparison-campaign.mjs", () => ({
  ...campaign,
  async campaignSubject({ candidateDirectory }, repository, observe, install) {
    expect(install).toBe(false);
    const consumerDirectory = join(candidateDirectory, "consumer");
    return {
      candidateDirectory,
      consumerDirectory,
      identity: await observe(candidateDirectory, consumerDirectory),
    };
  },
}));
const { admitBlockPacked, admitBatchPacked } =
  await import("./block-packed.mjs");

const npm = createRequire(process.env.npm_execpath);
const coordinate = { name: PACKAGE_NAME, version: PACKAGE_VERSION };
let root, scratch, manifest, bytes, integrity;

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "owlapi-block-")));
  scratch = join(root, "scratch");
  await mkdir(scratch);
  const exports = Object.fromEntries(
    PUBLIC_SUBPATHS.map((part) => [
      part ? "." + part : ".",
      "." + part + "/index.js",
    ]),
  );
  manifest = { ...coordinate, exports, type: "module", license: "MIT" };
  for (const target of Object.values(exports)) {
    const path = join(root, "package", target);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, "export default 1;\n");
  }
  await writeFile(join(root, "package/package.json"), JSON.stringify(manifest));
  const file = join(root, "package.tgz");
  await npm("tar").c({ cwd: root, file, gzip: true }, ["package"]);
  bytes = await readFile(file);
  integrity = "sha512-" + createHash("sha512").update(bytes).digest("base64");
});

afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

async function fixtureCandidate(root, bytes, output = root, entries = {}) {
  const integrity =
    "sha512-" + createHash("sha512").update(bytes).digest("base64");
  await writeFile(
    join(root, "candidate-manifest.json"),
    JSON.stringify({
      package: coordinate,
      sourceState: "PATCHED",
      tarball: { fileName: "package.tgz", sha256: sha256(bytes) },
    }),
  );
  const consumerLock = pinnedConsumerLock({ manifest, entries }, integrity);
  const original = await installCandidate(root, output, {
    consumerLock,
    measurement: true,
    offline: true,
    measurementCache: join(output, "fixture-cache"),
  });
  const candidate = await captureInstalledIdentity(
    root,
    original.consumerDirectory,
  );
  return { candidate, consumerLock };
}

it("revalidates a private batch copy of the original pinned consumer", async () => {
  const { candidate, consumerLock } = await fixtureCandidate(root, bytes);
  const consumerDirectory = join(root, "consumer");
  const role = await admitBatchPacked(
    { candidateDirectory: root, consumerLock },
    { identity: { candidate }, consumerDirectory },
    scratch,
    captureInstalledIdentity,
  );
  expect(role.consumerDirectory).not.toBe(consumerDirectory);
  expect(await role.verify()).toBe(candidate.contentSha256);
  await writeFile(join(role.packageDirectory, "index.js"), "export default 2;");
  await expect(role.verify()).rejects.toThrow(/Installed content differs/u);
  expect(await installedContentDigest(consumerDirectory)).toBe(
    candidate.contentSha256,
  );
}, 20000);

it("replays the exact release lock and detects a changed control after drain", async () => {
  const privateCache = join(root, "fixture-cache");
  const dependency = join(root, "dependency");
  await mkdir(join(dependency, "package"), { recursive: true });
  await writeFile(
    join(dependency, "package/package.json"),
    JSON.stringify({ name: "example", version: "1.0.0", main: "index.js" }),
  );
  await writeFile(join(dependency, "package/index.js"), "module.exports = 1;");
  const file = join(dependency, "dependency.tgz");
  await npm("tar").c({ cwd: dependency, file, gzip: true }, ["package"]);
  const pin = await npm("cacache").put(
    join(privateCache, "_cacache"),
    "fixture",
    await readFile(file),
  );
  manifest.dependencies = { example: "1.0.0" };
  await writeFile(join(root, "package/package.json"), JSON.stringify(manifest));
  await npm("tar").c(
    { cwd: root, file: join(root, "package.tgz"), gzip: true },
    ["package"],
  );
  bytes = await readFile(join(root, "package.tgz"));
  const { candidate, consumerLock } = await fixtureCandidate(
    root,
    bytes,
    root,
    {
      "node_modules/example": {
        version: "1.0.0",
        integrity: String(pin),
        resolved: "https://registry.npmjs.org/example/-/example-1.0.0.tgz",
      },
    },
  );
  await expect(
    admitBlockPacked(
      { packed: true },
      candidate,
      { candidateDirectory: root, consumerLock },
      scratch,
      captureInstalledIdentity,
    ),
  ).rejects.toThrow(/Missing private comparison cache/u);
  scratch = join(root, "retry");
  await mkdir(scratch);
  const { installations, verify } = await admitBlockPacked(
    { packed: true },
    candidate,
    { candidateDirectory: root, consumerLock, privateCache },
    scratch,
    captureInstalledIdentity,
  );
  expect(installations.map((slot) => slot.identity.installed)).toEqual([
    candidate.contentSha256,
    candidate.contentSha256,
  ]);
  const [control, subject] = installations;
  expect(control.packageDirectory).not.toBe(subject.packageDirectory);
  expect(control.packageDirectory.length).toBe(subject.packageDirectory.length);
  await verify();
  await writeFile(join(scratch, "arm-1", "package.tgz"), "bad");
  await expect(verify()).rejects.toThrow(/Changed staged archive/u);
  await writeFile(join(scratch, "arm-1", "package.tgz"), bytes);
  await writeFile(
    join(control.packageDirectory, "index.js"),
    "export default 2;",
  );
  await expect(verify()).rejects.toThrow(/Installed content differs/u);
  expect(await installedContentDigest(subject.consumerDirectory)).toBe(
    candidate.contentSha256,
  );
});

it("reopens independent control, candidate and retained pilot slots after drain", async () => {
  const pilot = join(root, "packages", sha256(bytes));
  await mkdir(pilot, { recursive: true });
  await writeFile(join(pilot, "package.tgz"), bytes);
  const location = join(root, "subjects", "a".repeat(64));
  await mkdir(location, { recursive: true });
  const { candidate: original } = await fixtureCandidate(
    pilot,
    bytes,
    location,
  );
  await writeFile(join(location, "subject.json"), JSON.stringify(original));
  await writeFile(join(root, "package/index.js"), "export default 2;\n");
  const file = join(root, "package.tgz");
  await npm("tar").c({ cwd: root, file, gzip: true }, ["package"]);
  const { candidate } = await fixtureCandidate(root, await readFile(file));
  const requestedSubject = "1".repeat(40);
  const balanced = {
    baseline: { ...original, sourceCommit: "2".repeat(40) },
    plan: balancedLoadPlan({
      kind: "js-js",
      mode: "confirmation",
      blocks: 2,
      processes: 1,
      warmups: 0,
      repetitions: 1,
      maxBlocks: 2,
      delta: 0.03,
    }),
  };
  const args = [
    {
      packed: true,
      requestedSubject,
      balancedSha256: comparisonIdentity(balanced),
    },
    { ...candidate, sourceCommit: requestedSubject },
    {
      candidateDirectory: root,
      campaignDirectory: root,
      campaignRevision: requestedSubject,
      balanced,
    },
    scratch,
    captureInstalledIdentity,
  ];
  const { installations } = await admitBlockPacked(...args);
  expect(installations.map((slot) => slot.identity.installed)).toEqual([
    candidate.contentSha256,
    candidate.contentSha256,
    original.contentSha256,
  ]);
  expect(new Set(installations.map((slot) => slot.packageDirectory)).size).toBe(
    3,
  );
  expect(
    new Set(installations.map((slot) => slot.packageDirectory.length)).size,
  ).toBe(1);
  const priorSlots = JSON.parse(JSON.stringify(installations));
  await admitBlockPacked(...args, priorSlots);
  await expect(admitBlockPacked(...args, priorSlots.reverse())).rejects.toThrow(
    /Changed comparison slot/u,
  );
}, 20000);

it("retains the public alias, exact registry metadata and original npm lock offline", async () => {
  const resolved =
    "https://registry.npmjs.org/" +
    PACKAGE_NAME +
    "/-/owlapi-" +
    PACKAGE_VERSION +
    ".tgz";
  const metadata = { ...coordinate, dist: { tarball: resolved, integrity } };
  const consumer = {
    name: "owlapi-registry-consumer",
    private: true,
    type: "module",
    dependencies: { owlapi: "npm:" + PACKAGE_NAME + "@" + PACKAGE_VERSION },
  };
  const original = {
    manifest: JSON.stringify(consumer),
    lock: canonicalJson({
      lockfileVersion: 3,
      requires: true,
      name: consumer.name,
      packages: {
        "": { name: consumer.name, dependencies: consumer.dependencies },
        "node_modules/owlapi": { ...coordinate, resolved, integrity },
      },
    }),
  };
  await npm("cacache").put(
    join(root, "offline-cache", "_cacache"),
    integrity,
    bytes,
  );
  const directory = join(root, "consumer");
  expect(() =>
    installRegistryConsumer({
      directory,
      original,
      metadata,
      offlineMeasurement: true,
    }),
  ).toThrow(/fresh cache/u);
  replayMeasurementConsumer({ directory, original, metadata });
  const identity = verifyRegistryInstallation({
    directory,
    metadata,
    dependencyName: "owlapi",
  });
  const candidate = {
    ...identity,
    lockSha256: sha256(original.lock),
    contentSha256: await installedContentDigest(directory),
  };
  await expect(
    admitBlockPacked(
      { packed: false },
      candidate,
      {
        registryMetadata: {
          ...metadata,
          dist: { ...metadata.dist, integrity: "substitution" },
        },
        registryVersion: PACKAGE_VERSION,
        outputDirectory: root,
      },
      scratch,
      captureInstalledIdentity,
    ),
  ).rejects.toThrow(/Changed registry integrity/u);
  const { installations, verify } = await admitBlockPacked(
    { packed: false },
    candidate,
    {
      registryMetadata: metadata,
      registryVersion: PACKAGE_VERSION,
      outputDirectory: root,
    },
    scratch,
    captureInstalledIdentity,
  );
  for (const slot of installations) {
    expect(slot.identity.source).toBe("npm");
    expect(slot.registryMetadata).toEqual(metadata);
    expect(slot.identity.archive).toBe(sha256(bytes));
    expect(
      await readFile(join(slot.consumerDirectory, "package-lock.json"), "utf8"),
    ).toBe(original.lock);
  }
  await verify();
  await writeFile(join(directory, "package-lock.json"), original.lock + "\n");
  await expect(verify()).rejects.toThrow(/Changed registry recipient/u);
});
