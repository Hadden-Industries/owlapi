/** Reopen a role already bound by a trusted native qualification receipt. */
import assert from "node:assert/strict";
import { REPOSITORY, REPOSITORY_ID } from "./release-identity.mjs";
import { sha256Buffer } from "./release-file-utils.mjs";

const positive = (value) => Number.isSafeInteger(value) && value > 0;
const validDigest = (value) =>
  typeof value === "string" && /^sha256:[a-f0-9]{64}$/u.test(value);

function assertNativeJobBinding(binding, run) {
  assert.ok(
    binding &&
      positive(binding.checkRunId) &&
      positive(binding.attempt) &&
      binding.attempt <= run.run_attempt,
    "Missing or invalid native producer binding",
  );
}

export function assertNativeProducerBinding(binding, run) {
  assertNativeJobBinding(binding, run);
  assert.ok(
    positive(binding.artifactId) && validDigest(binding.artifactDigest),
    "Missing or invalid original native artifact pointer",
  );
}

export function bindNativeProducerArtifact(producer, { id, digest }) {
  return {
    checkRunId: producer.checkRunId,
    attempt: producer.attempt,
    artifactId: id,
    artifactDigest: digest,
  };
}

function matchesCheckRun(job, checkRunId) {
  const url = `https://api.github.com/repos/${REPOSITORY}/check-runs/${checkRunId}`;
  return job?.check_run_url === url;
}

export function assertNativeProducerJob(job, run, binding, runner) {
  assertNativeJobBinding(binding, run);
  assert.ok(
    matchesCheckRun(job, binding.checkRunId) &&
      positive(job.id) &&
      job.run_id === run.id &&
      job.run_attempt === binding.attempt &&
      job.head_sha === run.head_sha &&
      positive(job.runner_id) &&
      job.status === "completed" &&
      job.conclusion === "success",
    "Original native producer did not complete successfully in the bound execution",
  );
  assert.deepEqual(job.labels, [runner], "Unexpected native producer runner");
  return job;
}

export async function readNativeProducerJob({ read, run, binding, runner }) {
  assertNativeJobBinding(binding, run);
  let direct;
  try {
    direct = await read(`/actions/jobs/${binding.checkRunId}`);
    assert.equal(
      direct?.id,
      binding.checkRunId,
      "Unexpected native job resource",
    );
  } catch (error) {
    if (error.httpStatus !== 404) throw error;
  }
  if (matchesCheckRun(direct, binding.checkRunId))
    return assertNativeProducerJob(direct, run, binding, runner);

  // Job IDs and check-run IDs are different namespaces. A numeric collision or a
  // missing job endpoint requires resolving the exact check URL in its producing attempt.
  const { releaseJobs } = await import("./release-audit-job.mjs");
  const jobs = await releaseJobs({ read }, run.id, binding.attempt);
  const matches = jobs.filter((job) =>
    matchesCheckRun(job, binding.checkRunId),
  );
  assert.equal(
    matches.length,
    1,
    "Missing or ambiguous original native producer job",
  );
  const { id } = assertNativeProducerJob(matches[0], run, binding, runner);
  const job = await read(`/actions/jobs/${id}`);
  assert.equal(job?.id, id, "Original native producer job changed");
  return assertNativeProducerJob(job, run, binding, runner);
}

export function assertNativeProducerArtifact(
  artifact,
  run,
  binding,
  now,
  archivedBytes,
) {
  assertNativeProducerBinding(binding, run);
  assert.ok(
    artifact?.id === binding.artifactId &&
      artifact.digest === binding.artifactDigest &&
      positive(artifact.size_in_bytes),
    "Original native artifact differs from its producer acknowledgement",
  );
  assert.deepEqual(
    [
      artifact.workflow_run?.id,
      artifact.workflow_run?.head_sha,
      artifact.workflow_run?.repository_id,
      artifact.workflow_run?.head_repository_id,
    ],
    [run.id, run.head_sha, REPOSITORY_ID, REPOSITORY_ID],
    "Original native artifact belongs to another run or source",
  );
  assert.ok(
    (Buffer.isBuffer(archivedBytes) &&
      artifact.digest === `sha256:${sha256Buffer(archivedBytes)}` &&
      archivedBytes.length === artifact.size_in_bytes) ||
      (artifact.expired === false && Date.parse(artifact.expires_at) > now),
    "Original native artifact is unavailable or expired",
  );
  return artifact;
}

export async function readNativeProducerArtifact({
  read,
  run,
  binding,
  runner,
  checkpoint,
  now = Date.now(),
}) {
  assertNativeProducerBinding(binding, run);
  const [job, artifact] = await Promise.all([
    readNativeProducerJob({ read, run, binding, runner }),
    read(`/actions/artifacts/${binding.artifactId}`, {
      retryArtifact404: true,
    }),
  ]);
  const archivedBytes = checkpoint?.files?.get(
    `artifact-${binding.artifactId}.zip`,
  );
  assertNativeProducerArtifact(artifact, run, binding, now, archivedBytes);
  return { job, artifact, attempt: binding.attempt, archivedBytes };
}
