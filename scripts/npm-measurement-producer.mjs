/** Native GitHub evidence for a release's bounded, same-attempt measurement retry. */
import assert from "node:assert/strict";
import { crc32 } from "node:zlib";
import {
  parseArtifactName,
  selectArtifactGroups,
} from "../tooling/artifact-transport/identity.mjs";
import { artifactShardIndex } from "../util/third-party-evidence/evidence-shards.mjs";
import { assertTimedUpload, checkedNativeJob } from "./release-audit-job.mjs";
import { sha256Buffer } from "./release-file-utils.mjs";
import { releaseTime } from "./release-native-time.mjs";
import { readZipArchiveFilesWith } from "./release-zip-core.mjs";
import { REPOSITORY_ID } from "./release-identity.mjs";
import { UBUNTU } from "./ubuntu-runner.mjs";

export const measurementShardCount = 34;
export const indexes = Array.from(
  { length: measurementShardCount },
  (_, i) => i,
);
export const keyRole = {
  logical: "npm-evidence-registry-keys",
  workflowJob: "third_party_evidence_registry_keys",
  name: "Release / third-party evidence / npm registry signing keys",
  steps: [
    "Snapshot and validate npm's signing keys once for this run",
    "Retain the exact same-run signing-key snapshot",
  ],
};
export function shardRole(index, compact, retry = false) {
  assert.ok(indexes.includes(index));
  return {
    logical: (retry ? "npm-evidence-retry-" : "npm-evidence-release-") + index,
    workflowJob: retry
      ? "third_party_evidence_retry"
      : "third_party_evidence_shard",
    name:
      "Release / third-party evidence / " +
      (retry ? "retry shard " : "shard ") +
      index,
    steps: [
      compact
        ? "Verify the current registry and measure cold archives"
        : "Acquire this deterministic evidence shard",
      retry
        ? "Retain the independently verifiable retry shard for aggregation"
        : "Retain the independently verifiable shard for aggregation",
    ],
  };
}

export const blockedUpload =
  "Retain the incomplete provenance diagnostic for retry";
export function blockedRole(index, compact) {
  const role = shardRole(index, compact);
  return { ...role, steps: [role.steps[0], blockedUpload] };
}

export function primaryBlocked({ jobs, run }, index, compact) {
  const role = shardRole(index, compact);
  const job = checkedNativeJob(jobs, role.name, run);
  const outcomes = [role.steps[1], blockedUpload].map((name) => {
    const matches = job.steps.filter((s) => s.name === name);
    assert.equal(matches.length, 1, "Missing or ambiguous primary upload step");
    assert.equal(matches[0].status, "completed");
    return matches[0].conclusion;
  });
  assert.ok(
    outcomes.join() === "success,skipped" ||
      outcomes.join() === "skipped,success",
    "Ambiguous primary measurement disposition",
  );
  return outcomes[1] === "success";
}

export function measurementArtifact({ id, name, digest, size_in_bytes }) {
  assert.ok(
    Number.isSafeInteger(id) &&
      id > 0 &&
      Number.isSafeInteger(size_in_bytes) &&
      size_in_bytes > 0,
  );
  assert.match(digest, /^sha256:[a-f0-9]{64}$/u);
  return { id, name, digest, bytes: size_in_bytes };
}

export function currentOriginals(inventory, subject, logical) {
  const groups = selectArtifactGroups(inventory, {
    name: logical,
    run: subject.runId,
    attempt: subject.attempt,
  });
  return groups.get(logical).map((item) => {
    assert.equal(
      item.identity.attempt,
      subject.attempt,
      "Measurement inputs require producers from this attempt",
    );
    assert.deepEqual(
      [
        item.workflow_run?.id,
        item.workflow_run?.head_sha,
        item.workflow_run?.repository_id,
        item.workflow_run?.head_repository_id,
        item.expired,
      ],
      [subject.runId, subject.commit, REPOSITORY_ID, REPOSITORY_ID, false],
    );
    return measurementArtifact(item);
  });
}

export function nativeMeasurementInputs(inventory, subject, retries = []) {
  const expected = new Set([
    keyRole.logical,
    ...indexes.map((i) => shardRole(i).logical),
    ...retries.map((i) => shardRole(i, false, true).logical),
  ]);
  for (const artifact of inventory) {
    const id = parseArtifactName(artifact.name, { legacy: true });
    if (
      id.logical.startsWith("npm-evidence-") &&
      (id.legacy || id.attempt === subject.attempt)
    ) {
      assert.ok(
        !id.legacy &&
          id.run === String(subject.runId) &&
          expected.has(id.logical),
        "Unexpected native measurement artifact",
      );
    }
  }
  return {
    keys: currentOriginals(inventory, subject, keyRole.logical),
    shards: indexes.map((i) =>
      currentOriginals(inventory, subject, shardRole(i).logical),
    ),
    retries: Object.fromEntries(
      retries.map((i) => [
        i,
        currentOriginals(inventory, subject, shardRole(i, false, true).logical),
      ]),
    ),
  };
}

export function assertProducer(
  producer,
  originals,
  subject,
  role,
  runnerLabel = UBUNTU.label,
) {
  const { jobId, runnerId, startedAt, completedAt, steps, uploads } = producer;
  assert.equal(
    producer.runnerGroup,
    "GitHub Actions",
    "Require a GitHub-hosted measurement runner",
  );
  assert.ok([jobId, runnerId].every((n) => Number.isSafeInteger(n) && n > 0));
  assert.deepEqual(
    [
      producer.name,
      producer.runner,
      producer.runId,
      producer.attempt,
      producer.commit,
    ],
    [role.name, runnerLabel, subject.runId, subject.attempt, subject.commit],
  );
  assert.deepEqual(
    steps.map((s) => s.name),
    role.steps,
  );
  const times = [
    startedAt,
    ...steps.flatMap((s) => [s.startedAt, s.completedAt]),
    completedAt,
  ].map(releaseTime);
  assert.ok(
    times.every((t, i) => i === 0 || t >= times[i - 1]),
    "Invalid native measurement step timing",
  );
  assert.deepEqual(
    uploads.map((u) => u.id),
    originals.map((o) => o.id),
  );
  const [upload] = steps.slice(-1);
  const copies = selectArtifactGroups(originals, {
    name: role.logical,
    run: subject.runId,
    attempt: subject.attempt,
  }).get(role.logical);
  assert.equal(copies.length, originals.length);
  for (const [i, copy] of copies.entries()) {
    assert.deepEqual(
      measurementArtifact({ ...copy, size_in_bytes: copy.bytes }),
      originals[i],
    );
    assert.equal(copy.identity.attempt, subject.attempt);
    assert.equal(
      copy.identity.producer,
      sha256Buffer(role.workflowJob + "\n" + role.logical).slice(0, 16),
    );
    const time = releaseTime(uploads[i].createdAt);
    assert.ok(
      releaseTime(upload.startedAt) <= time &&
        time <= releaseTime(upload.completedAt),
      "Artifact outside measurement upload",
    );
  }
}

export function nativeProducer(
  { jobs, run, inventory, subject },
  originals,
  role,
) {
  const job = checkedNativeJob(jobs, role.name, run);
  assert.deepEqual(job.labels, [UBUNTU.label]);
  const steps = role.steps.map((name) => {
    const matches = job.steps.filter((s) => s.name === name);
    assert.equal(
      matches.length,
      1,
      "Missing or ambiguous native measurement step",
    );
    const [step] = matches;
    assert.deepEqual([step.status, step.conclusion], ["completed", "success"]);
    return { name, startedAt: step.started_at, completedAt: step.completed_at };
  });
  const uploads = originals.map((original) => {
    const artifact = inventory.find((a) => a.id === original.id);
    assert.deepEqual(measurementArtifact(artifact), original);
    assertTimedUpload(artifact, run, job, role.logical, role.steps.at(-1));
    return { id: artifact.id, createdAt: artifact.created_at };
  });
  const producer = {
    jobId: job.id,
    name: job.name,
    runner: job.labels[0],
    runnerId: job.runner_id,
    runnerGroup: job.runner_group_name,
    runId: job.run_id,
    attempt: job.run_attempt,
    commit: job.head_sha,
    startedAt: job.started_at,
    completedAt: job.completed_at,
    steps,
    uploads,
  };
  assertProducer(producer, originals, subject, role);
  return producer;
}

export function assertNativePrimaryRoster(jobs) {
  const primaryPrefix = "Release / third-party evidence / shard ";
  assert.deepEqual(
    jobs
      .filter((j) => j.name.startsWith(primaryPrefix))
      .map((j) => j.name)
      .sort(),
    indexes.map((i) => primaryPrefix + i).sort(),
    "Unexpected primary measurement jobs",
  );
}
export function assertNativeRetryRoster(jobs, retries) {
  assertNativePrimaryRoster(jobs);
  const prefix = "Release / third-party evidence / retry shard ";
  const names = jobs
    .filter(
      (j) =>
        j.name.startsWith(prefix) &&
        !(retries.length === 0 && j.conclusion === "skipped" && !j.runner_id),
    )
    .map((j) => j.name)
    .sort();
  assert.deepEqual(
    names,
    retries.map((i) => shardRole(i, false, true).name).sort(),
  );
}

// Both the compact and full acquisition implementations expose a typed error.
// Its innermost diagnostic binds the failure to the frozen archive and predicates.
const incompleteCode = "PROVENANCE_ATTESTATIONS_INCOMPLETE";
export function blockedMarker(diagnostic, context, artifacts) {
  let match = /^Registry omitted (.+) for ([0-9a-f]{64})$/u.exec(diagnostic);
  if (!match) {
    const full =
      /^Registry did not return required attestations for ([0-9a-f]{64}): (.+)$/u.exec(
        diagnostic,
      );
    assert.ok(full, "Unknown incomplete provenance diagnostic");
    match = [full[0], full[2], full[1]];
  }
  assert.equal(match[0], diagnostic);
  const [, predicates, artifactId] = match;
  const missing = predicates.split(", ");
  assert.ok(
    missing.length >= 1 &&
      missing.length <= 2 &&
      new Set(missing).size === missing.length,
  );
  assert.ok(
    missing.every(
      (p) =>
        /^https:\/\/slsa\.dev\/provenance\/v\d+(?:\.\d+)*$/u.test(p) ||
        p === "https://github.com/npm/attestation/tree/main/specs/publish/v0.1",
    ),
  );
  assert.equal(
    artifactShardIndex(artifactId, measurementShardCount),
    context.shard.index,
  );
  assert.equal(
    artifacts.find((a) => a.artifactId === artifactId)?.provenance.state,
    "VERIFIED",
  );
  return {
    schemaVersion: 1,
    classification: "EXTERNAL_BLOCKED",
    code: incompleteCode,
    ...context,
    artifactId,
    missing,
    diagnostic,
  };
}

export function readSingleMember(zip, descriptor, filename) {
  assert.equal(zip.length, descriptor.bytes);
  assert.equal("sha256:" + sha256Buffer(zip), descriptor.digest);
  const [file] = readZipArchiveFilesWith(zip, {
    crc32,
    expectedNames: new Set([filename]),
    maximumUncompressedBytes: 128 * 1024,
  });
  return file.content;
}
/** Replay the successful native dispatch's checked projections from the aggregate. With
 * live authority, match the entire roster to the original GitHub records again. */
export function verifyProducerRoster(
  data,
  target,
  authority,
  runnerLabel = UBUNTU.label,
) {
  const {
    summary,
    shards,
    keyProducer,
    keyOriginals,
    registryKeySnapshot,
    keyZips,
  } = data;
  const { subject } = summary;
  const compact = summary.mode === "VERIFIED_REUSE";
  const retries = shards
    .filter((s) => Object.hasOwn(s, "primaryBlock"))
    .map((s) => s.index);
  assert.deepEqual(
    shards.map((s) => s.index),
    indexes,
    "Incomplete or duplicate measurement shards",
  );
  let native;
  if (authority) {
    native = nativeMeasurementInputs(authority.inventory, subject, retries);
    assertNativeRetryRoster(authority.jobs, retries);
    assert.deepEqual(
      indexes.filter((i) => primaryBlocked(authority, i, compact)),
      retries,
    );
  }
  const jobIds = new Set();
  const artifactIds = new Set();
  function verify(role, originals, producer, current) {
    assertProducer(producer, originals, subject, role, runnerLabel);
    assert.ok(!jobIds.has(producer.jobId), "Repeated native measurement job");
    jobIds.add(producer.jobId);
    for (const original of originals) {
      assert.ok(!artifactIds.has(original.id), "Repeated measurement artifact");
      artifactIds.add(original.id);
    }
    if (authority) {
      assert.deepEqual(originals, current);
      assert.deepEqual(producer, nativeProducer(authority, current, role));
    }
  }
  function verifyMemberCopies(originals, zips, filename, content) {
    assert.equal(zips.length, originals.length);
    zips.forEach((encoded, i) => {
      const file = readSingleMember(
        Buffer.from(encoded, "base64"),
        originals[i],
        filename,
      );
      assert.ok(
        file.equals(Buffer.from(content)),
        "Substituted original measurement payload",
      );
    });
  }
  verify(keyRole, keyOriginals, keyProducer, native?.keys);
  verifyMemberCopies(
    keyOriginals,
    keyZips,
    "npm-registry-keys.json",
    registryKeySnapshot,
  );
  for (const shard of shards) {
    const { index, originals, producer } = shard;
    const block = shard.primaryBlock;
    if (Object.hasOwn(shard, "primaryBlock")) {
      const role = blockedRole(index, compact);
      verify(role, block.originals, block.producer, native?.shards[index]);
      const marker = blockedMarker(
        block.marker.diagnostic,
        {
          subject,
          shard: { index, count: measurementShardCount },
          checkpointObject: summary.checkpointObject,
          mode: summary.mode,
          manifestSha256: summary.manifestSha256,
          registryKeysSha256: summary.registryKeysSha256,
        },
        target.artifacts,
      );
      assert.deepEqual(block.marker, marker);
      verifyMemberCopies(
        block.originals,
        block.zips,
        "blocked.json",
        JSON.stringify(block.marker) + "\n",
      );
      assert.notEqual(
        producer.runnerId,
        block.producer.runnerId,
        "Retry must measure on an independent runner",
      );
      assert.ok(
        releaseTime(block.producer.completedAt) <=
          releaseTime(producer.startedAt),
        "Retry precedes completion of its primary",
      );
    }
    verify(
      shardRole(index, compact, Boolean(block)),
      originals,
      producer,
      block ? native?.retries[index] : native?.shards[index],
    );
    assert.ok(
      releaseTime(keyProducer.completedAt) <=
        releaseTime((block?.producer ?? producer).startedAt),
      "Measurement precedes the signing-key snapshot",
    );
  }
}
