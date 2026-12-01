/** Capture successful native archive measurements within their original OS scope. */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { canonicalJson, stableJson } from "./canonical-json.mjs";
import { sha256Buffer } from "./release-file-utils.mjs";
import { REPOSITORY, REPOSITORY_ID } from "./release-identity.mjs";
import {
  readCheckpoint,
  readArchivedCheckpoint,
} from "./release-history-checkpoint.mjs";
import { readRunArtifacts } from "./github-evidence-reader.mjs";
import { releaseJobs, checkedNativeJob } from "./release-audit-job.mjs";
import { readQualifiedZip } from "./release-ci-package.mjs";
import { corpusArtifactTransport } from "./release-corpus-artifacts.mjs";
import {
  parseArtifactName,
  matchesLogicalArtifact,
} from "../tooling/artifact-transport/identity.mjs";
import { comparableEvidenceFacts } from "../util/third-party-evidence/evidence-manifest.mjs";
import { computeCorpusRoot } from "../util/third-party-evidence/blob-store.mjs";
import {
  blobOid,
  measurementGit,
  npmMeasurementRecipeSha256,
  originalCommit,
  qualifyNpmRegistryMeasurementPatch,
  sourceBlob,
  sourceTree,
  workflowPath,
} from "./npm-measurement-recipe.mjs";
export { npmMeasurementRecipeSha256 };

const member = "npm-measurement-baseline.json";
const manifestName = "npm-package-evidence.json";
const manifestPath = "docs/provenance/" + manifestName;
const prefix = "docs/provenance/evidence/npm/";
const digest = /^[a-f0-9]{64}$/u;
const commitOid = /^[a-f0-9]{40}$/u;
const basename = "Extended tests / third-party evidence / ";
const platforms = ["ubuntu", "windows"];
const linuxScope = "ubuntu-archives";
const parityScope = "cross-platform-parity";
const assertScope = (scope) =>
  assert.ok(
    [linuxScope, parityScope].includes(scope),
    "Unknown npm measurement scope",
  );
const shards = 34;
const maximumZip = 256 * 1024 * 1024;
const gh = promisify(execFile);
const originalRun = 46508977731;
const inventoryHash = (value) => sha256Buffer(canonicalJson(value));
const locatorTag = ({ runId, attempt }, scope) =>
  "owlapi-release-history/npm-measurement-" +
  (scope === linuxScope ? "ubuntu-" : "") +
  runId +
  "-" +
  attempt;
const parse = (bytes) =>
  JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
const positive = (value) =>
  assert.ok(
    Number.isSafeInteger(value) && value > 0,
    "Invalid native identifier",
  );
const time = (value) => {
  const parsed = Date.parse(value);
  assert.ok(Number.isFinite(parsed), "Invalid native timestamp");
  return parsed;
};
const exactFields = (value, names) =>
  assert.deepEqual(Object.keys(value).sort(), [...names].sort());

function assertProducerSource(source) {
  exactFields(source, [
    "repository",
    "repositoryId",
    "workflow",
    "workflowId",
    "runId",
    "attempt",
    "commit",
    "branch",
    "event",
    "actorId",
    "triggeringActorId",
    "startedAt",
    "completedAt",
  ]);
  positive(source.runId);
  positive(source.attempt);
  assert.equal(source.repository, REPOSITORY);
  assert.equal(source.repositoryId, REPOSITORY_ID);
  assert.equal(source.workflowId, 343432003);
  assert.equal(source.workflow, workflowPath);
  assert.equal(source.event, "workflow_dispatch");
  assert.equal(source.actorId, 6131830);
  assert.equal(source.triggeringActorId, 6131830);
  assert.match(source.commit, commitOid);
  if (source.branch !== "main") {
    assert.equal(source.branch, "release/0.1.0-evidence-reconciliation");
    assert.equal(source.runId, originalRun);
    assert.equal(source.attempt, 1);
    assert.equal(source.commit, originalCommit);
  }
  assert.ok(
    time(source.startedAt) <= time(source.completedAt),
    "Reversed producer interval",
  );
}

function hostedSource(run, expected, scope) {
  assert.equal(
    run.status,
    "completed",
    "Original extended tests have not completed",
  );
  assert.ok(
    run.conclusion === "success" ||
      (scope === linuxScope && run.conclusion === "failure"),
    "Original extended tests did not succeed for the requested scope",
  );
  for (const repo of [run.repository, run.head_repository]) {
    assert.equal(repo.id, REPOSITORY_ID);
    assert.equal(repo.full_name, REPOSITORY);
  }
  assert.deepEqual(
    [run.id, run.run_attempt, run.head_sha],
    [expected.runId, expected.attempt, expected.commit],
  );
  const source = {
    repository: REPOSITORY,
    repositoryId: REPOSITORY_ID,
    workflow: run.path,
    workflowId: run.workflow_id,
    runId: run.id,
    attempt: run.run_attempt,
    commit: run.head_sha,
    branch: run.head_branch,
    event: run.event,
    actorId: run.actor.id,
    triggeringActorId: run.triggering_actor.id,
    startedAt: run.run_started_at,
    completedAt: run.updated_at,
  };
  assertProducerSource(source);
  return source;
}

function checkedJob(jobs, run, source, name, runner, steps) {
  const job = checkedNativeJob(jobs, basename + name, run);
  assert.equal(job.run_attempt, source.attempt, "Mixed-attempt native job");
  assert.deepEqual(job.labels, [runner]);
  const start = time(job.started_at),
    end = time(job.completed_at);
  assert.ok(
    time(source.startedAt) <= start &&
      start <= end &&
      end <= time(source.completedAt),
    "Job outside original run",
  );
  const selected = steps.map((stepName) => {
    const matches = job.steps.filter((step) => step.name === stepName);
    assert.equal(
      matches.length,
      1,
      "Missing or ambiguous native step: " + stepName,
    );
    const [step] = matches;
    assert.equal(step.status, "completed");
    assert.equal(step.conclusion, "success");
    assert.ok(
      start <= time(step.started_at) &&
        time(step.started_at) <= time(step.completed_at) &&
        time(step.completed_at) <= end,
      "Step outside original job",
    );
    return step;
  });
  for (let i = 1; i < selected.length; i++)
    assert.ok(
      time(selected[i - 1].completed_at) <= time(selected[i].started_at),
      "Native step order differs",
    );
  return {
    jobId: job.id,
    startedAt: job.started_at,
    completedAt: job.completed_at,
    selected,
  };
}

const jobFact = ({ jobId, startedAt, completedAt }) => ({
  jobId,
  startedAt,
  completedAt,
});

export function nativeMeasurementJobs(run, jobs, source, scope = parityScope) {
  assertScope(scope);
  if (scope === parityScope)
    assert.equal(
      jobs.length,
      1 + platforms.length * (shards + 1) + 1,
      "Incomplete native job roster",
    );
  assert.equal(
    new Set(jobs.map((job) => job.id)).size,
    jobs.length,
    "Duplicate native job",
  );
  const registry = checkedJob(
    jobs,
    run,
    source,
    "npm registry signing keys",
    "ubuntu-26.04",
    [
      "Snapshot and validate npm's signing keys once for this run",
      "Retain the exact same-run signing-key snapshot",
    ],
  );
  const origins = [];
  const selectedShards = [];
  const hosts = scope === parityScope ? platforms : ["ubuntu"];
  let latestShard = 0;
  for (const platform of hosts)
    for (let index = 0; index < shards; index++) {
      const windows = platform === "windows";
      const shard = checkedJob(
        jobs,
        run,
        source,
        platform + " / shard " + index,
        windows ? "windows-2025-vs2026" : "ubuntu-26.04",
        [
          windows
            ? "Record the Windows hosted runner identity"
            : "Record the Ubuntu hosted runner identity",
          "Prepare the locked ScanCode source build",
          "Acquire this deterministic evidence shard",
          "Retain the independently verifiable shard for aggregation",
        ],
      );
      assert.ok(
        time(registry.completedAt) <= time(shard.startedAt),
        "Shard preceded key snapshot",
      );
      latestShard = Math.max(latestShard, time(shard.completedAt));
      origins.push({ platform, index, ...jobFact(shard) });
      selectedShards.push({ platform, index, job: shard });
    }
  const aggregates = hosts.map((platform) => {
    const job = checkedJob(
      jobs,
      run,
      source,
      platform + " aggregate",
      "ubuntu-26.04",
      [
        "Reconstruct this operating system's candidate canonical corpus",
        "Retain the verified aggregate for parity comparison",
      ],
    );
    assert.ok(
      latestShard <= time(job.startedAt),
      "Aggregate preceded native acquisition",
    );
    return {
      ...job,
      shardJobsSha256: inventoryHash(
        origins.filter((origin) => origin.platform === platform),
      ),
    };
  });
  const result = {
    registry: jobFact(registry),
    shardJobsSha256: inventoryHash(origins),
    aggregates,
    selectedShards,
  };
  if (scope === linuxScope) return result;
  const parity = checkedJob(
    jobs,
    run,
    source,
    "cross-platform parity",
    "ubuntu-26.04",
    [
      "Download both verified operating-system aggregates",
      "Require byte-identical manifests and content-addressed corpus roots",
    ],
  );
  for (const job of aggregates)
    assert.ok(
      time(job.completedAt) <= time(parity.startedAt),
      "Parity preceded aggregate",
    );
  return { ...result, parity: jobFact(parity) };
}

function assertBlobRef(reference) {
  assert.match(reference.sha256, digest);
  assert.equal(
    reference.path,
    "blobs/sha256/" + reference.sha256.slice(0, 2) + "/" + reference.sha256,
  );
  assert.ok(Number.isSafeInteger(reference.bytes) && reference.bytes >= 0);
}

function originals(commit) {
  const bytes = sourceBlob(commit, manifestPath);
  const manifest = parse(bytes);
  const tree = sourceTree(commit, [prefix + "blobs"]);
  const references = new Map();
  for (const ref of manifest.blobs) {
    assertBlobRef(ref);
    const oid = tree.get(prefix + ref.path);
    assert.ok(oid, "Missing original Git blob");
    const previous = references.get(ref.path);
    if (previous) assert.equal(previous.bytes, ref.bytes);
    references.set(ref.path, { oid, bytes: ref.bytes, sha256: ref.sha256 });
  }
  assert.equal(tree.size, references.size, "Unregistered original Git blob");
  assert.equal(computeCorpusRoot(manifest.blobs), manifest.corpusRoot);
  assert.equal(
    sha256Buffer(sourceBlob(commit, "package-lock.json")),
    manifest.lockfile.sha256,
  );
  return { manifest, manifestSha256: sha256Buffer(bytes), references };
}

function verifyBytes(ref, original, bytes) {
  assertBlobRef(ref);
  assert.ok(
    original && ref.bytes === original.bytes && ref.sha256 === original.sha256,
    "Unknown original blob reference",
  );
  assert.equal(bytes.length, original.bytes);
  assert.equal(sha256Buffer(bytes), original.sha256);
  assert.equal(
    blobOid(bytes),
    original.oid,
    "Blob differs from immutable Git source",
  );
}

export function verifyMeasuredAggregate(files, original, platform) {
  assert.ok(platforms.includes(platform));
  assert.equal(files.size, original.references.size + 1);
  const bytes = files.get(manifestName);
  const observed = parse(bytes);
  assert.equal(
    inventoryHash(comparableEvidenceFacts(observed)),
    inventoryHash(comparableEvidenceFacts(original.manifest)),
    "Native measurement differs from committed canonical corpus",
  );
  for (const artifact of observed.artifacts)
    assert.equal(
      artifact.scan.execution?.perFileTimeoutSeconds,
      platform === "windows" ? 28800 : 9600,
      "Unqualified original scanner budget",
    );
  for (const ref of observed.blobs)
    verifyBytes(
      ref,
      original.references.get(ref.path),
      files.get("corpus/" + ref.path),
    );
  return sha256Buffer(bytes);
}

function selectUpload(artifacts, source, name, jobId, job) {
  const matching = artifacts.filter((a) =>
    matchesLogicalArtifact(a.name, name, {
      run: source.runId,
      attempt: source.attempt,
      legacy: false,
    }),
  );
  assert.equal(
    matching.length,
    1,
    "Missing or ambiguous measurement artifact: " + name,
  );
  const [artifact] = matching;
  const identity = parseArtifactName(artifact.name);
  assert.equal(
    identity.producer,
    sha256Buffer(jobId + "\n" + name).slice(0, 16),
  );
  positive(artifact.id);
  assert.equal(artifact.expired, false);
  const run = artifact.workflow_run;
  assert.deepEqual(
    [
      run.repository_id,
      run.head_repository_id,
      run.id,
      run.head_sha,
      run.head_branch,
    ],
    [REPOSITORY_ID, REPOSITORY_ID, source.runId, source.commit, source.branch],
  );
  const upload = job.selected.at(-1);
  assert.ok(
    time(upload.started_at) <= time(artifact.created_at) &&
      time(artifact.created_at) <= time(upload.completed_at),
    "Measurement artifact was created outside native upload step",
  );
  return artifact;
}

const producerControls = [
  workflowPath,
  ".github/actions/collect-artifacts/action.yml",
  ".github/actions/retain-artifact/action.yml",
  ...["action", "transport", "sdk-worker"].map(
    (name) => ".github/actions/retain-artifact/dist/" + name + ".mjs",
  ),
];

function assertReviewedRecipe(commit, recipe) {
  assert.equal(
    recipe,
    npmMeasurementRecipeSha256(originalCommit),
    "Unsupported native capture recipe",
  );
  assert.deepEqual(
    sourceTree(commit, producerControls),
    sourceTree(originalCommit, producerControls),
    "Unreviewed native artifact producer",
  );
}

const shardName = "npm-package-evidence-shard.json";
const aggregateUpload = (artifacts, source, platform, job) =>
  selectUpload(
    artifacts,
    source,
    "npm-evidence-aggregate-" + platform,
    "third_party_evidence_aggregate",
    job,
  );
const shardUpload = (artifacts, source, index, job) =>
  selectUpload(
    artifacts,
    source,
    "npm-evidence-ubuntu-" + index,
    "third_party_evidence_shard",
    job,
  );

/** Rebuild the closed Ubuntu graph from the actual original ZIPs, not an
 * unverified working directory or a verdict inherited from the whole run. */
async function reconstructUbuntuShards({
  native,
  artifacts,
  source,
  original,
  download,
}) {
  const { mergeEvidenceShardDirectories } =
    await import("../util/merge-npm-package-evidence.mjs");
  const temporary = await mkdtemp(join(tmpdir(), "owlapi-npm-originals-"));
  const inputs = join(temporary, "shards");
  const origins = [];
  try {
    await mkdir(inputs);
    await writeFile(
      join(temporary, "package-lock.json"),
      sourceBlob(source.commit, "package-lock.json"),
      { flag: "wx" },
    );
    for (const { index, job } of native.selectedShards) {
      const artifact = shardUpload(artifacts, source, index, job);
      const files = await readQualifiedZip(download, artifact, maximumZip);
      const manifestBytes = files.get(shardName);
      const shard = parse(manifestBytes);
      assert.deepEqual(
        [shard.shard.count, shard.shard.index],
        [shards, index],
        "Original ZIP contains a different shard coordinate",
      );
      const names = new Set(shard.blobs.map((ref) => ref.path));
      names.add(shardName);
      assert.equal(
        files.size,
        names.size,
        "Unexpected original shard ZIP members",
      );
      const directory = join(inputs, String(index));
      await mkdir(directory);
      const written = new Set();
      for (const ref of shard.blobs) {
        const bytes = files.get(ref.path);
        verifyBytes(ref, original.references.get(ref.path), bytes);
        if (written.has(ref.path)) continue;
        const path = join(directory, ref.path);
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, bytes, { flag: "wx" });
        written.add(ref.path);
      }
      await writeFile(join(directory, shardName), manifestBytes, {
        flag: "wx",
      });
      origins.push({
        index,
        ...jobFact(job),
        artifactId: artifact.id,
        archiveSha256: artifact.digest.slice(7),
        manifestSha256: sha256Buffer(manifestBytes),
        corpusRoot: shard.corpusRoot,
      });
    }
    const merged = await mergeEvidenceShardDirectories({
      repositoryRoot: temporary,
      inputRoot: inputs,
      outputRoot: join(temporary, "aggregate"),
    });
    assert.equal(
      inventoryHash(comparableEvidenceFacts(merged.manifest)),
      inventoryHash(comparableEvidenceFacts(original.manifest)),
      "Reconstructed Ubuntu shards differ from original Git corpus",
    );
    for (const artifact of merged.manifest.artifacts)
      assert.equal(
        artifact.scan.execution?.perFileTimeoutSeconds,
        9600,
        "Incomplete Ubuntu scanner observation",
      );
    return {
      origins,
      manifestSha256: sha256Buffer(stableJson(merged.manifest)),
    };
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

export async function captureNpmMeasurementBaseline({
  runId,
  attempt,
  commit,
  read,
  download,
  scope = parityScope,
}) {
  assertScope(scope);
  positive(runId);
  positive(attempt);
  assert.match(commit, commitOid);
  const path = "/actions/runs/" + runId;
  const expected = { runId, attempt, commit };
  const run = await read(path + "/attempts/" + attempt);
  const source = hostedSource(run, expected, scope);
  const latestRun = await read(path);
  const latest = hostedSource(latestRun, expected, scope);
  assert.equal(latestRun.conclusion, run.conclusion);
  assert.deepEqual(latest, source);
  const candidate = measurementGit("rev-parse", "HEAD").toString().trim();
  measurementGit("merge-base", "--is-ancestor", source.commit, candidate);
  if (source.branch === "main") {
    const main = await read("/branches/main");
    assert.equal(main.protected, true);
    assert.match(main.commit.sha, commitOid);
    measurementGit(
      "merge-base",
      "--is-ancestor",
      source.commit,
      main.commit.sha,
    );
  }
  const recipeSha256 = npmMeasurementRecipeSha256(commit);
  assertReviewedRecipe(commit, recipeSha256);
  const native = nativeMeasurementJobs(
    run,
    await releaseJobs({ read }, runId, attempt),
    source,
    scope,
  );
  const original = originals(commit);
  const artifacts = await readRunArtifacts(read, runId);
  const reconstructed =
    scope === linuxScope
      ? await reconstructUbuntuShards({
          native,
          artifacts,
          source,
          original,
          download,
        })
      : null;
  const aggregates = [];
  for (const [index, platform] of (scope === linuxScope
    ? ["ubuntu"]
    : platforms
  ).entries()) {
    const job = native.aggregates[index];
    const listed = aggregateUpload(artifacts, source, platform, job);
    const fetchMetadata = async () =>
      aggregateUpload(
        [await read("/actions/artifacts/" + listed.id)],
        source,
        platform,
        job,
      );
    const artifact = await fetchMetadata();
    assert.equal(artifact.id, listed.id);
    assert.equal(artifact.digest, listed.digest);
    const names = [
      manifestName,
      ...[...original.references.keys()].map((path) => "corpus/" + path),
    ];
    const files = await readQualifiedZip(download, artifact, maximumZip, names);
    const manifestSha256 = verifyMeasuredAggregate(files, original, platform);
    if (reconstructed)
      assert.equal(
        manifestSha256,
        reconstructed.manifestSha256,
        "Reconstruction differs from native Ubuntu aggregate",
      );
    const reread = await fetchMetadata();
    assert.equal(reread.id, artifact.id);
    assert.equal(reread.digest, artifact.digest);
    aggregates.push({
      platform,
      ...jobFact(job),
      shardJobsSha256: job.shardJobsSha256,
      artifactId: artifact.id,
      archiveSha256: artifact.digest.slice(7),
      manifestSha256,
    });
  }
  if (reconstructed) {
    const finalInventory = await readRunArtifacts(read, runId);
    for (const origin of reconstructed.origins) {
      const current = shardUpload(
        finalInventory,
        source,
        origin.index,
        native.selectedShards[origin.index].job,
      );
      assert.equal(current.id, origin.artifactId);
      assert.equal(current.digest, "sha256:" + origin.archiveSha256);
    }
  }
  const finalRun = await read(path);
  assert.deepEqual(hostedSource(finalRun, expected, scope), source);
  assert.equal(finalRun.conclusion, run.conclusion);
  const descriptor = {
    schemaVersion: 2,
    scope,
    sourceConclusion: run.conclusion,
    source,
    recipeSha256,
    manifestSha256: original.manifestSha256,
    corpusRoot: original.manifest.corpusRoot,
    registry: native.registry,
    shardJobsSha256: native.shardJobsSha256,
    shardCount: shards,
    aggregates,
    ...(reconstructed
      ? { ubuntuShards: reconstructed.origins }
      : { parity: native.parity }),
  };
  validateNpmMeasurementDescriptor(descriptor, locatorTag(source, scope));
  return descriptor;
}

/** Check the witness format and scope. Release admission separately verifies the
 * signed checkpoint, ancestry, recipe and original Git objects. */
export function validateNpmMeasurementDescriptor(descriptor, tag) {
  const linux = descriptor.scope === linuxScope;
  assertScope(descriptor.scope);
  assert.ok(
    descriptor.sourceConclusion === "success" ||
      (linux && descriptor.sourceConclusion === "failure"),
    "Unqualified source conclusion for scope",
  );
  exactFields(descriptor, [
    "schemaVersion",
    "scope",
    "sourceConclusion",
    "source",
    "recipeSha256",
    "manifestSha256",
    "corpusRoot",
    "registry",
    "shardJobsSha256",
    "shardCount",
    "aggregates",
    linux ? "ubuntuShards" : "parity",
  ]);
  assert.equal(descriptor.schemaVersion, 2);
  assertProducerSource(descriptor.source);
  assert.equal(tag, locatorTag(descriptor.source, descriptor.scope));
  assert.equal(descriptor.shardCount, shards);
  for (const field of [
    "recipeSha256",
    "manifestSha256",
    "corpusRoot",
    "shardJobsSha256",
  ])
    assert.match(descriptor[field], digest);
  assert.deepEqual(
    descriptor.aggregates.map((a) => a.platform),
    linux ? ["ubuntu"] : platforms,
  );
  const { source, registry, parity, aggregates } = descriptor;
  const jobs = [
    registry,
    ...aggregates,
    ...(linux ? descriptor.ubuntuShards : [parity]),
  ];
  assert.equal(new Set(jobs.map((j) => j.jobId)).size, jobs.length);
  for (const j of jobs) {
    positive(j.jobId);
    assert.ok(
      time(source.startedAt) <= time(j.startedAt) &&
        time(j.startedAt) <= time(j.completedAt) &&
        time(j.completedAt) <= time(source.completedAt),
      "Invalid original job interval",
    );
  }
  exactFields(registry, ["jobId", "startedAt", "completedAt"]);
  if (linux) {
    const origins = descriptor.ubuntuShards;
    assert.deepEqual(
      origins.map((s) => s.index),
      Array.from({ length: shards }, (_, i) => i),
    );
    const artifactIds = [
      aggregates[0].artifactId,
      ...origins.map((s) => s.artifactId),
    ];
    assert.equal(new Set(artifactIds).size, shards + 1);
    for (const origin of origins) {
      exactFields(origin, [
        "index",
        "jobId",
        "startedAt",
        "completedAt",
        "artifactId",
        "archiveSha256",
        "manifestSha256",
        "corpusRoot",
      ]);
      positive(origin.artifactId);
      for (const field of ["archiveSha256", "manifestSha256", "corpusRoot"])
        assert.match(origin[field], digest);
      assert.ok(
        time(registry.completedAt) <= time(origin.startedAt) &&
          time(origin.completedAt) <= time(aggregates[0].startedAt),
        "Unordered Ubuntu shard execution",
      );
    }
    const jobsDigest = inventoryHash(
      origins.map((s) => ({
        platform: "ubuntu",
        index: s.index,
        ...jobFact(s),
      })),
    );
    assert.equal(jobsDigest, descriptor.shardJobsSha256);
    assert.equal(jobsDigest, aggregates[0].shardJobsSha256);
  } else {
    exactFields(parity, ["jobId", "startedAt", "completedAt"]);
    assert.notEqual(aggregates[0].artifactId, aggregates[1].artifactId);
  }
  for (const item of aggregates) {
    exactFields(item, [
      "platform",
      "jobId",
      "startedAt",
      "completedAt",
      "shardJobsSha256",
      "artifactId",
      "archiveSha256",
      "manifestSha256",
    ]);
    positive(item.artifactId);
    assert.match(item.shardJobsSha256, digest);
    assert.match(item.archiveSha256, digest);
    assert.match(item.manifestSha256, digest);
    assert.ok(
      time(registry.completedAt) <= time(item.startedAt) &&
        (linux || time(item.completedAt) <= time(parity.startedAt)),
    );
  }
}

function admit(
  checkpoint,
  candidateCommit,
  recipeSha256,
  requiredScope,
  allowCompatibility = true,
) {
  assert.ok(
    checkpoint.files.has(member),
    "Missing signed npm measurement witness",
  );
  const descriptor = parse(checkpoint.files.get(member));
  validateNpmMeasurementDescriptor(descriptor, checkpoint.tag);
  assert.ok(
    requiredScope === linuxScope || descriptor.scope === parityScope,
    "The signed baseline does not establish cross-platform parity",
  );
  const commit = descriptor.source.commit;
  measurementGit("merge-base", "--is-ancestor", commit, candidateCommit);
  const sourceRecipe = npmMeasurementRecipeSha256(commit);
  assert.equal(
    sourceRecipe,
    descriptor.recipeSha256,
    "Signed recipe differs from producer Git tree",
  );
  assertReviewedRecipe(commit, sourceRecipe);
  const original = originals(commit);
  assert.equal(original.manifestSha256, descriptor.manifestSha256);
  assert.equal(original.manifest.corpusRoot, descriptor.corpusRoot);
  let compatibility;
  if (sourceRecipe !== recipeSha256) {
    // This qualifies only the two Git recipes. The current native shard
    // must reauthenticate and re-materialize every proposed archive hit,
    // and its verified census must travel with the original findings.
    compatibility =
      allowCompatibility &&
      requiredScope === linuxScope &&
      qualifyNpmRegistryMeasurementPatch(commit, candidateCommit);
    if (!compatibility)
      return { status: "miss", reason: "RECIPE_CHANGED", recipeSha256 };
    assert.equal(
      compatibility.sourceRecipeSha256,
      sourceRecipe,
      "Compatibility source differs from signed producer",
    );
    assert.equal(
      compatibility.candidateRecipeSha256,
      recipeSha256,
      "Compatibility target differs from current candidate",
    );
  }
  const readBlob = async (ref) => {
    assertBlobRef(ref);
    const originalRef = original.references.get(ref.path);
    assert.ok(originalRef, "Unknown original blob");
    let bytes;
    // The working copy is a fast byte provider only; the original Git object
    // and content digest authenticate every returned byte. Removed files can
    // still be read from the exact original object.
    try {
      bytes = await readFile(
        new URL("../" + prefix + ref.path, import.meta.url),
      );
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      bytes = measurementGit("cat-file", "blob", originalRef.oid);
    }
    verifyBytes(ref, originalRef, bytes);
    return bytes;
  };
  return {
    status: "admitted",
    descriptor,
    recipeSha256,
    manifest: original.manifest,
    readBlob,
    ...(compatibility ? { compatibility } : {}),
  };
}

export async function admitNpmMeasurementBaseline({
  checkpointObject,
  candidateCommit,
  client,
  requiredScope = linuxScope,
}) {
  assertScope(requiredScope);
  const recipeSha256 = npmMeasurementRecipeSha256(candidateCommit);
  if (checkpointObject === "")
    return { status: "miss", reason: "NO_CHECKPOINT", recipeSha256 };
  assert.match(checkpointObject, commitOid);
  return admit(
    await readCheckpoint(client, checkpointObject),
    candidateCommit,
    recipeSha256,
    requiredScope,
  );
}

/** Historical replay requires the original independently authenticated verification
 * time and registry. Release admission always calls the live protected reader. */
export function replayArchivedNpmMeasurementBaseline({
  checkpointObject,
  candidateCommit,
  registry,
  verifiedAt,
  requiredScope = linuxScope,
  allowCompatibility = true,
}) {
  assertScope(requiredScope);
  assert.equal(typeof allowCompatibility, "boolean");
  const checkpoint = readArchivedCheckpoint(checkpointObject, {
    registry,
    verifiedAt,
  });
  return admit(
    checkpoint,
    candidateCommit,
    npmMeasurementRecipeSha256(candidateCommit),
    requiredScope,
    allowCompatibility,
  );
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const [
    command,
    scope,
    id,
    attempt,
    commit,
    output,
    localZipDirectory,
    ...rest
  ] = process.argv.slice(2);
  assertScope(scope);
  assert.ok(
    command === "capture" &&
      /^[1-9]\d*$/u.test(id) &&
      /^[1-9]\d*$/u.test(attempt) &&
      output &&
      !rest.length,
    "Usage: capture <ubuntu-archives|cross-platform-parity> <run-id> <attempt> <source-commit> <new-output-file> [local-zip-directory]",
  );
  const transport = corpusArtifactTransport();
  // The approval-receipt downloader is capped at 64 MiB. Full corpus ZIPs
  // use the operator's GitHub CLI and the exact authenticated artifact ID.
  const fetchOriginal = async (artifact, maximum) => {
    if (maximum <= 64 * 1024 * 1024)
      return transport.download(artifact, maximum);
    positive(artifact.id);
    assert.ok(maximum === artifact.size_in_bytes && maximum <= maximumZip);
    const result = await gh(
      "gh",
      [
        "api",
        "--hostname",
        "github.com",
        "repos/" + REPOSITORY + "/actions/artifacts/" + artifact.id + "/zip",
      ],
      {
        encoding: "buffer",
        maxBuffer: maximum,
        timeout: 240000,
        windowsHide: true,
      },
    );
    return result.stdout;
  };
  const download = localZipDirectory
    ? async (artifact, maximum) => {
        const zip = join(
          resolve(localZipDirectory),
          "final-ubuntu-" + id + "-" + artifact.id + ".zip",
        );
        let stat;
        try {
          stat = await lstat(zip);
        } catch (error) {
          if (error.code === "ENOENT") return fetchOriginal(artifact, maximum);
          throw error;
        }
        assert.ok(
          stat.isFile() &&
            stat.size === artifact.size_in_bytes &&
            stat.size <= maximum,
          "Local original ZIP size differs",
        );
        return readFile(zip);
      }
    : fetchOriginal;
  const descriptor = await captureNpmMeasurementBaseline({
    scope,
    runId: Number(id),
    attempt: Number(attempt),
    commit,
    read: transport.read,
    download,
  });
  await writeFile(output, stableJson(descriptor), { flag: "wx" });
}
