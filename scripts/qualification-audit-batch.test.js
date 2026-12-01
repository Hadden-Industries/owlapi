import { loadQualificationAuditBatch } from "./qualification-audit-batch.mjs";
import { zipArchive } from "./fixtures/zip-archive.mjs";
import { physicalName } from "../tooling/artifact-transport/identity.mjs";
import {
  ciQualificationSchemaVersion,
  qualificationPolicySha256,
} from "./ci-qualification.mjs";
import { runtimeDigest } from "./consumer-runtime-matrix.mjs";
import { consumerRuntimeFixture } from "./consumer-runtime-fixture.mjs";
import { REPOSITORY, REPOSITORY_ID } from "./release-identity.mjs";
import { sha256Buffer } from "./release-file-utils.mjs";
import { UBUNTU } from "./ubuntu-runner.mjs";
import { parseQualificationManifestOrigin } from "./run-release-advisory.mjs";

const env = {
  QUALIFICATION_RUN: "100",
  QUALIFICATION_ATTEMPT: "2",
  QUALIFIED_COMMIT: "a".repeat(40),
};

test("stage readback requires the independently selected manifest digest", async () => {
  const client = {
    read: async () => {
      throw new Error("Unexpected unbound request");
    },
  };
  await expect(
    loadQualificationAuditBatch(client, env, "fixture-cli", { issuing: false }),
  ).rejects.toThrow(/stage requires the exact qualification manifest digest/iu);
});

function fixture({
  mode = "fresh",
  issuing = true,
  uploadTime,
  protectedHead = env.QUALIFIED_COMMIT,
  repository = {
    id: REPOSITORY_ID,
    full_name: REPOSITORY,
    default_branch: "main",
  },
  matrix = consumerRuntimeFixture().matrix,
  matrixSha256 = runtimeDigest(matrix),
  ciWorkflow = "d39ad77108bb38dd28450ef156e20599b917e388",
  policySha256 = qualificationPolicySha256(
    matrix,
    ciQualificationSchemaVersion(ciWorkflow),
  ),
  embedMatrix = true,
  renamed = false,
} = {}) {
  const start = "2026-11-26T10:00:00.000Z",
    end = "2026-11-26T10:00:04.000Z";
  const repo = {
    id: REPOSITORY_ID,
    full_name: REPOSITORY,
  };
  const workflow = ".github/workflows/release.yml";
  const run = {
    id: 100,
    run_attempt: 2,
    repository: repo,
    head_repository: repo,
    path: workflow,
    head_sha: env.QUALIFIED_COMMIT,
    head_branch: "main",
    event: "workflow_dispatch",
    status: issuing ? "in_progress" : "completed",
    conclusion: issuing ? null : "success",
  };
  const base = {
    run_id: 100,
    run_attempt: 1,
    head_sha: run.head_sha,
    status: "completed",
    conclusion: "success",
    labels: [UBUNTU.label],
    runner_id: 701,
    started_at: start,
    completed_at: end,
  };
  const completedStep = (name) => ({
    name,
    status: "completed",
    conclusion: "success",
    started_at: start,
    completed_at: end,
  });
  const dispatch = {
    ...base,
    id: 110,
    name: "Release / validate dispatch",
    steps: [completedStep("Validate the native release inputs")],
  };
  const aggregate = {
    ...base,
    id: 111,
    check_run_url: `https://api.github.com/repos/${REPOSITORY}/check-runs/111`,
    name: renamed ? "Renamed producer" : "Release / qualified",
    steps: [
      completedStep(
        renamed ? "Renamed retention" : "Retain release qualification manifest",
      ),
    ],
  };
  const latest = [
    { ...dispatch, id: 210, run_attempt: 2 },
    { ...aggregate, id: 211, run_attempt: 2 },
  ];
  const reused = mode === "reuse";
  const manifest = {
    schemaVersion: reused ? 2 : 1,
    repository: REPOSITORY,
    workflow,
    commit: run.head_sha,
    runId: "100",
    attempt: "1",
    ...(renamed && { qualificationCheckRunId: aggregate.id }),
    ...(reused && {
      ...(embedMatrix && { runtimeMatrix: matrix }),
      ci: {
        schemaVersion: 2,
        matrixSha256,
        policySha256,
        main: { receipt: { id: 912 } },
        build: { snapshot: { workflow: ciWorkflow } },
      },
    }),
    qualification: reused
      ? { release_dispatch: "success", release_admission: "success" }
      : {
          release_dispatch: { outputs: { mode } },
          release_admission: { outputs: { mode } },
        },
  };
  const manifestBytes = Buffer.from(JSON.stringify(manifest));
  const zip = zipArchive([{ path: "manifest.json", content: manifestBytes }]);
  const artifact = {
    id: 910,
    name: physicalName({
      logical: "release-qualification-100-1",
      run: 100,
      attempt: 1,
      producer: "e".repeat(16),
      invocation: "f".repeat(32),
      ordinal: 0,
    }),
    digest: `sha256:${sha256Buffer(zip)}`,
    size_in_bytes: zip.length,
    created_at: uploadTime ?? end,
    expires_at: "2027-02-26T10:00:00.000Z",
    expired: false,
    workflow_run: {
      id: 100,
      head_sha: run.head_sha,
      repository_id: REPOSITORY_ID,
      head_repository_id: REPOSITORY_ID,
    },
  };
  let downloads = 0;
  const reads = [];
  const client = {
    read: async (path) => {
      reads.push(path);
      if (path === "") return repository;
      if (path === "/actions/runs/100") return run;
      if (path === "/branches/main")
        return {
          name: "main",
          protected: true,
          commit: { sha: protectedHead },
        };
      if (path.includes("jobs?filter=latest"))
        return { total_count: latest.length, jobs: latest };
      if (path.includes("attempts/1/jobs"))
        return { total_count: 2, jobs: [dispatch, aggregate] };
      if (path.includes("artifacts?per_page="))
        return { total_count: 1, artifacts: [artifact] };
      if (path === "/actions/artifacts/910") return artifact;
      if (path === "/actions/jobs/111") return aggregate;
      throw new Error(`Unexpected fixture request ${path}`);
    },
  };
  return {
    client,
    manifest,
    manifestBytes,
    manifestProducer: {
      checkRunId: aggregate.id,
      attempt: aggregate.run_attempt,
      artifactId: artifact.id,
      artifactDigest: artifact.digest,
    },
    reads,
    get downloads() {
      return downloads;
    },
    options: {
      issuing,
      now: Date.parse(end),
      downloadArtifact: async () => {
        downloads++;
        return zip;
      },
    },
  };
}

test.each([true, false])(
  "uses the direct original manifest acknowledgement without timing and display labels (issuing: %s)",
  async (issuing) => {
    const f = fixture({
      mode: "reuse",
      issuing,
      renamed: true,
      ciWorkflow: "1".repeat(40),
      uploadTime: "2026-11-26T10:01:00Z",
    });
    await expect(
      loadQualificationAuditBatch(f.client, env, "fixture-cli", {
        ...f.options,
        manifestProducer: f.manifestProducer,
        expectedManifestSha256: sha256Buffer(f.manifestBytes),
      }),
    ).rejects.toThrow("Unexpected fixture request /actions/artifacts/912");
    expect(f.reads.slice(2)).toEqual([
      "/actions/jobs/111",
      "/actions/artifacts/910",
      "",
      "/actions/artifacts/912",
    ]);
  },
);

test("the protected caller manifest output is closed and bound to an original attempt", () => {
  const { manifestProducer } = fixture({ mode: "reuse" });
  const run = { run_attempt: 2 };
  expect(
    parseQualificationManifestOrigin(JSON.stringify(manifestProducer), run),
  ).toEqual(manifestProducer);
  expect(parseQualificationManifestOrigin("", run)).toBeUndefined();
  for (const invalid of [
    { ...manifestProducer, attempt: 3 },
    { ...manifestProducer, artifactId: "910" },
    { ...manifestProducer, unnecessary: true },
  ])
    expect(() =>
      parseQualificationManifestOrigin(JSON.stringify(invalid), run),
    ).toThrow();
});

test("refuses a new CI projection with no independent manifest producer acknowledgement", async () => {
  const f = fixture({ mode: "reuse", ciWorkflow: "1".repeat(40) });
  await expect(
    loadQualificationAuditBatch(f.client, env, "fixture-cli", f.options),
  ).rejects.toThrow(/missing trusted native qualification manifest producer/iu);
});

test.each([true, false])(
  "uses the timed manifest matrix and full repository metadata (issuing: %s)",
  async (issuing) => {
    const f = fixture({ mode: "reuse", issuing });
    await expect(
      loadQualificationAuditBatch(f.client, env, "fixture-cli", {
        ...f.options,
        expectedManifestSha256: sha256Buffer(f.manifestBytes),
      }),
    ).rejects.toThrow("Unexpected fixture request /actions/artifacts/912");
    expect(f.reads.slice(-2)).toEqual(["", "/actions/artifacts/912"]);
  },
);

test.each([
  { id: REPOSITORY_ID + 1, full_name: REPOSITORY, default_branch: "main" },
  { id: REPOSITORY_ID, full_name: "other/owlapi", default_branch: "main" },
  { id: REPOSITORY_ID, full_name: REPOSITORY, default_branch: "other" },
  { id: REPOSITORY_ID, full_name: REPOSITORY },
])(
  "rejects foreign or incomplete full repository metadata %j",
  async (repository) => {
    const f = fixture({ mode: "reuse", repository });
    await expect(
      loadQualificationAuditBatch(f.client, env, "fixture-cli", f.options),
    ).rejects.toThrow(/native repository and default main branch/iu);
    expect(f.reads.at(-1)).toBe("");
    expect(f.reads).not.toContain("/actions/artifacts/912");
  },
);

test.each([
  [{ matrixSha256: "1".repeat(64) }, /CI matrix differs/iu],
  [{ policySha256: "2".repeat(64) }, /CI policy differs/iu],
])(
  "rejects a matrix or policy substitution before opening CI originals",
  async (mutation, expected) => {
    const f = fixture({ mode: "reuse", ...mutation });
    await expect(
      loadQualificationAuditBatch(f.client, env, "fixture-cli", f.options),
    ).rejects.toThrow(expected);
    expect(f.reads).not.toContain("");
  },
);

test("authenticates a prior promoted manifest with matrix bytes from its checkpoint", async () => {
  const matrix = consumerRuntimeFixture().matrix;
  const f = fixture({
    mode: "reuse",
    issuing: false,
    matrix,
    embedMatrix: false,
  });
  const options = {
    ...f.options,
    expectedManifestSha256: sha256Buffer(f.manifestBytes),
    manifest: { ...f.manifest, runtimeMatrix: matrix },
    checkpoint: {
      files: new Map([
        ["runtime-matrix.json", Buffer.from(JSON.stringify(matrix))],
      ]),
    },
  };
  await expect(
    loadQualificationAuditBatch(f.client, env, "fixture-cli", options),
  ).rejects.toThrow("Unexpected fixture request /actions/artifacts/912");
  await expect(
    loadQualificationAuditBatch(f.client, env, "fixture-cli", {
      ...options,
      checkpoint: undefined,
    }),
  ).rejects.toThrow(/supplied qualification manifest differs/iu);
});

test("opens the timed prior-attempt qualification and refuses a legacy dispatch", async () => {
  const f = fixture({ mode: "legacy" });
  await expect(
    loadQualificationAuditBatch(f.client, env, "fixture-cli", f.options),
  ).rejects.toThrow(/fresh or reused qualification-only dispatch/iu);
  expect(f.downloads).toBe(1);
});

test("stage binds exact manifest bytes even when a different ZIP is from the same native job", async () => {
  const f = fixture({ issuing: false });
  const expectedManifestSha256 = sha256Buffer(
    Buffer.concat([f.manifestBytes, Buffer.from("\n")]),
  );
  await expect(
    loadQualificationAuditBatch(f.client, env, "fixture-cli", {
      ...f.options,
      expectedManifestSha256,
    }),
  ).rejects.toThrow(/manifest bytes differ/iu);
  expect(f.downloads).toBe(1);
});

test.each([
  [
    "upload after original job",
    { uploadTime: "2026-11-26T10:10:00.000Z" },
    /outside its original upload/iu,
  ],
  [
    "protected main changed",
    { protectedHead: "b".repeat(40) },
    /protected main moved/iu,
  ],
])(
  "rejects %s before downloading evidence",
  async (_description, overrides, expected) => {
    const f = fixture(overrides);
    await expect(
      loadQualificationAuditBatch(f.client, env, "fixture-cli", f.options),
    ).rejects.toThrow(expected);
    expect(f.downloads).toBe(0);
  },
);
