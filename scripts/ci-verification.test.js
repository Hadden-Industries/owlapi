import { UBUNTU } from "./ubuntu-runner.mjs";
import { WINDOWS } from "./windows-runner.mjs";
import { MACOS } from "./macos-runner.mjs";
import { OTHER_UBUNTU } from "./fixtures/ubuntu-runner.mjs";
import { describe, expect, test } from "@jest/globals";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  createVerificationReceipt,
  createMainQualification,
  selectVerificationProof,
  verifyIntegrationProof,
  selectBaseQualification,
  verifyBaseQualification,
  verifyReleaseCi,
  verifyRetentionCi,
  readJobInventory,
} from "./ci-verification.mjs";
import { verifyPromotedAdmission } from "./release-qualification-manifest.mjs";
import { projectPromotedCi } from "./promoted-release-proof.mjs";
import {
  PACKAGE_FILE_STEM,
  PACKAGE_NAME,
  PACKAGE_VERSION,
} from "./package-identity.mjs";
import {
  createRepositoryReader,
  readDownloadedReceipt,
  readGitSnapshot,
  emit,
} from "./ci-verification-command.mjs";
import {
  REQUIRED_JOB_IDS,
  FULL_CI_JOB_IDS,
  requireCiJobs,
} from "./require-job-success.mjs";
import {
  summarizeJavaExecution,
  evidenceFingerprint,
} from "./ci-check-coverage.mjs";
import {
  summarizeOwlContractExecution,
  REVIEWED_CONSUMER_SOURCES,
} from "./owl-contract-evidence.mjs";
import { contractReport } from "./fixtures/owl-contract-report.mjs";
import {
  CI_JOB_NAMES,
  FROZEN_RUNTIME_MATRIX,
  assertQualificationRecord,
  hostedCiJobNames,
  qualificationPolicySha256,
} from "./ci-qualification.mjs";
import { consumerRuntimeFixture } from "./consumer-runtime-fixture.mjs";
import { CANONICAL_NODE } from "./runtime-policy.mjs";
import {
  JAVA_REFERENCE_POLICY,
  JAVA_REFERENCE_POLICY_SHA256,
} from "./java-reference-state.mjs";

// These fixtures exercise the v6 GitHub Actions protocol from the last pre-binding controller.
const legacyWorkflow = "d39ad77108bb38dd28450ef156e20599b917e388";
const checkLegacyRecord = (record) =>
  assertQualificationRecord(
    record,
    qualificationPolicySha256(FROZEN_RUNTIME_MATRIX, 6),
    { schemaVersion: 6 },
  );
const hash = (letter) => letter.repeat(40);
const jsonClone = (value) => JSON.parse(JSON.stringify(value));
const now = Date.parse("2026-09-29T18:00:00Z");
const repository = {
  id: 42,
  full_name: "Hadden-Industries/owlapi",
  default_branch: "main",
};
const successfulNeeds = (
  identity = { runId: 100, runAttempt: 2, commit: hash("c") },
) => {
  const report = JSON.parse(
    readFileSync(
      new URL("./fixtures/ci-java-jest-live.json", import.meta.url),
      "utf8",
    ),
  );
  for (const suite of report.testResults) suite.name = resolve(suite.name);
  const java = summarizeJavaExecution(report, identity);
  const owl_contract = summarizeOwlContractExecution(
    contractReport(identity),
    identity,
  );
  return Object.fromEntries(
    REQUIRED_JOB_IDS.ci.map((job) => [
      job,
      {
        result: "success",
        outputs:
          job === "candidate"
            ? {
                artifact_id: "702",
                artifact_digest: "f".repeat(64),
                proof_id: "703",
                proof_digest: "e".repeat(64),
              }
            : job === "source_canonical"
              ? {
                  coverage: JSON.stringify(java),
                  reference: JSON.stringify(
                    JAVA_REFERENCE_POLICY.enabled
                      ? {
                          schemaVersion: 1,
                          policySha256: JAVA_REFERENCE_POLICY_SHA256,
                          materialization: "FRESH",
                          inputs: null,
                          execution: identity,
                          producer: null,
                          seedRequested: false,
                          publication: null,
                        }
                      : null,
                  ),
                }
              : job === "owl_contract"
                ? { coverage: JSON.stringify(owl_contract) }
                : {},
      },
    ]),
  );
};

const fixture = () => {
  const pr = {
    number: 31,
    state: "closed",
    merged_at: "2026-09-29T17:40:00Z",
    // Native PR payloads in API 2026-03-10 omit merge_commit_sha.
    base: { sha: hash("a"), ref: "main", repo: repository },
    head: { sha: hash("b"), repo: repository },
  };
  const snapshot = {
    commit: hash("c"),
    tree: hash("e"),
    workflow: legacyWorkflow,
    parents: [hash("a"), hash("b")],
  };
  const common = {
    repository: repository.full_name,
    repositoryId: repository.id,
    runId: 100,
    runAttempt: 2,
    version: "0.1.0-rc.2",
    host: {
      os: "Linux",
      architecture: "X64",
      image: UBUNTU.image,
      imageVersion: "20260920.314.1",
      node: `v${CANONICAL_NODE}`,
    },
  };
  const prContext = {
    ...common,
    eventName: "pull_request",
    ref: "refs/pull/31/merge",
    sha: snapshot.commit,
    event: { number: 31, pull_request: pr },
    snapshot,
  };
  const context = {
    ...common,
    eventName: "push",
    ref: "refs/heads/main",
    sha: hash("d"),
    snapshot: { ...snapshot, commit: hash("d") },
    event: {
      ref: "refs/heads/main",
      before: hash("a"),
      after: hash("d"),
      created: false,
      deleted: false,
      forced: false,
      repository,
    },
  };
  const run = {
    id: 100,
    run_attempt: 2,
    event: "pull_request",
    path: ".github/workflows/ci.yml",
    status: "completed",
    conclusion: "success",
    head_sha: hash("b"),
    repository,
    head_repository: repository,
    created_at: "2026-09-29T17:00:00Z",
    run_started_at: "2026-09-29T17:10:00Z",
  };
  const artifact = {
    id: 701,
    name: "ci-verification-100-2",
    expired: false,
    size_in_bytes: 2000,
    expires_at: "2026-12-28T17:00:00Z",
    digest: `sha256:${"a".repeat(64)}`,
    workflow_run: {
      id: run.id,
      repository_id: 42,
      head_repository_id: 42,
      head_sha: run.head_sha,
    },
  };
  const candidate = {
    ...artifact,
    id: 702,
    name: "hadden-industries-owlapi-0.1.0-rc.2-candidate-100-1",
    digest: `sha256:${"f".repeat(64)}`,
  };
  const receipt = jsonClone(
    createVerificationReceipt({
      context: prContext,
      needs: successfulNeeds(),
      now: now - 20 * 60_000,
    }),
  );
  const jobs = hostedCiJobNames().map((name, index) => ({
    id: 2000 + index,
    name,
    run_id: 100,
    run_attempt: 2,
    head_sha: hash("b"),
    status: "completed",
    conclusion: "success",
    runner_id: 1000 + index,
    started_at: "2026-09-29T17:10:00Z",
    completed_at: "2026-09-29T17:11:00Z",
  }));
  const responses = {
    [`/commits/${context.sha}/pulls?per_page=100`]: [pr],
    [`/actions/workflows/ci.yml/runs?event=pull_request&head_sha=${pr.head.sha}&per_page=100`]:
      { total_count: 1, workflow_runs: [run] },
    "/actions/runs/100/artifacts?per_page=100": {
      total_count: 2,
      artifacts: [artifact, candidate],
    },
    "/actions/runs/100": run,
    "/actions/artifacts/701": artifact,
    "/actions/artifacts/702": candidate,
    [`/git/commits/${snapshot.commit}`]: {
      sha: snapshot.commit,
      tree: { sha: snapshot.tree },
      parents: snapshot.parents.map((sha) => ({ sha })),
    },
    "/actions/runs/100/jobs?filter=latest&per_page=100": {
      total_count: jobs.length,
      jobs,
    },
    "/actions/runs/100/attempts/1/jobs?per_page=100": {
      total_count: jobs.length,
      jobs: jobs.map((job) => ({
        ...job,
        id: job.id - 1000,
        run_attempt: 1,
        started_at: "2026-09-29T17:00:00Z",
        completed_at: "2026-09-29T17:01:00Z",
      })),
    },
  };
  const read = async (path) => {
    if (!Object.hasOwn(responses, path))
      throw new Error(`Unexpected fixture read: ${path}`);
    return jsonClone(responses[path]);
  };
  return {
    context,
    prContext,
    pr,
    run,
    artifact,
    candidate,
    receipt,
    jobs,
    responses,
    read,
  };
};

const verify = async (
  f,
  captureSources = async () => jsonClone(REVIEWED_CONSUMER_SOURCES),
) => {
  const selection = await selectVerificationProof({
    context: f.context,
    read: f.read,
    now,
  });
  return verifyIntegrationProof({
    jobObservation: { sleep: async () => {}, maxObservations: 2 },
    captureSources,
    context: f.context,
    selection,
    receipt: f.receipt,
    read: f.read,
    now,
  });
};

// Reproduce the native API's retained-job copies without changing execution.
const retainExecution = (f, runId, attempt, names) => {
  const original =
    f.responses[`/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100`];
  for (const job of f.responses[
    `/actions/runs/${runId}/jobs?filter=latest&per_page=100`
  ].jobs) {
    if (!names.includes(job.name)) continue;
    const prior = original.jobs.find((item) => item.name === job.name);
    job.runner_id = prior.runner_id;
    job.started_at = prior.started_at;
    job.completed_at = prior.completed_at;
  }
};

const partialPrFixture = () => {
  const f = fixture();
  f.receipt = createVerificationReceipt({
    context: f.prContext,
    needs: successfulNeeds({ runId: 100, runAttempt: 1, commit: hash("c") }),
    now: now - 20 * 60_000,
  });
  retainExecution(f, 100, 1, [
    CI_JOB_NAMES.source_canonical,
    CI_JOB_NAMES.owl_contract,
  ]);
  return f;
};

const mainFixture = async (reused, partialOrigin = false) => {
  const f = fixture();
  if (partialOrigin) {
    f.receipt = createVerificationReceipt({
      context: f.prContext,
      needs: successfulNeeds({ runId: 100, runAttempt: 1, commit: hash("c") }),
      now: now - 20 * 60_000,
    });
    retainExecution(f, 100, 1, [
      CI_JOB_NAMES.source_canonical,
      CI_JOB_NAMES.owl_contract,
    ]);
  }
  const mainContext = { ...f.context, runId: 200, runAttempt: 1 };
  const needs = successfulNeeds({
    runId: 200,
    runAttempt: 1,
    commit: hash("d"),
  });
  if (reused) {
    const outputs = await verify(f);
    for (const jobId of FULL_CI_JOB_IDS) needs[jobId].result = "skipped";
    needs.verification = { result: "success", outputs };
  }
  const record = createMainQualification({ context: mainContext, needs, now });
  const mainRun = {
    ...f.run,
    id: 200,
    run_attempt: 1,
    event: "push",
    head_branch: "main",
    head_sha: hash("d"),
    created_at: "2026-09-29T17:40:00Z",
    run_started_at: "2026-09-29T17:41:00Z",
  };
  const mainArtifact = {
    ...f.artifact,
    id: 800,
    name: "ci-main-qualification-200-1",
    digest: `sha256:${"d".repeat(64)}`,
    workflow_run: { ...f.artifact.workflow_run, id: 200, head_sha: hash("d") },
  };
  const context = {
    ...f.prContext,
    sha: hash("2"),
    runId: 300,
    runAttempt: 1,
    ref: "refs/pull/32/merge",
    snapshot: {
      ...f.prContext.snapshot,
      commit: hash("2"),
      tree: hash("3"),
      parents: [hash("d"), hash("1")],
    },
    event: {
      number: 32,
      pull_request: {
        ...f.pr,
        number: 32,
        base: { ...f.pr.base, sha: hash("d") },
        head: { ...f.pr.head, sha: hash("1") },
      },
    },
  };
  Object.assign(f.responses, {
    [`/actions/workflows/ci.yml/runs?branch=main&head_sha=${hash("d")}&per_page=100`]:
      { total_count: 1, workflow_runs: [mainRun] },
    "/actions/runs/200": mainRun,
    "/actions/runs/200/artifacts?per_page=100": {
      total_count: 1,
      artifacts: [mainArtifact],
    },
    "/actions/artifacts/800": mainArtifact,
    [`/git/commits/${hash("d")}`]: {
      sha: hash("d"),
      tree: { sha: hash("e") },
      parents: [{ sha: hash("a") }, { sha: hash("b") }],
    },
    [`/git/trees/${hash("e")}`]: {
      sha: hash("e"),
      truncated: false,
      tree: [{ path: ".github", type: "tree", sha: hash("4") }],
    },
    [`/git/trees/${hash("4")}`]: {
      sha: hash("4"),
      truncated: false,
      tree: [{ path: "workflows", type: "tree", sha: hash("5") }],
    },
    [`/git/trees/${hash("5")}`]: {
      sha: hash("5"),
      truncated: false,
      tree: [{ path: "ci.yml", type: "blob", sha: legacyWorkflow }],
    },
    "/actions/runs/200/jobs?filter=latest&per_page=100": {
      total_count: hostedCiJobNames(reused ? "REUSED" : "FULL").length,
      jobs: hostedCiJobNames(reused ? "REUSED" : "FULL").map((name, index) => ({
        id: 3000 + index,
        name,
        run_id: 200,
        run_attempt: 1,
        head_sha: hash("d"),
        status: "completed",
        runner_id: 2000 + index,
        started_at: "2026-09-29T17:20:00Z",
        completed_at: "2026-09-29T17:21:00Z",
        conclusion:
          reused &&
          ![
            CI_JOB_NAMES.runtime_matrix,
            CI_JOB_NAMES.verification,
            CI_JOB_NAMES.required,
          ].includes(name)
            ? "skipped"
            : "success",
      })),
    },
  });
  f.responses["/actions/runs/200/attempts/1/jobs?per_page=100"] = jsonClone(
    f.responses["/actions/runs/200/jobs?filter=latest&per_page=100"],
  );
  if (!reused)
    f.responses["/actions/artifacts/702"] = {
      ...f.candidate,
      name: "hadden-industries-owlapi-0.1.0-rc.2-candidate-200-1",
      workflow_run: {
        ...f.candidate.workflow_run,
        id: 200,
        head_sha: hash("d"),
      },
    };
  const downloadOriginal = async () => jsonClone(f.receipt);
  return { ...f, context, record, mainRun, mainArtifact, downloadOriginal };
};
const validateBase = async (
  f,
  captureSources = async () => jsonClone(REVIEWED_CONSUMER_SOURCES),
) => {
  const selection = await selectBaseQualification({
    context: f.context,
    read: f.read,
    now,
  });
  return verifyBaseQualification({
    jobObservation: { sleep: async () => {}, maxObservations: 2 },
    captureSources,
    context: f.context,
    selection,
    record: f.record,
    read: f.read,
    downloadOriginal: f.downloadOriginal,
    now,
  });
};

test.each(["integration", "base"])(
  "%s waits for a missing or pending native job without changing its proof",
  async (route) => {
    const f = route === "integration" ? fixture() : await mainFixture();
    const path = `/actions/runs/${route === "integration" ? 100 : 200}/jobs?filter=latest&per_page=100`;
    const read = f.read;
    let observations = 0;
    f.read = async (requested) => {
      const value = await read(requested);
      if (requested === path && observations++ === 0) {
        value.jobs.pop();
        value.total_count--;
        value.jobs[0].status = "queued";
        value.jobs[0].conclusion = null;
      }
      return value;
    };
    await expect(
      route === "integration" ? verify(f) : validateBase(f),
    ).resolves.toBeDefined();
    expect(observations).toBe(2);
  },
);

test("waits for a delayed required producing-attempt job", async () => {
  const f = partialPrFixture();
  const path = "/actions/runs/100/attempts/1/jobs?per_page=100";
  const read = f.read;
  let observations = 0;
  f.read = async (requested) => {
    const value = await read(requested);
    if (requested === path && observations++ === 0) {
      value.jobs = value.jobs.filter(
        (job) => job.name !== CI_JOB_NAMES.source_canonical,
      );
      value.total_count--;
    }
    return value;
  };
  await expect(verify(f)).resolves.toMatchObject({ reuse: "true" });
  expect(observations).toBe(2);
});

test.each([
  "failure",
  "duplicate",
  "foreign",
  "missing conclusion",
  "unknown status",
  "truncated",
])(
  "rejects %s job inventory immediately despite pending registration elsewhere",
  async (fault) => {
    const f = fixture();
    const jobs = jsonClone(f.jobs);
    jobs[1].status = "queued";
    jobs[1].conclusion = null;
    if (fault === "failure") jobs[0].conclusion = "failure";
    if (fault === "duplicate") jobs[0] = { ...jobs[1] };
    if (fault === "foreign") jobs[0].run_id++;
    if (fault === "missing conclusion") delete jobs[1].conclusion;
    if (fault === "unknown status") jobs[1].status = "unknown";
    let reads = 0,
      waits = 0;
    await expect(
      readJobInventory({
        run: f.run,
        read: async () => {
          reads++;
          return {
            jobs,
            total_count: jobs.length + (fault === "truncated" ? 1 : 0),
          };
        },
        observation: {
          sleep: async () => {
            waits++;
          },
        },
      }),
    ).rejects.toThrow();
    expect(reads).toBe(1);
    expect(waits).toBe(0);
  },
);

test.each(["read", "sleep"])(
  "job registration retains its deadline across %s",
  async (phase) => {
    const f = fixture();
    let time = 0,
      reads = 0;
    await expect(
      readJobInventory({
        run: f.run,
        read: async () => {
          reads++;
          if (phase === "read") time = 30_000;
          return { jobs: [], total_count: 0 };
        },
        observation: {
          now: () => time,
          sleep: async () => {
            time = 30_000;
          },
        },
      }),
    ).rejects.toThrow(/deadline/u);
    expect(reads).toBe(1);
  },
);

test("bounded pending registration never becomes proof", async () => {
  const f = fixture();
  let reads = 0;
  await expect(
    readJobInventory({
      run: f.run,
      read: async () => {
        reads++;
        return { jobs: [], total_count: 0 };
      },
      observation: { now: () => 0, sleep: async () => {}, maxObservations: 2 },
    }),
  ).rejects.toThrow(/incomplete/u);
  expect(reads).toBe(2);
});

test("job registration deadline bounds the repository reader's backoff", async () => {
  let elapsed = 0,
    waits = 0;
  const read = createRepositoryReader({
    repository: repository.full_name,
    token: "token",
    now: () => elapsed,
    sleep: async (ms) => {
      elapsed += ms;
      waits++;
    },
    random: () => 0,
    fetchImpl: async () =>
      new Response(null, { status: 503, headers: { "retry-after": "40" } }),
  });
  await expect(
    readJobInventory({
      run: fixture().run,
      read,
      observation: { now: () => elapsed },
    }),
  ).rejects.toThrow();
  expect(waits).toBe(0);
  expect(elapsed).toBe(0);
});

test("workflow output retains verified source, attempts, artifact and summary", async () => {
  const values = await verify(fixture());
  const writes = [];
  emit(values, "Verified original FULL proof.", {
    env: {
      GITHUB_ACTIONS: "true",
      GITHUB_OUTPUT: "output",
      GITHUB_STEP_SUMMARY: "summary",
    },
    append: (path, bytes) => writes.push([path, bytes]),
    stdout: { write: (bytes) => writes.push(["stdout", bytes]) },
  });
  const outputs = Object.fromEntries(
    writes[0][1]
      .trimEnd()
      .split("\n")
      .map((line) => {
        const at = line.indexOf("=");
        return [line.slice(0, at), line.slice(at + 1)];
      }),
  );
  expect(outputs).toEqual(values);
  expect(writes[1]).toEqual(["summary", "Verified original FULL proof.\n"]);
  expect(JSON.parse(writes[2][1])).toEqual({
    ...values,
    summary: "Verified original FULL proof.",
  });
});

test.each(["output", "summary", "stdout"])(
  "%s emission failure is terminal",
  (sink) => {
    const writes = [];
    const write = (path, bytes) => {
      writes.push([path, bytes]);
      if (path === sink) throw new Error("broken sink");
    };
    expect(() =>
      emit({ reuse: "true", source_run_id: "100" }, "Verified.", {
        env: {
          GITHUB_ACTIONS: "true",
          GITHUB_OUTPUT: "output",
          GITHUB_STEP_SUMMARY: "summary",
        },
        append: write,
        stdout: { write: (bytes) => write("stdout", bytes) },
      }),
    ).toThrow("broken sink");
    expect(writes.some(([, bytes]) => bytes.includes("reuse=false"))).toBe(
      false,
    );
    expect(writes.filter(([path]) => path === sink)).toHaveLength(1);
  },
);

test("hosted native command requires its output sink even on FULL fallback", () => {
  const result = spawnSync(
    process.execPath,
    [resolve("scripts/ci-verification-command.mjs"), "verify"],
    {
      windowsHide: true,
      encoding: "utf8",
      env: {
        ...process.env,
        GITHUB_ACTIONS: "true",
        GITHUB_OUTPUT: "",
        PROOF_DOWNLOAD_OUTCOME: "failure",
      },
    },
  );
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain("Hosted command requires GITHUB_OUTPUT");
  expect(result.stdout).toBe("");
});

test.each(["integration", "base"])(
  "%s reuse requires the selected source pins and their availability",
  async (route) => {
    const f = route === "integration" ? fixture() : await mainFixture(false);
    const admit = route === "integration" ? verify : validateBase;
    await expect(admit(f)).resolves.toBeDefined();
    const changed = jsonClone(REVIEWED_CONSUMER_SOURCES);
    changed.snapshots[0].commit = "f".repeat(40);
    await expect(admit(f, async () => changed)).rejects.toThrow(/pins differ/u);
    await expect(
      admit(f, async () => {
        throw new Error("Pinned source unavailable");
      }),
    ).rejects.toThrow(/unavailable/u);
    const record = route === "integration" ? f.receipt : f.record;
    record.checks.owl_contract.evidence.consumerSources.snapshots[0].commit =
      "f".repeat(40);
    await expect(admit(f)).rejects.toThrow(/pin/iu);
  },
);

describe("exact landed-main qualification and direct original execution", () => {
  test("neither product writer can turn a qualified support record into a product receipt", () => {
    const needs = {
      support_designation: {
        result: "success",
        outputs: { qualified: "true" },
      },
    };
    for (const writer of [createVerificationReceipt, createMainQualification])
      expect(() => writer({ needs })).toThrow("ordinary CI admission");
  });
  test("rejects a rewritten original collector even when its local fingerprints agree", async () => {
    const f = await mainFixture(true);
    f.record.source.host.imageVersion = "20260929.315.1";
    for (const check of Object.values(f.record.checks))
      check.inputs.hostSha256 = evidenceFingerprint(f.record.source.host);
    // The local envelope is consistent; only original readback exposes the forgery.
    expect(() => checkLegacyRecord(f.record)).not.toThrow();
    await expect(validateBase(f)).rejects.toThrow(/original/u);
  });
  test("reused main keeps direct check-producing attempts from a partial PR rerun", async () => {
    const f = await mainFixture(true, true);
    expect(f.record.source.runAttempt).toBe(2);
    expect(f.record.checks.java.original.runAttempt).toBe(1);
    expect(await validateBase(f)).toMatchObject({
      originals: {
        owl_contract: { original: { role: "PR", runId: 100, runAttempt: 1 } },
      },
    });
  });
  test("retains earlier successful check attempts in fresh main partial reruns", async () => {
    const f = await mainFixture(false);
    f.mainRun.run_attempt = 2;
    f.record = createMainQualification({
      context: {
        ...f.context,
        eventName: "push",
        ref: "refs/heads/main",
        sha: hash("d"),
        snapshot: f.record.snapshot,
        event: {
          ...f.context.event,
          ref: "refs/heads/main",
          after: hash("d"),
          deleted: false,
          forced: false,
          repository,
        },
        runId: 200,
        runAttempt: 2,
      },
      needs: {
        ...successfulNeeds({ runId: 200, runAttempt: 1, commit: hash("d") }),
        support_designation: {
          result: "success",
          outputs: { qualified: "false" },
        },
      },
      now,
    });
    f.mainArtifact.name = "ci-main-qualification-200-2";
    for (const job of f.responses[
      "/actions/runs/200/jobs?filter=latest&per_page=100"
    ].jobs)
      job.run_attempt = 2;
    expect(await validateBase(f)).toMatchObject({
      originals: { java: { original: { runAttempt: 1 } } },
    });
  });
  test.each([false, true])(
    "authenticates exact-base %s reuse without enabling omissions",
    async (reused) => {
      const f = await mainFixture(reused);
      let transfers = 0;
      f.downloadOriginal = async () => {
        transfers++;
        return jsonClone(f.receipt);
      };
      expect(await validateBase(f)).toMatchObject({
        qualifiedBase: hash("d"),
        mode: reused ? "REUSED" : "FULL",
        selectiveExecution: false,
        originals: {
          java: {
            original: {
              role: reused ? "PR" : "MAIN",
              runId: reused ? 100 : 200,
            },
          },
        },
      });
      expect(transfers).toBe(reused ? 1 : 0);
    },
  );
  test.each([
    "schema v1",
    "selective mode",
    "indirect origin",
    "missing coverage",
    "expired main artifact",
    "expired original",
    "expired candidate",
    "failed main job",
    "skipped selected main job",
    "workflow mismatch",
    "wrong base",
    "incomplete inventory",
  ])(
    "rejects %s instead of accepting a convenient historical claim",
    async (fault) => {
      const f = await mainFixture(true);
      if (fault === "schema v1") f.record.schemaVersion = 1;
      if (fault === "selective mode") f.record.mode = "SELECTIVE";
      if (fault === "indirect origin")
        f.record.checks.java.original.role = "MAIN";
      if (fault === "missing coverage") delete f.record.checks.java;
      if (fault === "expired main artifact") f.mainArtifact.expired = true;
      if (fault === "expired original") f.artifact.expired = true;
      if (fault === "expired candidate") f.candidate.expired = true;
      if (fault === "failed main job")
        f.responses[
          "/actions/runs/200/jobs?filter=latest&per_page=100"
        ].jobs[0].conclusion = "failure";
      if (fault === "skipped selected main job")
        f.responses[
          "/actions/runs/200/jobs?filter=latest&per_page=100"
        ].jobs.at(-1).conclusion = "skipped";
      if (fault === "workflow mismatch")
        f.responses[`/git/trees/${hash("5")}`].tree[0].sha = hash("a");
      if (fault === "wrong base") f.record.snapshot.commit = hash("a");
      if (fault === "incomplete inventory")
        f.responses["/actions/runs/200/artifacts?per_page=100"].total_count =
          101;
      await expect(validateBase(f)).rejects.toThrow();
    },
  );
  test("does not look past a newer failed exact-base run", async () => {
    const f = await mainFixture(true);
    f.responses[
      `/actions/workflows/ci.yml/runs?branch=main&head_sha=${hash("d")}&per_page=100`
    ] = {
      total_count: 2,
      workflow_runs: [
        f.mainRun,
        { ...f.mainRun, id: 201, conclusion: "failure" },
      ],
    };
    await expect(validateBase(f)).rejects.toThrow(/unsuccessful/u);
  });
  test.each(["main rerun", "original rerun", "main deletion"])(
    "rechecks mutable proof after transfers: %s",
    async (fault) => {
      const f = await mainFixture(true);
      f.downloadOriginal = async () => {
        if (fault === "main rerun") f.mainRun.run_attempt++;
        if (fault === "original rerun") f.run.run_attempt++;
        if (fault === "main deletion") f.mainArtifact.expired = true;
        return jsonClone(f.receipt);
      };
      await expect(validateBase(f)).rejects.toThrow();
    },
  );
  test("a missing exact-base receipt cannot fall back to an arbitrary older commit", async () => {
    const f = await mainFixture(true);
    f.context.event.pull_request.base.sha = hash("a");
    await expect(validateBase(f)).rejects.toThrow(/captured/u);
  });
  test("FULL receipts require current explicit coverage; job SUCCESS cannot hide unset Java", () => {
    const f = fixture();
    const needs = successfulNeeds();
    delete needs.source_canonical.outputs.coverage;
    expect(() =>
      createVerificationReceipt({ context: f.prContext, needs, now }),
    ).toThrow(/coverage/u);
    expect(() =>
      requireCiJobs(needs, {
        eventName: "pull_request",
        ref: f.prContext.ref,
        runId: 100,
        runAttempt: 2,
        sha: hash("c"),
      }),
    ).toThrow(/coverage/u);
  });
});

describe("read-only release dispatch CI admission", () => {
  const dispatch = async (reused, partial) => {
    const f = await mainFixture(reused, partial);
    const landed = f.record.snapshot.commit;
    f.context = {
      ...f.context,
      eventName: "workflow_dispatch",
      event: { repository, inputs: {} },
      ref: "refs/heads/main",
      sha: landed,
      snapshot: f.record.snapshot,
    };
    f.responses["/branches/main"] = {
      name: "main",
      protected: true,
      commit: { sha: landed },
    };
    for (const run of [f.run, f.mainRun]) {
      run.check_suite_id = run.id + 1000;
      const jobs =
        f.responses[`/actions/runs/${run.id}/jobs?filter=latest&per_page=100`]
          .jobs;
      for (const job of jobs)
        job.labels = [
          job.name.includes(" / Windows / ")
            ? WINDOWS.label
            : job.name.includes(" / macOS / ")
              ? MACOS.label
              : UBUNTU.label,
        ];
      const job = jobs.find(({ name }) => name === "CI / required");
      job.check_run_url = `https://api.github.com/repos/${repository.full_name}/check-runs/${job.id}`;
      f.responses[`/check-runs/${job.id}`] = {
        id: job.id,
        name: "CI / required",
        head_sha: run.head_sha,
        status: "completed",
        conclusion: "success",
        app: { id: 15368 },
        check_suite: { id: run.check_suite_id },
        details_url: `https://github.com/${repository.full_name}/actions/runs/${run.id}/job/${job.id}`,
      };
    }
    return f;
  };
  const admit = (f, read = f.read, verify = verifyReleaseCi, runtimeMatrix) =>
    verify({
      context: f.context,
      read,
      downloadReceipt: async ({ artifact }) =>
        jsonClone(artifact.id === 800 ? f.record : f.receipt),
      captureSources: async () => REVIEWED_CONSUMER_SOURCES,
      runtimeMatrix,
      now,
    });
  test.each([false, true])(
    "links a protected dispatch to direct FULL bytes (reused main: %s)",
    async (reused) => {
      const f = await dispatch(reused, reused);
      const result = await admit(f);
      expect(result).toMatchObject({
        landed: {
          commit: hash("d"),
          tree: hash("e"),
          parents: [hash("a"), hash("b")],
        },
        main: { run: { id: 200 }, artifact: { id: 800 } },
        source: {
          run: { id: reused ? 100 : 200 },
          receipt: { snapshot: { commit: hash(reused ? "c" : "d") } },
          candidate: { id: 702 },
        },
      });
      expect(result.source.receipt.checks.java.original.runAttempt).toBe(1);
    },
  );
  test("release readback uses the explicit matrix for receipt policy and original native lanes", async () => {
    const f = await dispatch(true, true);
    const { matrix } = consumerRuntimeFixture();
    const policySha256 = qualificationPolicySha256(matrix, 6);
    for (const record of [f.record, f.receipt]) {
      record.policySha256 = policySha256;
      for (const check of Object.values(record.checks))
        check.policySha256 = policySha256;
    }

    // Both the latest and original attempt inventories include the full matrix.
    const prefix = CI_JOB_NAMES.consumer_runtimes + " / Consumer / ";
    const paths = [
      "/actions/runs/100/jobs?filter=latest&per_page=100",
      "/actions/runs/100/attempts/1/jobs?per_page=100",
    ];
    for (const path of paths) {
      const { jobs } = f.responses[path];
      const original = jobs.filter(({ name }) => !name.startsWith(prefix));
      const lanes = matrix.include.map(({ runner, node }, index) => ({
        ...original[0],
        id: 4000 + index,
        name: `${prefix}${runner} / Node ${node}`,
        labels: [runner],
      }));
      f.responses[path] = {
        total_count: original.length + lanes.length,
        jobs: [...original, ...lanes],
      };
    }
    await expect(
      admit(f, f.read, verifyReleaseCi, matrix),
    ).resolves.toMatchObject({ source: { receipt: { policySha256 } } });
    await expect(admit(f, f.read, verifyReleaseCi, null)).rejects.toThrow(
      /unsupported state, inputs or execution identity/u,
    );
    f.responses[paths[0]].jobs.find(({ name }) =>
      name.startsWith(prefix),
    ).labels = ["different-runner"];
    await expect(admit(f, f.read, verifyReleaseCi, matrix)).rejects.toThrow(
      /native CI runner labels/iu,
    );
  });
  test("scheduled maintenance can inspect a verified successor without gaining release dispatch authority", async () => {
    const f = await dispatch(true);
    f.context.eventName = "schedule";
    await expect(admit(f)).rejects.toThrow(/dispatch/u);
    await expect(admit(f, f.read, verifyRetentionCi)).resolves.toMatchObject({
      main: { run: { id: f.mainRun.id } },
    });
  });
  test("retirement admits the exact successful upstream main push without widening release dispatch authority", async () => {
    const f = await dispatch(true);
    f.context.eventName = "workflow_run";
    f.context.event = {
      ...f.context.event,
      action: "completed",
      workflow_run: { ...f.mainRun },
    };
    await expect(admit(f)).rejects.toThrow(/dispatch/u);
    await expect(admit(f, f.read, verifyRetentionCi)).resolves.toMatchObject({
      main: { run: { id: f.mainRun.id } },
    });
    f.context.event.workflow_run = { ...f.mainRun, id: f.mainRun.id + 1 };
    await expect(admit(f, f.read, verifyRetentionCi)).rejects.toThrow(
      /trigger|upstream/u,
    );
    f.context.event.workflow_run = { ...f.mainRun, event: "pull_request" };
    await expect(admit(f, f.read, verifyRetentionCi)).rejects.toThrow(
      /trigger|upstream/u,
    );
  });
  test("same-name evidence from a different native check app prevents release admission", async () => {
    const f = await dispatch(true);
    const check = Object.values(f.responses).find(
      (row) => row.check_suite?.id === 1100,
    );
    check.app.id = 1;
    await expect(admit(f)).rejects.toThrow(/native required check/u);
  });
  test("a native runner label must match the intended lane even when the job name matches", async () => {
    const f = await dispatch(false);
    f.responses["/actions/runs/200/jobs?filter=latest&per_page=100"].jobs.find(
      ({ name }) => name === "CI / Windows / quality tools",
    ).labels = [UBUNTU.label];
    await expect(admit(f)).rejects.toThrow(/runner labels/u);
  });
  test("an original candidate expiring after the package read blocks the verdict", async () => {
    const f = await dispatch(false);
    await expect(
      verifyReleaseCi({
        context: f.context,
        read: f.read,
        downloadReceipt: async () => jsonClone(f.record),
        captureSources: async () => REVIEWED_CONSUMER_SOURCES,
        now,
        verifyPackage: async () => {
          f.responses["/actions/artifacts/702"].expired = true;
        },
      }),
    ).rejects.toThrow(/expired/u);
  });
  test("rejects a different live main after the last qualified proof was read", async () => {
    const f = await dispatch(false);
    let heads = 0;
    await expect(
      admit(f, async (path, options) => {
        if (path === "/branches/main" && ++heads === 2)
          f.responses[path].commit.sha = hash("8");
        return f.read(path, options);
      }),
    ).rejects.toThrow(/protected main/u);
    expect(heads).toBe(2);
  });
  test("promoted admission reselects the native CI run before trusting the exact SHA", async () => {
    const f = await dispatch(false);
    const result = await admit(f);
    const digest = "7".repeat(64);
    const matrixSha256 = "8".repeat(64);
    const stem = PACKAGE_FILE_STEM + "-" + PACKAGE_VERSION;
    const advisory = {
      observedAt: new Date(now).toISOString(),
      high: 0,
      critical: 0,
      lockSha256: digest,
      manifestSha256: digest,
      reportSha256: digest,
    };
    const ci = projectPromotedCi(
      {
        ...result,
        qualifiedPackage: {
          attempt: 1,
          producerJob: 888,
          candidate: result.source.candidate,
          proof: {
            ...result.source.candidate,
            id: 704,
            name: "package-proof-200-1",
          },
          assets: Object.fromEntries(
            [
              ["tarball", stem + ".tgz"],
              ["sbom", stem + ".cdx.json"],
              ["checksums", "SHA256SUMS"],
            ].map(([kind, name]) => [kind, { name, bytes: 9, sha256: digest }]),
          ),
          package: { name: PACKAGE_NAME, version: PACKAGE_VERSION },
          integrity: "sha512-" + Buffer.alloc(64).toString("base64"),
          evidence: {
            "lockless-consumer-package-lock.json": { sha256: digest },
          },
          advisoryObservations: {
            root: advisory,
            transport: advisory,
            recipient: advisory,
          },
        },
      },
      matrixSha256,
    );
    const invoke = (conclusion) =>
      verifyPromotedAdmission({
        ci,
        commit: f.context.sha,
        matrixSha256,
        now,
        read: async (path) => {
          if (path.startsWith("/actions/workflows/")) {
            const workflow_runs = conclusion
              ? [f.mainRun, { ...f.mainRun, id: f.mainRun.id + 1, conclusion }]
              : [f.mainRun];
            return { workflow_runs, total_count: workflow_runs.length };
          }
          if (path === "/actions/runs/" + f.mainRun.id) return f.mainRun;
          const item = [ci.main.receipt, ci.candidate, ci.packageProof].find(
            ({ id }) => path === "/actions/artifacts/" + id,
          );
          return {
            ...item,
            size_in_bytes: item.bytes,
            expires_at: item.expiresAt,
            expired: false,
            workflow_run: {
              id: f.mainRun.id,
              head_sha: f.context.sha,
              repository_id: ci.repositoryId,
              head_repository_id: ci.repositoryId,
            },
          };
        },
      });
    await expect(invoke()).resolves.toEqual(ci);
    await expect(invoke("success")).rejects.toThrow(
      "superseded the admitted main",
    );
    await expect(invoke("failure")).rejects.toThrow(
      "Latest exact-base main run",
    );
  });
});

describe("reuse of complete PR integration", () => {
  test.each(["missing", "old policy", "another execution"])(
    "materialization admission follows activation policy for %s evidence",
    (fault) => {
      const f = fixture();
      const needs = successfulNeeds();
      const state = {
        schemaVersion: 1,
        policySha256: JAVA_REFERENCE_POLICY_SHA256,
        materialization: "FRESH",
        inputs: null,
        execution: { runId: 100, runAttempt: 2, commit: hash("c") },
        producer: null,
        seedRequested: false,
        publication: null,
      };
      if (fault === "missing") delete needs.source_canonical.outputs.reference;
      else {
        if (fault === "old policy") state.policySha256 = "0".repeat(64);
        if (fault === "another execution") state.execution.runId++;
        needs.source_canonical.outputs.reference = JSON.stringify(state);
      }
      if (fault === "missing" && !JAVA_REFERENCE_POLICY.enabled) {
        expect(
          createVerificationReceipt({ context: f.prContext, needs, now })
            .javaReference,
        ).toBeNull();
        return;
      }
      expect(() =>
        createVerificationReceipt({ context: f.prContext, needs, now }),
      ).toThrow();
    },
  );

  test("warm Java materialization still requires current comparisons and preserves its producer across normal merge", async () => {
    const f = fixture();
    const needs = successfulNeeds();
    const state = {
      schemaVersion: 1,
      policySha256: JAVA_REFERENCE_POLICY_SHA256,
      materialization: "FRESH",
      inputs: null,
      execution: { runId: 100, runAttempt: 2, commit: hash("c") },
      producer: null,
      seedRequested: false,
      publication: null,
    };
    Object.assign(state, {
      materialization: "REUSED",
      inputs: {
        keySha256: "1".repeat(64),
        inputRecordSha256: "2".repeat(64),
        runtimeGraphSha256: "3".repeat(64),
        hostSha256: "4".repeat(64),
      },
      producer: {
        role: "MAIN",
        runId: 90,
        runAttempt: 1,
        commit: hash("9"),
        artifactId: 601,
        artifactDigest: `sha256:${"5".repeat(64)}`,
        qualificationId: 602,
        qualificationDigest: `sha256:${"6".repeat(64)}`,
      },
    });
    needs.source_canonical.outputs.reference = JSON.stringify(state);
    if (!JAVA_REFERENCE_POLICY.enabled) {
      expect(() =>
        createVerificationReceipt({ context: f.prContext, needs, now }),
      ).toThrow(/activation/u);
      return;
    }
    f.receipt = createVerificationReceipt({ context: f.prContext, needs, now });
    expect(f.receipt.checks.java.execution).toBe("SUCCESS");
    const incomplete = jsonClone(needs);
    delete incomplete.source_canonical.outputs.coverage;
    expect(() =>
      createVerificationReceipt({
        context: f.prContext,
        needs: incomplete,
        now,
      }),
    ).toThrow(/coverage/u);
    const outputs = await verify(f);
    for (const jobId of FULL_CI_JOB_IDS) needs[jobId].result = "skipped";
    needs.verification = { result: "success", outputs };
    const main = createMainQualification({
      context: { ...f.context, runId: 200, runAttempt: 1 },
      needs,
      now,
    });
    expect(main.javaReference).toEqual(state);
    expect(main.checks.java.execution).toBe("NOT_RUN");
    expect(main.checks.java.original.runId).toBe(100);
  });

  test("qualifies a partial rerun while preserving native producing attempts", async () => {
    const f = fixture();
    f.receipt = createVerificationReceipt({
      context: f.prContext,
      needs: successfulNeeds({ runId: 100, runAttempt: 1, commit: hash("c") }),
      now: now - 20 * 60_000,
    });
    retainExecution(f, 100, 1, [
      CI_JOB_NAMES.source_canonical,
      CI_JOB_NAMES.owl_contract,
      CI_JOB_NAMES.metadata,
    ]);
    expect(f.receipt.checks.java.original.runAttempt).toBe(1);
    expect(f.receipt.runAttempt).toBe(2);
    expect((await verify(f)).reuse).toBe("true");
    f.jobs.find((job) => job.name === CI_JOB_NAMES.owl_contract).completed_at =
      "2026-09-29T17:22:00Z";
    await expect(verify(f)).rejects.toThrow(/producing attempt/u);
  });

  test("reuses partial-rerun proof when GitHub relabels retained jobs", async () => {
    const f = partialPrFixture();
    // The native latest endpoint copies retained jobs into attempt 2, while
    // the attempt-specific endpoint preserves their actual attempt-1 execution.
    expect(f.jobs.every((job) => job.run_attempt === 2)).toBe(true);
    expect(
      f.jobs.find((job) => job.name === CI_JOB_NAMES.source_canonical).id,
    ).not.toBe(
      f.responses["/actions/runs/100/attempts/1/jobs?per_page=100"].jobs.find(
        (job) => job.name === CI_JOB_NAMES.source_canonical,
      ).id,
    );
    await expect(verify(f)).resolves.toMatchObject({ reuse: "true" });
  });

  test.each([
    "runner",
    "start",
    "completion",
    "missing runner",
    "invalid time",
    "missing time",
    "reversed time",
  ])(
    "rejects changed or unavailable retained execution identity: %s",
    async (fault) => {
      const f = partialPrFixture();
      const latest = f.jobs.find(
        (job) => job.name === CI_JOB_NAMES.source_canonical,
      );
      if (fault === "runner") latest.runner_id++;
      if (fault === "start") latest.started_at = "2026-09-29T17:00:01Z";
      if (fault === "completion") latest.completed_at = "2026-09-29T17:01:01Z";
      if (fault === "missing runner") delete latest.runner_id;
      if (fault === "invalid time") latest.started_at = "invalid";
      if (fault === "missing time") delete latest.completed_at;
      if (fault === "reversed time")
        latest.completed_at = "2026-09-29T16:59:00Z";
      await expect(verify(f)).rejects.toThrow(/execution/u);
    },
  );

  test.each([
    "truncated",
    "duplicate",
    "foreign run",
    "foreign head",
    "foreign attempt",
    "missing producer",
    "failed producer",
  ])(
    "rejects an unauthenticated original attempt inventory: %s",
    async (fault) => {
      const f = partialPrFixture();
      const inventory =
        f.responses["/actions/runs/100/attempts/1/jobs?per_page=100"];
      const producer = inventory.jobs.find(
        (job) => job.name === CI_JOB_NAMES.source_canonical,
      );
      if (fault === "truncated") inventory.total_count++;
      if (fault === "duplicate") {
        inventory.jobs.push({ ...producer });
        inventory.total_count++;
      }
      if (fault === "foreign run") producer.run_id++;
      if (fault === "foreign head") producer.head_sha = hash("a");
      if (fault === "foreign attempt") producer.run_attempt++;
      if (fault === "missing producer") {
        inventory.jobs = inventory.jobs.filter((job) => job !== producer);
        inventory.total_count--;
      }
      if (fault === "failed producer") producer.conclusion = "failure";
      await expect(verify(f)).rejects.toThrow(/producing attempt/u);
    },
  );

  test("rejects relabeling a retained execution as a new producing attempt", async () => {
    const f = fixture();
    retainExecution(f, 100, 1, [CI_JOB_NAMES.source_canonical]);
    expect(f.receipt.checks.java.original.runAttempt).toBe(2);
    await expect(verify(f)).rejects.toThrow(/retained earlier execution/u);
  });

  test.each(["runner_id", "started_at", "completed_at"])(
    "cannot prove a new producer when predecessor %s is unavailable",
    async (field) => {
      const f = fixture();
      retainExecution(f, 100, 1, [CI_JOB_NAMES.source_canonical]);
      const previous = f.responses[
        "/actions/runs/100/attempts/1/jobs?per_page=100"
      ].jobs.find((job) => job.name === CI_JOB_NAMES.source_canonical);
      delete previous[field];
      await expect(verify(f)).rejects.toThrow(
        /execution identity is unavailable/u,
      );
    },
  );

  test.each(["absent", "skipped"])(
    "accepts a genuine new producer after a definitively %s predecessor",
    async (state) => {
      const f = fixture();
      const inventory =
        f.responses["/actions/runs/100/attempts/1/jobs?per_page=100"];
      const previous = inventory.jobs.find(
        (job) => job.name === CI_JOB_NAMES.source_canonical,
      );
      if (state === "absent") {
        inventory.jobs = inventory.jobs.filter((job) => job !== previous);
        inventory.total_count--;
      } else {
        previous.conclusion = "skipped";
        previous.runner_id = 0;
        previous.started_at = null;
        previous.completed_at = null;
      }
      await expect(verify(f)).resolves.toMatchObject({ reuse: "true" });
    },
  );

  test("authenticates mixed producing attempts with one cached historical read", async () => {
    const f = partialPrFixture();
    // Java was retained; the OWL contract really reran on the newer runner.
    const fresh = fixture();
    f.receipt.checks.owl_contract = fresh.receipt.checks.owl_contract;
    Object.assign(
      f.jobs.find((job) => job.name === CI_JOB_NAMES.owl_contract),
      fresh.jobs.find((job) => job.name === CI_JOB_NAMES.owl_contract),
    );
    const historical =
      f.responses["/actions/runs/100/attempts/1/jobs?per_page=100"];
    historical.jobs.find(
      (job) => job.name === CI_JOB_NAMES.owl_contract,
    ).conclusion = "failure";
    const paths = [];
    const read = f.read;
    f.read = async (path) => {
      paths.push(path);
      return read(path);
    };
    await expect(verify(f)).resolves.toMatchObject({ reuse: "true" });
    expect(paths.filter((path) => path.includes("/attempts/"))).toEqual([
      "/actions/runs/100/attempts/1/jobs?per_page=100",
    ]);
    expect(paths.length).toBeLessThanOrEqual(32);
  });

  test.each(["later attempt", "another run", "another commit"])(
    "rejects coverage from %s during a partial rerun",
    (fault) => {
      const f = fixture();
      const identity = { runId: 100, runAttempt: 1, commit: hash("c") };
      if (fault === "later attempt") identity.runAttempt = 3;
      if (fault === "another run") identity.runId = 101;
      if (fault === "another commit") identity.commit = hash("a");
      expect(() =>
        createVerificationReceipt({
          context: f.prContext,
          needs: successfulNeeds(identity),
          now,
        }),
      ).toThrow();
      expect(() =>
        requireCiJobs(successfulNeeds(identity), {
          eventName: "pull_request",
          ref: "refs/pull/31/merge",
          runId: 100,
          runAttempt: 2,
          sha: hash("c"),
        }),
      ).toThrow();
    },
  );

  test("required aggregation accepts earlier successful producing attempts", () => {
    const accepted = requireCiJobs(
      successfulNeeds({ runId: 100, runAttempt: 1, commit: hash("c") }),
      {
        eventName: "pull_request",
        ref: "refs/pull/31/merge",
        runId: 100,
        runAttempt: 2,
        sha: hash("c"),
      },
    );
    expect(accepted.mode).toBe("FULL");
  });
  test("records typed FULL coverage rather than inferring live tests from job success", () => {
    const f = fixture();
    expect(f.receipt).toMatchObject({
      schemaVersion: 6,
      role: "PR",
      mode: "FULL",
      checks: {
        java: {
          applicability: "REQUIRED",
          execution: "SUCCESS",
          proof: "CURRENT_EXECUTION",
        },
        owl_contract: {
          applicability: "REQUIRED",
          execution: "SUCCESS",
          proof: "CURRENT_EXECUTION",
        },
      },
    });
  });
  test("seeds a landed-main record with direct original PR coverage after verified reuse", async () => {
    const f = fixture();
    const outputs = await verify(f);
    const needs = successfulNeeds();
    for (const jobId of FULL_CI_JOB_IDS) needs[jobId].result = "skipped";
    needs.verification = { result: "success", outputs };
    const record = createMainQualification({
      context: { ...f.context, runId: 200, runAttempt: 1 },
      needs,
      now,
    });
    expect(record).toMatchObject({
      schemaVersion: 6,
      role: "MAIN",
      mode: "REUSED",
      sourceMode: "FULL",
      snapshot: f.context.snapshot,
      checks: {
        java: {
          execution: "NOT_RUN",
          original: {
            role: "PR",
            runId: 100,
            runAttempt: 2,
            commit: hash("c"),
          },
        },
      },
    });
  });
  test("reuses equal inputs across collector image builds without rebinding original proof", async () => {
    const f = fixture();
    const originalHost = jsonClone(f.receipt.host);
    f.context.host = { ...f.context.host, imageVersion: "20260929.315.1" };
    const outputs = await verify(f);
    expect(outputs.reuse).toBe("true");
    const needs = successfulNeeds();
    for (const jobId of FULL_CI_JOB_IDS) needs[jobId].result = "skipped";
    needs.verification = { result: "success", outputs };
    const record = createMainQualification({
      context: { ...f.context, runId: 200, runAttempt: 1 },
      needs,
      now,
    });
    expect(record.host).toEqual(f.context.host);
    expect(record.source.host).toEqual(originalHost);
    expect(record.checks.java.inputs).toEqual(f.receipt.checks.java.inputs);
    expect(record.checks.owl_contract.inputs).toEqual(
      f.receipt.checks.owl_contract.inputs,
    );
    expect(record.javaReference).toEqual(f.receipt.javaReference);
    delete record.source.host;
    expect(() => checkLegacyRecord(record)).toThrow(/original PR proof/u);
  });
  test.each([
    ["os", "Windows"],
    ["architecture", "ARM64"],
    ["image", OTHER_UBUNTU.image],
    ["node", "v24.0.0"],
    ["imageVersion", ""],
  ])("rejects unsupported or missing collector %s", async (field, value) => {
    const f = fixture();
    f.context.host = { ...f.context.host, [field]: value };
    await expect(verify(f)).rejects.toThrow();
  });
  test("reuses a current-API PR with identical parents and files, retaining the original candidate after a partial rerun", async () => {
    const f = fixture();
    expect(await verify(f)).toEqual({
      reuse: "true",
      source_run_id: "100",
      source_run_attempt: "2",
      source_commit: hash("c"),
      candidate_artifact_id: "702",
      candidate_artifact_digest: `sha256:${"f".repeat(64)}`,
      source_receipt_id: "701",
      source_receipt_digest: `sha256:${"a".repeat(64)}`,
      qualification: JSON.stringify(f.receipt),
    });
  });

  test.each([24 * 60 * 60_000 + 1, 7 * 24 * 60 * 60_000])(
    "reuses equivalent retained evidence %i ms old",
    async (age) => {
      const f = fixture();
      f.run.created_at = new Date(now - age - 10 * 60_000).toISOString();
      f.run.run_started_at = new Date(now - age - 5 * 60_000).toISOString();
      f.receipt.recordedAt = new Date(now - age).toISOString();
      await expect(verify(f)).resolves.toMatchObject({ reuse: "true" });
    },
  );

  test("reuses a recent successful attempt of an older workflow", async () => {
    const f = fixture();
    f.run.created_at = "2026-09-22T17:00:00Z";
    await expect(verify(f)).resolves.toMatchObject({ reuse: "true" });
  });

  test.each([
    [
      "a PR event",
      (f) => {
        f.context.eventName = "pull_request";
      },
    ],
    [
      "a squash merge",
      (f) => {
        f.context.snapshot.parents.pop();
      },
    ],
    [
      "multiple landed merges",
      (f) => {
        f.context.event.before = hash("e");
      },
    ],
    [
      "a forced update",
      (f) => {
        f.context.event.forced = true;
      },
    ],
    [
      "a moved checkout",
      (f) => {
        f.context.snapshot.commit = hash("a");
      },
    ],
    [
      "an unknown image",
      (f) => {
        delete f.context.host.imageVersion;
      },
    ],
    [
      "a different runner image",
      (f) => {
        f.receipt.host.imageVersion = "20260919.300.1";
      },
    ],
    [
      "a different workflow blob",
      (f) => {
        f.receipt.snapshot.workflow = hash("a");
      },
    ],
    [
      "a receipt predating the Node 26 matrix",
      (f) => {
        f.receipt.schemaVersion = 4;
      },
    ],
    [
      "a receipt missing the Node 26 retained-package floor",
      (f) => {
        f.receipt.jobs = { ...f.receipt.jobs };
        delete f.receipt.jobs.portability_ubuntu_node_26;
      },
    ],
    [
      "a receipt predating Windows source quality",
      (f) => {
        f.receipt.jobs = { ...f.receipt.jobs };
        delete f.receipt.jobs.quality_windows;
      },
    ],
    [
      "a different tested tree",
      (f) => {
        f.receipt.snapshot.tree = hash("a");
      },
    ],
    [
      "a different tested base",
      (f) => {
        f.receipt.snapshot.parents[0] = hash("e");
      },
    ],
    [
      "an associated PR with a different base commit",
      (f) => {
        f.pr.base.sha = hash("e");
      },
    ],
    [
      "an ambiguous merged PR association",
      (f) => {
        f.responses[`/commits/${f.context.sha}/pulls?per_page=100`].push({
          ...f.pr,
          number: 32,
        });
      },
    ],
    [
      "a receipt recorded before the current attempt",
      (f) => {
        f.receipt.recordedAt = "2026-09-29T17:09:00Z";
      },
    ],
    [
      "a future receipt",
      (f) => {
        f.receipt.recordedAt = "2026-09-30T18:00:00Z";
      },
    ],
    [
      "an invalid receipt timestamp",
      (f) => {
        f.receipt.recordedAt = "invalid";
      },
    ],
    [
      "a forged mode",
      (f) => {
        f.receipt.mode = "REUSED";
      },
    ],
    [
      "a future workflow",
      (f) => {
        f.run.created_at = "2026-09-30T18:00:00Z";
      },
    ],
    [
      "an invalid workflow timestamp",
      (f) => {
        f.run.created_at = "invalid";
      },
    ],
    [
      "a failed workflow",
      (f) => {
        f.run.conclusion = "failure";
      },
    ],
    [
      "a push workflow",
      (f) => {
        f.run.event = "push";
      },
    ],
    [
      "a different workflow",
      (f) => {
        f.run.path = ".github/workflows/release.yml";
      },
    ],
    [
      "a missing receipt",
      (f) => {
        f.responses["/actions/runs/100/artifacts?per_page=100"] = {
          total_count: 1,
          artifacts: [f.candidate],
        };
      },
    ],
    [
      "an expired receipt",
      (f) => {
        f.artifact.expired = true;
      },
    ],
    [
      "an expired candidate",
      (f) => {
        f.candidate.expired = true;
      },
    ],
    [
      "a receipt artifact past its retention deadline",
      (f) => {
        f.artifact.expires_at = "2026-09-28T18:00:00Z";
      },
    ],
    [
      "a candidate artifact past its retention deadline",
      (f) => {
        f.candidate.expires_at = "2026-09-28T18:00:00Z";
      },
    ],
    [
      "a foreign candidate",
      (f) => {
        f.candidate.workflow_run = {
          ...f.candidate.workflow_run,
          repository_id: 43,
        };
      },
    ],
    [
      "a changed candidate digest",
      (f) => {
        f.candidate.digest = `sha256:${"b".repeat(64)}`;
      },
    ],
    [
      "missing full checks",
      (f) => {
        f.jobs.pop();
      },
    ],
    [
      "a skipped full check",
      (f) => {
        f.jobs.find(
          (j) => j.name === "CI / installed OWL contract",
        ).conclusion = "skipped";
      },
    ],
    [
      "a failed full check",
      (f) => {
        f.jobs[0].conclusion = "failure";
      },
    ],
    [
      "an ambiguous job name",
      (f) => {
        f.jobs[1].name = f.jobs[0].name;
      },
    ],
    [
      "a source job from another head",
      (f) => {
        f.jobs[1].head_sha = hash("a");
      },
    ],
    [
      "a source job from a later attempt",
      (f) => {
        f.jobs[1].run_attempt = 3;
      },
    ],
    [
      "an incomplete API page",
      (f) => {
        f.responses[
          "/actions/runs/100/jobs?filter=latest&per_page=100"
        ].total_count = 101;
      },
    ],
    [
      "an API outage",
      (f) => {
        f.read = async () => {
          throw new Error("HTTP 503");
        };
      },
    ],
  ])("cannot reuse %s", async (_label, mutate) => {
    const f = fixture();
    mutate(f);
    await expect(verify(f)).rejects.toThrow();
  });

  test("rechecks a source run restarted after receipt selection", async () => {
    const f = fixture();
    const selection = await selectVerificationProof({
      context: f.context,
      read: f.read,
      now,
    });
    f.run.run_attempt++;
    await expect(
      verifyIntegrationProof({
        captureSources: async () => jsonClone(REVIEWED_CONSUMER_SOURCES),
        context: f.context,
        selection,
        receipt: f.receipt,
        read: f.read,
        now,
      }),
    ).rejects.toThrow(/rerun/u);
  });

  test.each(["failure", null])(
    "does not look past a newer unsuccessful run (%s)",
    async (conclusion) => {
      const f = fixture();
      f.responses[
        `/actions/workflows/ci.yml/runs?event=pull_request&head_sha=${f.pr.head.sha}&per_page=100`
      ] = {
        total_count: 2,
        workflow_runs: [
          f.run,
          {
            ...f.run,
            id: 101,
            conclusion,
            status: conclusion ? "completed" : "in_progress",
          },
        ],
      };
      await expect(verify(f)).rejects.toThrow(/unsuccessful/u);
    },
  );

  test("rechecks the attempt after validating jobs and artifacts", async () => {
    const f = fixture();
    const read = f.read;
    let runReads = 0;
    f.read = async (path) => {
      if (path === "/actions/runs/100" && ++runReads === 2) {
        f.run.run_attempt++;
      }
      return read(path);
    };
    await expect(verify(f)).rejects.toThrow(/rerun/u);
  });

  test("does not trust the receipt's claim about the tested Git tree", async () => {
    const f = fixture();
    f.responses[`/git/commits/${hash("c")}`].tree.sha = hash("a");
    await expect(verify(f)).rejects.toThrow(/GitHub's tested commit/u);
  });

  test("does not issue a full receipt for skipped application tests", () => {
    const f = fixture();
    const needs = successfulNeeds();
    needs.owl_contract.result = "skipped";
    expect(() =>
      createVerificationReceipt({ context: f.prContext, needs, now }),
    ).toThrow(/owl_contract=skipped/u);
  });

  test("the aggregate accepts skipped jobs only with verified reuse on main push", async () => {
    const f = fixture();
    const outputs = await verify(f);
    const needs = successfulNeeds();
    for (const jobId of FULL_CI_JOB_IDS) needs[jobId].result = "skipped";
    needs.verification = { result: "success", outputs };
    expect(
      requireCiJobs(needs, { eventName: "push", ref: "refs/heads/main" }).mode,
    ).toBe("REUSED");
    expect(() =>
      requireCiJobs(needs, {
        eventName: "pull_request",
        ref: "refs/pull/31/merge",
      }),
    ).toThrow();
    needs.owl_contract.result = "failure";
    expect(() =>
      requireCiJobs(needs, { eventName: "push", ref: "refs/heads/main" }),
    ).toThrow();
    needs.verification.outputs.reuse = "false";
    expect(() =>
      requireCiJobs(needs, { eventName: "push", ref: "refs/heads/main" }),
    ).toThrow();
  });
});

describe("native evidence boundaries", () => {
  const evidenceReader = (responses, overrides = {}) => {
    let time = 1000;
    const calls = [];
    const waits = [];
    const read = createRepositoryReader({
      repository: repository.full_name,
      token: "test-token",
      now: () => time,
      wallNow: () => time,
      random: () => 0,
      sleep: async (milliseconds) => {
        waits.push(milliseconds);
        time += milliseconds;
      },
      fetchImpl: async (...args) => {
        const response = responses[calls.length];
        calls.push(args);
        if (!response) throw new Error("Unexpected evidence request.");
        if (!(response instanceof Response)) throw response;
        return response;
      },
      ...overrides,
    });
    return { read, calls, waits };
  };

  test("GET resolves the exact repository metadata endpoint", async () => {
    const { read, calls } = evidenceReader([Response.json(repository)]);
    await expect(read("")).resolves.toEqual(repository);
    expect(calls[0][0]).toBe(
      `https://api.github.com/repos/${repository.full_name}`,
    );
    expect(calls[0][1].headers.Authorization).toBe("Bearer test-token");
    await expect(read("?other=scope")).rejects.toThrow(
      "Unexpected GitHub evidence path",
    );
    expect(calls).toHaveLength(1);
  });

  test.each([408, 502, 503, 504])(
    "recovers transient HTTP %i",
    async (status) => {
      const { read, calls, waits } = evidenceReader([
        new Response(null, { status }),
        new Response('{"id":1}'),
      ]);
      await expect(read("/actions/runs/1")).resolves.toEqual({ id: 1 });
      expect(calls).toHaveLength(2);
      expect(waits).toEqual([1000]);
    },
  );

  test("exhausts three GET attempts without manufacturing evidence", async () => {
    const { read, calls, waits } = evidenceReader(
      Array.from({ length: 3 }, () => new Response(null, { status: 500 })),
    );
    await expect(read("/actions/runs/1")).rejects.toThrow("HTTP 500");
    expect(calls).toHaveLength(3);
    expect(waits).toEqual([1000, 2000]);
  });

  test.each([401, 403, 404, 422, 501, 505])(
    "does not retry permanent HTTP %i",
    async (status) => {
      const { read, calls, waits } = evidenceReader([
        new Response(null, { status }),
      ]);
      await expect(read("/actions/runs/1")).rejects.toThrow(`HTTP ${status}`);
      expect(calls).toHaveLength(1);
      expect(waits).toEqual([]);
    },
  );

  test.each([
    { "retry-after": "4" },
    { "retry-after": new Date(5000).toUTCString() },
    {
      "retry-after": "2",
      "x-ratelimit-remaining": "0",
      "x-ratelimit-reset": "5",
    },
  ])("honors server wait lower bounds %j", async (headers) => {
    const { read, waits } = evidenceReader([
      new Response(null, { status: 403, headers }),
      new Response('{"id":1}'),
    ]);
    await expect(read("/actions/runs/1")).resolves.toEqual({ id: 1 });
    expect(waits).toEqual([4000]);
  });

  test.each([
    [429, {}],
    [503, { "retry-after": "90" }],
    [403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "90" }],
  ])(
    "falls back rather than shortening HTTP %i server waits",
    async (status, headers) => {
      const { read, calls, waits } = evidenceReader([
        new Response(null, { status, headers }),
      ]);
      await expect(read("/actions/runs/1")).rejects.toMatchObject({
        code: "LOOKUP_LIMIT_EXCEEDED",
      });
      expect(calls).toHaveLength(1);
      expect(waits).toEqual([]);
    },
  );

  test("shares the request cap between successful reads and retries", async () => {
    const { read, calls, waits } = evidenceReader([
      ...Array.from({ length: 31 }, () => new Response("{}")),
      new Response(null, { status: 500 }),
    ]);
    for (let i = 0; i < 31; i++) await read("/actions/runs/1");
    await expect(read("/actions/runs/2")).rejects.toMatchObject({
      code: "LOOKUP_LIMIT_EXCEEDED",
    });
    expect(calls).toHaveLength(32);
    expect(waits).toEqual([]);
  });

  test("discards partial bytes and recovers a stream reset", async () => {
    const reset = new Error("socket reset", {
      cause: { code: "UND_ERR_SOCKET" },
    });
    let pulls = 0;
    const body = new ReadableStream(
      {
        pull(controller) {
          if (++pulls === 1)
            controller.enqueue(new TextEncoder().encode('{"wrong":'));
          else controller.error(reset);
        },
        // Disable prefetch: the second pull requires consumption of the partial
        // first read, so this detects accidentally retaining bytes across attempts.
      },
      { highWaterMark: 0 },
    );
    const { read, calls, waits } = evidenceReader([
      new Response(body),
      new Response('{"id":1}'),
    ]);
    await expect(read("/actions/runs/1")).resolves.toEqual({ id: 1 });
    expect(calls).toHaveLength(2);
    expect(waits).toEqual([1000]);
    expect(pulls).toBe(2);
  });

  test.each([
    new TypeError("fetch failed", { cause: { code: "ECONNRESET" } }),
    new DOMException("request timed out", "TimeoutError"),
  ])("recovers a recognized transport failure", async (error) => {
    const { read, waits } = evidenceReader([error, new Response("{}")]);
    await expect(read("/actions/runs/1")).resolves.toEqual({});
    expect(waits).toEqual([1000]);
  });

  test.each([
    new Error("Unknown failure"),
    new TypeError("redirect forbidden", { cause: { code: "INVALID_URL" } }),
    new Response("{malformed"),
    new Response(Uint8Array.of(0xff)),
    new Response("x".repeat(2 * 1024 * 1024 + 1)),
  ])(
    "does not retry unknown, malformed or oversized evidence",
    async (response) => {
      const { read, calls, waits } = evidenceReader([response]);
      await expect(read("/actions/runs/1")).rejects.toThrow();
      expect(calls).toHaveLength(1);
      expect(waits).toEqual([]);
    },
  );

  test("recovers an HTTP 500 evidence read with bounded backoff", async () => {
    const { read, calls, waits } = evidenceReader([
      new Response(null, { status: 500 }),
      new Response(null, { status: 500 }),
      new Response('{"id":1}'),
    ]);
    await expect(read("/actions/runs/1")).resolves.toEqual({ id: 1 });
    expect(calls).toHaveLength(3);
    expect(waits).toEqual([1000, 2000]);
  });

  test.each([false, true])(
    "transport recovery preserves proof validation (mismatched tree: %s)",
    async (mismatch) => {
      const f = fixture();
      const originalRead = f.read;
      let calls = 0;
      const { read } = evidenceReader([], {
        fetchImpl: async (url) => {
          if (++calls === 1) return new Response(null, { status: 500 });
          const parsed = new URL(url);
          const path =
            parsed.pathname.replace(`/repos/${repository.full_name}`, "") +
            parsed.search;
          return new Response(JSON.stringify(await originalRead(path)));
        },
      });
      f.read = read;
      if (mismatch) f.receipt.snapshot.tree = hash("0");
      if (mismatch) await expect(verify(f)).rejects.toThrow();
      else await expect(verify(f)).resolves.toMatchObject({ reuse: "true" });
      expect(calls).toBeGreaterThan(1);
    },
  );

  test("disposes failed response bodies before waiting and bounds jitter", async () => {
    let disposed = false;
    const body = new ReadableStream({
      cancel() {
        disposed = true;
      },
    });
    const { read, waits } = evidenceReader(
      [new Response(body, { status: 503 }), new Response("{}")],
      {
        random: () => 0.8,
        sleep: async (milliseconds) => {
          expect(disposed).toBe(true);
          waits.push(milliseconds);
        },
      },
    );
    await expect(read("/actions/runs/1")).resolves.toEqual({});
    expect(waits).toEqual([1200]);
  });

  test("rechecks the shared deadline after backoff before another GET", async () => {
    let time = 0;
    const { read, calls } = evidenceReader(
      [new Response(null, { status: 500 }), new Response("{}")],
      {
        now: () => time,
        deadline: 2000,
        sleep: async () => {
          time = 2000;
        },
      },
    );
    await expect(read("/actions/runs/1")).rejects.toMatchObject({
      code: "LOOKUP_LIMIT_EXCEEDED",
    });
    expect(calls).toHaveLength(1);
  });

  test("bounds total API requests and deadline without issuing an expired read", async () => {
    let calls = 0;
    const fetchImpl = async () => {
      calls++;
      return new Response('{"id":1}');
    };
    const expired = createRepositoryReader({
      repository: repository.full_name,
      token: "test-token",
      fetchImpl,
      deadline: Date.now() - 1,
    });
    await expect(expired("/actions/runs/1")).rejects.toMatchObject({
      code: "LOOKUP_LIMIT_EXCEEDED",
    });
    expect(calls).toBe(0);
    const read = createRepositoryReader({
      repository: repository.full_name,
      token: "test-token",
      fetchImpl,
    });
    for (let index = 0; index < 32; index++) await read("/actions/runs/1");
    await expect(read("/actions/runs/1")).rejects.toMatchObject({
      code: "LOOKUP_LIMIT_EXCEEDED",
    });
    expect(calls).toBe(32);
  });
  test("bounds the native streamed JSON body before parsing it", async () => {
    const read = createRepositoryReader({
      repository: repository.full_name,
      token: "test-token",
      fetchImpl: async () =>
        new Response(JSON.stringify({ body: "x".repeat(2 * 1024 * 1024) })),
    });
    await expect(read("/actions/runs/1")).rejects.toMatchObject({
      code: "LOOKUP_LIMIT_EXCEEDED",
    });
  });
  test.each(["failure", "skipped", "success"])(
    "the native command falls back with %s download and no retained selection",
    (outcome) => {
      const root = mkdtempSync(join(tmpdir(), "owlapi-ci-fallback-"));
      try {
        const output = join(root, "outputs");
        const result = execFileSync(
          process.execPath,
          [resolve("scripts/ci-verification-command.mjs"), "verify"],
          {
            cwd: root,
            encoding: "utf8",
            windowsHide: true,
            env: {
              ...process.env,
              PROOF_DOWNLOAD_OUTCOME: outcome,
              GITHUB_OUTPUT: output,
              GITHUB_STEP_SUMMARY: join(root, "summary"),
            },
          },
        );
        expect(JSON.parse(result)).toEqual({
          reuse: "false",
          summary: expect.stringContaining(
            "No successfully downloaded PR receipt",
          ),
        });
        expect(readFileSync(output, "utf8")).toBe("reuse=false\n");
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  );

  test("uses bounded read-only same-repository HTTP without following redirects", async () => {
    const calls = [];
    const read = createRepositoryReader({
      repository: repository.full_name,
      token: "test-token",
      fetchImpl: async (...args) => {
        calls.push(args);
        return new Response(JSON.stringify({ id: 1 }));
      },
    });
    expect(await read("/actions/runs/1")).toEqual({ id: 1 });
    expect(calls[0][0]).toBe(
      "https://api.github.com/repos/Hadden-Industries/owlapi/actions/runs/1",
    );
    expect(calls[0][1].redirect).toBe("error");
    expect(calls[0][1].signal).toBeInstanceOf(AbortSignal);
    await expect(read("https://elsewhere.invalid")).rejects.toThrow();
    await expect(read("/actions/../elsewhere")).rejects.toThrow();
    expect(calls).toHaveLength(1);
  });

  test("reads native parents even from a shallow checkout", () => {
    const root = mkdtempSync(join(tmpdir(), "owlapi-ci-proof-"));
    const git = (...args) =>
      execFileSync("git", args, {
        cwd: root,
        encoding: "utf8",
        windowsHide: true,
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: "Test",
          GIT_AUTHOR_EMAIL: "test@example.invalid",
          GIT_COMMITTER_NAME: "Test",
          GIT_COMMITTER_EMAIL: "test@example.invalid",
        },
      }).trim();
    try {
      git("init", "--quiet");
      mkdirSync(join(root, ".github/workflows"), { recursive: true });
      writeFileSync(join(root, ".github/workflows/ci.yml"), "name: Fixture\n");
      git("add", ".github/workflows/ci.yml");
      const tree = git("write-tree");
      const base = git(
        "-c",
        "commit.gpgsign=false",
        "commit-tree",
        tree,
        "-m",
        "base",
      );
      const head = git(
        "-c",
        "commit.gpgsign=false",
        "commit-tree",
        tree,
        "-p",
        base,
        "-m",
        "head",
      );
      const merge = git(
        "-c",
        "commit.gpgsign=false",
        "commit-tree",
        tree,
        "-p",
        base,
        "-p",
        head,
        "-m",
        "merge",
      );
      git("update-ref", "HEAD", merge);
      writeFileSync(join(root, ".git/shallow"), `${merge}\n`);
      expect(git("show", "-s", "--format=%P", "HEAD")).toBe("");
      expect(readGitSnapshot(root)).toEqual({
        commit: merge,
        tree,
        parents: [base, head],
        workflow: git("rev-parse", "HEAD:.github/workflows/ci.yml"),
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("accepts only a closed receipt archive inventory", () => {
    const root = mkdtempSync(join(tmpdir(), "owlapi-ci-receipt-"));
    try {
      writeFileSync(join(root, "verification.json"), '{"schemaVersion":1}\n');
      expect(readDownloadedReceipt(root, "ci-verification-100-2")).toEqual({
        schemaVersion: 1,
      });
      writeFileSync(
        join(root, "unexpected.js"),
        "throw new Error('must not run');",
      );
      expect(() =>
        readDownloadedReceipt(root, "ci-verification-100-2"),
      ).toThrow(/inventory/u);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
