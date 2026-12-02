import { expect, test } from "@jest/globals";
import {
  readDirectCiJobs,
  readDirectCiReceipt,
  readDirectCiRun,
} from "./ci-receipt-origin.mjs";
import { consumerRuntimeRole } from "./ci-producer-bindings.mjs";
import {
  qualificationMatrix,
  standalonePortabilityRuntimes,
} from "./consumer-runtime-matrix.mjs";
import { receiptNoticeTitle } from "./native-producer-outputs.mjs";
import { REPOSITORY, REPOSITORY_ID } from "./release-identity.mjs";
import { CI_RUNTIME } from "./runtime-policy.mjs";
import { UBUNTU } from "./ubuntu-runner.mjs";

const workflow = ".github/workflows/ci.yml";
const sha = "a".repeat(40);
const digest = (digit) => `sha256:${digit.repeat(64)}`;
const context = { repository: REPOSITORY, repositoryId: REPOSITORY_ID };
const repo = { id: REPOSITORY_ID, full_name: REPOSITORY };
const now = Date.parse("2026-12-01T10:00:00Z");
const checksPath = `/commits/${sha}/check-runs?check_name=CI%20%2F%20required&filter=latest&app_id=15368&per_page=100`;
const runPath = "/actions/runs/207";
const annotationPath = "/check-runs/301/annotations?per_page=50&page=";
const jobPath = "/actions/jobs/305";
const artifactPath = "/actions/artifacts/407";
const jobsPath = (attempt, page) =>
  `${runPath}/attempts/${attempt}/jobs?per_page=100&page=${page}`;
const runtimeMatrix = qualificationMatrix(
  [...CI_RUNTIME.minimums, ...Object.values(CI_RUNTIME.node)].map(
    (version) => ({ version: "v" + version }),
  ),
);

function nativeJob(checkRunId, id, attempt, runner) {
  return {
    id,
    name: "Arbitrary human-facing display label " + id,
    run_id: 207,
    head_sha: sha,
    run_attempt: attempt,
    check_run_url: `https://api.github.com/repos/${REPOSITORY}/check-runs/${checkRunId}`,
    runner_id: 111,
    labels: [runner],
    status: "completed",
    conclusion: "success",
  };
}

function fixture(role = "pr") {
  const run = {
    id: 207,
    run_attempt: 2,
    check_suite_id: 903,
    head_sha: sha,
    path: workflow,
    repository: repo,
    head_repository: repo,
    status: "completed",
    conclusion: "success",
    event: role === "pr" ? "pull_request" : "workflow_dispatch",
  };
  const check = {
    id: 301,
    app: { id: 15368 },
    check_suite: { id: 903 },
    head_sha: sha,
    name: "CI / required",
    status: "completed",
    conclusion: "success",
    details_url: `https://github.com/${REPOSITORY}/actions/runs/207/job/305`,
    output: { annotations_count: 1 },
  };
  const job = nativeJob(301, 305, 2, UBUNTU.label);
  const pointer = {
    role,
    runId: 207,
    attempt: 2,
    checkRunId: 301,
    artifactId: 407,
    artifactDigest: digest("b"),
  };
  const notice = {
    title: receiptNoticeTitle,
    path: workflow,
    annotation_level: "notice",
    start_line: 1,
    end_line: 1,
    start_column: null,
    end_column: null,
    message: JSON.stringify(pointer),
  };
  const artifact = {
    id: 407,
    digest: digest("b"),
    name: "Independent archive label",
    size_in_bytes: 4096,
    expired: false,
    expires_at: "2027-01-01T00:00:00Z",
    workflow_run: {
      id: 207,
      head_sha: sha,
      repository_id: REPOSITORY_ID,
      head_repository_id: REPOSITORY_ID,
    },
  };
  const readbacks = new Map([
    [checksPath, { total_count: 1, check_runs: [check] }],
    [runPath, run],
    [jobPath, job],
    [annotationPath + 1, [notice]],
    [artifactPath, artifact],
  ]);
  const calls = [];
  const read = async (path) => {
    calls.push(path);
    if (!readbacks.has(path)) throw new Error("Unexpected native read " + path);
    return JSON.parse(JSON.stringify(readbacks.get(path)));
  };
  return {
    run,
    check,
    job,
    pointer,
    notice,
    artifact,
    readbacks,
    calls,
    read,
    select: () => readDirectCiReceipt({ context, read, sha, role, now }),
  };
}

test("the exact current check binds the receipt regardless of native display labels", async () => {
  const f = fixture();
  const other = { title: "Independent warning" };
  f.notice.message = JSON.stringify(
    Object.fromEntries(Object.entries(f.pointer).reverse()),
    null,
    2,
  );
  f.check.output.annotations_count = 51;
  f.readbacks.set(annotationPath + 1, Array(50).fill(other));
  f.readbacks.set(annotationPath + 2, [f.notice]);
  await expect(f.select()).resolves.toEqual({
    run: f.run,
    artifact: f.artifact,
    anchor: { check: f.check, job: f.job, pointer: f.pointer },
  });
  expect(f.calls).toEqual([
    checksPath,
    runPath,
    jobPath,
    annotationPath + 1,
    annotationPath + 2,
    artifactPath,
  ]);
});

test.each([
  [
    "duplicate pointer fields",
    (f) => {
      f.notice.message = '{"artifactId":42,' + f.notice.message.slice(1);
    },
    /Repeated CI receipt notice field/u,
  ],
  [
    "substituted ZIP digest",
    (f) => {
      f.artifact.digest = digest("c");
    },
    /upload acknowledgement/u,
  ],
  [
    "substituted ZIP ID",
    (f) => {
      f.artifact.id = 408;
    },
    /upload acknowledgement/u,
  ],
  [
    "expired ZIP",
    (f) => {
      f.artifact.expired = true;
    },
    /upload acknowledgement/u,
  ],
  [
    "foreign ZIP",
    (f) => {
      f.artifact.workflow_run.repository_id = 17;
    },
    /upload acknowledgement/u,
  ],
  [
    "duplicate notices",
    (f) => {
      f.check.output.annotations_count = 2;
      f.readbacks.set(annotationPath + 1, [f.notice, f.notice]);
    },
    /Ambiguous CI receipt notice/u,
  ],
  [
    "foreign notice path",
    (f) => {
      f.notice.path = ".github/workflows/other.yml";
    },
    /Invalid native CI receipt notice/u,
  ],
  [
    "different notice attempt",
    (f) => {
      f.notice.message = JSON.stringify({ ...f.pointer, attempt: 1 });
    },
    /another execution/u,
  ],
  [
    "incomplete notice pages",
    (f) => {
      f.check.output.annotations_count = 51;
    },
    /Incomplete CI check annotations/u,
  ],
  [
    "foreign Actions app",
    (f) => {
      f.check.app.id = 17;
    },
    /unsuccessful or foreign/u,
  ],
  [
    "current failed check",
    (f) => {
      f.check.conclusion = "failure";
    },
    /unsuccessful or foreign/u,
  ],
  [
    "current pending check",
    (f) => {
      f.check.status = "in_progress";
    },
    /unsuccessful or foreign/u,
  ],
  [
    "foreign current workflow",
    (f) => {
      f.run.path = ".github/workflows/other.yml";
    },
    /authorized successful CI run/u,
  ],
  [
    "different check suite",
    (f) => {
      f.run.check_suite_id = 904;
    },
    /authorized successful CI run/u,
  ],
  [
    "foreign required job",
    (f) => {
      f.job.check_run_url = f.job.check_run_url.replace("301", "302");
    },
    /Foreign required CI job/u,
  ],
  [
    "empty current checks",
    (f) => {
      f.readbacks.set(checksPath, { total_count: 0, check_runs: [] });
    },
    /Missing or ambiguous/u,
  ],
  [
    "ambiguous current checks",
    (f) => {
      f.readbacks.set(checksPath, {
        total_count: 2,
        check_runs: [f.check, { ...f.check, id: 302 }],
      });
    },
    /Missing or ambiguous/u,
  ],
])("rejects %s", async (_scenario, change, error) => {
  const f = fixture();
  change(f);
  await expect(f.select()).rejects.toThrow(error);
});

test("only absent notices on an authenticated current check have the legacy absence code", async () => {
  const f = fixture();
  f.notice.title = "An independent notice";
  await expect(f.select()).rejects.toMatchObject({
    code: "CI_RECEIPT_NOTICE_ABSENT",
  });
  expect(f.calls).toContain(annotationPath + 1);
  expect(f.calls).not.toContain(artifactPath);
});

test("retention recognizes a support-only main check without admitting product evidence", async () => {
  const f = fixture("main");
  f.run.event = "push";
  f.run.head_branch = "main";
  f.check.output.annotations_count = 0;
  const support = {
    ...nativeJob(339, 342, 2, UBUNTU.label),
    name: "CI / support designation",
    steps: [
      {
        name: "Retain the support-only verification receipt",
        status: "completed",
        conclusion: "success",
      },
    ],
  };
  const matrix = {
    ...nativeJob(343, 346, 2, UBUNTU.label),
    name: "CI / frozen consumer matrix",
    conclusion: "skipped",
  };
  f.readbacks.set(jobsPath(2, 1), { total_count: 2, jobs: [support, matrix] });
  const options = { context, read: f.read, sha, role: "main", now };
  await expect(readDirectCiReceipt(options)).rejects.toMatchObject({
    code: "CI_RECEIPT_NOTICE_ABSENT",
  });
  const retention = { ...options, allowSupportDesignation: true };
  await expect(readDirectCiReceipt(retention)).resolves.toEqual({
    run: f.run,
    mode: "SUPPORT_DESIGNATION",
  });
  matrix.conclusion = "success";
  await expect(readDirectCiReceipt(retention)).rejects.toMatchObject({
    code: "CI_RECEIPT_NOTICE_ABSENT",
  });
  matrix.conclusion = "skipped";
  support.steps[0].conclusion = "skipped";
  await expect(readDirectCiReceipt(retention)).rejects.toMatchObject({
    code: "CI_RECEIPT_NOTICE_ABSENT",
  });
});

test("the current-run read authenticates the status and job without opening the receipt", async () => {
  const f = fixture("main");
  const options = { context, read: f.read, sha, role: "main" };
  await expect(readDirectCiRun(options)).resolves.toEqual(f.run);
  expect(f.calls).toEqual([checksPath, runPath, jobPath]);
});

function fullProof(f) {
  const runners = {
    candidate: UBUNTU.label,
    ...Object.fromEntries(
      Object.entries(standalonePortabilityRuntimes).map(([role, lane]) => [
        role,
        lane.runner,
      ]),
    ),
    browser_chromium: UBUNTU.label,
    browser_firefox: UBUNTU.label,
    browser_webkit: UBUNTU.label,
    owl_contract: UBUNTU.label,
    ...Object.fromEntries(
      runtimeMatrix.include.map(({ runner, node }) => [
        consumerRuntimeRole(runner, node),
        runner,
      ]),
    ),
  };
  const receipt = {
    schemaVersion: 7,
    role: "PR",
    runId: f.run.id,
    runAttempt: f.run.run_attempt,
    mode: "FULL",
    candidate: { id: 410, digest: digest("b") },
    packageProof: { id: 411, digest: digest("c") },
    nativeProducers: {},
  };
  const attempts = { 1: [], 2: [] };
  for (const [i, [role, runner]] of Object.entries(runners).entries()) {
    const attempt = (i % 2) + 1;
    const checkRunId = 1000 + i;
    receipt.nativeProducers[role] = {
      checkRunId,
      attempt,
      ...(role === "candidate"
        ? {}
        : { artifactId: 501 + i, artifactDigest: digest("d") }),
    };
    attempts[attempt].unshift(nativeJob(checkRunId, 1200 + i, attempt, runner));
  }
  const originalCount = attempts[1].length + attempts[2].length;
  attempts[2].splice(1, 0, f.job);
  const verify = async () => {
    const { anchor } = await f.select();
    for (const [attempt, jobs] of Object.entries(attempts)) {
      for (let offset = 0; offset < Math.max(jobs.length, 1); offset += 100) {
        f.readbacks.set(jobsPath(attempt, offset / 100 + 1), {
          total_count: jobs.length,
          jobs: jobs.slice(offset, offset + 100),
        });
      }
    }
    return readDirectCiJobs({
      context,
      read: f.read,
      run: f.run,
      receipt,
      runtimeMatrix,
      anchor,
    });
  };
  return { receipt, attempts, originalCount, verify };
}

test("original jobs come from batched inventories despite renamed, reordered and unrelated jobs", async () => {
  const f = fixture();
  const { attempts, originalCount, verify } = fullProof(f);
  const extras = Array.from({ length: 100 }, (_, i) => ({
    id: 7000 + i,
    name: "Unrelated diagnostic",
    status: "completed",
    conclusion: "skipped",
  }));
  attempts[1].unshift(...extras);
  const { jobs } = await verify();
  expect(jobs).toHaveLength(1 + originalCount);
  expect(jobs).toContainEqual(nativeJob(1000, 1200, 1, UBUNTU.label));
  expect(f.calls.filter((path) => path.includes("/attempts/"))).toEqual([
    jobsPath(1, 1),
    jobsPath(2, 1),
    jobsPath(1, 2),
  ]);
});

test.each([
  [
    "substituted producer job",
    ({ attempts }) => {
      attempts[1].find(({ id }) => id === 1200).check_run_url += "0";
    },
    /Missing or ambiguous original CI job/u,
  ],
  [
    "ambiguous original producer",
    ({ attempts }) => {
      attempts[1].push({
        ...attempts[1].find(({ id }) => id === 1200),
        id: 9999,
      });
    },
    /Missing or ambiguous original CI job/u,
  ],
  [
    "empty original attempt",
    ({ attempts }) => {
      attempts[1] = [];
    },
    /Missing or ambiguous original CI job/u,
  ],
  [
    "wrong original job attempt",
    ({ attempts }) => {
      attempts[1].find(({ id }) => id === 1200).run_attempt = 2;
    },
    /bound execution/u,
  ],
  [
    "wrong semantic runner",
    ({ attempts }) => {
      attempts[1].find(({ id }) => id === 1200).labels = ["macos-15"];
    },
    /Unexpected native producer runner/u,
  ],
  [
    "candidate collides with receipt archive",
    ({ receipt }) => {
      receipt.candidate.id = 407;
    },
    /collides with retained package evidence/u,
  ],
  [
    "producer collides with receipt job",
    ({ receipt }) => {
      receipt.nativeProducers.candidate.checkRunId = 301;
    },
    /collides with its required receipt job/u,
  ],
  [
    "producer collides with receipt archive",
    ({ receipt }) => {
      receipt.nativeProducers.owl_contract.artifactId = 407;
    },
    /collides with its required receipt job/u,
  ],
])("rejects %s", async (_scenario, change, error) => {
  const proof = fullProof(fixture());
  change(proof);
  await expect(proof.verify()).rejects.toThrow(error);
});

test("reused main reopens only its protected aggregate job", async () => {
  const f = fixture("main");
  const { run, anchor } = await f.select();
  const receipt = {
    schemaVersion: 7,
    role: "MAIN",
    runId: run.id,
    runAttempt: run.run_attempt,
    mode: "REUSED",
  };
  const options = {
    context,
    read: f.read,
    run,
    receipt,
    runtimeMatrix,
    anchor,
  };
  await expect(readDirectCiJobs(options)).resolves.toEqual({ jobs: [f.job] });
  expect(f.calls.some((path) => path.includes("/attempts/"))).toBe(false);
  await expect(
    readDirectCiJobs({
      ...options,
      receipt: { ...receipt, nativeProducers: {} },
    }),
  ).rejects.toThrow(/Unexpected reused CI producers/u);
});
