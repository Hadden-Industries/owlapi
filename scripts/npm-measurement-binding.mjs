import assert from "node:assert/strict";
import { crc32 } from "node:zlib";
import {
  matchesLogicalArtifact,
  parseArtifactName,
} from "../tooling/artifact-transport/identity.mjs";
import { sha256Buffer } from "./release-file-utils.mjs";
import { readZipArchiveFilesWith } from "./release-zip-core.mjs";
import { readControllerBlob } from "./release-controller-blob.mjs";
import { REPOSITORY } from "./release-identity.mjs";
import { stableJson } from "./canonical-json.mjs";
import { releaseTime } from "./release-native-time.mjs";
import { ubuntuRunner } from "./ubuntu-runner.mjs";
import {
  assertMeasurementCompatibility,
  censusRootSha256,
  originalCensusHashes,
} from "./npm-measurement-census.mjs";

import {
  measurementArtifact,
  measurementShardCount,
  verifyProducerRoster,
  assertProducer,
  nativeProducer,
  currentOriginals,
  shardRole,
} from "./npm-measurement-producer.mjs";
import { validateScanExecutionObservation } from "../util/third-party-evidence/scancode.mjs";
import { artifactShardIndex } from "../util/third-party-evidence/evidence-shards.mjs";

export const measurementManifestPath =
  "docs/provenance/npm-package-evidence.json";
export { measurementArtifact, measurementShardCount };
export const measurementLogical = ({ runId, attempt }) =>
  "npm-measurement-" + runId + "-" + attempt;
const hex = /^[a-f0-9]{64}$/u;

export function measurementSubject({ repository, commit, runId, attempt }) {
  assert.equal(repository, REPOSITORY);
  assert.match(commit, /^[a-f0-9]{40}$/u);
  for (const value of [runId, attempt])
    assert.ok(Number.isSafeInteger(Number(value)) && Number(value) > 0);
  return { repository, commit, runId: Number(runId), attempt: Number(attempt) };
}

// These are the only two historical controller blobs that issued schema 1 (08e3eb5c and
// 31d5acb7). A new or renamed producer can never implicitly select the legacy contract.
const legacyProducers = new Set([
  "0ce2bb85493046892209ba4cbc85b0ae75fe50cfcd1ff07bd75aa3620452ae29",
  "3a7dd17f5567ed5d56284c483af0f9575b70b763b149f7a6756c94b1f7eb15c9",
]);
const producerDigest = (commit) =>
  sha256Buffer(
    readControllerBlob(commit, "scripts/release-npm-measurements.mjs"),
  );

export function aggregateRole(subject) {
  return {
    logical: measurementLogical(subject),
    workflowJob: "third_party_evidence",
    name: "Release / third-party evidence",
    steps: [
      "Verify the complete shard roster against the committed corpus",
      "Retain the verified npm measurement aggregate",
    ],
  };
}
/** Bind the original native ZIP and its operation-specific payload to the signed qualification. */
export function readMeasurementArchive(
  bytes,
  descriptor,
  subject,
  { authority, aggregateProducer, readProducerDigest = producerDigest } = {},
) {
  assert.equal(bytes.length, descriptor.bytes);
  assert.equal("sha256:" + sha256Buffer(bytes), descriptor.digest);
  assert.ok(
    matchesLogicalArtifact(descriptor.name, measurementLogical(subject), {
      run: subject.runId,
      attempt: subject.attempt,
      legacy: false,
    }),
  );
  const members = readZipArchiveFilesWith(bytes, {
    crc32,
    expectedNames: new Set(["measurement.json"]),
    maximumUncompressedBytes: 8 * 1024 * 1024,
  });
  assert.deepEqual(
    members.map(({ path }) => path),
    ["measurement.json"],
  );
  const content = members[0].content;
  const data = JSON.parse(content);
  const { summary, shards, registryKeySnapshot, keyOriginals } = data;
  const supportsRetry = !legacyProducers.has(
    readProducerDigest(subject.commit),
  );
  assert.equal(summary.schemaVersion, supportsRetry ? 2 : 1);

  assert.equal(summary.verdict, "VERIFIED");
  assert.deepEqual(summary.subject, measurementSubject(subject));
  assert.ok(["FULL_ACQUISITION", "VERIFIED_REUSE"].includes(summary.mode));
  if (summary.mode === "VERIFIED_REUSE") {
    assert.match(summary.checkpointObject, /^[a-f0-9]{40}$/u);
    assertMeasurementCompatibility(
      summary.compatibility,
      summary.baseline.recipeSha256,
      summary.recipeSha256,
    );
    assert.equal(summary.missReason, null);
  } else {
    assert.equal(summary.baseline, null);
    assert.equal(summary.compatibility, undefined);
    assert.equal(summary.reused, 0);
    assert.ok(
      summary.checkpointObject
        ? /^[a-f0-9]{40}$/u.test(summary.checkpointObject) &&
            summary.missReason === "RECIPE_CHANGED"
        : summary.checkpointObject === null &&
            summary.missReason === "NO_CHECKPOINT",
    );
  }
  for (const field of [
    "lockfileSha256",
    "manifestSha256",
    "recipeSha256",
    "registryKeysSha256",
    "corpusRoot",
  ])
    assert.match(summary[field], hex);
  assert.equal(
    sha256Buffer(Buffer.from(registryKeySnapshot)),
    summary.registryKeysSha256,
  );
  const scope = { run: subject.runId, attempt: subject.attempt, legacy: false };
  function assertOriginals(originals, logical) {
    assert.ok(originals.length > 0);
    for (const entry of originals) {
      assert.deepEqual(
        measurementArtifact({ ...entry, size_in_bytes: entry.bytes }),
        entry,
      );
      assert.ok(matchesLogicalArtifact(entry.name, logical, scope));
    }
  }
  assertOriginals(keyOriginals, "npm-evidence-registry-keys");
  const targetBytes = readControllerBlob(
    subject.commit,
    measurementManifestPath,
  );
  const target = JSON.parse(targetBytes);
  const artifacts = new Map(
    target.artifacts.map((item) => [item.artifactId, item]),
  );
  const baselineSha256 = summary.baseline
    ? sha256Buffer(stableJson(summary.baseline))
    : null;
  assert.equal(sha256Buffer(targetBytes), summary.manifestSha256);
  assert.equal(
    sha256Buffer(readControllerBlob(subject.commit, "package-lock.json")),
    summary.lockfileSha256,
  );
  assert.equal(target.corpusRoot, summary.corpusRoot);
  assert.equal(target.artifacts.length, summary.archives);
  assert.equal(target.occurrences.length, summary.occurrences);
  assert.ok(
    [summary.fresh, summary.reused].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ),
  );
  assert.equal(summary.fresh + summary.reused, summary.archives);
  assert.deepEqual(
    shards.map((s) => s.index),
    Array.from({ length: measurementShardCount }, (_, i) => i),
  );
  if (supportsRetry) {
    const role = aggregateRole(subject);
    if (authority) {
      const expected = currentOriginals(
        authority.inventory,
        summary.subject,
        role.logical,
      );
      assert.ok(
        expected.some((a) => a.id === descriptor.id),
        "Aggregate is absent from original native inventory",
      );
      aggregateProducer = nativeProducer(authority, [descriptor], role);
    }
    const runner = ubuntuRunner(
      JSON.parse(
        readControllerBlob(subject.commit, "docs/release/runtime-policy.json"),
      ),
    );
    assertProducer(
      aggregateProducer,
      [descriptor],
      summary.subject,
      role,
      runner.label,
    );
    for (const predecessor of [
      { producer: data.keyProducer, originals: data.keyOriginals },
      ...shards.flatMap((shard) =>
        shard.primaryBlock ? [shard, shard.primaryBlock] : [shard],
      ),
    ]) {
      assert.notEqual(predecessor.producer.jobId, aggregateProducer.jobId);
      assert.ok(
        predecessor.originals.every(
          (original) => original.id !== descriptor.id,
        ),
      );
      assert.ok(
        releaseTime(predecessor.producer.completedAt) <=
          releaseTime(aggregateProducer.startedAt),
        "Aggregate precedes successful measurements",
      );
    }
    verifyProducerRoster(data, target, authority, runner.label);
  }
  const ids = [];
  const censuses = new Map();
  let reused = 0;
  for (const shard of shards) {
    if (!supportsRetry) assert.equal(shard.primaryBlock, undefined);
    assertOriginals(
      shard.originals,
      shardRole(
        shard.index,
        summary.mode === "VERIFIED_REUSE",
        Boolean(shard.primaryBlock),
      ).logical,
    );
    const members =
      summary.mode === "FULL_ACQUISITION"
        ? shard.acquisition.artifacts
        : shard.receipt.records;
    for (const { artifactId } of members)
      assert.equal(
        artifactShardIndex(artifactId, measurementShardCount),
        shard.index,
      );

    if (summary.mode === "FULL_ACQUISITION") {
      assert.equal(
        sha256Buffer(stableJson(shard.acquisition)),
        shard.documentSha256,
      );
      assert.deepEqual(
        [shard.acquisition.shard.index, shard.acquisition.shard.count],
        [shard.index, measurementShardCount],
      );
      if (supportsRetry) {
        for (const artifact of members) {
          const frozen = artifacts.get(artifact.artifactId);
          assert.ok(frozen, "Unknown full-acquisition archive");
          // ScanCode's per-file timeout is an observation of this particular host.
          const observed = { ...artifact, scan: { ...artifact.scan } };
          const expected = { ...frozen, scan: { ...frozen.scan } };
          const { execution } = observed.scan;
          delete observed.scan.execution;
          delete expected.scan.execution;
          assert.deepEqual(observed, expected);
          validateScanExecutionObservation(execution);
        }
      }
      ids.push(...shard.acquisition.artifacts.map((a) => a.artifactId));
    } else {
      const { receipt } = shard;
      assert.equal(
        sha256Buffer(JSON.stringify(receipt) + "\n"),
        shard.documentSha256,
      );
      assert.deepEqual(receipt.subject, summary.subject);
      assert.equal(receipt.baselineSha256, baselineSha256);
      assert.deepEqual(receipt.shard, {
        index: shard.index,
        count: measurementShardCount,
      });
      assert.equal(receipt.lockfileSha256, summary.lockfileSha256);
      assert.equal(receipt.recipeSha256, summary.recipeSha256);
      assert.deepEqual(receipt.compatibility, summary.compatibility);
      assert.equal(receipt.corpusRoot, summary.corpusRoot);
      assert.equal(
        receipt.registryKeySnapshotSha256,
        summary.registryKeysSha256,
      );
      for (const record of receipt.records) {
        const artifact = artifacts.get(record.artifactId);
        assert.ok(artifact, "Unknown measured archive");
        assert.ok(["BASELINE", "FRESH"].includes(record.measurementOrigin));
        assert.deepEqual(record.tarball, artifact.tarball);
        assert.equal(record.archiveSha256, artifact.archive.evidence.sha256);
        assert.equal(record.scanSha256, artifact.scan.evidence.sha256);
        assert.equal(
          record.registrySignatureSha256,
          artifact.registrySignature.evidence.sha256,
        );
        assert.equal(
          record.provenanceSha256,
          artifact.provenance.evidence.sha256,
        );
        assert.equal(record.provenanceState, artifact.provenance.state);
        if (supportsRetry) {
          validateScanExecutionObservation(record.execution);
          if (record.measurementOrigin === "BASELINE")
            assert.equal(record.execution, undefined);
        }
        if (summary.compatibility && record.measurementOrigin === "BASELINE") {
          assert.match(record.archiveCensusSha256, hex);
          censuses.set(record.artifactId, record.archiveCensusSha256);
        } else assert.equal(record.archiveCensusSha256, undefined);
        ids.push(record.artifactId);
      }
      const reusedInShard = receipt.records.filter(
        (r) => r.measurementOrigin === "BASELINE",
      ).length;
      assert.equal(receipt.counters.reused, reusedInShard);
      assert.equal(
        receipt.counters.fresh,
        receipt.records.length - reusedInShard,
      );
      if (supportsRetry) {
        const occurrences = target.occurrences.filter(
          (o) =>
            artifactShardIndex(o.artifactId, measurementShardCount) ===
            shard.index,
        );
        const verified = receipt.records.filter(
          (r) => r.provenanceState === "VERIFIED",
        ).length;
        assert.equal(
          receipt.occurrencesSha256,
          sha256Buffer(stableJson(occurrences)),
        );
        assert.deepEqual(receipt.counters, {
          reused: reusedInShard,
          fresh: receipt.records.length - reusedInShard,
          registrySignatureVerified: receipt.records.length,
          provenanceVerified: verified,
          provenanceNotPublished: receipt.records.length - verified,
          occurrences: occurrences.length,
        });
      }
      reused += reusedInShard;
    }
  }
  assert.deepEqual(
    ids.sort(),
    target.artifacts.map((a) => a.artifactId).sort(),
  );
  assert.equal(reused, summary.reused);
  if (summary.compatibility) {
    assert.equal(censuses.size, reused);
    assert.equal(censusRootSha256(censuses), summary.archiveCensusRootSha256);
  } else assert.equal(summary.archiveCensusRootSha256, undefined);
  return {
    ...summary,
    artifact: descriptor,
    ...(supportsRetry ? { aggregateProducer } : {}),
    receiptSha256: sha256Buffer(content),
  };
}

export function verifyMeasurementBinding(manifest, zip, options) {
  const binding = readMeasurementArchive(
    zip,
    manifest.npmMeasurement.artifact,
    manifest,
    {
      ...options,
      aggregateProducer: manifest.npmMeasurement.aggregateProducer,
    },
  );
  assert.deepEqual(binding, manifest.npmMeasurement);
  assert.equal(binding.lockfileSha256, manifest.inputs["package-lock.json"]);
  return binding;
}

export async function readQualificationMeasurement({
  read,
  token,
  measurement,
  subject,
}) {
  const {
    releaseJobs,
    checkedNativeJob,
    assertProtectedReleaseRun,
    assertTimedUpload,
  } = await import("./release-audit-job.mjs");
  const { GitHubReleaseClient } = await import("./github-release.mjs");
  const { downloadReleaseArtifact } = await import("./release-approvals.mjs");
  const { UBUNTU } = await import("./ubuntu-runner.mjs");
  const [original, run, jobs] = await Promise.all([
    read("/actions/artifacts/" + measurement.artifact_id, {
      retryArtifact404: true,
    }),
    read("/actions/runs/" + subject.runId),
    releaseJobs({ read }, subject.runId, subject.attempt),
  ]);
  assertProtectedReleaseRun(
    run,
    {
      workflow: ".github/workflows/release.yml",
      runId: subject.runId,
      attempt: subject.attempt,
      controller: subject.commit,
    },
    true,
  );
  const producer = checkedNativeJob(
    jobs,
    "Release / third-party evidence",
    run,
  );
  assert.equal(producer.run_attempt, Number(subject.attempt));
  assert.deepEqual(producer.labels, [UBUNTU.label]);
  assertTimedUpload(
    original,
    run,
    producer,
    measurementLogical(subject),
    "Retain the verified npm measurement aggregate",
  );
  assert.deepEqual(
    [String(original.id), original.digest, original.expired],
    [measurement.artifact_id, "sha256:" + measurement.artifact_digest, false],
  );
  const client = new GitHubReleaseClient({
    repository: subject.repository,
    token,
    reader: read,
  });
  const { readRunArtifacts } = await import("./github-evidence-reader.mjs");
  const inventory = !legacyProducers.has(producerDigest(subject.commit))
    ? await readRunArtifacts(read, Number(subject.runId))
    : undefined;
  return readMeasurementArchive(
    await downloadReleaseArtifact(client, original, 8 * 1024 * 1024),
    measurementArtifact(original),
    subject,
    {
      authority: { subject: measurementSubject(subject), jobs, run, inventory },
    },
  );
}

/** Reopen the independently signed Git objects at the original qualification time.
 * The native manifest and managed security observation have already been authenticated. */
export async function replayMeasurementAuthority(manifest) {
  const binding = manifest.npmMeasurement;
  const { npmMeasurementRecipeSha256, replayArchivedNpmMeasurementBaseline } =
    await import("./npm-measurement-baseline.mjs");
  assert.equal(
    binding.recipeSha256,
    npmMeasurementRecipeSha256(manifest.commit),
  );
  if (!binding.checkpointObject) return;
  const baseline = replayArchivedNpmMeasurementBaseline({
    checkpointObject: binding.checkpointObject,
    candidateCommit: manifest.commit,
    requiredScope: "ubuntu-archives",
    allowCompatibility: Boolean(binding.compatibility),
    verifiedAt: manifest.security.observedAt,
    registry: JSON.parse(
      readControllerBlob(
        manifest.commit,
        "docs/provenance/release-signers.json",
      ),
    ),
  });
  if (binding.mode === "VERIFIED_REUSE") {
    assert.equal(baseline.status, "admitted");
    assert.deepEqual(baseline.descriptor, binding.baseline);
    assert.deepEqual(baseline.compatibility, binding.compatibility);
    if (baseline.compatibility) {
      const { artifacts } = JSON.parse(
        readControllerBlob(manifest.commit, measurementManifestPath),
      );
      const expected = await originalCensusHashes(baseline, artifacts);
      assert.equal(expected.size, binding.reused);
      assert.equal(censusRootSha256(expected), binding.archiveCensusRootSha256);
    }
  } else {
    assert.equal(baseline.status, "miss");
    assert.equal(baseline.reason, binding.missReason);
  }
}

/** Keep the independent qualification proofs and classify transient evidence explicitly. */
export function selectFreshMeasurementOriginals(
  inventory,
  binding,
  candidateId,
  proofId,
  ontologyProofId,
) {
  const selected = new Set([
    Number(candidateId),
    Number(proofId),
    binding.artifact.id,
    Number(ontologyProofId),
  ]);
  const proofName =
    /^(?:standalone-portability-|recipient-material-case-|pending-recipient-material-|consumer-runtime-|runtime-qualification-|browser-consumer-|owl-contract-|corpus-|package-proof-\d+-\d+$|hadden-industries-owlapi-[\d.a-z-]+-candidate-\d+-\d+$|npm-measurement-\d+-\d+$)/u;
  const keep = inventory.filter((item) => {
    if (selected.has(item.id)) return true;
    const { logical } = parseArtifactName(item.name, { legacy: true });
    if (
      /^(?:npm-evidence-(?:registry-keys|(?:release|retry)-(?:[0-9]|[12][0-9]|3[0-3]))|ontology-comparison-(?:\d+|proof-\d+-\d+)|owl-contract-failure-\d+-\d+)$/u.test(
        logical,
      )
    )
      return false;
    if (proofName.test(logical)) return true;
    throw new Error("Unclassified release qualification artifact: " + logical);
  });
  for (const id of selected)
    assert.ok(
      keep.some((a) => a.id === id),
      "Missing required qualification original",
    );
  return keep;
}
