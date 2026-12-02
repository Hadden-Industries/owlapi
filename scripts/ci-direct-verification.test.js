import { expect, test } from "@jest/globals";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { summarizeJavaExecution } from "./ci-check-coverage.mjs";
import {
  createMainQualification,
  createVerificationReceipt,
  selectBaseQualification,
  selectVerificationProof,
  verifyBaseQualification,
  verifyIntegrationProof,
  verifyReleaseCi,
  verifyRetentionCi,
} from "./ci-verification.mjs";
import { consumerRuntimeRole } from "./ci-producer-bindings.mjs";
import { consumerRuntimeFixture } from "./consumer-runtime-fixture.mjs";
import {
  runtimeDigest,
  standalonePortabilityRuntimes,
} from "./consumer-runtime-matrix.mjs";
import { contractReport } from "./fixtures/owl-contract-report.mjs";
import {
  JAVA_REFERENCE_POLICY,
  JAVA_REFERENCE_POLICY_SHA256,
} from "./java-reference-state.mjs";
import {
  ciReceiptNotice,
  receiptNoticeTitle,
} from "./native-producer-outputs.mjs";
import { summarizeOwlContractExecution } from "./owl-contract-evidence.mjs";
import { REPOSITORY, REPOSITORY_ID } from "./release-identity.mjs";
import { FULL_CI_JOB_IDS, REQUIRED_JOB_IDS } from "./require-job-success.mjs";
import { CANONICAL_NODE } from "./runtime-policy.mjs";
import { UBUNTU } from "./ubuntu-runner.mjs";

const sha = (digit) => digit.repeat(40);
const digest = (digit) => `sha256:${digit.repeat(64)}`;
const now = Date.parse("2026-12-01T10:00:00Z");
const { matrix: runtimeMatrix } = consumerRuntimeFixture();
const repository = {
  id: REPOSITORY_ID,
  full_name: REPOSITORY,
  default_branch: "main",
};
const workflowPath = ".github/workflows/ci.yml";
const workflowBlob = sha("f");
const candidate = { id: 702, digest: digest("f") };
const proof = { id: 703, digest: digest("e") };
const repositoryContext = {
  repository: REPOSITORY,
  repositoryId: REPOSITORY_ID,
};
const host = {
  os: "Linux",
  architecture: "X64",
  image: UBUNTU.image,
  imageVersion: "20261120.314.1",
  node: `v${CANONICAL_NODE}`,
};
const checkPath = (head) =>
  `/commits/${head}/check-runs?check_name=CI%20%2F%20required&filter=latest&app_id=15368&per_page=100`;
const annotationPath = (id) =>
  `/check-runs/${id}/annotations?per_page=50&page=1`;
const attemptPath = (id, attempt) =>
  `/actions/runs/${id}/attempts/${attempt}/jobs?per_page=100&page=1`;

const producerRunners = {
  candidate: UBUNTU.label,
  browser_chromium: UBUNTU.label,
  browser_firefox: UBUNTU.label,
  browser_webkit: UBUNTU.label,
  owl_contract: UBUNTU.label,
  ...Object.fromEntries(
    Object.entries(standalonePortabilityRuntimes).map(([role, { runner }]) => [
      role,
      runner,
    ]),
  ),
  ...Object.fromEntries(
    runtimeMatrix.include.map(({ runner, node }) => [
      consumerRuntimeRole(runner, node),
      runner,
    ]),
  ),
};

function fullNeeds({ runId, runAttempt, sha: commit }, checkBase) {
  const needs = Object.fromEntries(
    REQUIRED_JOB_IDS.ci.map((role) => [
      role,
      { result: "success", outputs: {} },
    ]),
  );
  const origin = { runId, runAttempt: runAttempt - 1, commit };
  const report = JSON.parse(
    readFileSync(
      new URL("./fixtures/ci-java-jest-live.json", import.meta.url),
      "utf8",
    ),
  );
  for (const suite of report.testResults) suite.name = resolve(suite.name);
  needs.source_canonical.outputs = {
    coverage: JSON.stringify(summarizeJavaExecution(report, origin)),
    reference: JSON.stringify(
      JAVA_REFERENCE_POLICY.enabled
        ? {
            schemaVersion: 1,
            policySha256: JAVA_REFERENCE_POLICY_SHA256,
            materialization: "FRESH",
            inputs: null,
            execution: origin,
            producer: null,
            seedRequested: false,
            publication: null,
          }
        : null,
    ),
  };
  needs.owl_contract.outputs.coverage = JSON.stringify(
    summarizeOwlContractExecution(contractReport(origin), origin),
  );
  needs.runtime_matrix.outputs.matrix = JSON.stringify(runtimeMatrix);
  needs.candidate.outputs = {
    artifact_id: String(candidate.id),
    artifact_digest: candidate.digest.slice(7),
    proof_id: String(proof.id),
    proof_digest: proof.digest.slice(7),
  };
  const rows = [];
  for (const [i, role] of Object.keys(producerRunners).entries()) {
    const pointer = {
      checkRunId: checkBase + i,
      attempt:
        role === "candidate" || role === "owl_contract"
          ? origin.runAttempt
          : runAttempt,
      artifactId: checkBase + 100 + i,
      artifactDigest: digest("b"),
    };
    if (role.startsWith("consumer_runtime/")) {
      const [, runner, node] = role.split("/");
      rows.unshift({ runner, node, ...pointer });
    } else {
      Object.assign(needs[role].outputs, {
        check_run_id: String(pointer.checkRunId),
        producing_attempt: String(pointer.attempt),
        ...(role === "candidate"
          ? {}
          : {
              artifact_id: String(pointer.artifactId),
              artifact_digest: pointer.artifactDigest.slice(7),
            }),
      });
    }
  }
  needs.consumer_runtimes.outputs = {
    producer_rows: JSON.stringify(rows),
    coverage: JSON.stringify({
      matrixSha256: runtimeDigest(runtimeMatrix),
      lanes: rows.length,
      reportsSha256: "a".repeat(64),
      candidateArtifact: candidate,
    }),
  };
  return needs;
}

function fullContext(eventName) {
  const pr = {
    number: 31,
    state: "closed",
    merged_at: "2026-12-01T09:00:00Z",
    base: { sha: sha("a"), ref: "main", repo: repository },
    head: { sha: sha("b"), repo: repository },
  };
  const base = { ...repositoryContext, version: "0.1.0-rc.2", host, eventName };
  const snapshot = {
    tree: sha("e"),
    workflow: workflowBlob,
    parents: [pr.base.sha, pr.head.sha],
  };
  if (eventName === "pull_request") {
    const head = sha("c");
    return {
      ...base,
      runId: 100,
      runAttempt: 2,
      sha: head,
      ref: "refs/pull/31/merge",
      snapshot: { ...snapshot, commit: head },
      event: { number: pr.number, pull_request: pr },
    };
  }
  const head = sha("d");
  const ref = "refs/heads/main";
  return {
    ...base,
    runId: 200,
    runAttempt: 2,
    sha: head,
    ref,
    snapshot: { ...snapshot, commit: head },
    event: {
      ref,
      before: pr.base.sha,
      after: head,
      created: false,
      deleted: false,
      forced: false,
      repository,
    },
  };
}

function addGitSnapshot(responses, snapshot) {
  responses.set(`/git/commits/${snapshot.commit}`, {
    sha: snapshot.commit,
    tree: { sha: snapshot.tree },
    parents: snapshot.parents.map((sha) => ({ sha })),
  });
  const path = [
    [".github", "tree", sha("4")],
    ["workflows", "tree", sha("5")],
    ["ci.yml", "blob", snapshot.workflow],
  ];
  let tree = snapshot.tree;
  for (const [name, type, child] of path) {
    responses.set(`/git/trees/${tree}`, {
      sha: tree,
      truncated: false,
      tree: [{ path: name, type, sha: child }],
    });
    tree = child;
  }
}

function addNativeRun(responses, context, receipt, artifactId) {
  const { runId, runAttempt, eventName } = context;
  const isPr = eventName === "pull_request";
  const hour = isPr ? "08" : "09";
  const head = isPr ? context.event.pull_request.head.sha : context.sha;
  const run = {
    id: runId,
    run_attempt: runAttempt,
    event: eventName,
    path: workflowPath,
    head_sha: head,
    head_branch: isPr ? "same-repo-feature" : "main",
    check_suite_id: runId + 300,
    repository,
    head_repository: repository,
    status: "completed",
    conclusion: "success",
    created_at: `2026-12-01T${hour}:00:00Z`,
    run_started_at: `2026-12-01T${hour}:05:00Z`,
  };
  const job = (checkRunId, attempt, runner) => ({
    id: checkRunId + 200,
    check_run_url: `https://api.github.com/repos/${REPOSITORY}/check-runs/${checkRunId}`,
    name: `Renamed human label ${checkRunId}`,
    run_id: run.id,
    run_attempt: attempt,
    head_sha: head,
    labels: [runner],
    runner_id: checkRunId + 100,
    status: "completed",
    conclusion: "success",
    started_at: `2026-12-01T${hour}:25:00Z`,
    completed_at: `2026-12-01T${hour}:31:00Z`,
    steps: [
      {
        name: "Renamed upload",
        started_at: `2026-12-01T${hour}:26:00Z`,
        completed_at: `2026-12-01T${hour}:27:00Z`,
      },
    ],
  });
  const checkId = runId + 500;
  const aggregate = job(checkId, runAttempt, UBUNTU.label);
  const nativeCheck = {
    id: checkId,
    name: "CI / required",
    status: "completed",
    conclusion: "success",
    head_sha: head,
    app: { id: 15368 },
    check_suite: { id: run.check_suite_id },
    details_url: `https://github.com/${REPOSITORY}/actions/runs/${runId}/job/${aggregate.id}`,
    output: { annotations_count: 1 },
  };
  const registerArtifact = (id, hash) => {
    const artifact = {
      id,
      digest: hash,
      name: `Renamed archive ${id}`,
      size_in_bytes: 4096,
      expired: false,
      expires_at: "2027-01-30T00:00:00Z",
      created_at: `2026-12-01T${hour}:59:45Z`,
      workflow_run: {
        id: runId,
        head_sha: head,
        repository_id: REPOSITORY_ID,
        head_repository_id: REPOSITORY_ID,
      },
    };
    responses.set(`/actions/artifacts/${id}`, artifact);
  };
  responses.set(checkPath(head), { total_count: 1, check_runs: [nativeCheck] });
  responses.set(`/actions/runs/${runId}`, run);
  responses.set(`/actions/jobs/${aggregate.id}`, aggregate);
  const rawDigest = "c".repeat(64);
  const kind = isPr ? "PR" : "MAIN";
  const emitted = ciReceiptNotice({
    GITHUB_EVENT_NAME: eventName,
    GITHUB_RUN_ID: String(runId),
    GITHUB_RUN_ATTEMPT: String(runAttempt),
    PRODUCER_CHECK_RUN_ID: String(checkId),
    [kind + "_ARTIFACT_ID"]: String(artifactId),
    [kind + "_ARTIFACT_DIGEST"]: rawDigest,
  });
  const notice = {
    title: receiptNoticeTitle,
    path: workflowPath,
    annotation_level: "notice",
    start_line: 1,
    end_line: 1,
    message: emitted.slice(emitted.lastIndexOf("::") + 2).trimEnd(),
  };
  responses.set(annotationPath(checkId), [notice]);
  registerArtifact(artifactId, "sha256:" + rawDigest);
  const rosters = new Map();
  for (const [role, binding] of Object.entries(receipt.nativeProducers ?? {})) {
    if (!rosters.has(binding.attempt)) rosters.set(binding.attempt, []);
    rosters
      .get(binding.attempt)
      .unshift(job(binding.checkRunId, binding.attempt, producerRunners[role]));
  }
  for (const [attempt, jobs] of rosters) {
    jobs.splice(1, 0, {
      ...job(runId + attempt + 10000, attempt, UBUNTU.label),
      conclusion: "skipped",
    });
    responses.set(attemptPath(runId, attempt), {
      total_count: jobs.length,
      jobs,
    });
  }
  if (receipt.mode === "FULL") {
    registerArtifact(candidate.id, candidate.digest);
    registerArtifact(proof.id, proof.digest);
  }
  addGitSnapshot(responses, context.snapshot);
  return { nativeCheck, notice, rosters };
}

function fixture() {
  const pr = fullContext("pull_request");
  const main = fullContext("push");
  const receipt = createVerificationReceipt({
    context: pr,
    needs: fullNeeds(pr, 1000),
    now: Date.parse("2026-12-01T08:59:30Z"),
    runtimeMatrix,
  });
  const responses = new Map([
    [`/commits/${main.sha}/pulls?per_page=100`, [pr.event.pull_request]],
  ]);
  const prNative = addNativeRun(responses, pr, receipt, 701);
  const calls = [];
  const read = async (path) => {
    calls.push(path);
    if (!responses.has(path))
      throw new Error("Unexpected native metadata request: " + path);
    return JSON.parse(JSON.stringify(responses.get(path)));
  };
  const captureSources = async () =>
    receipt.checks.owl_contract.evidence.consumerSources;
  const verifyPr = async () =>
    verifyIntegrationProof({
      context: main,
      selection: await selectVerificationProof({ context: main, read, now }),
      receipt,
      read,
      now,
      captureSources,
      runtimeMatrix,
    });
  const nextPr = {
    ...pr,
    ref: "refs/pull/32/merge",
    sha: sha("2"),
    snapshot: {
      ...pr.snapshot,
      commit: sha("2"),
      parents: [main.sha, sha("1")],
    },
    event: {
      number: 32,
      pull_request: {
        number: 32,
        base: { ref: "main", repo: repository, sha: main.sha },
        head: { repo: repository, sha: sha("1") },
      },
    },
  };
  const verifyBase = async (record) =>
    verifyBaseQualification({
      context: nextPr,
      selection: await selectBaseQualification({ context: nextPr, read, now }),
      record,
      read,
      now,
      runtimeMatrix,
      captureSources,
      downloadOriginal: async () => receipt,
    });
  return {
    pr,
    main,
    receipt,
    prNative,
    calls,
    read,
    responses,
    verifyPr,
    verifyBase,
  };
}

test("a support-only main check can pause retirement without qualifying a release", async () => {
  const { main, read, responses } = fixture();
  const { nativeCheck } = addNativeRun(responses, main, {}, 801);
  nativeCheck.output.annotations_count = 0;
  const run = responses.get(`/actions/runs/${main.runId}`);
  const support = {
    id: 901,
    name: "CI / support designation",
    run_id: run.id,
    run_attempt: run.run_attempt,
    head_sha: run.head_sha,
    check_run_url: `https://api.github.com/repos/${REPOSITORY}/check-runs/822`,
    runner_id: 53,
    labels: [UBUNTU.label],
    status: "completed",
    conclusion: "success",
    steps: [
      {
        name: "Retain the support-only verification receipt",
        status: "completed",
        conclusion: "success",
      },
    ],
  };
  responses.set(attemptPath(run.id, run.run_attempt), {
    total_count: 2,
    jobs: [
      support,
      {
        ...support,
        id: 902,
        name: "CI / frozen consumer matrix",
        conclusion: "skipped",
      },
    ],
  });
  responses.set("/branches/main", {
    name: "main",
    protected: true,
    commit: { sha: main.sha },
  });
  const options = { read, now, runtimeMatrix };
  await expect(
    verifyRetentionCi({
      ...options,
      context: {
        ...main,
        eventName: "workflow_run",
        event: { repository, action: "completed", workflow_run: run },
      },
    }),
  ).resolves.toEqual({ mode: "SUPPORT_DESIGNATION", main: { run } });
  await expect(
    verifyReleaseCi({
      ...options,
      context: {
        ...main,
        eventName: "workflow_dispatch",
        event: { repository },
      },
      allowSupportDesignation: true,
    }),
  ).rejects.toMatchObject({ code: "CI_RECEIPT_NOTICE_ABSENT" });
});

test("v7 PR FULL verifies despite renamed artifacts, shuffled original jobs and different upload clocks", async () => {
  const f = fixture();
  expect(f.receipt.schemaVersion).toBe(7);
  expect(f.receipt.nativeProducers.candidate.attempt).toBe(1);
  await expect(f.verifyPr()).resolves.toMatchObject({
    reuse: "true",
    source_receipt_id: "701",
    source_run_id: "100",
    candidate_artifact_id: "702",
  });
  expect(f.calls).toContain(attemptPath(100, 1));
  expect(f.calls).toContain(attemptPath(100, 2));
  expect(f.calls.some((path) => path.includes("/actions/workflows/"))).toBe(
    false,
  );
});

test.each([
  [
    "foreign receipt pointer",
    ({ prNative }) => {
      prNative.notice.message = JSON.stringify({
        ...JSON.parse(prNative.notice.message),
        checkRunId: 601,
      });
    },
    /another execution/u,
  ],
  [
    "missing current notice",
    ({ prNative }) => {
      prNative.notice.title = "Other annotation";
    },
    /no receipt notice/u,
  ],
  [
    "missing earlier producer",
    ({ prNative, responses }) => {
      const roster = prNative.rosters.get(1);
      const jobs = roster.filter((job) => job.id !== 1200);
      responses.set(attemptPath(100, 1), { total_count: jobs.length, jobs });
    },
    /Missing or ambiguous original CI job/u,
  ],
])("v7 PR FULL rejects %s", async (_scenario, change, error) => {
  const f = fixture();
  change(f);
  await expect(f.verifyPr()).rejects.toThrow(error);
});

test.each(["FULL", "REUSED"])(
  "v7 %s main proof is read through the next PR's actual base route",
  async (mode) => {
    const f = fixture();
    const needs = fullNeeds(f.main, 3000);
    if (mode === "REUSED") {
      const outputs = await f.verifyPr();
      for (const role of FULL_CI_JOB_IDS) needs[role].result = "skipped";
      needs.verification.outputs = outputs;
    }
    const record = createMainQualification({
      context: f.main,
      needs,
      now: now - 30_000,
      runtimeMatrix,
    });
    expect(record.schemaVersion).toBe(7);
    expect(record.mode).toBe(mode);
    const mainNative = addNativeRun(f.responses, f.main, record, 801);
    await expect(f.verifyBase(record)).resolves.toMatchObject({
      qualifiedBase: f.main.sha,
      mode,
    });
    expect(f.calls.includes(attemptPath(200, 1))).toBe(mode === "FULL");
    if (mode === "REUSED") expect(record.source.receipt.id).toBe(701);
    mainNative.nativeCheck.conclusion = "failure";
    await expect(f.verifyBase(record)).rejects.toThrow(
      /unsuccessful or foreign/u,
    );
  },
);
