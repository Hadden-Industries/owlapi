/** Produce the current release's archive measurements on the fixed native shard roster. */
import assert from "node:assert/strict";
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { admitNpmMeasurementBaseline } from "./npm-measurement-baseline.mjs";
import {
  measurementArtifact,
  measurementManifestPath,
  measurementShardCount,
  measurementSubject,
} from "./npm-measurement-binding.mjs";
import {
  PACKAGE_NAME,
  REPOSITORY,
  REPOSITORY_ID,
} from "./release-identity.mjs";
import {
  createRepositoryReader,
  readRunArtifacts,
} from "./github-evidence-reader.mjs";
import { sha256Buffer } from "./release-file-utils.mjs";
import { selectArtifactGroups } from "../tooling/artifact-transport/identity.mjs";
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
  assertTimedUpload,
  checkedNativeJob,
  releaseJobs,
} from "./release-audit-job.mjs";
import { UBUNTU } from "./ubuntu-runner.mjs";
import {
  originalCensusHashes,
  censusRootSha256,
} from "./npm-measurement-census.mjs";

const shardRoot = ".release/evidence-shards";
const keyFile = ".release/registry-keys/npm-registry-keys.json";
const coordinate = (index) => "npm-evidence-release-" + index;
const write = (dir, name, value) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), JSON.stringify(value) + "\n", { flag: "wx" });
};

export function nativeMeasurementInputs(inventory, subject) {
  function originals(logical) {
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
  return {
    keys: originals("npm-evidence-registry-keys"),
    shards: Array.from({ length: measurementShardCount }, (_, i) =>
      originals(coordinate(i)),
    ),
  };
}

function measurementProducer(
  jobs,
  run,
  inventory,
  originals,
  name,
  measured,
  uploaded,
  logical,
) {
  const job = checkedNativeJob(
    jobs,
    "Release / third-party evidence / " + name,
    run,
  );
  assert.equal(job.run_attempt, run.run_attempt);
  assert.deepEqual(job.labels, [UBUNTU.label]);
  const steps = [measured, uploaded].map((stepName) => {
    const matches = job.steps.filter((s) => s.name === stepName);
    assert.equal(matches.length, 1);
    const [step] = matches;
    assert.ok(step.status === "completed" && step.conclusion === "success");
    return {
      name: step.name,
      startedAt: step.started_at,
      completedAt: step.completed_at,
    };
  });
  assert.ok(Date.parse(steps[0].completedAt) <= Date.parse(steps[1].startedAt));
  for (const entry of originals)
    assertTimedUpload(
      inventory.find((a) => a.id === entry.id),
      run,
      job,
      logical,
      uploaded,
    );
  return {
    jobId: job.id,
    name: job.name,
    runner: job.labels[0],
    startedAt: job.started_at,
    completedAt: job.completed_at,
    steps,
  };
}

async function run(command, env) {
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
  if (command !== "aggregate") {
    assert.match(env.EVIDENCE_SHARD_INDEX, /^(0|[1-9]\d?)$/u);
    const shard = {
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
    assert.equal(command, "shard");
    assert.ok(compact, "Signed baseline admission changed after planning");
    const registryKeySnapshot = JSON.parse(readFileSync(keyFile));
    const receipt = await reconcileReleaseMeasurementShard({
      baseline,
      manifest,
      graph,
      subject,
      shard,
      registryKeySnapshot,
      stagingRoot: ".release/measurement-work",
      scancode: env.SCANCODE_COMMAND,
    });
    write(".release/evidence-shard", "receipt.json", receipt);
    return;
  }
  assert.equal(
    env.NPM_SHARDS_RESULT,
    "success",
    "Every current measurement shard must complete",
  );
  const registryKeySnapshot = readFileSync(keyFile, "utf8");
  const keys = JSON.parse(registryKeySnapshot);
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
  const native = nativeMeasurementInputs(inventory, subject);
  const keyProducer = measurementProducer(
    jobs,
    run,
    inventory,
    native.keys,
    "npm registry signing keys",
    "Snapshot and validate npm's signing keys once for this run",
    "Retain the exact same-run signing-key snapshot",
    "npm-evidence-registry-keys",
  );
  const indexes = Array.from({ length: measurementShardCount }, (_, i) => i);
  assert.deepEqual(
    readdirSync(shardRoot).sort(),
    indexes.map(coordinate).sort(),
  );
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
      inputRoot: shardRoot,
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
    const dir = join(shardRoot, coordinate(index));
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
      originals: native.shards[index],
      producer: measurementProducer(
        jobs,
        run,
        inventory,
        native.shards[index],
        "shard " + index,
        compact
          ? "Verify the current registry and measure cold archives"
          : "Acquire this deterministic evidence shard",
        "Retain the independently verifiable shard for aggregation",
        coordinate(index),
      ),
      ...(compact ? { receipt: document } : { acquisition: document }),
    });
  }
  assert.equal(reused + fresh, graph.artifacts.length);
  if (originalCensuses) assert.equal(originalCensuses.size, reused);
  const summary = {
    schemaVersion: 1,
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
    manifestSha256: sha256Buffer(manifestBytes),
    lockfileSha256: graph.lockfileSha256,
    registryKeysSha256: sha256Buffer(Buffer.from(registryKeySnapshot)),
    archives: graph.artifacts.length,
    occurrences: graph.occurrences.length,
    reused,
    fresh,
  };
  write(".release/npm-measurement", "measurement.json", {
    summary,
    registryKeySnapshot,
    keyOriginals: native.keys,
    keyProducer,
    shards,
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await run(process.argv[2], process.env);
