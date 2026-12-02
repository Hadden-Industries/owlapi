import { expect, test } from "@jest/globals";
import { createHash } from "node:crypto";
import { sha256Buffer } from "./release-file-utils.mjs";
import { createRepositoryReader } from "./github-evidence-reader.mjs";
import { verifyClassificationReceiptSignature } from "./release-classification-signature.mjs";
import { REPOSITORY, REPOSITORY_ID } from "./release-identity.mjs";
import { physicalName } from "../tooling/artifact-transport/identity.mjs";
import { zipArchive } from "./fixtures/zip-archive.mjs";
import {
  assertProductSupportChange,
  readCiSupportChange,
  readSupportDesignationChange,
  refreshSupportPublication,
  supportComparison,
  verifySupportDesignationChange,
} from "./ci-support-designation.mjs";

const repository = { id: REPOSITORY_ID, full_name: REPOSITORY };
const base = "a".repeat(40),
  candidate = "b".repeat(40),
  head = "c".repeat(40);
const controller = "d".repeat(40),
  source = "e".repeat(40),
  tagObject = "f".repeat(40);
const tarball = Buffer.from("The original npm package.");
const tarballSha256 = sha256Buffer(tarball);
const tarballIntegrity = `sha512-${createHash("sha512").update(tarball).digest("base64")}`;
const tarballUrl =
  "https://registry.npmjs.org/@hadden-industries/owlapi/-/owlapi-0.2.0.tgz";
const operationSha256 = "2".repeat(64);
const designationPath = "docs/release/support-designation.json";
const runPath = "/actions/runs/72/attempts/1";
const comparisonPath = `/compare/${controller}...${base}?per_page=1&page=2`;
const controllerRunner = "ubuntu-24.04";
const json = (value) => Buffer.from(JSON.stringify(value) + "\n");

function verifiedArtifact() {
  const baseBytes = json({ schemaVersion: 1, stable: "0.1.0" });
  const tags = { pilot: null, latest: "0.2.0", next: "0.3.0-rc.1" };
  const designation = {
    schemaVersion: 1,
    stable: "0.2.0",
    preview: "0.3.0",
    supportedRc: "0.1.0-rc.3",
    releaseId: 55,
    source,
    tagObject,
    tarballSha256,
    tags,
    classificationVerification: {
      runId: "72",
      attempt: "1",
      controller,
      operationSha256,
      previousSha256: sha256Buffer(baseBytes),
    },
  };
  const candidateBytes = json(designation);
  const signature = { messageSignature: { signature: "original" } };
  const receipt = {
    state: "SETTLED",
    runId: "72",
    attempt: "1",
    operationSha256,
    tags,
    releaseId: 55,
    github: { prerelease: false, latest: 55 },
  };
  const zip = zipArchive([
    { path: "support-designation.json", content: candidateBytes },
    { path: "verify.json", content: json(receipt) },
    { path: "support-designation.sigstore.json", content: json(signature) },
  ]);
  const run = {
    id: 72,
    run_attempt: 1,
    check_suite_id: 79,
    repository,
    head_repository: repository,
    path: ".github/workflows/release-classification.yml",
    event: "workflow_dispatch",
    head_branch: "main",
    head_sha: controller,
    status: "completed",
    conclusion: "success",
  };
  const job = {
    name: "verify",
    id: 745,
    run_id: 72,
    run_attempt: 1,
    head_sha: controller,
    status: "completed",
    conclusion: "success",
    runner_id: 97,
    labels: [controllerRunner],
    check_run_url: `https://api.github.com/repos/${REPOSITORY}/check-runs/657`,
  };
  const artifact = {
    id: 94,
    name: physicalName({
      logical: "release-classification-72-1",
      run: 72,
      attempt: 1,
      producer: "a".repeat(16),
      invocation: "b".repeat(32),
      ordinal: 0,
    }),
    digest: `sha256:${sha256Buffer(zip)}`,
    size_in_bytes: zip.length,
    expired: false,
    expires_at: "2099-01-01T00:00:00Z",
    workflow_run: {
      id: 72,
      head_sha: controller,
      repository_id: REPOSITORY_ID,
      head_repository_id: REPOSITORY_ID,
    },
  };
  const check = {
    id: 657,
    app: { id: 15368 },
    check_suite: { id: 79 },
    head_sha: controller,
    details_url: `https://github.com/${REPOSITORY}/actions/runs/72/job/745`,
    status: "completed",
    conclusion: "success",
    output: { annotations_count: 1 },
  };
  const notice = {
    title: "owlapi-support-classification-artifact-v1",
    annotation_level: "notice",
    path: ".github/workflows/release-classification.yml",
    start_line: 1,
    end_line: 1,
    message: JSON.stringify({
      role: "support-designation",
      runId: 72,
      attempt: 1,
      checkRunId: 657,
      artifactId: 94,
      artifactDigest: artifact.digest,
    }),
  };
  const release = {
    id: 55,
    tag_name: "v0.2.0",
    draft: false,
    immutable: true,
    prerelease: false,
    assets: [
      {
        name: "hadden-industries-owlapi-0.2.0.tgz",
        digest: `sha256:${tarballSha256}`,
        size: tarball.length,
      },
    ],
  };
  const lineage = {
    status: "ahead",
    behind_by: 0,
    base_commit: { sha: controller },
    merge_base_commit: { sha: controller },
  };
  const replies = new Map([
    [comparisonPath, lineage],
    [runPath, run],
    [
      `${runPath}/jobs?per_page=100`,
      {
        total_count: 2,
        jobs: [
          job,
          { name: "github", status: "completed", conclusion: "skipped" },
        ],
      },
    ],
    ["/check-runs/657", check],
    ["/check-runs/657/annotations?per_page=100&page=1", [notice]],
    ["/actions/artifacts/94", artifact],
    ["/releases/55", release],
    ["/releases/latest", release],
    ["/git/ref/tags/v0.2.0", { object: { sha: tagObject } }],
    [
      `/git/tags/${tagObject}`,
      { object: { sha: source }, verification: { verified: true } },
    ],
  ]);
  const reads = [];
  const readRegistry = async (url, options) => {
    if (url.pathname.endsWith("dist-tags"))
      return json({ latest: "0.2.0", next: "0.3.0-rc.1" });
    if (url.href === tarballUrl) {
      expect(options.maxBytes).toBe(tarball.length);
      return tarball;
    }
    return json({
      name: "@hadden-industries/owlapi",
      version: "0.2.0",
      dist: { tarball: tarballUrl, integrity: tarballIntegrity },
    });
  };
  const input = {
    base,
    change: { baseBytes, candidateBytes, designation },
    readBlob: (commit, path) => {
      expect([commit, path]).toEqual([
        controller,
        "docs/release/runtime-policy.json",
      ]);
      return json({
        consumerPlatforms: [
          { os: "linux", arch: "x64", runner: controllerRunner },
        ],
      });
    },
    verifySignature: (bundle, bytes, identity) =>
      verifyClassificationReceiptSignature(
        bundle,
        bytes,
        identity,
        async (...args) => {
          expect(args[0]).toEqual(signature);
          expect(args[1]).toEqual(candidateBytes);
          expect(
            args[2].certificateOIDs["1.3.6.1.4.1.57264.1.14"]
              .subarray(2)
              .toString(),
          ).toBe("refs/heads/main");
          expect(
            args[2].certificateOIDs["1.3.6.1.4.1.57264.1.21"]
              .subarray(2)
              .toString(),
          ).toBe(
            "https://github.com/Hadden-Industries/owlapi/actions/runs/72/attempts/1",
          );
        },
      ),
    client: {
      read: async (path) => {
        reads.push(path);
        if (!replies.has(path))
          throw new Error(`Unexpected provider read ${path}`);
        return replies.get(path);
      },
    },
    download: async (client, observed) => {
      expect(observed.id).toBe(94);
      return zip;
    },
    readRegistry,
  };
  return { input, job, run, artifact, notice, reads, lineage };
}

test("the exact support change selects an authenticated CI comparison", () => {
  const pr = {
    number: 87,
    repository,
    pull_request: {
      base: { ref: "main", sha: base, repo: repository },
      head: { sha: head, repo: repository },
    },
  };
  const env = {
    GITHUB_ACTIONS: "true",
    GITHUB_REPOSITORY: REPOSITORY,
    GITHUB_REPOSITORY_ID: String(REPOSITORY_ID),
    GITHUB_SHA: candidate,
    GITHUB_EVENT_NAME: "pull_request",
    GITHUB_REF: "refs/pull/87/merge",
  };
  expect(supportComparison(env, pr)).toEqual({ base, candidate, head });
  pr.pull_request.changed_files = 2;
  expect(supportComparison(env, pr)).toBeNull();
  pr.pull_request.changed_files = 1;
  expect(supportComparison(env, pr)).toEqual({ base, candidate, head });
  expect(
    supportComparison({ ...env, GITHUB_EVENT_NAME: "workflow_dispatch" }, pr),
  ).toBeNull();
  expect(
    supportComparison({ ...env, GITHUB_REF: "refs/pull/88/merge" }, pr),
  ).toBeNull();
  pr.pull_request.head.repo = { ...repository, id: 89 };
  expect(supportComparison(env, pr)).toBeNull();
  const landed = {
    repository,
    ref: "refs/heads/main",
    before: base,
    after: candidate,
    deleted: false,
    forced: false,
  };
  const push = {
    ...env,
    GITHUB_EVENT_NAME: "push",
    GITHUB_REF: landed.ref,
    GITHUB_REF_PROTECTED: "true",
  };
  expect(supportComparison(push, landed)).toEqual({ base, candidate });
  expect(supportComparison(push, { ...landed, forced: true })).toBeNull();
});

test("Git tree admission selects only a regular one-file proposal and leaves legacy records to full CI", () => {
  const {
    input: { change },
  } = verifiedArtifact();
  const baseBlob = "3".repeat(40);
  const candidateBlob = "4".repeat(40);
  const entry = (mode, type, blob) =>
    Buffer.from(`${mode} ${type} ${blob}\t${designationPath}\0`);
  const baseTree = `ls-tree -z ${base} -- ${designationPath}`;
  const candidateTree = `ls-tree -z ${candidate} -- ${designationPath}`;
  const replies = new Map([
    ["rev-parse HEAD", Buffer.from(base)],
    [
      `cat-file -p ${candidate}`,
      Buffer.from(
        `tree ${source}\nparent ${base}\nparent ${head}\n\nsummary\n`,
      ),
    ],
    [
      `diff-tree --quiet --no-renames -r ${base} ${candidate} -- . :(exclude,top,literal)${designationPath}`,
      Buffer.alloc(0),
    ],
    [baseTree, entry("100644", "blob", baseBlob)],
    [candidateTree, entry("100644", "blob", candidateBlob)],
    [`cat-file -s ${baseBlob}`, Buffer.from(String(change.baseBytes.length))],
    [
      `cat-file -s ${candidateBlob}`,
      Buffer.from(String(change.candidateBytes.length)),
    ],
    [`cat-file blob ${baseBlob}`, change.baseBytes],
    [`cat-file blob ${candidateBlob}`, change.candidateBytes],
  ]);
  const git = (...args) => {
    const reply = replies.get(args.join(" "));
    if (reply instanceof Error) throw reply;
    if (!reply) throw new Error(`Unexpected Git operation: ${args.join(" ")}`);
    return reply;
  };
  expect(readSupportDesignationChange({ base, candidate, head }, git)).toEqual(
    change,
  );
  const quiet = `diff-tree --quiet --no-renames -r ${base} ${candidate} -- . :(exclude,top,literal)${designationPath}`;
  replies.set(quiet, Object.assign(new Error("Other changes"), { status: 1 }));
  replies.delete(candidateTree);
  expect(
    readSupportDesignationChange({ base, candidate, head }, git),
  ).toBeNull();
  replies.set(
    quiet,
    Object.assign(new Error("The comparison failed"), { status: 128 }),
  );
  expect(() =>
    readSupportDesignationChange({ base, candidate, head }, git),
  ).toThrow("The comparison failed");
  replies.set(quiet, Buffer.alloc(0));
  for (const [mode, type] of [
    ["100755", "blob"],
    ["040000", "tree"],
  ]) {
    replies.set(candidateTree, entry(mode, type, candidateBlob));
    expect(
      readSupportDesignationChange({ base, candidate, head }, git),
    ).toBeNull();
  }
  replies.set(candidateTree, entry("100644", "blob", candidateBlob));
  const candidateBlobSize = `cat-file -s ${candidateBlob}`;
  const originalSize = replies.get(candidateBlobSize);
  replies.set(candidateBlobSize, Buffer.from("2000000"));
  replies.delete(`cat-file blob ${candidateBlob}`);
  expect(
    readSupportDesignationChange({ base, candidate, head }, git),
  ).toBeNull();
  replies.set(candidateBlobSize, originalSize);
  replies.set(
    `cat-file blob ${candidateBlob}`,
    json({ schemaVersion: 1, stable: "0.2.0" }),
  );
  expect(
    readSupportDesignationChange({ base, candidate, head }, git),
  ).toBeNull();
  replies.set(`cat-file blob ${baseBlob}`, change.candidateBytes);
  replies.set(
    `cat-file blob ${candidateBlob}`,
    json({ ...change.designation, supportedRc: null }),
  );
  expect(
    readSupportDesignationChange({ base, candidate, head }, git),
  ).toBeNull();
  for (const [field, value] of [
    ["stable", "0.2.1"],
    ["releaseId", 56],
    ["tarballSha256", "9".repeat(64)],
    ["tags", { ...change.designation.tags, latest: "0.2.1" }],
  ]) {
    replies.set(
      `cat-file blob ${candidateBlob}`,
      json({ ...change.designation, [field]: value }),
    );
    expect(() =>
      readCiSupportChange(
        { base, candidate, head },
        (...args) => (args[0] === "fetch" ? Buffer.alloc(0) : git(...args)),
        { preliminary: true },
      ),
    ).toThrow("A changed release identity requires");
  }
});

test("a failed preliminary Git fetch selects full CI and the required check fails closed", () => {
  const git = () => {
    throw Object.assign(new Error("fetch timeout"), { code: "ETIMEDOUT" });
  };
  expect(
    readCiSupportChange({ base, candidate, head }, git, { preliminary: true }),
  ).toBeNull();
  expect(() => readCiSupportChange({ base, candidate, head }, git)).toThrow(
    "Unable to resolve the exact Git support change",
  );
});

test("full CI checks support claims locally even after the preliminary lookup fails", () => {
  const { input } = verifiedArtifact();
  const previous = input.change.designation;
  const comparison = { base, candidate, head };
  const oldBlob = "3".repeat(40);
  const newBlob = "4".repeat(40);
  let candidateBlob = newBlob;
  let candidateMode = "100644";
  let designation = { ...previous, tarballSha256: "9".repeat(64) };
  const git = (...args) => {
    if (args[0] === "rev-parse") return Buffer.from(candidate);
    if (args[0] === "cat-file")
      return Buffer.from(`tree ${source}\nparent ${base}\nparent ${head}\n\n`);
    expect(args).toEqual(["ls-tree", "-z", args[2], "--", designationPath]);
    const [mode, blob] =
      args[2] === base ? ["100644", oldBlob] : [candidateMode, candidateBlob];
    return Buffer.from(`${mode} blob ${blob}\t${designationPath}\0`);
  };
  const reads = [];
  const read = (tree, path) => {
    expect(path).toBe(designationPath);
    reads.push(tree);
    return tree === base ? json(previous) : json(designation);
  };

  expect(
    readCiSupportChange(
      comparison,
      () => {
        throw new Error("preliminary fetch timed out");
      },
      { preliminary: true },
    ),
  ).toBeNull();
  expect(() => assertProductSupportChange(comparison, git, read)).toThrow(
    "A changed release identity requires",
  );
  candidateMode = "100755";
  expect(() => assertProductSupportChange(comparison, git, read)).toThrow(
    "A changed release identity requires",
  );
  candidateMode = "120000";
  expect(() => assertProductSupportChange(comparison, git, read)).toThrow(
    "The support designation must be a regular file",
  );
  candidateMode = "100644";
  designation = {
    ...previous,
    classificationVerification: {
      ...previous.classificationVerification,
      runId: "73",
    },
  };
  expect(() => assertProductSupportChange(comparison, git, read)).toThrow(
    "A new classification verification requires the support-only CI check",
  );
  designation = { ...previous, supportedRc: null };
  expect(() => assertProductSupportChange(comparison, git, read)).not.toThrow();
  designation = { ...previous, stable: "0.3.0" };
  delete designation.classificationVerification;
  expect(() => assertProductSupportChange(comparison, git, read)).not.toThrow();
  reads.length = 0;
  candidateBlob = oldBlob;
  assertProductSupportChange(comparison, git, read);
  expect(reads).toEqual([]);
});

test("the exact proposal passes protected run and live release readback", async () => {
  const { input, artifact, reads } = verifiedArtifact();
  await expect(verifySupportDesignationChange(input)).resolves.toEqual({
    checkRunId: 657,
    artifactId: 94,
    artifactDigest: artifact.digest,
  });
  expect(reads).toContain("/releases/latest");
  expect(reads).toContain(`/git/tags/${tagObject}`);
  expect(reads[0]).toBe(comparisonPath);
  expect(reads).toContain("/actions/artifacts/94");
  expect(
    reads.some((path) => path.startsWith("/actions/runs/72/artifacts")),
  ).toBe(false);
});

test("a stale base or substituted support record cannot pass", async () => {
  const { input, reads } = verifiedArtifact();
  const baseBytes = input.change.baseBytes;
  input.change.baseBytes = json({ schemaVersion: 1, stable: "0.1.1" });
  await expect(verifySupportDesignationChange(input)).rejects.toThrow(
    "another support designation",
  );
  expect(reads).toEqual([]);
  input.change.baseBytes = baseBytes;
  input.change.candidateBytes = json({
    ...input.change.designation,
    supportedRc: null,
  });
  await expect(verifySupportDesignationChange(input)).rejects.toThrow(
    "differs from the verified original",
  );
  expect(reads).not.toContain("/releases/55");
});

test("the proof requires the original successful verifier and current public labels", async () => {
  const { input, run, job, artifact, notice, lineage } = verifiedArtifact();
  lineage.merge_base_commit.sha = source;
  await expect(verifySupportDesignationChange(input)).rejects.toThrow(
    "outside the trusted base history",
  );
  lineage.merge_base_commit.sha = controller;
  run.head_branch = "fork";
  await expect(verifySupportDesignationChange(input)).rejects.toThrow(
    "protected classification run",
  );
  run.head_branch = "main";
  job.conclusion = "failure";
  await expect(verifySupportDesignationChange(input)).rejects.toThrow(
    "Original native producer",
  );
  job.conclusion = "success";
  const acknowledgement = notice.message;
  notice.message = acknowledgement.replace(
    '"checkRunId":657',
    '"checkRunId":658',
  );
  await expect(verifySupportDesignationChange(input)).rejects.toThrow(
    "another role or attempt",
  );
  notice.message = acknowledgement;
  const digest = artifact.digest;
  artifact.digest = `sha256:${"a".repeat(64)}`;
  await expect(verifySupportDesignationChange(input)).rejects.toThrow(
    "differs from its producer acknowledgement",
  );
  artifact.digest = digest;
  const originalDownload = input.download;
  input.download = async () => Buffer.alloc(artifact.size_in_bytes);
  await expect(verifySupportDesignationChange(input)).rejects.toThrow(
    "proof bytes changed",
  );
  input.download = originalDownload;
  input.readRegistry = async () =>
    json({ latest: "0.2.1", next: "0.3.0-rc.1" });
  await expect(verifySupportDesignationChange(input)).rejects.toThrow(
    "Unexpected public latest",
  );
});

test("admission checks the signed protected ref and actual npm tarball", async () => {
  const { input, reads } = verifiedArtifact();
  const verifySignature = input.verifySignature;
  input.verifySignature = async () => {
    throw new Error("Unverified protected ref");
  };
  await expect(verifySupportDesignationChange(input)).rejects.toThrow(
    "Unverified protected ref",
  );
  expect(reads).not.toContain("/releases/55");
  input.verifySignature = verifySignature;
  const readRegistry = input.readRegistry;
  input.readRegistry = (url, options) =>
    url.href === tarballUrl
      ? Buffer.from("other registry bytes")
      : readRegistry(url, options);
  await expect(verifySupportDesignationChange(input)).rejects.toThrow(
    "registry bytes differ",
  );
});

test("a partial rerun refreshes live publication before reusing support proof", async () => {
  const { input, reads } = verifiedArtifact();
  const { designation } = input.change;
  const options = {
    producingAttempt: "2",
    currentAttempt: "2",
    client: input.client,
    readRegistry: input.readRegistry,
  };
  await expect(
    refreshSupportPublication(designation, options),
  ).resolves.toBeNull();
  expect(reads).toEqual([]);
  await expect(
    refreshSupportPublication(designation, { ...options, currentAttempt: "3" }),
  ).resolves.toBe(3);
  expect(reads).toContain("/releases/latest");
  const moved = {
    ...options,
    currentAttempt: "3",
    readRegistry: async () => json({ latest: "0.2.1", next: "0.3.0-rc.1" }),
  };
  await expect(refreshSupportPublication(designation, moved)).rejects.toThrow(
    "Unexpected public latest",
  );
  await expect(
    refreshSupportPublication(designation, { ...options, currentAttempt: "1" }),
  ).rejects.toThrow("Support proof belongs to a later attempt");
});

test("the GitHub reader accepts only the exact immutable ancestry comparison form", async () => {
  const requests = [];
  const read = createRepositoryReader({
    repository: REPOSITORY,
    token: "test-token",
    fetchImpl: async (url) => {
      const request = new URL(url);
      requests.push(request.pathname + request.search);
      return new Response('{"status":"ahead"}');
    },
  });
  await expect(read(comparisonPath)).resolves.toEqual({ status: "ahead" });
  await expect(
    read(`/compare/main...${base}?per_page=1&page=2`),
  ).rejects.toThrow("Unexpected GitHub evidence path");
  await expect(read(comparisonPath.replace("&page=2", ""))).rejects.toThrow(
    "Unexpected GitHub evidence path",
  );
  expect(requests).toEqual([`/repos/${REPOSITORY}${comparisonPath}`]);
});
