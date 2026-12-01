/** Preserve the verified comparison observations without the generated models and diagnostics. */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { crc32 } from "node:zlib";
import { comparisonCases } from "../util/owlapi-reference/comparison-cases.mjs";
import { comparisonIdentity } from "../util/owlapi-reference/comparison-evidence.mjs";
import { sha256Buffer } from "./release-file-utils.mjs";
import { readZipArchiveFilesWith } from "./release-zip-core.mjs";
import { repositoryRuntimePolicy, UBUNTU } from "./ubuntu-runner.mjs";

const maximumBytes = 4 * 1024 * 1024;
const selection = {
  suite: "universal-ontology",
  profile: "normative-v1",
  parsingMode: "compatible",
};
const logicalName = (runId, attempt) =>
  "ontology-comparison-proof-" + runId + "-" + attempt;
const sourceJob =
  "Release / Ubuntu / canonical source / Node " +
  repositoryRuntimePolicy.node[repositoryRuntimePolicy.canonicalNodeMajor];
const uploadStep = "Retain the verified ontology comparison observations";

/** Recheck the frozen cases and the original evidence links after the full comparison verifier. */
export function retainedOntologyComparison(read, commit) {
  const originals = new Map();
  const json = (path, descriptor) => {
    const bytes = read(path);
    assert.ok(Buffer.isBuffer(bytes), "Missing comparison original: " + path);
    if (descriptor)
      assert.deepEqual(descriptor, {
        name: path.split("/").at(-1),
        byteLength: bytes.length,
        sha256: sha256Buffer(bytes),
      });
    originals.set(path, bytes);
    return JSON.parse(bytes);
  };
  const { schemaVersion, required, executionId, ...recipe } =
    json("attempt.json");
  assert.equal(schemaVersion, 2);
  assert.equal(recipe.candidate.head, commit);
  assert.equal(recipe.candidate.mode, "SOURCE");
  assert.equal(executionId, comparisonIdentity(recipe));
  assert.deepEqual(recipe.measurements, ["behavior", "structure"]);
  const report = json("report.json");
  assert.deepEqual(
    [report.schemaVersion, report.action, report.executionId],
    [2, "run", executionId],
  );
  const cases = comparisonCases(selection);
  const caseIds = cases.map(({ caseId }) => caseId);
  assert.deepEqual(required, caseIds);
  assert.deepEqual(
    report.cases.map(({ caseId }) => caseId),
    caseIds,
  );
  for (const [index, { caseId, input }] of cases.entries()) {
    const { receipt, input: inputId, ...row } = report.cases[index];
    assert.deepEqual(
      [inputId, row.status, row.offline],
      [input.id, "passed", true],
    );
    const {
      schemaVersion: resultVersion,
      executionId: resultExecution,
      ...result
    } = json(caseId + "/result.json", receipt);
    assert.deepEqual(
      [resultVersion, resultExecution, result],
      [1, executionId, row],
    );
    for (const [name, descriptor] of [
      ["js-load.json", row.js.evidence],
      ["native-result.json", row.java.evidence],
      ["js-stream-ingress.json"],
      ["native-source-load.json"],
    ]) {
      const observation = json(caseId + "/" + name, descriptor);
      assert.deepEqual(
        [observation.caseId, observation.executionId],
        [caseId, executionId],
      );
    }
    const source = json(caseId + "/js-source-load.json");
    assert.equal(source.caseId, caseId);
  }
  return originals;
}

export function readRetainedOntologyComparison(bytes, commit) {
  const originals = new Map(
    readZipArchiveFilesWith(bytes, {
      crc32,
      maximumUncompressedBytes: maximumBytes,
    }).map(({ path, content }) => [path, content]),
  );
  const checked = retainedOntologyComparison(
    (path) => originals.get(path),
    commit,
  );
  assert.equal(
    originals.size,
    checked.size,
    "Unreviewed comparison ZIP member",
  );
  return checked;
}

/** Authenticate the independent comparison producer before adding its ZIP to the release roster. */
export async function assertQualificationOntologyComparison({
  read,
  token,
  subject,
  outputs,
  original,
}) {
  const {
    assertProtectedReleaseRun,
    assertTimedUpload,
    checkedNativeJob,
    releaseJobs,
  } = await import("./release-audit-job.mjs");
  const { GitHubReleaseClient } = await import("./github-release.mjs");
  const { downloadReleaseArtifact } = await import("./release-approvals.mjs");
  assert.match(outputs.ontology_proof_id, /^[1-9]\d*$/u);
  assert.match(outputs.ontology_proof_digest, /^[0-9a-f]{64}$/u);
  const [run, jobs] = await Promise.all([
    read("/actions/runs/" + subject.runId),
    releaseJobs({ read }, subject.runId),
  ]);
  assertProtectedReleaseRun(run, subject, true);
  const job = checkedNativeJob(jobs, sourceJob, run);
  assert.deepEqual(job.labels, [UBUNTU.label]);
  assert.deepEqual(
    [String(original?.id), original?.digest, original?.expired],
    [
      outputs.ontology_proof_id,
      "sha256:" + outputs.ontology_proof_digest,
      false,
    ],
  );
  assertTimedUpload(
    original,
    run,
    job,
    logicalName(run.id, job.run_attempt),
    uploadStep,
  );
  const client = new GitHubReleaseClient({
    repository: subject.repository,
    token,
    reader: read,
  });
  const bytes = await downloadReleaseArtifact(client, original, maximumBytes);
  assert.equal("sha256:" + sha256Buffer(bytes), original.digest);
  assert.equal(bytes.length, original.size_in_bytes);
  readRetainedOntologyComparison(bytes, subject.controller);
  const steps = [
    "Compare the selected ontology fixtures",
    "Verify comparison coverage",
    uploadStep,
  ].map((name) => {
    const matches = job.steps.filter((step) => step.name === name);
    assert.equal(
      matches.length,
      1,
      "Missing comparison producer step: " + name,
    );
    const [step] = matches;
    assert.deepEqual([step.status, step.conclusion], ["completed", "success"]);
    return {
      name,
      startedAt: step.started_at,
      completedAt: step.completed_at,
    };
  });
  assert.ok(
    Date.parse(steps[0].completedAt) <= Date.parse(steps[1].startedAt) &&
      Date.parse(steps[1].completedAt) <= Date.parse(steps[2].startedAt),
    "Comparison upload preceded the original verifier",
  );
  return {
    artifactId: original.id,
    jobId: job.id,
    producingAttempt: job.run_attempt,
    steps,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const input = ".release/ontology-comparison";
  const output = ".release/ontology-comparison-proof";
  const files = retainedOntologyComparison(
    (path) => readFileSync(join(input, path)),
    process.env.GITHUB_SHA,
  );
  mkdirSync(output);
  for (const [path, bytes] of files) {
    const destination = join(output, path);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, bytes, { flag: "wx" });
  }
}
