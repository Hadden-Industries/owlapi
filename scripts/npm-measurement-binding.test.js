import { test, expect } from "@jest/globals";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { physicalName } from "../tooling/artifact-transport/identity.mjs";
import { zipArchive } from "./fixtures/zip-archive.mjs";
import { sha256Buffer } from "./release-file-utils.mjs";
import { REPOSITORY, REPOSITORY_ID } from "./release-identity.mjs";
import { readControllerBlob } from "./release-controller-blob.mjs";
import { stableJson } from "./canonical-json.mjs";
import {
  originalCensusHashes,
  censusRootSha256,
} from "./npm-measurement-census.mjs";
import {
  measurementArtifact,
  measurementManifestPath,
  readMeasurementArchive,
  verifyMeasurementBinding,
  selectFreshMeasurementOriginals,
} from "./npm-measurement-binding.mjs";
import { nativeMeasurementInputs } from "./release-npm-measurements.mjs";

const commit = execFileSync("git", ["rev-parse", "HEAD"], {
  encoding: "utf8",
}).trim();
// The synthetic v1 receipt fixtures model the known controller from 31d5acb7.
const legacyController = {
  readProducerDigest: () =>
    "3a7dd17f5567ed5d56284c483af0f9575b70b763b149f7a6756c94b1f7eb15c9",
};
const subject = { repository: REPOSITORY, commit, runId: 101, attempt: 1 };
const name = (logical, attempt = 1) =>
  physicalName({
    logical,
    run: "101",
    attempt,
    producer: "1".repeat(16),
    invocation: "2".repeat(32),
    ordinal: 0,
  });
const item = (id, logical, attempt = 1) => ({
  id,
  name: name(logical, attempt),
  size_in_bytes: 100,
  digest: "sha256:" + "a".repeat(64),
  expired: false,
  workflow_run: {
    id: 101,
    head_sha: commit,
    repository_id: REPOSITORY_ID,
    head_repository_id: REPOSITORY_ID,
  },
});
const indexes = Array.from({ length: 34 }, (_, index) => index);
const inventory = () => [
  item(1, "npm-evidence-registry-keys"),
  ...indexes.map((i) => item(i + 2, "npm-evidence-release-" + i)),
];

test("the native aggregate refuses missing shards, foreign source, expired keys and a retained prior attempt", () => {
  expect(nativeMeasurementInputs(inventory(), subject).shards).toHaveLength(34);
  for (const mutate of [
    (rows) => rows.pop(),
    (rows) => {
      rows[2].workflow_run.head_sha = "0".repeat(40);
    },
    (rows) => {
      rows[0].expired = true;
    },
    (rows) => {
      rows[0].workflow_run.repository_id = 4;
    },
  ]) {
    const rows = inventory();
    mutate(rows);
    expect(() => nativeMeasurementInputs(rows, subject)).toThrow();
  }
  expect(() =>
    nativeMeasurementInputs(inventory(), { ...subject, attempt: 2 }),
  ).toThrow("this attempt");
});

test("the public roster retains independent originals and refuses unclassified artifacts", () => {
  const rows = [
    ...inventory(),
    item(90, "candidate-fixture"),
    item(91, "proof-fixture"),
    item(92, "npm-measurement-101-1"),
    { ...item(93, "ontology-comparison-1"), name: "ontology-comparison-1" },
    item(94, "ontology-comparison-proof-101-1"),
    {
      ...item(95, "owl-contract-failure-101-1"),
      name: "owl-contract-failure-101-1",
    },
    item(96, "owl-contract-101-1"),
    item(97, "ontology-comparison-proof-101-1"),
  ];
  const binding = { artifact: { id: 92 } };
  expect(
    selectFreshMeasurementOriginals(rows, binding, 90, 91, 94).map((r) => r.id),
  ).toEqual([90, 91, 92, 94, 96]);
  expect(() =>
    selectFreshMeasurementOriginals(rows, binding, 90, 91, 98),
  ).toThrow("Missing required qualification original");
  expect(() =>
    selectFreshMeasurementOriginals(
      [...rows, item(100, "future-producer")],
      binding,
      90,
      91,
      94,
    ),
  ).toThrow("Unclassified");
});

test("an empty checkpoint selects full acquisition in the real CLI and an unsuccessful native matrix cannot aggregate", () => {
  const dir = mkdtempSync(join(tmpdir(), "owlapi-measurement-route-"));
  const env = {
    ...process.env,
    GITHUB_REF: "refs/heads/main",
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_REPOSITORY: REPOSITORY,
    GITHUB_SHA: commit,
    GITHUB_RUN_ID: "101",
    GITHUB_RUN_ATTEMPT: "1",
    EVIDENCE_SHARD_INDEX: "0",
    NPM_EVIDENCE_CHECKPOINT: "",
    GH_TOKEN: "unused-local-fixture",
    GITHUB_OUTPUT: join(dir, "route"),
  };
  const command = (operation, extra = {}) =>
    execFileSync(
      process.execPath,
      ["scripts/release-npm-measurements.mjs", operation],
      { env: { ...env, ...extra }, stdio: "pipe", windowsHide: true },
    );
  try {
    command("plan");
    expect(readFileSync(env.GITHUB_OUTPUT, "utf8")).toBe(
      "compact=false\nscanner=true\n",
    );
    expect(() =>
      command("aggregate", { NPM_SHARDS_RESULT: "failure" }),
    ).toThrow("Every current measurement shard must complete");
    expect(() => command("shard")).toThrow("Signed baseline admission changed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Exercise the immutable archive contract with the real frozen Git material and synthetic
// native IDs. This fixture has no authority to open a live stage or a signed baseline.
test("a full aggregate round-trips through manifest binding and rejects changed receipt or origin", () => {
  const bytes = readControllerBlob(commit, measurementManifestPath);
  const target = JSON.parse(bytes);
  const keyBytes = stableJson({
    schemaVersion: 1,
    registryOrigin: "https://registry.npmjs.org",
    keys: target.registryKeys,
  });
  const native = nativeMeasurementInputs(inventory(), subject);
  const shards = indexes.map((index) => {
    const acquisition = {
      shard: { index, count: 34 },
      artifacts: target.artifacts.filter(
        (a) => Number.parseInt(a.artifactId.slice(0, 8), 16) % 34 === index,
      ),
    };
    return {
      index,
      acquisition,
      documentSha256: sha256Buffer(stableJson(acquisition)),
      originals: native.shards[index],
    };
  });
  const summary = {
    schemaVersion: 1,
    verdict: "VERIFIED",
    mode: "FULL_ACQUISITION",
    subject,
    checkpointObject: null,
    missReason: "NO_CHECKPOINT",
    baseline: null,
    recipeSha256: "b".repeat(64),
    registryKeysSha256: sha256Buffer(keyBytes),
    corpusRoot: target.corpusRoot,
    manifestSha256: sha256Buffer(bytes),
    lockfileSha256: sha256Buffer(
      readControllerBlob(commit, "package-lock.json"),
    ),
    archives: target.artifacts.length,
    occurrences: target.occurrences.length,
    reused: 0,
    fresh: target.artifacts.length,
  };
  const payload = {
    summary,
    keyOriginals: native.keys,
    registryKeySnapshot: keyBytes,
    shards,
  };
  const archive = () =>
    zipArchive([
      {
        path: "measurement.json",
        content: JSON.stringify(payload),
        compression: "deflated",
      },
    ]);
  const zip = archive();
  const descriptor = measurementArtifact({
    ...item(94, "npm-measurement-101-1"),
    digest: "sha256:" + sha256Buffer(zip),
    size_in_bytes: zip.length,
  });
  const npmMeasurement = readMeasurementArchive(
    zip,
    descriptor,
    subject,
    legacyController,
  );
  for (const digest of [
    "0ce2bb85493046892209ba4cbc85b0ae75fe50cfcd1ff07bd75aa3620452ae29",
    "3a7dd17f5567ed5d56284c483af0f9575b70b763b149f7a6756c94b1f7eb15c9",
  ]) {
    expect(
      readMeasurementArchive(zip, descriptor, subject, {
        readProducerDigest: () => digest,
      }),
    ).toEqual(npmMeasurement);
  }
  expect(() =>
    readMeasurementArchive(zip, descriptor, subject, {
      readProducerDigest: () => sha256Buffer("different issuing controller"),
    }),
  ).toThrow();
  const manifest = {
    ...subject,
    npmMeasurement,
    inputs: { "package-lock.json": summary.lockfileSha256 },
  };
  expect(verifyMeasurementBinding(manifest, zip, legacyController)).toEqual(
    npmMeasurement,
  );
  expect(() =>
    verifyMeasurementBinding(
      {
        ...manifest,
        npmMeasurement: { ...npmMeasurement, receiptSha256: "0".repeat(64) },
      },
      zip,
      legacyController,
    ),
  ).toThrow();
  expect(() =>
    readMeasurementArchive(zip, descriptor, { ...subject, attempt: 2 }),
  ).toThrow();
  shards[0].acquisition.artifacts = [];
  const edited = archive();
  expect(() =>
    readMeasurementArchive(
      edited,
      {
        ...descriptor,
        digest: "sha256:" + sha256Buffer(edited),
        bytes: edited.length,
      },
      subject,
      legacyController,
    ),
  ).toThrow();
});

test.each([false, true])(
  "reused shard records bind the shared baseline and each measured finding to the frozen corpus (archive census %s)",
  async (withCensus) => {
    const bytes = readControllerBlob(commit, measurementManifestPath);
    const target = JSON.parse(bytes);
    const keys = stableJson({ keys: target.registryKeys });
    const native = nativeMeasurementInputs(inventory(), subject);
    const recipeSha256 = "b".repeat(64);
    const baseline = {
      recipeSha256: withCensus ? "a".repeat(64) : recipeSha256,
    };
    const compatibility = withCensus
      ? {
          schemaVersion: 1,
          policy: "REGISTRY_GLOB_PATCH_WITH_ARCHIVE_CENSUS",
          sourceRecipeSha256: baseline.recipeSha256,
          candidateRecipeSha256: recipeSha256,
          measurementSha256: "c".repeat(64),
        }
      : undefined;
    const censuses = withCensus
      ? await originalCensusHashes(
          {
            manifest: target,
            compatibility,
            readBlob: (ref) => {
              const path = "docs/provenance/evidence/npm/" + ref.path;
              try {
                return readFileSync(new URL("../" + path, import.meta.url));
              } catch (error) {
                if (error.code !== "ENOENT") throw error;
                return readControllerBlob(commit, path);
              }
            },
          },
          target.artifacts,
        )
      : undefined;
    const summary = {
      schemaVersion: 1,
      verdict: "VERIFIED",
      mode: "VERIFIED_REUSE",
      subject,
      checkpointObject: "b".repeat(40),
      missReason: null,
      baseline,
      recipeSha256,
      ...(withCensus
        ? { compatibility, archiveCensusRootSha256: censusRootSha256(censuses) }
        : {}),
      corpusRoot: target.corpusRoot,
      manifestSha256: sha256Buffer(bytes),
      lockfileSha256: target.lockfile.sha256,
      registryKeysSha256: sha256Buffer(keys),
      archives: target.artifacts.length,
      occurrences: target.occurrences.length,
      reused: target.artifacts.length,
      fresh: 0,
    };
    const shards = indexes.map((index) => {
      const records = target.artifacts
        .filter(
          (a) => Number.parseInt(a.artifactId.slice(0, 8), 16) % 34 === index,
        )
        .map((artifact) => ({
          artifactId: artifact.artifactId,
          measurementOrigin: "BASELINE",
          ...(withCensus
            ? { archiveCensusSha256: censuses.get(artifact.artifactId) }
            : {}),
          tarball: artifact.tarball,
          archiveSha256: artifact.archive.evidence.sha256,
          scanSha256: artifact.scan.evidence.sha256,
          registrySignatureSha256: artifact.registrySignature.evidence.sha256,
          provenanceSha256: artifact.provenance.evidence.sha256,
          provenanceState: artifact.provenance.state,
        }));
      return {
        index,
        originals: native.shards[index],
        receipt: {
          subject,
          shard: { index, count: 34 },
          records,
          baselineSha256: sha256Buffer(stableJson(baseline)),
          ...(withCensus ? { compatibility } : {}),
          recipeSha256,
          lockfileSha256: summary.lockfileSha256,
          corpusRoot: summary.corpusRoot,
          registryKeySnapshotSha256: summary.registryKeysSha256,
          counters: { reused: records.length, fresh: 0 },
        },
      };
    });
    const read = () => {
      const payload = {
        summary,
        registryKeySnapshot: keys,
        keyOriginals: native.keys,
        shards: shards.map((shard) => ({
          ...shard,
          documentSha256: sha256Buffer(JSON.stringify(shard.receipt) + "\n"),
        })),
      };
      const zip = zipArchive([
        {
          path: "measurement.json",
          content: JSON.stringify(payload),
          compression: "deflated",
        },
      ]);
      return readMeasurementArchive(
        zip,
        measurementArtifact({
          ...item(94, "npm-measurement-101-1"),
          digest: "sha256:" + sha256Buffer(zip),
          size_in_bytes: zip.length,
        }),
        subject,
        legacyController,
      );
    };
    expect(read().reused).toBe(target.artifacts.length);
    const receipt = shards[0].receipt;
    if (withCensus) {
      const census = receipt.records[0].archiveCensusSha256;
      delete receipt.records[0].archiveCensusSha256;
      expect(read).toThrow();
      receipt.records[0].archiveCensusSha256 = "0".repeat(64);
      expect(read).toThrow();
      receipt.records[0].archiveCensusSha256 = census;
      delete receipt.compatibility;
      expect(read).toThrow();
      receipt.compatibility = compatibility;
    }
    const source = receipt.baselineSha256;
    receipt.baselineSha256 = "f".repeat(64);
    expect(read).toThrow();
    receipt.baselineSha256 = source;
    receipt.records[0].scanSha256 = "0".repeat(64);
    expect(read).toThrow();
  },
);
