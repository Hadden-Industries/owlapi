/** Historical, dependency-free encoding of the inputs observed for a compatible archive scan. */
import assert from "node:assert/strict";
import { stableJson } from "./canonical-json.mjs";
import { sha256Buffer } from "./release-file-utils.mjs";

const hash = (value) => sha256Buffer(stableJson(value));
const hex = /^[0-9a-f]{64}$/u;

export function assertMeasurementCompatibility(
  compatibility,
  sourceRecipeSha256,
  candidateRecipeSha256,
) {
  if (compatibility === undefined) {
    assert.equal(
      sourceRecipeSha256,
      candidateRecipeSha256,
      "Baseline recipe differs",
    );
    return;
  }
  assert.match(sourceRecipeSha256, hex);
  assert.match(candidateRecipeSha256, hex);
  assert.notEqual(sourceRecipeSha256, candidateRecipeSha256);
  assert.match(compatibility.measurementSha256, hex);
  assert.deepEqual(compatibility, {
    schemaVersion: 1,
    policy: "REGISTRY_GLOB_PATCH_WITH_ARCHIVE_CENSUS",
    sourceRecipeSha256,
    candidateRecipeSha256,
    measurementSha256: compatibility.measurementSha256,
  });
}

const sortPaths = (rows) =>
  rows.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

/** Include explicit and implicit directory entries; a directory ending in .node retains its descendants. */
export function scanInputCensus(inventory, excludedSuffixes) {
  const directories = new Set();
  const files = [];
  const excluded = [];
  for (const entry of inventory.entries) {
    if (
      entry.type === "FILE" &&
      excludedSuffixes.some((suffix) =>
        entry.path.toLowerCase().endsWith(suffix),
      )
    ) {
      excluded.push(entry);
      continue;
    }
    assert.ok(entry.type === "DIRECTORY" || entry.type === "FILE");
    const parts = entry.path.split("/");
    if (entry.type === "FILE") {
      files.push(entry);
      parts.pop();
    }
    while (parts.length) {
      directories.add(parts.join("/"));
      parts.pop();
    }
  }
  return {
    included: sortPaths([
      ...files,
      ...[...directories].map((path) => ({ path, type: "DIRECTORY" })),
    ]),
    excluded: sortPaths(excluded),
  };
}

export function archiveCensusDigest(
  compatibility,
  artifact,
  inventory,
  census,
) {
  return hash({
    schemaVersion: 1,
    measurementSha256: compatibility.measurementSha256,
    artifactId: artifact.artifactId,
    integrity: artifact.integrity,
    tarball: artifact.tarball,
    archiveSha256: artifact.archive.evidence.sha256,
    scanSha256: artifact.scan.evidence.sha256,
    physicalEntryCount: inventory.physicalEntryCount,
    duplicateEntries: inventory.duplicateEntries,
    included: census.included,
    excluded: census.excluded,
  });
}

export async function readMeasurementEnvelope(baseline, artifact, fact, kind) {
  const reference = artifact[fact].evidence;
  const bytes = await baseline.readBlob(reference);
  const envelope = JSON.parse(bytes);
  assert.ok(
    bytes.length === reference.bytes &&
      sha256Buffer(bytes) === reference.sha256 &&
      envelope.schemaVersion === 1 &&
      envelope.artifactId === artifact.artifactId &&
      envelope.kind === kind,
    "Invalid baseline " + fact + " envelope for " + artifact.artifactId,
  );
  return envelope.evidence;
}

export async function originalCensusHashes(baseline, artifacts) {
  const hashes = new Map();
  const originalById = new Map(
    baseline.manifest.artifacts.map((a) => [a.artifactId, a]),
  );
  for (const target of artifacts) {
    const original = originalById.get(target.artifactId);
    if (!original) continue;
    const archive = await readMeasurementEnvelope(
      baseline,
      original,
      "archive",
      "ARCHIVE_INVENTORY",
    );
    for (const field of [
      "name",
      "version",
      "resolved",
      "integrity",
      "tarball",
      "archive",
    ])
      assert.equal(
        stableJson(original[field]),
        stableJson(target[field]),
        "Target archive differs from signed origin",
      );
    assert.equal(
      stableJson(original.scan.evidence),
      stableJson(target.scan.evidence),
    );
    const census = scanInputCensus(
      archive,
      baseline.manifest.policy.scanner.preScanExcludedFileSuffixes,
    );
    hashes.set(
      original.artifactId,
      archiveCensusDigest(baseline.compatibility, original, archive, census),
    );
  }
  return hashes;
}

export function censusRootSha256(hashes) {
  return hash([...hashes].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}
