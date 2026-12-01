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
const noticeTitle = "owlapi-public-artifact-v1";
const noticeRole =
  /^(?:registry|material|advisory|(?:observation|recipient):[a-z0-9][a-z0-9.-]+\/\d+\.\d+\.\d+)$/u;
const positive = (value) => Number.isSafeInteger(value) && value > 0;
const checkUrl = `https://api.github.com/repos/${REPOSITORY}/check-runs/`;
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

export function publicArtifactNotice(env) {
  assert.match(env.PUBLIC_ARTIFACT_ROLE, noticeRole);
  assert.match(env.PRODUCER_ARTIFACT_DIGEST, /^[a-f0-9]{64}$/u);
  const pointer = {
    role: env.PUBLIC_ARTIFACT_ROLE,
    runId: nativeNumber(env.GITHUB_RUN_ID),
    attempt: nativeNumber(env.GITHUB_RUN_ATTEMPT),
    checkRunId: nativeNumber(env.PRODUCER_CHECK_RUN_ID),
    artifactId: nativeNumber(env.PRODUCER_ARTIFACT_ID),
    artifactDigest: `sha256:${env.PRODUCER_ARTIFACT_DIGEST}`,
  };
  return `::notice file=${publicRegistryWorkflow},line=1,title=${noticeTitle}::${JSON.stringify(pointer)}`;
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

async function readNotice(read, run, job, checkRunId, role, retained) {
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
  assert.ok(Number.isSafeInteger(total) && total >= 0 && total <= 1000);
  const notices = [];
  for (let offset = 0; offset < total; offset += 100) {
    const rows = await readOrRetained(
      read,
      `/check-runs/${checkRunId}/annotations?per_page=100&page=${offset / 100 + 1}`,
      retained?.annotations?.slice(offset, offset + 100),
    );
    assert.ok(
      Array.isArray(rows) && rows.length === Math.min(100, total - offset),
    );
    notices.push(...rows.filter((row) => row.title === noticeTitle));
  }
  assert.equal(
    notices.length,
    1,
    "Missing or ambiguous native public upload acknowledgement",
  );
  const [notice] = notices;
  assert.ok(
    notice.annotation_level === "notice" &&
      notice.path === publicRegistryWorkflow &&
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

/** Resolve the producer check before opening its exact native artifact ID. */
export async function readBoundPublicArtifact({
  read,
  run,
  latest,
  attemptJobs,
  role,
  runner,
  prefix,
  checkpoint,
  saved,
  now = Date.now(),
}) {
  const job = await originalExecution(run, latest, attemptJobs);
  assert.ok(job.check_run_url?.startsWith(checkUrl));
  const checkRunId = nativeNumber(job.check_run_url.slice(checkUrl.length));
  const binding = await readNotice(
    read,
    run,
    job,
    checkRunId,
    role,
    saved?.checks?.[checkRunId],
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

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  process.stdout.write(publicArtifactNotice(process.env) + "\n");
}
