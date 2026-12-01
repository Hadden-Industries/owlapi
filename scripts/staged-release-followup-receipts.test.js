import { execFileSync } from "node:child_process";
import { expect, test } from "@jest/globals";
import { zipArchive } from "./fixtures/zip-archive.mjs";
import { REPOSITORY, REPOSITORY_ID } from "./release-identity.mjs";
import { hash } from "./staged-release.mjs";
import { verifyQualificationDisclosure } from "./staged-release-followup.mjs";
import { UBUNTU } from "./ubuntu-runner.mjs";

const head = (revision) =>
  execFileSync("git", ["rev-parse", revision], { encoding: "utf8" }).trim();
const mainHead = head("HEAD");
const prHead = head("HEAD^");
const name = (id) => "artifact-" + id + ".zip";

function fixture(reused) {
  const source = (runId, attempt, event, providerHead, id) => ({
    runId,
    attempt,
    event,
    providerHead,
    snapshot: { commit: providerHead, tree: "a".repeat(40) },
    receipt: { id, name: "Original receipt label " + id },
  });
  const main = source(13, 2, "push", mainHead, 81);
  const build = {
    ...(reused
      ? source(22, 3, "pull_request", prHead, 82)
      : { ...main, receipt: { ...main.receipt, name: "Old shared label" } }),
    producingAttempt: reused ? 3 : 2,
    producerJob: 92,
    producerCheckRunId: 93,
  };
  const ci = {
    repositoryId: REPOSITORY_ID,
    policySha256: "b".repeat(64),
    main,
    build,
    candidate: { id: 83, name: "Candidate upload" },
    packageProof: { id: 84, name: "Proof upload" },
  };
  const manifest = { schemaVersion: 2, package: { version: "0.1.0" }, ci };
  const repository = { id: REPOSITORY_ID, full_name: REPOSITORY };
  const files = new Map();
  const readback = new Map();
  const requests = [];
  const receipt = (execution, role) => {
    const reuse = reused && role === "MAIN";
    return {
      schemaVersion: 7,
      repository: REPOSITORY,
      repositoryId: REPOSITORY_ID,
      role,
      mode: reuse ? "REUSED" : "FULL",
      sourceMode: "FULL",
      runId: execution.runId,
      runAttempt: execution.attempt,
      snapshot: execution.snapshot,
      policySha256: ci.policySha256,
      candidate: { id: ci.candidate.id, digest: ci.candidate.digest },
      packageProof: { id: ci.packageProof.id, digest: ci.packageProof.digest },
      recordedAt: "2099-01-01T00:00:00Z",
      ...(reuse
        ? {
            source: {
              role: "PR",
              runId: build.runId,
              runAttempt: build.attempt,
              commit: build.snapshot.commit,
              receipt: { id: build.receipt.id, digest: build.receipt.digest },
            },
          }
        : {
            source: null,
            nativeProducers: {
              candidate: {
                checkRunId: build.producerCheckRunId,
                attempt: build.producingAttempt,
              },
            },
          }),
    };
  };
  function recordUpload(descriptor, execution, members, expired = false) {
    const zip = zipArchive(members);
    files.set(name(descriptor.id), zip);
    Object.assign(descriptor, {
      digest: "sha256:" + hash(zip),
      bytes: zip.length,
    });
    const run = {
      id: execution.runId,
      run_attempt: execution.attempt,
      path: ".github/workflows/ci.yml",
      event: execution.event,
      head_branch: execution.event === "pull_request" ? "topic" : "main",
      head_sha: execution.providerHead,
      status: "completed",
      conclusion: "success",
      repository,
      head_repository: repository,
    };
    const artifact = {
      id: descriptor.id,
      size_in_bytes: descriptor.bytes,
      digest: descriptor.digest,
      name: "Renamed transport label " + descriptor.id,
      created_at: "2010-01-01T00:00:00Z",
      expires_at: expired ? "2025-01-01T00:00:00Z" : "2099-01-01T00:00:00Z",
      expired,
      workflow_run: {
        id: run.id,
        head_sha: run.head_sha,
        repository_id: REPOSITORY_ID,
        head_repository_id: REPOSITORY_ID,
      },
    };
    readback.set(`/actions/runs/${run.id}/attempts/${run.run_attempt}`, run);
    readback.set(`/actions/artifacts/${artifact.id}`, artifact);
    return { run, artifact };
  }
  const candidate = recordUpload(ci.candidate, build, [
    { path: "package.tgz", content: "exact qualified bytes" },
  ]).artifact;
  recordUpload(ci.packageProof, build, [
    { path: "consumer-resolutions.json", content: "{}" },
    { path: "candidate-manifest.json", content: "{}" },
  ]);
  const producer = {
    id: build.producerJob,
    check_run_url: `https://api.github.com/repos/${REPOSITORY}/check-runs/93`,
    run_id: build.runId,
    run_attempt: build.producingAttempt,
    head_sha: build.providerHead,
    runner_id: 40,
    labels: [UBUNTU.label],
    status: "completed",
    conclusion: "success",
    name: "Renamed package producer",
    steps: [],
  };
  readback.set("/actions/jobs/92", producer);
  readback.set(
    `/actions/runs/${build.runId}/attempts/${build.producingAttempt}/jobs?per_page=100&page=1`,
    { total_count: 1, jobs: [producer] },
  );
  const writeReceipt = (execution, value, path = "verification.json") =>
    recordUpload(
      execution.receipt,
      execution,
      [{ path, content: JSON.stringify(value) }],
      true,
    );
  if (reused) writeReceipt(build, receipt(build, "PR"));
  const mainOrigin = writeReceipt(main, receipt(main, "MAIN"));
  if (!reused)
    Object.assign(build.receipt, {
      digest: main.receipt.digest,
      bytes: main.receipt.bytes,
    });
  const client = {
    async read(path) {
      requests.push(path);
      if (readback.has(path)) return readback.get(path);
      throw Object.assign(new Error("Native resource unavailable"), {
        httpStatus: 404,
      });
    },
  };
  const verify = () =>
    verifyQualificationDisclosure(
      client,
      {
        manifest,
        candidate,
        recipientPolicy: 2,
        read: (path) => files.get(path),
      },
      { files },
      { files: [name(84), name(81), name(83), ...(reused ? [name(82)] : [])] },
    );
  return {
    ci,
    files,
    mainOrigin,
    readback,
    receipt,
    requests,
    verify,
    writeReceipt,
  };
}

test.each([false, true])(
  "sealing reopens the exact promoted receipts with main reuse: %s",
  async (reused) => {
    const { requests, verify } = fixture(reused);
    await expect(verify()).resolves.toEqual(new Map());
    expect([...requests].sort()).toEqual(
      [
        "/actions/runs/13/attempts/2",
        "/actions/artifacts/81",
        ...(reused
          ? ["/actions/runs/22/attempts/3", "/actions/artifacts/82"]
          : []),
        `/actions/runs/${reused ? "22/attempts/3" : "13/attempts/2"}`,
        "/actions/jobs/93",
        `/actions/runs/${reused ? "22/attempts/3" : "13/attempts/2"}/jobs?per_page=100&page=1`,
        "/actions/jobs/92",
        "/actions/artifacts/84",
      ].sort(),
    );
  },
);

test("sealing recovers the historical receipt with authentic signed run and artifact metadata", async () => {
  const f = fixture(true);
  f.readback.delete("/actions/runs/13/attempts/2");
  f.readback.delete("/actions/artifacts/81");
  await expect(f.verify()).rejects.toThrow("Native resource unavailable");
  f.files.set(
    "origin-13-2-ci-main-qualification-13-2.json",
    Buffer.from(JSON.stringify(f.mainOrigin)),
  );
  await expect(f.verify()).resolves.toEqual(new Map());
  f.mainOrigin.run.conclusion = "failure";
  f.files.set(
    "origin-13-2-ci-main-qualification-13-2.json",
    Buffer.from(JSON.stringify(f.mainOrigin)),
  );
  await expect(f.verify()).rejects.toThrow("Original CI receipt run differs");
});

test.each([
  [
    "wrong original ID",
    (f) => {
      f.mainOrigin.artifact.id = 99;
    },
  ],
  [
    "wrong original digest",
    (f) => {
      f.mainOrigin.artifact.digest = f.ci.candidate.digest;
    },
  ],
  [
    "wrong original size",
    (f) => {
      f.mainOrigin.artifact.size_in_bytes += 1;
    },
  ],
  [
    "wrong original source",
    (f) => {
      f.mainOrigin.artifact.workflow_run.head_sha = prHead;
    },
  ],
  [
    "wrong original attempt",
    (f) => {
      f.mainOrigin.run.run_attempt = 3;
    },
  ],
  [
    "failed workflow",
    (f) => {
      f.mainOrigin.run.conclusion = "failure";
    },
  ],
  [
    "wrong receipt member",
    (f) =>
      f.writeReceipt(f.ci.main, f.receipt(f.ci.main, "MAIN"), "other.json"),
  ],
  [
    "wrong receipt role",
    (f) =>
      f.writeReceipt(f.ci.main, {
        ...f.receipt(f.ci.main, "MAIN"),
        role: "PR",
      }),
  ],
  [
    "wrong receipt attempt",
    (f) =>
      f.writeReceipt(f.ci.main, {
        ...f.receipt(f.ci.main, "MAIN"),
        runAttempt: 1,
      }),
  ],
  [
    "wrong retained PR source",
    (f) => {
      const receipt = f.receipt(f.ci.main, "MAIN");
      receipt.source.commit = mainHead;
      f.writeReceipt(f.ci.main, receipt);
    },
  ],
])("sealing fails closed on %s", async (_description, change) => {
  const f = fixture(true);
  change(f);
  await expect(f.verify()).rejects.toThrow();
});
