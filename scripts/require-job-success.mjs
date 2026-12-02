import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";
import { assertCheckCoverage } from "./ci-check-coverage.mjs";
import { FROZEN_RUNTIME_MATRIX } from "./ci-qualification.mjs";
import { runtimeDigest } from "./consumer-runtime-matrix.mjs";
import {
  coverageFromNeeds,
  qualifiedSourceFromOutputs,
} from "./ci-qualification.mjs";

export const FULL_CI_JOB_IDS = Object.freeze([
  "consumer_runtimes",
  "metadata",
  "source_portable",
  "source_canonical",
  "source_json",
  "quality_windows",
  "dependency_review",
  "candidate",
  "portability_windows_node_22",
  "portability_windows_node_24",
  "portability_macos_node_22",
  "portability_macos_node_24",
  "portability_ubuntu_node_26",
  "portability_windows_node_26",
  "portability_macos_node_26",
  "browser_chromium",
  "browser_firefox",
  "browser_webkit",
  "owl_contract",
]);

/** Reuse still executes each release-specific gate, with the product graph skipped. */
export const REUSED_RELEASE_JOB_IDS = Object.freeze([
  "release_dispatch",
  "runtime_matrix",
  "release_preflight",
  "release_admission",
  "dependency_review",
  "third_party_evidence",
]);

export const REQUIRED_JOB_IDS = Object.freeze({
  ci: Object.freeze(["runtime_matrix", "verification", ...FULL_CI_JOB_IDS]),
  release: Object.freeze([
    "release_dispatch",
    "runtime_matrix",
    "consumer_runtimes",
    "release_preflight",
    "release_admission",
    "metadata",
    "source_portable",
    "source_canonical",
    "source_json",
    "quality_windows",
    "dependency_review",
    "third_party_evidence",
    "candidate",
    "portability_windows_node_22",
    "portability_windows_node_24",
    "portability_macos_node_22",
    "portability_macos_node_24",
    "portability_ubuntu_node_26",
    "portability_windows_node_26",
    "portability_macos_node_26",
    "browser_chromium",
    "browser_firefox",
    "browser_webkit",
    "owl_contract",
    "corpus_aggregate",
  ]),
});

const expectsCorpus = (needs) =>
  needs.release_dispatch?.outputs?.corpus_shadow === "true";
const corpusResult = (needs) => (expectsCorpus(needs) ? "success" : "skipped");

// The live gate adds admission without changing the historical product receipt inventory.
export const CI_AGGREGATE_JOB_IDS = Object.freeze([
  "support_designation",
  ...REQUIRED_JOB_IDS.ci,
]);

export function productCiJobResults(needs) {
  if (!needs || !Object.hasOwn(needs, "support_designation")) return needs;
  if (
    needs.support_designation?.result !== "success" ||
    needs.support_designation.outputs?.qualified !== "false"
  )
    throw new Error(
      "Product qualification requires a completed ordinary CI admission.",
    );
  const productJobs = { ...needs };
  delete productJobs.support_designation;
  return productJobs;
}

export const requireSuccessfulJobs = (workflow, needs) => {
  const required = REQUIRED_JOB_IDS[workflow];
  if (
    !required ||
    !needs ||
    typeof needs !== "object" ||
    Array.isArray(needs)
  ) {
    throw new Error("Unknown workflow or invalid GitHub needs object.");
  }
  const observed = Object.keys(needs).sort();
  const missing = required.filter((jobId) => !observed.includes(jobId));
  const unexpected = observed.filter((jobId) => !required.includes(jobId));
  const unsuccessful = required
    .filter(
      (jobId) =>
        needs[jobId]?.result !==
        (workflow === "release" && jobId === "corpus_aggregate"
          ? corpusResult(needs)
          : "success"),
    )
    .map((jobId) => `${jobId}=${needs[jobId]?.result ?? "missing"}`);
  if (missing.length || unexpected.length || unsuccessful.length) {
    throw new Error(
      `Required jobs did not close: missing=${missing.join(",") || "none"} unexpected=${unexpected.join(",") || "none"} unsuccessful=${unsuccessful.join(",") || "none"}.`,
    );
  }
  return [...required];
};

const assertCandidateContractBinding = (needs, evidence) => {
  const expected = {
    id: Number(needs.candidate?.outputs?.artifact_id),
    digest: `sha256:${needs.candidate?.outputs?.artifact_digest}`,
  };
  if (!isDeepStrictEqual(expected, evidence.candidateArtifact))
    throw new Error(
      "Installed OWL proof does not qualify the retained candidate artifact.",
    );
};

/** The live aggregate binds complete runtime reports to the admitted candidate. */
const assertRuntimeCoverage = (
  needs,
  runtimeMatrix = FROZEN_RUNTIME_MATRIX,
) => {
  if (!runtimeMatrix) return; // Synthetic non-hosted callers supply no live matrix.
  const coverage = JSON.parse(
    needs.consumer_runtimes?.outputs?.coverage ?? "null",
  );
  if (
    !coverage ||
    coverage.matrixSha256 !== runtimeDigest(runtimeMatrix) ||
    coverage.lanes !== runtimeMatrix.include.length ||
    !/^[a-f0-9]{64}$/u.test(coverage.reportsSha256) ||
    !isDeepStrictEqual(coverage.candidateArtifact, {
      id: Number(needs.candidate.outputs.artifact_id),
      digest: `sha256:${needs.candidate.outputs.artifact_digest}`,
    })
  )
    throw new Error(
      "Consumer runtime coverage does not qualify the frozen matrix and candidate.",
    );
};

export const requireCiJobs = (
  results,
  {
    eventName,
    ref,
    runId,
    runAttempt,
    sha,
    refreshedSupportAttempt,
    runtimeMatrix = FROZEN_RUNTIME_MATRIX,
    expectedWorkflow,
  } = {},
) => {
  const support = results?.support_designation;
  if (support?.outputs?.qualified === "true") {
    const outputs = support.outputs;
    const producingAttempt = Number(outputs.producing_attempt);
    const permitted =
      (eventName === "pull_request" &&
        /^refs\/pull\/[1-9]\d*\/merge$/u.test(ref)) ||
      (eventName === "push" && ref === "refs/heads/main");
    if (
      !permitted ||
      support.result !== "success" ||
      !/^[a-f0-9]{40}$/u.test(sha) ||
      outputs.candidate !== sha ||
      !/^[1-9]\d*$/u.test(outputs.artifact_id ?? "") ||
      !/^[a-f0-9]{64}$/u.test(outputs.artifact_digest ?? "") ||
      !/^[1-9]\d*$/u.test(outputs.producing_attempt ?? "") ||
      !Number.isSafeInteger(producingAttempt) ||
      !Number.isSafeInteger(runAttempt) ||
      producingAttempt > runAttempt ||
      (producingAttempt !== runAttempt &&
        refreshedSupportAttempt !== String(runAttempt)) ||
      Object.keys(results).length !== CI_AGGREGATE_JOB_IDS.length ||
      REQUIRED_JOB_IDS.ci.some((id) => results[id]?.result !== "skipped")
    )
      throw new Error(
        "Support designation CI requires its exact candidate, fresh release evidence, receipt and skipped product jobs.",
      );
    return {
      mode: "SUPPORT_DESIGNATION",
      requiredJobs: ["support_designation"],
    };
  }
  const needs = productCiJobResults(results);
  if (needs?.verification?.outputs?.reuse !== "true") {
    const requiredJobs = requireSuccessfulJobs("ci", needs);
    // The receipt writer also binds these reports to its actual Git snapshot.
    const evidence = coverageFromNeeds(needs, {
      runId,
      runAttempt,
      commit: sha,
    });
    assertCandidateContractBinding(needs, evidence.owl_contract);
    assertRuntimeCoverage(needs, runtimeMatrix);
    return { mode: "FULL", requiredJobs };
  }
  const source = needs.verification.outputs;
  if (
    eventName !== "push" ||
    ref !== "refs/heads/main" ||
    needs.verification.result !== "success" ||
    !/^[1-9][0-9]*$/u.test(source.source_run_id ?? "") ||
    !/^[1-9][0-9]*$/u.test(source.source_run_attempt ?? "") ||
    !/^[a-f0-9]{40}$/u.test(source.source_commit ?? "") ||
    !/^[1-9][0-9]*$/u.test(source.candidate_artifact_id ?? "") ||
    !/^sha256:[a-f0-9]{64}$/u.test(source.candidate_artifact_digest ?? "") ||
    Object.keys(needs).length !== REQUIRED_JOB_IDS.ci.length ||
    FULL_CI_JOB_IDS.some((id) => needs[id]?.result !== "skipped") ||
    needs.runtime_matrix?.result !== "success"
  ) {
    throw new Error(
      "CI reuse requires verified main-push evidence and the exact skipped full-job inventory.",
    );
  }
  qualifiedSourceFromOutputs(source, runtimeMatrix, expectedWorkflow);
  return {
    mode: "REUSED",
    source,
    requiredJobs: ["runtime_matrix", "verification"],
    reusedJobs: [...FULL_CI_JOB_IDS],
  };
};

export const requireReleaseJobs = (
  needs,
  { runId, runAttempt, sha, mode = "fresh" },
) => {
  if (needs && expectsCorpus(needs)) {
    const descriptor = needs.corpus_aggregate?.outputs;
    if (
      !/^[1-9]\d*$/u.test(descriptor?.artifact_id ?? "") ||
      !/^[0-9a-f]{64}$/u.test(descriptor?.artifact_digest ?? "")
    )
      throw new Error(
        "Requested corpus qualification lacks its authenticated descriptor.",
      );
  }
  if (mode === "reuse") {
    if (!needs || Object.keys(needs).length !== REQUIRED_JOB_IDS.release.length)
      throw new Error("Incomplete release reuse job inventory.");
    for (const job of REQUIRED_JOB_IDS.release) {
      const expected =
        job === "corpus_aggregate"
          ? corpusResult(needs)
          : REUSED_RELEASE_JOB_IDS.includes(job)
            ? "success"
            : "skipped";
      if (needs[job]?.result !== expected)
        throw new Error(`Release reuse requires ${job}=${expected}.`);
    }
    const selection = needs.release_admission.outputs;
    const evidence = JSON.parse(selection?.evidence ?? "null");
    if (selection?.mode !== "reuse" || evidence?.landed?.commit !== sha)
      throw new Error(
        "Release reuse requires admitted evidence for this landed commit.",
      );
    return { requiredJobs: [...REUSED_RELEASE_JOB_IDS], evidence };
  }
  if (!["fresh", "legacy"].includes(mode))
    throw new Error("Unknown release qualification mode.");
  const requiredJobs = requireSuccessfulJobs("release", needs);
  const java = JSON.parse(needs.source_canonical.outputs.coverage);
  if (
    !Number.isSafeInteger(java.runAttempt) ||
    java.runAttempt < 1 ||
    java.runAttempt > runAttempt
  )
    throw new Error("Java producing attempt is outside this release run.");
  assertCheckCoverage(java, "java", {
    runId,
    runAttempt: java.runAttempt,
    commit: sha,
  });
  const evidence = JSON.parse(needs.owl_contract.outputs.coverage);
  if (
    !Number.isSafeInteger(evidence.runAttempt) ||
    evidence.runAttempt < 1 ||
    evidence.runAttempt > runAttempt
  )
    throw new Error(
      "OWL contract producing attempt is outside this release run.",
    );
  assertCheckCoverage(evidence, "owl_contract", {
    runId,
    runAttempt: evidence.runAttempt,
    commit: sha,
  });
  assertCandidateContractBinding(needs, evidence);
  assertRuntimeCoverage(needs);
  return { requiredJobs };
};

const valueAfter = (name) => {
  const index = process.argv.indexOf(name);
  if (index === -1 || !process.argv[index + 1]) {
    throw new Error(`Missing required ${name} argument.`);
  }
  return process.argv[index + 1];
};

const main = () => {
  const workflow = valueAfter("--workflow");
  const rawNeeds = process.env.REQUIRED_JOB_RESULTS_JSON;
  if (!rawNeeds) {
    throw new Error("REQUIRED_JOB_RESULTS_JSON is required.");
  }
  const needs = JSON.parse(rawNeeds);
  if (
    !FROZEN_RUNTIME_MATRIX &&
    (workflow !== "ci" ||
      needs?.support_designation?.outputs?.qualified !== "true")
  )
    throw new Error(
      "Hosted product aggregation requires the frozen runtime matrix.",
    );
  const mode = needs.release_admission?.outputs?.mode ?? "invalid";
  const expectedWorkflow =
    workflow === "ci" && needs.verification?.outputs?.reuse === "true"
      ? execFileSync(
          "git",
          [
            "--no-replace-objects",
            "--no-lazy-fetch",
            "rev-parse",
            "--verify",
            "HEAD:.github/workflows/ci.yml",
          ],
          {
            encoding: "utf8",
            windowsHide: true,
            timeout: 10000,
          },
        ).trim()
      : undefined;
  const accepted =
    workflow === "ci"
      ? requireCiJobs(needs, {
          expectedWorkflow,
          eventName: process.env.GITHUB_EVENT_NAME,
          ref: process.env.GITHUB_REF,
          runId: Number(process.env.GITHUB_RUN_ID),
          runAttempt: Number(process.env.GITHUB_RUN_ATTEMPT),
          sha: process.env.GITHUB_SHA,
          refreshedSupportAttempt: process.env.SUPPORT_REFRESHED_ATTEMPT,
        })
      : requireReleaseJobs(needs, {
          runId: Number(process.env.GITHUB_RUN_ID),
          runAttempt: Number(process.env.GITHUB_RUN_ATTEMPT),
          sha: process.env.GITHUB_SHA,
          mode,
        });
  process.stdout.write(
    `${JSON.stringify({ workflow, result: "PASS", ...accepted }, null, 2)}\n`,
  );
};

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  main();
}
