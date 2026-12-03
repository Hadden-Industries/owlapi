import { assertNativeProducers } from "./ci-producer-bindings.mjs";
import { UBUNTU } from "./ubuntu-runner.mjs";
import { projectRuntimeText } from "./runtime-policy.mjs";
import artifactTransportPolicy from "../docs/release/artifact-transport-policy.json" with { type: "json" };
import artifactTransportBuild from "../.github/actions/retain-artifact/dist/build.json" with { type: "json" };
import {
  validateFrozenMatrix,
  runtimeDigest,
} from "./consumer-runtime-matrix.mjs";
export const FROZEN_RUNTIME_MATRIX = process.env.OWLAPI_RUNTIME_MATRIX
  ? validateFrozenMatrix(JSON.parse(process.env.OWLAPI_RUNTIME_MATRIX))
  : null;
/** Versioned CI qualification and direct execution lineage. No selective state is admitted. */
import { isDeepStrictEqual } from "node:util";
import {
  assertJavaReferenceState,
  JAVA_REFERENCE_POLICY,
  JAVA_REFERENCE_POLICY_SHA256,
} from "./java-reference-state.mjs";
import {
  assertCheckCoverage,
  evidenceFingerprint,
  JAVA_LIVE_INVENTORY,
} from "./ci-check-coverage.mjs";
import { OWL_CONTRACT_INVENTORY_SHA256 } from "./owl-contract-evidence.mjs";

export const CI_JOB_NAMES = Object.freeze({
  runtime_matrix: "CI / frozen consumer matrix",
  consumer_runtimes: "CI / complete consumer qualification",
  verification: "CI / verification strategy",
  metadata: "CI / metadata",
  source_portable: projectRuntimeText(
    "CI / Ubuntu / portable source / Node {{runtime:canonicalNode}}",
  ),
  source_canonical: projectRuntimeText(
    "CI / Ubuntu / canonical source / Node {{runtime:canonicalNode}}",
  ),
  source_json: projectRuntimeText(
    "CI / Ubuntu / JSON source / Node {{runtime:canonicalNode}}",
  ),
  quality_windows: "CI / Windows / quality tools",
  dependency_review: "CI / dependency review",
  candidate: "CI / retained candidate",
  portability_windows_node_22: projectRuntimeText(
    "CI / Windows / Node {{runtime:node.22}}",
  ),
  portability_windows_node_24: projectRuntimeText(
    "CI / Windows / Node {{runtime:node.24}}",
  ),
  portability_macos_node_22: projectRuntimeText(
    "CI / macOS / Node {{runtime:node.22}}",
  ),
  portability_macos_node_24: projectRuntimeText(
    "CI / macOS / Node {{runtime:node.24}}",
  ),
  portability_ubuntu_node_26: projectRuntimeText(
    "CI / Ubuntu / retained package / Node {{runtime:node.26}}",
  ),
  portability_windows_node_26: projectRuntimeText(
    "CI / Windows / Node {{runtime:node.26}}",
  ),
  portability_macos_node_26: projectRuntimeText(
    "CI / macOS / Node {{runtime:node.26}}",
  ),
  browser_chromium: "CI / browser / Chromium",
  browser_firefox: "CI / browser / Firefox",
  browser_webkit: "CI / browser / WebKit",
  owl_contract: "CI / installed OWL contract",
  required: "CI / required",
});
/** Historical schema-6 receipts use this hosted inventory. Current receipts
 * bind their producers by native check run ID, including jobs in called workflows. */
export const hostedCiJobNames = (
  mode = "FULL",
  runtimeMatrix = FROZEN_RUNTIME_MATRIX,
) =>
  mode === "REUSED"
    ? Object.values(CI_JOB_NAMES)
    : Object.entries(CI_JOB_NAMES).flatMap(([id, name]) =>
        id === "consumer_runtimes"
          ? [
              name + " / Complete",
              ...(runtimeMatrix?.include ?? []).map(
                ({ runner, node }) =>
                  name + " / Consumer / " + runner + " / Node " + node,
              ),
            ]
          : [id === "candidate" ? name + " / Produce" : name],
      );
export const CHECK_JOBS = Object.freeze({
  java: "source_canonical",
  owl_contract: "owl_contract",
});
const id = (value) => Number.isSafeInteger(value) && value > 0;
const sha = (value) =>
  typeof value === "string" && /^[a-f0-9]{40}$/u.test(value);
const digest = (value) =>
  typeof value === "string" && /^sha256:[a-f0-9]{64}$/u.test(value);
const fact = (condition, message) => {
  if (!condition) throw new Error(message);
};
const closed = (value, keys) =>
  value &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  isDeepStrictEqual(Object.keys(value).sort(), [...keys].sort());

// Closed set of CI workflow blobs from the introduction of receipt schema 6 (9a6195ce)
// through the last v6 writer (3dee3663). Authenticate the workflow blob against the tested
// Git tree before granting authority to any record, including legacy replay.
const schema6Workflows = new Set([
  "d39ad77108bb38dd28450ef156e20599b917e388",
  "cb4f7d740ed083d79b3b0aaf0b65c458c4be0195",
  "f12598702cf5280a1abe6f3126807a5f714955a1",
  "ee3aa02d91753f16f3dbfe7da7f7aef14ee3de8d",
  "545c08739a419b4a5d5ce9db802a9c67213c07e8",
  "16c70d6094bfba03a6c3fd44360971adec676294",
  "eb233b0253e92623479c7110f58e8ca0b98ac04e",
  "bb16875c54c6cea8b1b894a1dead7a8cce9c96d3",
  "84744baea697c5362bd8a5a0d7c36221e7874e48",
  "c9583321127bd88b638784959229935e96be4d2a",
  "532543766fb1e83e267503850de01dd8d89ec5da",
  "2592f870e6590e1c6b3689735c31e85ebc1f6d0c",
  "6c1f5d77615a6c33848d48e22c11940b00c67aca",
  "67a28bbb94fcdf67b8e83a48072e6cf0ff688706",
  "23a5b7eeb32dcecf8657468ee5e6fa52b04a4784",
  "5c426ad7ac06b71fb1491d092f87f237927aa588",
  "929359165ddb276b5bd7c4ffaae83ca6798a7d8f",
  "78f0944caa87824460d5bd41964838269bf535c4",
  "946cae7e65514a34e2c3cb73c76348d99596e295",
  "074f0c9893e0e4eaeb8c3d971e4ee70b0470a810",
  "60b886e421bfffbb0d1d9e36567ccaa35ea754e7",
  "516df3104a5cbd2a3fdcd8a4f782fed79dd796ad",
  "bd2fce8a94812558ecd9c9ea037fb85770031fe8",
  "ab3945918963f43f1fcf59adceb6a0bff96355fc",
  "c9c58bfcb4ce6f4d0694f024221530484e0719ad",
]);
export function ciQualificationSchemaVersion(workflow) {
  fact(sha(workflow), "Invalid producing CI workflow blob");
  return schema6Workflows.has(workflow) ? 6 : 7;
}

/** All tracked bytes and supported collector inputs bind FULL coverage. External input
 * equivalence and independent selection authority are deliberately unproved;
 * this policy cannot authorize an omitted integration.
 */
const qualificationPolicy = (runtimeMatrix, schemaVersion = 7) => ({
  version: schemaVersion === 6 ? 12 : 13,
  producerPackageProofVersion: 2,
  documentationContract: "owlapi-release-documentation-v1",
  collectorImageCompatibility: "SUPPORTED_OS_ARCH_RUNTIME_RETAINED_BUILD",
  artifactTransportSha256: evidenceFingerprint({
    policy: artifactTransportPolicy,
    build: artifactTransportBuild,
  }),
  runtimeMatrixSha256: runtimeMatrix ? runtimeDigest(runtimeMatrix) : null,
  mode: "FULL_ONLY",
  selectiveExecution: false,
  javaReferenceReuse: JAVA_REFERENCE_POLICY.enabled,
  javaReferencePolicySha256: JAVA_REFERENCE_POLICY_SHA256,
  externalInputEquivalence: "UNPROVEN",
  inventorySha256: evidenceFingerprint({
    java: JAVA_LIVE_INVENTORY,
    owl_contract: OWL_CONTRACT_INVENTORY_SHA256,
  }),
});
export const QUALIFICATION_POLICY = Object.freeze(
  qualificationPolicy(FROZEN_RUNTIME_MATRIX),
);
export const QUALIFICATION_POLICY_SHA256 =
  evidenceFingerprint(QUALIFICATION_POLICY);
export const qualificationPolicySha256 = (runtimeMatrix, schemaVersion = 7) => {
  fact([6, 7].includes(schemaVersion), "Unsupported CI qualification schema");
  return evidenceFingerprint(qualificationPolicy(runtimeMatrix, schemaVersion));
};
/** Collector provenance is separate from the environments of the producing jobs. */
export const validQualificationHost = (host) =>
  closed(host, ["os", "architecture", "image", "imageVersion", "node"]) &&
  host.os === "Linux" &&
  host.architecture === "X64" &&
  host.image === UBUNTU.image &&
  /^\d{8}\.\d+(?:\.\d+)?$/u.test(host.imageVersion ?? "") &&
  host.node === projectRuntimeText("v{{runtime:canonicalNode}}");

/** Only an incidental collector image build may differ; retain both observations. */
export const compatibleQualificationHosts = (original, current) =>
  validQualificationHost(original) &&
  validQualificationHost(current) &&
  ["os", "architecture", "image", "node"].every(
    (field) => original[field] === current[field],
  );

/** Reconstruct expected typed states and identities rather than trust SUCCESS alone. */
export const createQualificationChecks = ({
  context,
  evidence,
  role,
  original = null,
  policySha256 = QUALIFICATION_POLICY_SHA256,
}) => {
  const result = {};
  for (const [check, job] of Object.entries(CHECK_JOBS)) {
    const execution = original ?? {
      role,
      runId: context.runId,
      runAttempt: context.runAttempt,
      commit: context.snapshot.commit,
    };
    const producingAttempt = evidence[check]?.runAttempt;
    fact(
      id(producingAttempt) && producingAttempt <= execution.runAttempt,
      "Check producing attempt is outside its qualified workflow run.",
    );
    const origin = { ...execution, runAttempt: producingAttempt };
    const observed = assertCheckCoverage(evidence[check], check, origin);
    result[check] = {
      applicability: original ? "UNCHANGED_INPUTS" : "REQUIRED",
      execution: original ? "NOT_RUN" : "SUCCESS",
      proof: original ? "ORIGINAL_EXECUTION_VERIFIED" : "CURRENT_EXECUTION",
      reason: original ? "MERGE_EQUIVALENT" : "FULL_REQUIRED",
      policySha256,
      inputs: {
        trackedTree: context.snapshot.tree,
        hostSha256: evidenceFingerprint(original?.host ?? context.host),
        externalEquivalence: "UNPROVEN",
      },
      evidence: observed,
      original: {
        role: origin.role,
        runId: origin.runId,
        runAttempt: origin.runAttempt,
        commit: origin.commit,
        job,
      },
    };
  }
  return result;
};

/** Current FULL executions retain the producer bindings once. Reused main receipts point to the original FULL PR receipt. */
export const assertQualificationRecord = (
  record,
  policySha256 = QUALIFICATION_POLICY_SHA256,
  { schemaVersion = 7, runtimeMatrix = FROZEN_RUNTIME_MATRIX } = {},
) => {
  const direct = schemaVersion === 7;
  fact(
    ciQualificationSchemaVersion(record?.snapshot?.workflow) ===
      schemaVersion && record.schemaVersion === schemaVersion,
    "Qualification schema differs from its producing CI workflow",
  );
  fact(
    closed(record, [
      "schemaVersion",
      "role",
      "mode",
      "sourceMode",
      "repository",
      "repositoryId",
      "runId",
      "runAttempt",
      "pullRequest",
      "recordedAt",
      "snapshot",
      "host",
      ...(direct
        ? record.mode === "FULL"
          ? ["nativeProducers"]
          : []
        : ["jobs"]),
      "candidate",
      "packageProof",
      "policySha256",
      "checks",
      "source",
      "javaReference",
    ]),
    "Qualification record has an invalid closed schema.",
  );
  fact(
    ["PR", "MAIN"].includes(record.role) &&
      ["FULL", "REUSED"].includes(record.mode) &&
      record.sourceMode === "FULL" &&
      (record.mode !== "REUSED" || record.role === "MAIN") &&
      /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u.test(record.repository ?? "") &&
      id(record.repositoryId) &&
      id(record.runId) &&
      id(record.runAttempt) &&
      (record.role === "PR"
        ? id(record.pullRequest)
        : record.pullRequest === null) &&
      Number.isFinite(Date.parse(record.recordedAt)) &&
      record.policySha256 === policySha256 &&
      (direct || isDeepStrictEqual(record.jobs, CI_JOB_NAMES)) &&
      closed(record.snapshot, ["commit", "tree", "workflow", "parents"]) &&
      [
        record.snapshot.commit,
        record.snapshot.tree,
        record.snapshot.workflow,
      ].every(sha) &&
      Array.isArray(record.snapshot.parents) &&
      record.snapshot.parents.length <= 2 &&
      record.snapshot.parents.every(sha) &&
      (record.role !== "PR" || record.snapshot.parents.length === 2) &&
      validQualificationHost(record.host) &&
      closed(record.candidate, ["id", "digest"]) &&
      id(record.candidate.id) &&
      digest(record.candidate.digest),
    "Qualification record has unsupported state, inputs or execution identity.",
  );
  fact(
    closed(record.packageProof, ["id", "digest"]) &&
      id(record.packageProof.id) &&
      record.packageProof.id !== record.candidate.id &&
      digest(record.packageProof.digest),
    "Invalid original package proof artifact identity.",
  );
  if (direct && record.mode === "FULL") {
    assertNativeProducers(record.nativeProducers, {
      runtimeMatrix,
      runAttempt: record.runAttempt,
      candidate: record.candidate,
      packageProof: record.packageProof,
    });
    fact(
      record.nativeProducers.owl_contract.attempt ===
        record.checks?.owl_contract?.original?.runAttempt,
      "Native OWL proof differs from its original coverage attempt",
    );
  }
  assertJavaReferenceState(record.javaReference, {
    role: record.role,
    mode: record.mode,
    runId: record.runId,
    runAttempt: record.runAttempt,
    commit: record.snapshot.commit,
  });
  let original = null;
  if (record.mode === "REUSED") {
    fact(
      closed(record.source, [
        "role",
        "runId",
        "runAttempt",
        "commit",
        "receipt",
        "host",
      ]) &&
        record.source.role === "PR" &&
        id(record.source.runId) &&
        id(record.source.runAttempt) &&
        sha(record.source.commit) &&
        compatibleQualificationHosts(record.source.host, record.host) &&
        closed(record.source.receipt, ["id", "digest"]) &&
        id(record.source.receipt.id) &&
        digest(record.source.receipt.digest),
      "Main qualification has no direct original PR proof.",
    );
    original = record.source;
  } else
    fact(
      record.source === null,
      "Fresh FULL qualification cannot inherit a proof pointer.",
    );
  fact(
    closed(record.checks, Object.keys(CHECK_JOBS)),
    "Qualification check inventory is incomplete.",
  );
  const expected = createQualificationChecks({
    context: {
      runId: record.runId,
      runAttempt: record.runAttempt,
      snapshot: record.snapshot,
      host: record.host,
    },
    evidence: Object.fromEntries(
      Object.keys(CHECK_JOBS).map((check) => [
        check,
        record.checks[check]?.evidence,
      ]),
    ),
    role: record.role,
    original,
    policySha256,
  });
  fact(
    isDeepStrictEqual(record.checks, expected),
    "Qualification coverage has an invalid state, input or direct original pointer.",
  );
  fact(
    isDeepStrictEqual(
      record.checks.owl_contract.evidence.candidateArtifact,
      record.candidate,
    ),
    "OWL contract proof qualified a different candidate artifact.",
  );
  fact(
    Buffer.byteLength(JSON.stringify(record)) <= 64 * 1024,
    "Qualification payload exceeded 64 KiB.",
  );
  return record;
};

/** Partial reruns retain successful outputs from a bounded earlier producing attempt. */
export const coverageFromNeeds = (needs, identity) =>
  Object.fromEntries(
    Object.entries(CHECK_JOBS).map(([check, job]) => {
      let record;
      try {
        record = JSON.parse(needs[job]?.outputs?.coverage ?? "null");
      } catch {
        throw new Error("Required check coverage output is malformed.");
      }
      fact(
        id(identity.runAttempt) &&
          id(record?.runAttempt) &&
          record.runAttempt <= identity.runAttempt,
        "Required coverage producing attempt is outside the current workflow run.",
      );
      return [
        check,
        assertCheckCoverage(record, check, {
          ...identity,
          runAttempt: record.runAttempt,
        }),
      ];
    }),
  );

/** Reused aggregate output binds one validated FULL PR receipt, never a lineage chain. */
export const qualifiedSourceFromOutputs = (
  source,
  runtimeMatrix = FROZEN_RUNTIME_MATRIX,
  expectedWorkflow,
) => {
  let record;
  try {
    record = JSON.parse(source.qualification ?? "null");
  } catch {
    throw new Error("Verified source qualification is malformed.");
  }
  const workflow = record?.snapshot?.workflow;
  if (expectedWorkflow !== undefined)
    fact(
      workflow === expectedWorkflow,
      "Verified source CI workflow differs from the current qualified controller.",
    );
  const schemaVersion = ciQualificationSchemaVersion(
    expectedWorkflow ?? workflow,
  );
  assertQualificationRecord(
    record,
    qualificationPolicySha256(runtimeMatrix, schemaVersion),
    { runtimeMatrix, schemaVersion },
  );
  fact(
    record.role === "PR" &&
      record.mode === "FULL" &&
      record.runId === Number(source.source_run_id) &&
      record.runAttempt === Number(source.source_run_attempt) &&
      record.snapshot.commit === source.source_commit &&
      record.candidate.id === Number(source.candidate_artifact_id) &&
      record.candidate.digest === source.candidate_artifact_digest &&
      id(Number(source.source_receipt_id)) &&
      digest(source.source_receipt_digest),
    "Verified output does not bind its original FULL source and artifacts.",
  );
  return record;
};
