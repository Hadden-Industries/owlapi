import { expect, test } from "@jest/globals";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { physicalName } from "../tooling/artifact-transport/identity.mjs";
import { REPOSITORY, REPOSITORY_ID } from "./release-identity.mjs";
import {
  classificationSupportArtifactNotice,
  publicArtifactNotice,
  publicArtifactNoticeCommand,
  publicRegistryWorkflow,
  readBoundPublicArtifact,
  usesBoundPublicArtifacts,
} from "./release-public-producer.mjs";

const oldController = "e2850685cc81cd434fc6b1a1bf0e6c47fbf4b9c7";
const role = "observation:macos-15/22.23.5";
const prefix = "public-observation-macos-15-22.23.5-";

function fixture() {
  const zip = Buffer.from("original bytes");
  const digest = createHash("sha256").update(zip).digest("hex");
  const run = {
    id: 71,
    run_attempt: 2,
    head_sha: oldController,
    check_suite_id: 50,
  };
  const job = {
    id: 91,
    run_id: run.id,
    run_attempt: 1,
    head_sha: run.head_sha,
    check_run_url: `https://api.github.com/repos/${REPOSITORY}/check-runs/84`,
    name: "Public observation (macos-15, 22.23.5)",
    status: "completed",
    conclusion: "success",
    runner_id: 99,
    labels: ["macos-15"],
    started_at: "2026-12-01T21:48:47Z",
    completed_at: "2026-12-01T21:48:48Z",
  };
  const latest = {
    ...job,
    id: 101,
    run_attempt: 2,
    check_run_url: `${job.check_run_url}0`,
  };
  const artifact = {
    id: 130,
    digest: `sha256:${digest}`,
    size_in_bytes: zip.length,
    name: physicalName({
      logical: prefix + "1",
      run: run.id,
      attempt: 1,
      producer: "a".repeat(16),
      invocation: "b".repeat(32),
      ordinal: 0,
    }),
    created_at: "2026-12-01T21:48:49Z",
    expires_at: "2099-12-31T00:00:00Z",
    expired: false,
    workflow_run: {
      id: run.id,
      head_sha: run.head_sha,
      repository_id: REPOSITORY_ID,
      head_repository_id: REPOSITORY_ID,
    },
  };
  const check = {
    id: 84,
    head_sha: run.head_sha,
    app: { id: 15368 },
    check_suite: { id: run.check_suite_id },
    details_url: `https://github.com/${REPOSITORY}/actions/runs/${run.id}/job/${job.id}`,
    status: "completed",
    conclusion: "success",
    output: { annotations_count: 1 },
  };
  const command = publicArtifactNotice({
    PUBLIC_ARTIFACT_ROLE: role,
    GITHUB_RUN_ID: "71",
    GITHUB_RUN_ATTEMPT: "1",
    PRODUCER_CHECK_RUN_ID: "84",
    PRODUCER_ARTIFACT_ID: "130",
    PRODUCER_ARTIFACT_DIGEST: digest,
  });
  const annotation = {
    title: "owlapi-public-artifact-v1",
    annotation_level: "notice",
    path: publicRegistryWorkflow,
    start_line: 1,
    end_line: 1,
    message: command.split("::").at(-1),
  };
  const reads = [];
  const read = async (path) => {
    reads.push(path);
    if (path === "/check-runs/84") return check;
    if (path === "/check-runs/84/annotations?per_page=100&page=1")
      return [annotation];
    if (path === "/actions/artifacts/130") return artifact;
    throw new Error(`Unexpected request ${path}`);
  };
  const input = {
    read,
    run,
    latest,
    attemptJobs: async (n) => (n === 1 ? [job] : [latest]),
    role,
    runner: "macos-15",
    prefix,
  };
  return { input, job, artifact, check, annotation, reads, zip };
}

test("trusts the acknowledged native artifact across an upload clock offset and a copied attempt", async () => {
  const { input, job, artifact, reads } = fixture();
  expect(Date.parse(artifact.created_at) - Date.parse(job.completed_at)).toBe(
    1000,
  );
  await expect(readBoundPublicArtifact(input)).resolves.toMatchObject({
    job,
    artifact,
    attempt: 1,
  });
  expect(reads).toEqual([
    "/check-runs/84",
    "/check-runs/84/annotations?per_page=100&page=1",
    "/actions/artifacts/130",
  ]);
});

test("the classification verifier acknowledges the exact finalized support upload", () => {
  const digest = "d".repeat(64);
  const env = {
    GITHUB_JOB: "verify",
    GITHUB_RUN_ID: "72",
    GITHUB_RUN_ATTEMPT: "1",
    PRODUCER_CHECK_RUN_ID: "657",
    PRODUCER_ARTIFACT_ID: "94",
    PRODUCER_ARTIFACT_DIGEST: digest,
  };
  expect(classificationSupportArtifactNotice(env)).toBe(
    "::notice file=.github/workflows/release-classification.yml,line=1,title=owlapi-support-classification-artifact-v1::" +
      // json-identity-contract: bytes; owner: classification support artifact notice; reason: The workflow notice carries this exact serialization.
      JSON.stringify({
        role: "support-designation",
        runId: 72,
        attempt: 1,
        checkRunId: 657,
        artifactId: 94,
        artifactDigest: "sha256:" + digest,
      }),
  );
  expect(() =>
    classificationSupportArtifactNotice({ ...env, GITHUB_JOB: "github" }),
  ).toThrow();
});

test("only known historical workflow bytes select timed proof lookup", () => {
  expect(usesBoundPublicArtifacts(oldController)).toBe(false);
  expect(
    usesBoundPublicArtifacts("86bef83eedde7f17b761e1be9577b7b6c76d0a49"),
  ).toBe(false);
  const workflow = readFileSync(
    new URL("../.github/workflows/release-registry.yml", import.meta.url),
    "utf8",
  );
  const quoted = workflow.replaceAll(
    `run: ${publicArtifactNoticeCommand}`,
    `run: '${publicArtifactNoticeCommand}'`,
  );
  expect(quoted).not.toBe(workflow);
  expect(parse(quoted)).toEqual(parse(workflow));
  for (const source of [workflow, quoted, "unknown workflow bytes"])
    expect(
      usesBoundPublicArtifacts(oldController, () => Buffer.from(source)),
    ).toBe(true);
});

test("requires a single acknowledgement for the exact check, role and original attempt", async () => {
  const { input, check, annotation, artifact } = fixture();
  await expect(
    readBoundPublicArtifact({ ...input, role: "registry" }),
  ).rejects.toThrow("another role or attempt");
  check.output.annotations_count = 0;
  await expect(readBoundPublicArtifact(input)).rejects.toThrow(
    "Missing or ambiguous",
  );
  check.output.annotations_count = 1;
  const valid = annotation.message;
  annotation.message = valid.replace('"attempt":1', '"attempt":2');
  await expect(readBoundPublicArtifact(input)).rejects.toThrow(
    "another role or attempt",
  );
  annotation.message = valid;
  artifact.digest = "sha256:" + "0".repeat(64);
  await expect(readBoundPublicArtifact(input)).rejects.toThrow(
    "differs from its producer acknowledgement",
  );
});

test("requires complete acknowledgement evidence below the producer job annotation limit", async () => {
  const { input, check, annotation } = fixture();
  const path = "/check-runs/84/annotations?per_page=100&page=1";
  const rows = [
    annotation,
    ...Array.from({ length: 48 }, (_, index) => ({
      title: "message " + index,
    })),
  ];
  const options = {
    ...input,
    read: (request, ...args) =>
      request === path ? rows : input.read(request, ...args),
  };
  check.output.annotations_count = rows.length;
  await expect(readBoundPublicArtifact(options)).resolves.toBeDefined();
  rows.push({ title: "last message" });
  check.output.annotations_count = rows.length;
  await expect(readBoundPublicArtifact(options)).rejects.toThrow(
    "Producer job annotation budget exhausted",
  );
  rows.pop();
  check.output.annotations_count = rows.length - 1;
  rows.splice(0, 2, annotation, annotation);
  rows.pop();
  await expect(readBoundPublicArtifact(options)).rejects.toThrow(
    "Missing or ambiguous",
  );
  rows.pop();
  await expect(readBoundPublicArtifact(options)).rejects.toThrow(
    "Incomplete native public upload annotations",
  );
});

test("reopens signed original check and artifact records only with matching retained ZIP bytes", async () => {
  const { input, artifact, check, annotation, zip } = fixture();
  artifact.expired = true;
  const options = {
    ...input,
    read: async () => {
      throw Object.assign(new Error("expired"), { httpStatus: 404 });
    },
    saved: {
      artifacts: [artifact],
      checks: { 84: { check, annotations: [annotation] } },
    },
    checkpoint: { files: new Map([["artifact-130.zip", zip]]) },
  };
  await expect(readBoundPublicArtifact(options)).resolves.toMatchObject({
    archivedBytes: zip,
  });
  const name = artifact.name;
  artifact.name = "renamed-original";
  await expect(readBoundPublicArtifact(options)).rejects.toThrow(
    "original proof coordinate",
  );
  artifact.name = name;
  options.checkpoint.files.set("artifact-130.zip", Buffer.alloc(zip.length));
  await expect(readBoundPublicArtifact(options)).rejects.toThrow(
    "unavailable or expired",
  );
});
