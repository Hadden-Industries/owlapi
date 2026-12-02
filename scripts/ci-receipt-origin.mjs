/** Authenticate the current protected CI receipt and its original native jobs. */
import assert from "node:assert/strict";
import { standalonePortabilityRuntimes } from "./consumer-runtime-matrix.mjs";
import {
  assertNativeProducers,
  consumerRuntimeRole,
} from "./ci-producer-bindings.mjs";
import { receiptNoticeTitle } from "./native-producer-outputs.mjs";
import { assertNativeProducerJob } from "./release-native-producer.mjs";
import { UBUNTU } from "./ubuntu-runner.mjs";

const workflowPath = ".github/workflows/ci.yml";
const requiredContext = "CI / required";
export const supportCiJobName = "CI / support designation";
export const supportCiUploadStep =
  "Retain the support-only verification receipt";
const actionsApp = 15368;
const receiptSizeLimit = 64 * 1024;
const pageLimit = 20;
const positive = (value) => Number.isSafeInteger(value) && value > 0;
const successful = ({ status, conclusion }) =>
  status === "completed" && conclusion === "success";
const checkRunUrl = (repository, id) =>
  `https://api.github.com/repos/${repository}/check-runs/${id}`;

function nativeDetails(check, repository) {
  const prefix = `https://github.com/${repository}/actions/runs/`;
  const url = check.details_url;
  assert.ok(
    typeof url === "string" && url.startsWith(prefix),
    "Foreign CI check details URL",
  );
  const match = /^([1-9]\d*)\/job\/([1-9]\d*)$/u.exec(url.slice(prefix.length));
  const runId = Number(match?.[1]);
  const jobId = Number(match?.[2]);
  assert.ok(
    positive(runId) && positive(jobId),
    "Invalid required CI job details",
  );
  return { runId, jobId };
}

async function readReceiptPointer(read, check, { role, runId, attempt }) {
  const count = check.output?.annotations_count;
  const pageSize = 50;
  assert.ok(
    Number.isSafeInteger(count) && count >= 0 && count <= pageSize * pageLimit,
    "Invalid CI check annotation count",
  );
  const notices = [];
  for (let offset = 0; offset < count; offset += pageSize) {
    const page = offset / pageSize + 1;
    const rows = await read(
      `/check-runs/${check.id}/annotations?per_page=${pageSize}&page=${page}`,
    );
    assert.ok(
      Array.isArray(rows) && rows.length === Math.min(pageSize, count - offset),
      "Incomplete CI check annotations",
    );
    notices.push(...rows.filter((row) => row?.title === receiptNoticeTitle));
  }
  if (notices.length === 0) {
    throw Object.assign(
      new Error("Current required CI check has no receipt notice"),
      {
        code: "CI_RECEIPT_NOTICE_ABSENT",
      },
    );
  }
  assert.equal(notices.length, 1, "Ambiguous CI receipt notice");
  const [notice] = notices;
  assert.ok(
    notice.annotation_level === "notice" &&
      notice.path === workflowPath &&
      notice.start_line === 1 &&
      notice.end_line === 1 &&
      (notice.start_column ?? null) === null &&
      (notice.end_column ?? null) === null &&
      typeof notice.message === "string" &&
      notice.message.length <= 512,
    "Invalid native CI receipt notice",
  );
  const pointer = JSON.parse(notice.message);
  assert.deepEqual(
    Object.keys(pointer ?? {}).sort(),
    ["artifactDigest", "artifactId", "attempt", "checkRunId", "role", "runId"],
    "Invalid CI receipt notice fields",
  );
  // Every permitted member is a scalar with a closed alphabet. Count the raw
  // member delimiters as JSON.parse otherwise discards duplicate keys.
  assert.equal(
    notice.message.match(/"\s*:/gu)?.length,
    Object.keys(pointer).length,
    "Repeated CI receipt notice field",
  );
  assert.deepEqual(
    [pointer.role, pointer.runId, pointer.attempt, pointer.checkRunId],
    [role, runId, attempt, check.id],
    "CI receipt notice belongs to another execution",
  );
  assert.ok(
    positive(pointer.artifactId) &&
      typeof pointer.artifactDigest === "string" &&
      /^sha256:[a-f0-9]{64}$/u.test(pointer.artifactDigest),
    "Invalid CI receipt artifact pointer",
  );
  return pointer;
}

/** GitHub's latest protected status context chooses the execution. */
async function readRequiredCiCheck({ context, read, sha, role }) {
  assert.match(sha, /^[a-f0-9]{40}$/u);
  assert.ok(role === "pr" || role === "main", "Unknown CI receipt role");
  const { repository, repositoryId } = context;
  const { check_runs: checks, total_count: total } = await read(
    `/commits/${sha}/check-runs?check_name=${encodeURIComponent(requiredContext)}&filter=latest&app_id=${actionsApp}&per_page=100`,
  );
  assert.ok(
    Array.isArray(checks) && total === 1 && checks.length === 1,
    "Missing or ambiguous current required CI check",
  );
  const [check] = checks;
  assert.ok(
    positive(check.id) &&
      check.app?.id === actionsApp &&
      positive(check.check_suite?.id) &&
      check.head_sha === sha &&
      check.name === requiredContext &&
      successful(check),
    "Current required CI check is unsuccessful or foreign",
  );
  const { runId, jobId } = nativeDetails(check, repository);
  const [run, job] = await Promise.all([
    read(`/actions/runs/${runId}`),
    read(`/actions/jobs/${jobId}`),
  ]);
  assert.ok(
    run.id === runId &&
      positive(run.run_attempt) &&
      run.check_suite_id === check.check_suite.id &&
      run.head_sha === sha &&
      run.path === workflowPath &&
      successful(run) &&
      (role === "pr"
        ? run.event === "pull_request"
        : ["push", "workflow_dispatch"].includes(run.event)) &&
      [run.repository, run.head_repository].every(
        (repo) => repo?.id === repositoryId && repo.full_name === repository,
      ),
    "Current required check is outside the authorized successful CI run",
  );
  assert.ok(
    job.id === jobId && job.check_run_url === checkRunUrl(repository, check.id),
    "Foreign required CI job",
  );
  assertNativeProducerJob(
    job,
    run,
    { checkRunId: check.id, attempt: run.run_attempt },
    UBUNTU.label,
  );
  return { run, check, job };
}

export async function readDirectCiRun(options) {
  const { run } = await readRequiredCiCheck(options);
  return run;
}

export async function readDirectCiReceipt({
  context,
  read,
  sha,
  role,
  now = Date.now(),
  allowSupportDesignation = false,
}) {
  const { repositoryId } = context;
  const { run, check, job } = await readRequiredCiCheck({
    context,
    read,
    sha,
    role,
  });
  let pointer;
  try {
    pointer = await readReceiptPointer(read, check, {
      role,
      runId: run.id,
      attempt: run.run_attempt,
    });
  } catch (error) {
    if (
      allowSupportDesignation &&
      role === "main" &&
      run.event === "push" &&
      run.head_branch === "main" &&
      error.code === "CI_RECEIPT_NOTICE_ABSENT" &&
      (await hasSupportDesignationUpload(read, run))
    )
      return { run, mode: "SUPPORT_DESIGNATION" };
    throw error;
  }
  const artifact = await read(`/actions/artifacts/${pointer.artifactId}`, {
    retryArtifact404: true,
  });
  assert.ok(
    artifact.id === pointer.artifactId &&
      artifact.digest === pointer.artifactDigest &&
      positive(artifact.size_in_bytes) &&
      artifact.size_in_bytes <= receiptSizeLimit &&
      artifact.expired === false &&
      Date.parse(artifact.expires_at) > now &&
      artifact.workflow_run?.id === run.id &&
      artifact.workflow_run.head_sha === sha &&
      artifact.workflow_run.repository_id === repositoryId &&
      artifact.workflow_run.head_repository_id === repositoryId,
    "Native CI receipt artifact differs from its upload acknowledgement",
  );
  return { run, artifact, anchor: { check, job, pointer } };
}

async function readAttemptJobs(read, runId, attempt) {
  const jobs = [];
  const pageSize = 100;
  let total;
  for (let page = 1; page <= pageLimit; page++) {
    const response = await read(
      `/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=${pageSize}&page=${page}`,
    );
    total ??= response.total_count;
    assert.ok(
      Number.isSafeInteger(total) &&
        total >= 0 &&
        total <= pageSize * pageLimit &&
        total === response.total_count &&
        Array.isArray(response.jobs) &&
        response.jobs.length === Math.min(pageSize, total - jobs.length),
      "Incomplete CI attempt job inventory",
    );
    jobs.push(...response.jobs);
    if (jobs.length === total) {
      assert.equal(
        new Set(jobs.map((job) => job.id)).size,
        total,
        "Duplicate CI attempt jobs",
      );
      return jobs;
    }
  }
  throw new Error("CI attempt job inventory exceeds its read bound");
}

/** A support-only success can justify a retention hold without product evidence. */
async function hasSupportDesignationUpload(read, run) {
  const jobs = await readAttemptJobs(read, run.id, run.run_attempt);
  const support = jobs.filter((job) => job.name === supportCiJobName);
  const matrices = jobs.filter(
    (job) => job.name === "CI / frozen consumer matrix",
  );
  const [job] = support;
  const [matrix] = matrices;
  if (
    support.length !== 1 ||
    matrices.length !== 1 ||
    !successful(job) ||
    matrix.status !== "completed" ||
    matrix.conclusion !== "skipped" ||
    matrix.run_id !== run.id ||
    matrix.run_attempt !== run.run_attempt ||
    matrix.head_sha !== run.head_sha
  )
    return false;
  const uploads = job.steps?.filter(
    (step) => step.name === supportCiUploadStep,
  );
  if (uploads?.length !== 1 || !successful(uploads[0])) return false;
  assertNativeProducerJob(
    job,
    run,
    {
      checkRunId: Number(job.check_run_url?.split("/").at(-1)),
      attempt: run.run_attempt,
    },
    UBUNTU.label,
  );
  return true;
}

/** Reopen the original successful attempt for each semantic producer role. */
export async function readDirectCiJobs({
  context,
  read,
  run,
  receipt,
  runtimeMatrix,
  anchor,
}) {
  const { job, pointer } = anchor;
  assert.deepEqual(
    [receipt.schemaVersion, receipt.role, receipt.runId, receipt.runAttempt],
    [7, pointer.role.toUpperCase(), run.id, run.run_attempt],
    "CI receipt record belongs to another execution",
  );
  assert.deepEqual(
    [pointer.runId, pointer.attempt],
    [run.id, run.run_attempt],
    "Foreign required CI anchor",
  );
  assert.ok(
    receipt.candidate?.id !== pointer.artifactId &&
      receipt.packageProof?.id !== pointer.artifactId,
    "CI receipt artifact collides with retained package evidence",
  );
  if (receipt.mode === "REUSED") {
    assert.ok(
      pointer.role === "main" && !Object.hasOwn(receipt, "nativeProducers"),
      "Unexpected reused CI producers",
    );
    assert.notEqual(
      receipt.source?.receipt?.id,
      pointer.artifactId,
      "Main CI receipt points to itself",
    );
    return { jobs: [job] };
  }
  assert.equal(receipt.mode, "FULL", "Unexpected native CI receipt mode");
  const bindings = assertNativeProducers(receipt.nativeProducers, {
    runtimeMatrix,
    runAttempt: run.run_attempt,
    candidate: receipt.candidate,
    packageProof: receipt.packageProof,
  });
  const lanes = new Map(
    runtimeMatrix.include.map(({ runner, node }) => [
      consumerRuntimeRole(runner, node),
      runner,
    ]),
  );
  const byAttempt = new Map();
  for (const binding of Object.values(bindings)) {
    assert.ok(
      binding.checkRunId !== pointer.checkRunId &&
        binding.artifactId !== pointer.artifactId,
      "CI producer collides with its required receipt job or artifact",
    );
    if (!byAttempt.has(binding.attempt)) byAttempt.set(binding.attempt, []);
  }
  await Promise.all(
    [...byAttempt.keys()].map(async (attempt) => {
      byAttempt.set(attempt, await readAttemptJobs(read, run.id, attempt));
    }),
  );
  const jobs = [job];
  const jobIds = new Set([job.id]);
  for (const [role, binding] of Object.entries(bindings)) {
    const expectedUrl = checkRunUrl(context.repository, binding.checkRunId);
    const matches = byAttempt
      .get(binding.attempt)
      .filter((entry) => entry.check_run_url === expectedUrl);
    assert.equal(
      matches.length,
      1,
      "Missing or ambiguous original CI job for " + role,
    );
    const runner =
      lanes.get(role) ??
      standalonePortabilityRuntimes[role]?.runner ??
      UBUNTU.label;
    const producer = assertNativeProducerJob(matches[0], run, binding, runner);
    assert.ok(!jobIds.has(producer.id), "Repeated original CI job identity");
    jobIds.add(producer.id);
    jobs.push(producer);
  }
  return { jobs };
}
