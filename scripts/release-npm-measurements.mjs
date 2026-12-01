/** Produce the current release's archive measurements on the fixed native shard roster. */
import assert from "node:assert/strict";
import {
  appendFileSync,
  existsSync,
  renameSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { admitNpmMeasurementBaseline } from "./npm-measurement-baseline.mjs";
import {
  measurementManifestPath,
  measurementShardCount,
  measurementSubject,
} from "./npm-measurement-binding.mjs";
import { PACKAGE_NAME, REPOSITORY } from "./release-identity.mjs";
import {
  createRepositoryReader,
  readRunArtifacts,
} from "./github-evidence-reader.mjs";
import { sha256Buffer } from "./release-file-utils.mjs";
import {
  acquireEvidence,
  AcquisitionError,
} from "../util/acquire-npm-package-evidence.mjs";
import { GitHubReleaseClient } from "./github-release.mjs";
import { downloadReleaseArtifact } from "./release-approvals.mjs";
import {
  indexes,
  keyRole,
  shardRole,
  blockedMarker,
  nativeProducer,
  currentOriginals,
  nativeMeasurementInputs,
  assertNativeRetryRoster,
  assertNativePrimaryRoster,
  readSingleMember,
  primaryBlocked,
  blockedRole,
  verifyProducerRoster,
} from "./npm-measurement-producer.mjs";
export { nativeMeasurementInputs } from "./npm-measurement-producer.mjs";
import { normalizeLockedRegistryGraph } from "../util/third-party-evidence/lock-graph.mjs";
import {
  reconcileReleaseMeasurementShard,
  verifyReleaseMeasurementShard,
  planReleaseMeasurements,
} from "../util/third-party-evidence/release-measurement-reuse.mjs";
import { verifyRepositoryEvidence } from "../util/verify-npm-package-evidence.mjs";
import { createEvidenceManifest } from "../util/third-party-evidence/evidence-manifest.mjs";
import { EVIDENCE_SHARD_NAME } from "../util/third-party-evidence/format.mjs";
import {
  assertProtectedReleaseRun,
  releaseJobs,
} from "./release-audit-job.mjs";
import {
  originalCensusHashes,
  censusRootSha256,
} from "./npm-measurement-census.mjs";

const shardRoot = ".release/evidence-shards";
const keyFile = ".release/registry-keys/npm-registry-keys.json";
const retryRoot = ".release/evidence-retries";
const outputRoot = ".release/evidence-shard";
const coordinate = (index) => shardRole(index).logical;
const retryCoordinate = (index) => shardRole(index, false, true).logical;
const write = (dir, name, value) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), JSON.stringify(value) + "\n", { flag: "wx" });
};

export function markerForError(error, context, artifacts) {
  if (
    !(error instanceof AcquisitionError) ||
    error.classification !== "EXTERNAL_BLOCKED" ||
    error.code !== "PROVENANCE_ATTESTATIONS_INCOMPLETE"
  )
    throw error;
  const cause = error.cause ?? error;
  if (
    !(cause instanceof AcquisitionError) ||
    cause.classification !== error.classification ||
    cause.code !== error.code
  )
    throw error;
  return blockedMarker(cause.message, context, artifacts);
}

async function readNative(read, subject, token) {
  const run = await read("/actions/runs/" + subject.runId);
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
  const [inventory, jobs] = await Promise.all([
    readRunArtifacts(read, subject.runId),
    releaseJobs({ read }, subject.runId, subject.attempt),
  ]);
  const client = new GitHubReleaseClient({
    repository: subject.repository,
    token,
    reader: read,
  });
  return {
    subject,
    run,
    inventory,
    jobs,
    client,
    downloadDeadline: performance.now() + 240_000,
  };
}

async function readOriginalMember(native, originals, filename) {
  const zips = await Promise.all(
    originals.map((descriptor) =>
      downloadReleaseArtifact(native.client, descriptor, 128 * 1024, {
        deadline: native.downloadDeadline,
      }),
    ),
  );
  const files = zips.map((zip, i) =>
    readSingleMember(zip, originals[i], filename),
  );
  assert.ok(
    files.every((file) => file.equals(files[0])),
    "Conflicting native measurement copies",
  );
  return { bytes: files[0], zips: zips.map((zip) => zip.toString("base64")) };
}

async function primaryBlock(native, compact, dir, context, artifacts) {
  const role = blockedRole(context.shard.index, compact);
  assert.ok(
    primaryBlocked(native, context.shard.index, compact),
    "Primary measurement already succeeded",
  );
  const originals = currentOriginals(
    native.inventory,
    native.subject,
    role.logical,
  );
  const producer = nativeProducer(native, originals, role);
  const { bytes, zips } = await readOriginalMember(
    native,
    originals,
    "blocked.json",
  );
  if (dir) {
    assert.deepEqual(readdirSync(dir), ["blocked.json"]);
    assert.ok(
      bytes.equals(readFileSync(join(dir, "blocked.json"))),
      "Substituted primary measurement diagnostic",
    );
  }
  const marker = JSON.parse(bytes);
  assert.deepEqual(
    marker,
    blockedMarker(marker.diagnostic, context, artifacts),
  );
  assert.ok(bytes.equals(Buffer.from(JSON.stringify(marker) + "\n")));
  return { marker, originals, producer, zips };
}
export async function runReleaseMeasurements(command, env) {
  assert.equal(env.GITHUB_REF, "refs/heads/main");
  assert.equal(env.GITHUB_EVENT_NAME, "workflow_dispatch");
  const subject = measurementSubject({
    repository: env.GITHUB_REPOSITORY,
    commit: env.GITHUB_SHA,
    runId: env.GITHUB_RUN_ID,
    attempt: env.GITHUB_RUN_ATTEMPT,
  });
  const read = createRepositoryReader({
    repository: REPOSITORY,
    token: env.GH_TOKEN,
    budgetMs: 300_000,
    requestLimit: 96,
  });
  const checkpointObject = env.NPM_EVIDENCE_CHECKPOINT || "";
  const baseline = await admitNpmMeasurementBaseline({
    checkpointObject,
    candidateCommit: subject.commit,
    requiredScope: "ubuntu-archives",
    client: { read },
  });
  const compact = baseline.status === "admitted";
  assert.ok(
    compact ||
      (baseline.status === "miss" &&
        ["NO_CHECKPOINT", "RECIPE_CHANGED"].includes(baseline.reason)),
  );
  const graph = normalizeLockedRegistryGraph(readFileSync("package-lock.json"));
  const manifestBytes = readFileSync(measurementManifestPath);
  const manifest = JSON.parse(manifestBytes);
  assert.equal(graph.package.name, PACKAGE_NAME);
  assert.deepEqual(manifest.package, graph.package);
  const planning = command === "retry-plan";
  const aggregating = command === "aggregate";
  if (aggregating || planning) {
    assert.equal(
      env.NPM_SHARDS_RESULT,
      "success",
      "Every current measurement shard must complete",
    );
  }
  let shard;
  if (!aggregating && !planning) {
    assert.match(env.EVIDENCE_SHARD_INDEX, /^(0|[1-9]\d?)$/u);
    shard = {
      index: Number(env.EVIDENCE_SHARD_INDEX),
      count: measurementShardCount,
    };
    assert.ok(shard.index < shard.count);
    if (command === "plan") {
      const plan =
        compact &&
        planReleaseMeasurements({ baseline, manifest, graph, shard });
      appendFileSync(
        env.GITHUB_OUTPUT,
        "compact=" +
          compact +
          "\nscanner=" +
          (!compact || plan.fresh > 0) +
          "\n",
      );
      return;
    }
    assert.ok(
      ["acquire", "retry-acquire", "shard", "retry-shard"].includes(command),
    );
    assert.equal(
      command.endsWith("shard"),
      compact,
      "Signed baseline admission changed after planning",
    );
  }

  const authority = await readNative(read, subject, env.GH_TOKEN);
  const originals = currentOriginals(
    authority.inventory,
    subject,
    keyRole.logical,
  );
  const keyProducer = nativeProducer(authority, originals, keyRole);
  const { bytes: keyBytes, zips: keyZips } = await readOriginalMember(
    authority,
    originals,
    "npm-registry-keys.json",
  );
  if (!planning)
    assert.ok(
      keyBytes.equals(readFileSync(keyFile)),
      "Substituted same-attempt registry keys",
    );
  const registryKeySnapshot = keyBytes.toString("utf8");
  const keys = JSON.parse(registryKeySnapshot);
  const manifestSha256 = sha256Buffer(manifestBytes);
  const registryKeysSha256 = sha256Buffer(registryKeySnapshot);
  const context = (index) => ({
    subject,
    shard: { index, count: measurementShardCount },
    checkpointObject: checkpointObject || null,
    mode: compact ? "VERIFIED_REUSE" : "FULL_ACQUISITION",
    manifestSha256,
    registryKeysSha256,
  });
  if (shard) {
    const retry = command.startsWith("retry-");
    if (retry)
      await primaryBlock(
        authority,
        compact,
        ".release/evidence-primary",
        context(shard.index),
        manifest.artifacts,
      );
    assert.ok(!existsSync(outputRoot), "Measurement output must be new");
    try {
      if (compact) {
        const receipt = await reconcileReleaseMeasurementShard({
          baseline,
          manifest,
          graph,
          subject,
          shard,
          registryKeySnapshot: keys,
          stagingRoot: ".release/measurement-work",
          scancode: env.SCANCODE_COMMAND,
        });
        write(outputRoot, "receipt.json", receipt);
      } else {
        const result = await acquireEvidence({
          shard: { ...shard, outputRoot },
          scancode: env.SCANCODE_COMMAND,
          registryKeySnapshot: keys,
        });
        process.stdout.write(
          JSON.stringify({ status: "SHARD_WRITTEN", summary: result.summary }) +
            "\n",
        );
      }
    } catch (error) {
      if (retry) throw error;
      const marker = markerForError(
        error,
        context(shard.index),
        manifest.artifacts,
      );
      assert.ok(
        !existsSync(outputRoot),
        "Partial measurement output cannot authorize a retry",
      );
      write(outputRoot, "blocked.json", marker);
      appendFileSync(env.GITHUB_OUTPUT, "blocked=true\n");
      console.warn(JSON.stringify(marker));
    }
    return;
  }
  if (!planning)
    assert.deepEqual(
      readdirSync(shardRoot).sort(),
      indexes.map(coordinate).sort(),
    );
  const retries = indexes.filter((index) =>
    primaryBlocked(authority, index, compact),
  );
  const native = nativeMeasurementInputs(
    authority.inventory,
    subject,
    planning ? [] : retries,
  );
  const blocked = new Map();
  // At most four diagnostic coordinates (up to three equivalent transport ZIPs each)
  // share a single download deadline, including when every primary is blocked.
  for (let offset = 0; offset < retries.length; offset += 4) {
    const batch = retries.slice(offset, offset + 4);
    const markers = await Promise.all(
      batch.map((index) =>
        primaryBlock(
          authority,
          compact,
          planning ? null : join(shardRoot, coordinate(index)),
          context(index),
          manifest.artifacts,
        ),
      ),
    );
    batch.forEach((index, i) => blocked.set(index, markers[i]));
  }
  for (const index of indexes) {
    if (blocked.has(index)) continue;
    nativeProducer(authority, native.shards[index], shardRole(index, compact));
    if (!planning)
      assert.ok(
        !existsSync(join(shardRoot, coordinate(index), "blocked.json")),
        "Unacknowledged primary marker",
      );
  }
  if (planning) {
    assertNativePrimaryRoster(authority.jobs);
    appendFileSync(
      env.GITHUB_OUTPUT,
      "shards=" + JSON.stringify(retries) + "\n",
    );
    return;
  }
  assert.equal(env.NPM_RETRIES_RESULT, retries.length ? "success" : "skipped");
  assertNativeRetryRoster(authority.jobs, retries);
  assert.deepEqual(
    existsSync(retryRoot) ? readdirSync(retryRoot).sort() : [],
    retries.map(retryCoordinate).sort(),
  );
  const selectedDir = (index) =>
    blocked.has(index)
      ? join(retryRoot, retryCoordinate(index))
      : join(shardRoot, coordinate(index));
  let mergeRoot = shardRoot;
  if (!compact && retries.length) {
    // The full-acquisition merger accepts exactly one directory per coordinate.
    // Preserve each original diagnostic and move only complete inputs into its roster.
    mergeRoot = ".release/selected-evidence-shards";
    mkdirSync(mergeRoot);
    for (const index of indexes)
      renameSync(selectedDir(index), join(mergeRoot, coordinate(index)));
  }
  if (compact) {
    await verifyRepositoryEvidence();
    assert.deepEqual(
      createEvidenceManifest({
        graph,
        policy: manifest.policy,
        registryKeys: manifest.registryKeys,
        artifacts: manifest.artifacts,
        blobs: manifest.blobs,
      }),
      manifest,
    );
  } else {
    const { mergeEvidenceShardDirectories } =
      await import("../util/merge-npm-package-evidence.mjs");
    await mergeEvidenceShardDirectories({
      inputRoot: mergeRoot,
      outputRoot: ".release/evidence-aggregate",
      verifyCommitted: true,
    });
  }
  let reused = 0;
  const originalCensuses = baseline.compatibility
    ? await originalCensusHashes(baseline, manifest.artifacts)
    : undefined;
  let fresh = 0;
  const shards = [];
  for (const index of indexes) {
    const dir = compact
      ? selectedDir(index)
      : join(mergeRoot, coordinate(index));
    const bytes = readFileSync(
      join(dir, compact ? "receipt.json" : EVIDENCE_SHARD_NAME),
    );
    const document = JSON.parse(bytes);
    if (compact) {
      assert.deepEqual(readdirSync(dir), ["receipt.json"]);
      await verifyReleaseMeasurementShard({
        originalCensuses,
        receipt: document,
        manifest,
        graph,
        baseline,
        registryKeySnapshot: keys,
        subject,
        shard: { index, count: measurementShardCount },
      });
      reused += document.counters.reused;
      fresh += document.counters.fresh;
    } else {
      assert.equal(document.shard.count, measurementShardCount);
      assert.equal(document.shard.index, index);
      fresh += document.artifacts.length;
    }
    shards.push({
      index,
      documentSha256: sha256Buffer(bytes),
      originals: blocked.has(index)
        ? native.retries[index]
        : native.shards[index],
      producer: nativeProducer(
        authority,
        blocked.has(index) ? native.retries[index] : native.shards[index],
        shardRole(index, compact, blocked.has(index)),
      ),
      ...(blocked.has(index) ? { primaryBlock: blocked.get(index) } : {}),
      ...(compact ? { receipt: document } : { acquisition: document }),
    });
  }
  assert.equal(reused + fresh, graph.artifacts.length);
  if (originalCensuses) assert.equal(originalCensuses.size, reused);
  const summary = {
    schemaVersion: 2,
    verdict: "VERIFIED",
    mode: compact ? "VERIFIED_REUSE" : "FULL_ACQUISITION",
    subject,
    checkpointObject: checkpointObject || null,
    missReason: compact ? null : baseline.reason,
    baseline: compact ? baseline.descriptor : null,
    recipeSha256: baseline.recipeSha256,
    ...(originalCensuses
      ? {
          compatibility: baseline.compatibility,
          archiveCensusRootSha256: censusRootSha256(originalCensuses),
        }
      : {}),
    corpusRoot: manifest.corpusRoot,
    manifestSha256,
    lockfileSha256: graph.lockfileSha256,
    registryKeysSha256,
    archives: graph.artifacts.length,
    occurrences: graph.occurrences.length,
    reused,
    fresh,
  };
  const data = {
    summary,
    registryKeySnapshot,
    keyOriginals: native.keys,
    keyProducer,
    keyZips,
    shards,
  };
  verifyProducerRoster(data, manifest, authority);
  write(".release/npm-measurement", "measurement.json", data);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await runReleaseMeasurements(process.argv[2], process.env);
