import { describe, expect, test } from "@jest/globals";

import {
  REQUIRED_JOB_IDS,
  requireCiJobs,
  requireSuccessfulJobs,
  requireReleaseJobs,
} from "./require-job-success.mjs";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { summarizeJavaExecution } from "./ci-check-coverage.mjs";
import { summarizeOwlContractExecution } from "./owl-contract-evidence.mjs";
import { contractReport } from "./fixtures/owl-contract-report.mjs";

const successfulNeeds = (workflow) =>
  Object.fromEntries(
    REQUIRED_JOB_IDS[workflow].map((jobId) => [
      jobId,
      {
        result: jobId === "corpus_aggregate" ? "skipped" : "success",
        outputs: {},
      },
    ]),
  );

describe("required workflow aggregation", () => {
  test.each([
    ["pull_request", "refs/pull/201/merge"],
    ["push", "refs/heads/main"],
  ])("admits a support-only %s from its separate receipt", (eventName, ref) => {
    const sha = "c".repeat(40);
    const needs = successfulNeeds("ci");
    for (const job of Object.values(needs)) job.result = "skipped";
    needs.support_designation = {
      result: "success",
      outputs: {
        qualified: "true",
        candidate: sha,
        producing_attempt: "2",
        artifact_id: "731",
        artifact_digest: "7".repeat(64),
      },
    };
    const context = { eventName, ref, sha, runAttempt: 2 };
    expect(requireCiJobs(needs, context)).toEqual({
      mode: "SUPPORT_DESIGNATION",
      requiredJobs: ["support_designation"],
    });
    const aggregate = execFileSync(
      process.execPath,
      [
        fileURLToPath(new URL("./require-job-success.mjs", import.meta.url)),
        "--workflow",
        "ci",
      ],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          GITHUB_EVENT_NAME: eventName,
          GITHUB_REF: ref,
          GITHUB_SHA: sha,
          GITHUB_RUN_ATTEMPT: "2",
          OWLAPI_RUNTIME_MATRIX: "",
          REQUIRED_JOB_RESULTS_JSON: JSON.stringify(needs),
        },
      },
    );
    expect(JSON.parse(aggregate)).toEqual({
      workflow: "ci",
      result: "PASS",
      mode: "SUPPORT_DESIGNATION",
      requiredJobs: ["support_designation"],
    });
    for (const fault of [
      "foreign-candidate",
      "missing-proof",
      "failed-job",
      "missing-product-job",
    ]) {
      const changed = structuredClone(needs);
      if (fault === "foreign-candidate")
        changed.support_designation.outputs.candidate = "a".repeat(40);
      if (fault === "missing-proof")
        delete changed.support_designation.outputs.artifact_id;
      if (fault === "failed-job")
        changed.support_designation.result = "failure";
      if (fault === "missing-product-job") delete changed.candidate;
      expect(() => requireCiJobs(changed, context)).toThrow();
    }
    expect(() =>
      requireCiJobs(needs, { ...context, eventName: "workflow_dispatch" }),
    ).toThrow();

    expect(() => requireCiJobs(needs, { ...context, runAttempt: 1 })).toThrow(
      "fresh release evidence",
    );
    const rerun = { ...context, runAttempt: 3 };
    expect(() => requireCiJobs(needs, rerun)).toThrow("fresh release evidence");
    expect(() =>
      requireCiJobs(needs, { ...rerun, refreshedSupportAttempt: "2" }),
    ).toThrow("fresh release evidence");
    expect(
      requireCiJobs(needs, { ...rerun, refreshedSupportAttempt: "3" }).mode,
    ).toBe("SUPPORT_DESIGNATION");
  });

  test("a release reuse verdict accepts only the original CI route and successful release obligations", () => {
    const needs = successfulNeeds("release");
    const required = [
      "release_dispatch",
      "runtime_matrix",
      "release_preflight",
      "release_admission",
      "dependency_review",
      "third_party_evidence",
    ];
    for (const [job, detail] of Object.entries(needs)) {
      detail.result = required.includes(job) ? "success" : "skipped";
    }
    needs.release_admission = {
      result: "success",
      outputs: {
        mode: "reuse",
        evidence: JSON.stringify({ landed: { commit: "c".repeat(40) } }),
      },
    };
    expect(
      requireReleaseJobs(needs, { mode: "reuse", sha: "c".repeat(40) })
        .requiredJobs,
    ).toEqual(required);
    needs.third_party_evidence.result = "skipped";
    expect(() =>
      requireReleaseJobs(needs, { mode: "reuse", sha: "c".repeat(40) }),
    ).toThrow(/third_party_evidence/u);
    needs.third_party_evidence.result = "success";
    needs.candidate.result = "success";
    expect(() =>
      requireReleaseJobs(needs, { mode: "reuse", sha: "c".repeat(40) }),
    ).toThrow(/candidate/u);
  });
  test("release requires complete current Java parity as well as installed OWL proof", () => {
    const identity = { runId: 100, runAttempt: 2, commit: "c".repeat(40) };
    const native = JSON.parse(
      readFileSync(
        new URL("./fixtures/ci-java-jest-live.json", import.meta.url),
        "utf8",
      ),
    );
    for (const suite of native.testResults) suite.name = resolve(suite.name);
    const java = summarizeJavaExecution(native, identity);
    const owl = summarizeOwlContractExecution(
      contractReport(identity, { workflow: "Release" }),
      identity,
      "Release",
    );
    const needs = successfulNeeds("release");
    needs.candidate.outputs = {
      artifact_id: "702",
      artifact_digest: "f".repeat(64),
    };
    needs.owl_contract.outputs.coverage = JSON.stringify(owl);
    needs.source_canonical.outputs.coverage = JSON.stringify(java);
    const execution = {
      runId: identity.runId,
      runAttempt: identity.runAttempt,
      sha: identity.commit,
    };
    expect(requireReleaseJobs(needs, execution).requiredJobs).toEqual(
      REQUIRED_JOB_IDS.release,
    );
    for (const fault of ["missing", "stale", "partial", "future"]) {
      const changed = structuredClone(java);
      if (fault === "stale") changed.commit = "a".repeat(40);
      if (fault === "partial") changed.tests.passed -= 1;
      if (fault === "future") changed.runAttempt = 3;
      needs.source_canonical.outputs.coverage =
        fault === "missing" ? undefined : JSON.stringify(changed);
      expect(() => requireReleaseJobs(needs, execution)).toThrow();
    }
  });
  test.each(["ci", "release"])(
    "requires successful Windows source quality in %s",
    (workflow) => {
      for (const result of ["failure", "cancelled", "skipped", "missing"]) {
        const needs = successfulNeeds(workflow);
        expect(needs.quality_windows).toEqual(
          expect.objectContaining({ result: "success" }),
        );
        if (result === "missing") delete needs.quality_windows;
        else needs.quality_windows.result = result;
        expect(() => requireSuccessfulJobs(workflow, needs)).toThrow(
          /quality_windows/,
        );
      }
    },
  );

  test("adds evidence closure to releases without slowing ordinary CI", () => {
    expect(REQUIRED_JOB_IDS.release).toContain("third_party_evidence");
    expect(REQUIRED_JOB_IDS.ci).not.toContain("third_party_evidence");
  });

  test("requested hosted corpus production must succeed and expose the exact descriptor", () => {
    const needs = successfulNeeds("release");
    needs.release_dispatch.outputs.corpus_shadow = "true";
    expect(() => requireSuccessfulJobs("release", needs)).toThrow(
      /corpus_aggregate/,
    );
    needs.corpus_aggregate.result = "success";
    expect(() => requireReleaseJobs(needs, {})).toThrow(
      "authenticated descriptor",
    );
    needs.corpus_aggregate.outputs = {
      artifact_id: "50",
      artifact_digest: "a".repeat(64),
    };
    expect(requireSuccessfulJobs("release", needs)).toContain(
      "corpus_aggregate",
    );
  });

  test.each(["ci", "release"])(
    "accepts the complete successful %s inventory",
    (workflow) => {
      expect(
        requireSuccessfulJobs(workflow, successfulNeeds(workflow)),
      ).toEqual(REQUIRED_JOB_IDS[workflow]);
    },
  );

  test("rejects missing, skipped, and unexpected jobs", () => {
    const needs = successfulNeeds("ci");
    delete needs.metadata;
    needs.browser_firefox.result = "skipped";
    needs.unregistered = { result: "success" };

    expect(() => requireSuccessfulJobs("ci", needs)).toThrow(
      /missing=metadata.*unexpected=unregistered.*browser_firefox=skipped/u,
    );
  });
});
