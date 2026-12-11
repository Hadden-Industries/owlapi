/** Bind public proof to the upload acknowledged by its original GitHub Actions job. */
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { matchesLogicalArtifact } from "../tooling/artifact-transport/identity.mjs";
import { sameJobExecution } from "./github-job-execution.mjs";
import { readControllerBlob } from "./release-controller-blob.mjs";
import { sha256Buffer } from "./release-file-utils.mjs";
import { REPOSITORY } from "./release-identity.mjs";
import {
  assertNativeProducerArtifact,
  assertNativeProducerBinding,
  assertNativeProducerJob,
} from "./release-native-producer.mjs";

export const publicRegistryWorkflow = ".github/workflows/release-registry.yml";
export const publicArtifactNoticeCommand =
  "node scripts/release-public-producer.mjs";
export const classificationWorkflow =
  ".github/workflows/release-classification.yml";
export const classificationSupportNoticeCommand =
  publicArtifactNoticeCommand + " classification-support";
const publicNotice = {
  path: publicRegistryWorkflow,
  title: "owlapi-public-artifact-v1",
};
const supportNotice = {
  path: classificationWorkflow,
  title: "owlapi-support-classification-artifact-v1",
};
const supportRole = "support-designation";
const noticeRole =
  /^(?:registry|material|advisory|(?:observation|recipient):[a-z0-9][a-z0-9.-]+\/\d+\.\d+\.\d+)$/u;
const positive = (value) => Number.isSafeInteger(value) && value > 0;
const checkUrl = `https://api.github.com/repos/${REPOSITORY}/check-runs/`;
const jobAnnotationLimit = 50;
const historicalTimedWorkflows = new Set([
  "34a8415825288a21a8e7fa41f05122720cce0d69d3bdb381e8996f0b0cb2a2e5", // 86bef83e
  "0ee66837494bfbd5b91f6a82613035a0777aabf6db546b792f5e42762de617a9", // e2850685
]);

/** Reserve the timed reader for authenticated pre-cutover workflow bytes. */
export function usesBoundPublicArtifacts(
  controller,
  readBlob = readControllerBlob,
) {
  return !historicalTimedWorkflows.has(
    sha256Buffer(readBlob(controller, publicRegistryWorkflow)),
  );
}

function nativeNumber(text) {
  assert.match(text, /^[1-9]\d*$/u);
  const value = Number(text);
  assert.ok(positive(value));
  return value;
}

function artifactNotice(env, role, { path, title }) {
  assert.match(env.PRODUCER_ARTIFACT_DIGEST, /^[a-f0-9]{64}$/u);
  const pointer = {
    role,
    runId: nativeNumber(env.GITHUB_RUN_ID),
    attempt: nativeNumber(env.GITHUB_RUN_ATTEMPT),
    checkRunId: nativeNumber(env.PRODUCER_CHECK_RUN_ID),
    artifactId: nativeNumber(env.PRODUCER_ARTIFACT_ID),
    artifactDigest: `sha256:${env.PRODUCER_ARTIFACT_DIGEST}`,
  };
  return `::notice file=${path},line=1,title=${title}::${JSON.stringify(pointer)}`;
}

export function publicArtifactNotice(env) {
  assert.match(env.PUBLIC_ARTIFACT_ROLE, noticeRole);
  return artifactNotice(env, env.PUBLIC_ARTIFACT_ROLE, publicNotice);
}

export function classificationSupportArtifactNotice(env) {
  assert.equal(env.GITHUB_JOB, "verify");
  return artifactNotice(env, supportRole, supportNotice);
}

/** Later attempts can copy earlier successful jobs under new job and check IDs. */
async function originalExecution(run, latest, attemptJobs) {
  for (let attempt = 1; attempt <= run.run_attempt; attempt++) {
    const jobs = await attemptJobs(attempt);
    const matches = jobs.filter((job) => job.name === latest.name);
    assert.ok(matches.length <= 1, "Ambiguous native public producer lane");
    const [job] = matches;
    if (
      job?.status === "completed" &&
      job.conclusion === "success" &&
      sameJobExecution(job, latest)
    ) {
      assert.equal(job.run_attempt, attempt);
      return job;
    }
  }
  throw new Error("Original native public producer execution is missing");
}

async function readOrRetained(read, path, retained, options) {
  try {
    return await read(path, options);
  } catch (error) {
    if (retained && [404, 410].includes(error.httpStatus)) return retained;
    throw error;
  }
}

async function readNotice(
  read,
  run,
  job,
  checkRunId,
  role,
  retained,
  identity,
) {
  const check = await readOrRetained(
    read,
    `/check-runs/${checkRunId}`,
    retained?.check,
  );
  assert.deepEqual(
    [
      check.id,
      check.app?.id,
      check.check_suite?.id,
      check.head_sha,
      check.details_url,
      check.status,
      check.conclusion,
    ],
    [
      checkRunId,
      15368,
      run.check_suite_id,
      run.head_sha,
      `https://github.com/${REPOSITORY}/actions/runs/${run.id}/job/${job.id}`,
      "completed",
      "success",
    ],
    "Public producer check belongs to another execution",
  );
  assert.ok(positive(run.check_suite_id));
  const total = check.output?.annotations_count;
  assert.ok(Number.isSafeInteger(total) && total >= 0);
  // At the job ceiling GitHub may have dropped another acknowledgement.
  assert.ok(
    total < jobAnnotationLimit,
    "Producer job annotation budget exhausted",
  );
  const rows =
    total === 0
      ? []
      : await readOrRetained(
          read,
          `/check-runs/${checkRunId}/annotations?per_page=100&page=1`,
          retained?.annotations,
        );
  assert.ok(
    Array.isArray(rows) && rows.length === total,
    "Incomplete native public upload annotations",
  );
  const notices = rows.filter((row) => row.title === identity.title);
  assert.equal(
    notices.length,
    1,
    "Missing or ambiguous native public upload acknowledgement",
  );
  const [notice] = notices;
  assert.ok(
    notice.annotation_level === "notice" &&
      notice.path === identity.path &&
      notice.start_line === 1 &&
      notice.end_line === 1 &&
      (notice.start_column ?? null) === null &&
      (notice.end_column ?? null) === null &&
      typeof notice.message === "string" &&
      notice.message.length <= 512,
    "Invalid native public upload acknowledgement",
  );
  const binding = JSON.parse(notice.message);
  assert.deepEqual(Object.keys(binding).sort(), [
    "artifactDigest",
    "artifactId",
    "attempt",
    "checkRunId",
    "role",
    "runId",
  ]);
  assert.equal(notice.message.match(/"\s*:/gu)?.length, 6);
  assert.deepEqual(
    [binding.role, binding.runId, binding.attempt, binding.checkRunId],
    [role, run.id, job.run_attempt, checkRunId],
    "Public upload acknowledgement belongs to another role or attempt",
  );
  assertNativeProducerBinding(binding, run);
  return binding;
}

async function readBoundJobArtifact({
  read,
  run,
  job,
  role,
  runner,
  prefix,
  checkpoint,
  saved,
  now,
  identity,
}) {
  assert.ok(job.check_run_url?.startsWith(checkUrl));
  const checkRunId = nativeNumber(job.check_run_url.slice(checkUrl.length));
  const binding = await readNotice(
    read,
    run,
    job,
    checkRunId,
    role,
    saved?.checks?.[checkRunId],
    identity,
  );
  assertNativeProducerJob(job, run, binding, runner);
  const artifact = await readOrRetained(
    read,
    `/actions/artifacts/${binding.artifactId}`,
    saved?.artifacts?.find(({ id }) => id === binding.artifactId),
    { retryArtifact404: true },
  );
  const archivedBytes = checkpoint?.files.get(
    `artifact-${binding.artifactId}.zip`,
  );
  assertNativeProducerArtifact(artifact, run, binding, now, archivedBytes);
  assert.ok(
    matchesLogicalArtifact(artifact.name, prefix + binding.attempt, {
      run: run.id,
      attempt: binding.attempt,
      legacy: false,
    }),
    "Public artifact name differs from the original proof coordinate",
  );
  return { artifact, job, attempt: binding.attempt, archivedBytes };
}

/** Resolve the original public producer before opening its acknowledged artifact. */
export async function readBoundPublicArtifact({
  run,
  latest,
  attemptJobs,
  now = Date.now(),
  ...options
}) {
  const job = await originalExecution(run, latest, attemptJobs);
  return readBoundJobArtifact({
    ...options,
    run,
    job,
    now,
    identity: publicNotice,
  });
}

/** Reopen the support proposal acknowledged by the exact classification job. */
export async function readBoundClassificationArtifact({
  read,
  run,
  job,
  runner,
}) {
  assert.equal(
    job.run_attempt,
    run.run_attempt,
    "Unexpected classification job attempt",
  );
  return readBoundJobArtifact({
    read,
    run,
    job,
    role: supportRole,
    runner,
    prefix: `release-classification-${run.id}-`,
    now: Date.now(),
    identity: supportNotice,
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const notice =
    process.argv[2] === "classification-support"
      ? classificationSupportArtifactNotice
      : publicArtifactNotice;
  process.stdout.write(notice(process.env) + "\n");
}
