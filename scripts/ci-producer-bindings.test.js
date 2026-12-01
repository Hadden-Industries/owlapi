import { expect, test } from "@jest/globals";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { consumerRuntimeFixture } from "./consumer-runtime-fixture.mjs";
import { standalonePortabilityRuntimes } from "./consumer-runtime-matrix.mjs";
import { contractReport } from "./fixtures/owl-contract-report.mjs";
import { summarizeOwlContractExecution } from "./owl-contract-evidence.mjs";
import { summarizeJavaExecution } from "./ci-check-coverage.mjs";
import { UBUNTU } from "./ubuntu-runner.mjs";
import { CANONICAL_NODE } from "./runtime-policy.mjs";
import {
  assertQualificationRecord,
  ciQualificationSchemaVersion,
  createQualificationChecks,
  qualificationPolicySha256,
  qualifiedSourceFromOutputs,
  CI_JOB_NAMES,
} from "./ci-qualification.mjs";
import {
  assertNativeProducers,
  consumerRuntimeRole,
  projectNativeProducers,
} from "./ci-producer-bindings.mjs";
import { freshProducerQualification } from "./release-qualification-manifest.mjs";

const { matrix: runtimeMatrix } = consumerRuntimeFixture();
const hash = (value) => "sha256:" + value.repeat(64);
const context = {
  runtimeMatrix,
  runAttempt: 2,
  candidate: { id: 702, digest: hash("f") },
  packageProof: { id: 703, digest: hash("e") },
};
const staticRoles = [
  ...Object.keys(standalonePortabilityRuntimes),
  "browser_chromium",
  "browser_firefox",
  "browser_webkit",
  "owl_contract",
];
const successful = (outputs) => ({ result: "success", outputs });
function nativeOutputFixture() {
  const role = (i) => ({
    checkRunId: 1000 + i,
    attempt: 1,
    artifactId: 2000 + i,
    artifactDigest: hash("d"),
  });
  const producer_rows = runtimeMatrix.include.map(({ runner, node }, i) => ({
    runner,
    node,
    ...role(i + 100),
  }));
  return {
    candidate: successful({
      check_run_id: "1000",
      producing_attempt: "1",
      artifact_id: "702",
      artifact_digest: "f".repeat(64),
      proof_id: "703",
      proof_digest: "e".repeat(64),
    }),
    consumer_runtimes: successful({
      coverage: "retained",
      producer_rows: JSON.stringify(producer_rows),
    }),
    ...Object.fromEntries(
      staticRoles.map((key, i) => {
        const pointer = role(i + 1);
        return [
          key,
          successful({
            check_run_id: String(pointer.checkRunId),
            producing_attempt: String(pointer.attempt),
            artifact_id: String(pointer.artifactId),
            artifact_digest: pointer.artifactDigest.slice(7),
          }),
        ];
      }),
    ),
    release_dispatch: successful({ mode: "fresh" }),
    runtime_matrix: successful({ matrix: JSON.stringify(runtimeMatrix) }),
  };
}

test("fresh and FULL CI share exactly one native pointer per role for a permuted matrix and earlier original attempts", () => {
  const needs = nativeOutputFixture();
  const map = projectNativeProducers(needs, context);
  expect(Object.keys(map)).toHaveLength(
    1 + staticRoles.length + runtimeMatrix.include.length,
  );
  needs.consumer_runtimes.outputs.producer_rows = JSON.stringify(
    JSON.parse(needs.consumer_runtimes.outputs.producer_rows).reverse(),
  );
  expect(projectNativeProducers(needs, context)).toEqual(map);
  const fresh = freshProducerQualification(needs, context);
  expect(fresh.nativeProducers).toEqual(map);
  expect(fresh.qualification.candidate.outputs).toEqual({
    artifact_id: "702",
    artifact_digest: "f".repeat(64),
    proof_id: "703",
    proof_digest: "e".repeat(64),
  });
  expect(fresh.qualification.consumer_runtimes).toEqual(
    successful({ coverage: "retained" }),
  );
  expect(fresh.qualification.browser_webkit.outputs).toEqual({});
  expect(fresh.qualification.runtime_matrix).toEqual(needs.runtime_matrix);
  expect(fresh.qualification.release_dispatch).toEqual(needs.release_dispatch);
});

test("incomplete, substituted, duplicated and invalid typed native producer coordinates cannot enter either receipt", () => {
  for (const change of [
    (n) => {
      n.browser_chromium.result = "skipped";
    },
    (n) => {
      n.browser_chromium.outputs.producing_attempt = "3";
    },
    (n) => {
      n.browser_chromium.outputs.artifact_id = n.candidate.outputs.proof_id;
    },
    (n) => {
      n.browser_firefox.outputs.check_run_id = n.candidate.outputs.check_run_id;
    },
    (n) => {
      n.candidate.outputs.proof_id = n.candidate.outputs.artifact_id;
    },
    (n) => {
      n.owl_contract.outputs.check_run_id = "01";
    },
    (n) => {
      delete n.portability_windows_node_26.outputs.artifact_digest;
    },
    (n) => {
      n.consumer_runtimes.outputs.producer_rows = "[]";
    },
  ]) {
    const needs = nativeOutputFixture();
    change(needs);
    expect(() => projectNativeProducers(needs, context)).toThrow();
  }
  for (const change of [
    (rows) => {
      rows[0].node = [rows[0].node];
    },
    (rows) => {
      rows[0].checkRunId = rows[1].checkRunId;
    },
    (rows) => {
      rows[1] = rows[0];
    },
    (rows) => {
      rows[0].runner = "another-runner";
    },
    (rows) => {
      rows[0].attempt = 0;
    },
    (rows) => {
      rows[0].artifactDigest = "f".repeat(64);
    },
    (rows) => {
      rows[0].extra = 0;
    },
  ]) {
    const needs = nativeOutputFixture();
    const rows = JSON.parse(needs.consumer_runtimes.outputs.producer_rows);
    change(rows);
    needs.consumer_runtimes.outputs.producer_rows = JSON.stringify(rows);
    expect(() => projectNativeProducers(needs, context)).toThrow();
  }
  const map = projectNativeProducers(nativeOutputFixture(), context);
  delete map[
    consumerRuntimeRole(
      runtimeMatrix.include[0].runner,
      runtimeMatrix.include[0].node,
    )
  ];
  expect(() => assertNativeProducers(map, context)).toThrow();
});

test("v7 requires the direct map and v6 can only replay under a known historical CI workflow", () => {
  const former = "d39ad77108bb38dd28450ef156e20599b917e388";
  const current = "a".repeat(40);
  expect(ciQualificationSchemaVersion(former)).toBe(6);
  expect(ciQualificationSchemaVersion(current)).toBe(7);
  const identity = { runId: 100, runAttempt: 1, commit: "b".repeat(40) };
  const native = projectNativeProducers(nativeOutputFixture(), context);
  const report = JSON.parse(
    readFileSync(new URL("./fixtures/ci-java-jest-live.json", import.meta.url)),
  );
  for (const suite of report.testResults) suite.name = resolve(suite.name);
  const evidence = {
    java: summarizeJavaExecution(report, identity),
    owl_contract: summarizeOwlContractExecution(
      contractReport(identity),
      identity,
    ),
  };
  const host = {
    os: "Linux",
    architecture: "X64",
    image: UBUNTU.image,
    imageVersion: "20261201.1",
    node: "v" + CANONICAL_NODE,
  };
  const subject = {
    runId: identity.runId,
    runAttempt: context.runAttempt,
    host,
    snapshot: {
      commit: identity.commit,
      workflow: current,
      tree: "a".repeat(40),
      parents: ["a".repeat(40), "d".repeat(40)],
    },
  };
  for (const schemaVersion of [6, 7]) {
    const policySha256 = qualificationPolicySha256(
      runtimeMatrix,
      schemaVersion,
    );
    const record = {
      schemaVersion,
      role: "PR",
      mode: "FULL",
      sourceMode: "FULL",
      repository: "Hadden-Industries/owlapi",
      repositoryId: 42,
      ...subject,
      snapshot: {
        ...subject.snapshot,
        workflow: schemaVersion === 7 ? current : former,
      },
      pullRequest: 31,
      recordedAt: "2026-12-01T10:00:00Z",
      candidate: context.candidate,
      packageProof: context.packageProof,
      policySha256,
      checks: createQualificationChecks({
        context: subject,
        evidence,
        role: "PR",
        policySha256,
      }),
      source: null,
      javaReference: null,
      ...(schemaVersion === 7
        ? { nativeProducers: native }
        : { jobs: CI_JOB_NAMES }),
    };
    const check = () =>
      assertQualificationRecord(record, policySha256, {
        schemaVersion,
        runtimeMatrix,
      });
    expect(check()).toBe(record);
    const outputs = {
      qualification: JSON.stringify(record),
      source_run_id: String(record.runId),
      source_run_attempt: String(record.runAttempt),
      source_commit: record.snapshot.commit,
      candidate_artifact_id: String(record.candidate.id),
      candidate_artifact_digest: record.candidate.digest,
      source_receipt_id: "8801",
      source_receipt_digest: hash("1"),
    };
    const verified = qualifiedSourceFromOutputs(
      outputs,
      runtimeMatrix,
      record.snapshot.workflow,
    );
    expect(verified).toEqual(record);
    expect(qualifiedSourceFromOutputs(outputs, runtimeMatrix)).toEqual(record);
    expect(() =>
      qualifiedSourceFromOutputs(outputs, runtimeMatrix, "d".repeat(40)),
    ).toThrow("workflow differs");
    expect(() =>
      qualifiedSourceFromOutputs(
        { ...outputs, source_run_attempt: "4" },
        runtimeMatrix,
      ),
    ).toThrow("original FULL source");
    if (schemaVersion === 6) record.snapshot.workflow = current;
    else delete record.nativeProducers;
    expect(check).toThrow();
  }
});
