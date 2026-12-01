/** Compact semantic producer roles issued by native GitHub Actions job outputs. */
import assert from "node:assert/strict";
import { readControllerBlob } from "./release-controller-blob.mjs";
import { sha256Buffer } from "./release-file-utils.mjs";

import {
  standalonePortabilityRuntimes,
  validateFrozenMatrix,
} from "./consumer-runtime-matrix.mjs";

// The two writers that emitted fresh graph-specific qualifications before native role bindings.
const previousReleaseWriters = new Set([
  "dfdf86ac1cefeb4755f049df32ef643d9f54773399543f30f44a695758933d22",
  "29d6902ccba63f5a64efdd2baa4aac7a0b1c638172e17e4b9edeb7e75b8df04b",
]);
export function releaseUsesDirectProducers(
  controller,
  readBlob = readControllerBlob,
) {
  return !previousReleaseWriters.has(
    sha256Buffer(
      readBlob(controller, "scripts/release-qualification-manifest.mjs"),
    ),
  );
}
export const consumerRuntimeRole = (runner, node) =>
  "consumer_runtime/" + runner + "/" + node;
const standalone = [
  ...Object.keys(standalonePortabilityRuntimes),
  "browser_chromium",
  "browser_firefox",
  "browser_webkit",
  "owl_contract",
];
const pointerKeys = ["checkRunId", "attempt", "artifactId", "artifactDigest"];
const digest = /^sha256:[a-f0-9]{64}$/u;
const positive = (value) => Number.isSafeInteger(value) && value > 0;
const exactKeys = (value, keys) => {
  assert.ok(value && typeof value === "object" && !Array.isArray(value));
  assert.deepEqual(
    Object.keys(value).sort(),
    [...keys].sort(),
    "Unexpected or missing native producer roles or fields",
  );
};

export function assertNativeProducers(
  map,
  { runtimeMatrix, runAttempt, candidate, packageProof },
) {
  const lanes = validateFrozenMatrix(runtimeMatrix).include.map(
    ({ runner, node }) => consumerRuntimeRole(runner, node),
  );
  exactKeys(map, ["candidate", ...standalone, ...lanes]);
  assert.ok(positive(runAttempt), "Invalid qualification attempt");
  const checks = new Set();
  const artifacts = new Set();
  function addArtifact(id, hash) {
    assert.ok(
      positive(id) &&
        typeof hash === "string" &&
        digest.test(hash) &&
        !artifacts.has(id),
      "Missing, invalid or repeated native artifact",
    );
    artifacts.add(id);
  }
  addArtifact(candidate?.id, candidate?.digest);
  addArtifact(packageProof?.id, packageProof?.digest);
  for (const [role, pointer] of Object.entries(map)) {
    exactKeys(
      pointer,
      role === "candidate" ? ["checkRunId", "attempt"] : pointerKeys,
    );
    assert.ok(
      positive(pointer.checkRunId) && !checks.has(pointer.checkRunId),
      "Missing or repeated native check run",
    );
    assert.ok(
      positive(pointer.attempt) && pointer.attempt <= runAttempt,
      "Native producer attempt outside original run",
    );
    checks.add(pointer.checkRunId);
    if (role !== "candidate")
      addArtifact(pointer.artifactId, pointer.artifactDigest);
  }
  return map;
}

export const nativeOutputId = (value) => {
  assert.ok(
    typeof value === "string" &&
      /^[1-9]\d*$/u.test(value) &&
      positive(Number(value)),
    "Invalid native ID output",
  );
  return Number(value);
};
function successfulOutputs(needs, job) {
  assert.equal(
    needs[job]?.result,
    "success",
    "Missing successful producer: " + job,
  );
  return needs[job].outputs;
}

export function projectNativeProducers(needs, context) {
  const producer = successfulOutputs(needs, "candidate");
  assert.deepEqual(
    [
      nativeOutputId(producer.artifact_id),
      "sha256:" + producer.artifact_digest,
    ],
    [context.candidate.id, context.candidate.digest],
  );
  assert.deepEqual(
    [nativeOutputId(producer.proof_id), "sha256:" + producer.proof_digest],
    [context.packageProof.id, context.packageProof.digest],
  );
  const map = {
    candidate: {
      checkRunId: nativeOutputId(producer.check_run_id),
      attempt: nativeOutputId(producer.producing_attempt),
    },
  };
  for (const role of standalone) {
    const row = successfulOutputs(needs, role);
    map[role] = {
      checkRunId: nativeOutputId(row.check_run_id),
      attempt: nativeOutputId(row.producing_attempt),
      artifactId: nativeOutputId(row.artifact_id),
      artifactDigest: "sha256:" + row.artifact_digest,
    };
  }
  const encoded = successfulOutputs(needs, "consumer_runtimes").producer_rows;
  assert.ok(
    typeof encoded === "string" && Buffer.byteLength(encoded) <= 64 * 1024,
    "Missing or excessive producer matrix output",
  );
  const rows = JSON.parse(encoded);
  assert.ok(
    Array.isArray(rows) && rows.length === context.runtimeMatrix.include.length,
    "Incomplete native consumer matrix",
  );
  for (const row of rows) {
    exactKeys(row, ["runner", "node", ...pointerKeys]);
    const { runner, node, ...pointer } = row;
    assert.ok(
      typeof runner === "string" && typeof node === "string",
      "Invalid consumer runtime coordinate",
    );
    const role = consumerRuntimeRole(runner, node);
    assert.ok(!Object.hasOwn(map, role), "Duplicate native consumer role");
    map[role] = pointer;
  }
  return assertNativeProducers(
    Object.fromEntries(
      Object.keys(map)
        .sort()
        .map((role) => [role, map[role]]),
    ),
    context,
  );
}
