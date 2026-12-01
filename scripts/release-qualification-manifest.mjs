import { REPOSITORY as repository } from "./release-identity.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  PACKAGE_NAME,
  PACKAGE_VERSION,
  NPM_REGISTRY,
} from "./package-identity.mjs";
import {
  readPublicRegistry,
  RegistryReadError,
} from "./public-registry-read.mjs";
import {
  nativeOutputId,
  projectNativeProducers,
} from "./ci-producer-bindings.mjs";
import {
  assertNativeProducerArtifact,
  bindNativeProducerArtifact,
} from "./release-native-producer.mjs";
import { FROZEN_RUNTIME_MATRIX } from "./ci-qualification.mjs";
import { runtimeDigest } from "./consumer-runtime-matrix.mjs";
import { assertPromotedCi } from "./promoted-release-proof.mjs";
import {
  readQualificationMeasurement,
  measurementArtifact,
  selectFreshMeasurementOriginals,
} from "./npm-measurement-binding.mjs";
import { selectExactMainRun } from "./ci-verification.mjs";
import {
  createRepositoryReader,
  readAcknowledgedInventory,
} from "./github-evidence-reader.mjs";
import {
  parseCorpusArtifactLocator,
  sealCorpusQualification,
} from "./corpus-qualification-manifest.mjs";
import { assertQualificationOntologyComparison } from "./retained-ontology-comparison.mjs";

export { repository };
const main = "refs/heads/main";
const categories = ["/language:actions", "/language:javascript-typescript"];
const digest = (bytes, algorithm = "sha256", encoding = "hex") =>
  createHash(algorithm).update(bytes).digest(encoding);
const qualificationWorkflow = ".github/workflows/release.yml";
const sourcePaths = [
  "package-lock.json",
  "tooling/artifact-transport/package-lock.json",
  "tooling/artifact-transport/rights-review.json",
  "docs/provenance/third-party-material.json",
  "docs/provenance/rights-inventory.json",
  "docs/provenance/scoped-package-name-review.json",
];
const inputHashes = () =>
  Object.fromEntries(
    sourcePaths.map((path) => [path, digest(readFileSync(path))]),
  );

/** Qualification can precede tag signing and must target an unused coordinate. */
export async function validateReleaseCoordinate({
  read,
  registryRead = readPublicRegistry,
  commit,
}) {
  assert.match(commit, /^[a-f0-9]{40}$/u);
  const branch = await read("/branches/main");
  assert.ok(
    branch.name === "main" &&
      branch.protected === true &&
      branch.commit?.sha === commit,
    "Qualification subject must be current protected main",
  );
  try {
    await read(`/git/ref/tags/v${PACKAGE_VERSION}`);
    throw new Error("A release tag already exists for the selected coordinate");
  } catch (error) {
    if (error.httpStatus !== 404) throw error;
  }
  const url = new URL(
    `${encodeURIComponent(PACKAGE_NAME)}/${encodeURIComponent(PACKAGE_VERSION)}`,
    NPM_REGISTRY,
  );
  try {
    await registryRead(url, { attempts: 1, timeoutMs: 10_000 });
    throw new Error("The selected package version already exists on npm");
  } catch (error) {
    if (!(error instanceof RegistryReadError && error.status === 404))
      throw error;
  }
}

async function writeQualification(manifest, env, read) {
  const retained = env.CORPUS_QUALIFICATION_ARTIFACT;
  const current = env.CORPUS_CURRENT_RUN_ARTIFACT;
  const selected = retained || current;
  const sameRunInput = env.CORPUS_QUALIFICATION_INPUT;
  const readCurrentMain = async () => {
    const finalRead = createRepositoryReader({
      repository,
      token: env.GH_TOKEN,
      requestLimit: 12,
    });
    await validateReleaseCoordinate({
      read: finalRead,
      commit: manifest.commit,
    });
    return (await finalRead("/git/ref/heads/main")).object.sha;
  };
  assert.ok(
    [retained, current, sameRunInput].filter(Boolean).length <= 1,
    "Choose one source of corpus qualification evidence",
  );
  if (selected) {
    const { readCorpusQualificationInput } =
      await import("./release-corpus-artifacts.mjs");
    const { GitHubReleaseClient } = await import("./github-release.mjs");
    const { downloadReleaseArtifact } = await import("./release-approvals.mjs");
    const client = new GitHubReleaseClient({
      repository,
      token: env.GH_TOKEN,
      reader: read,
    });
    const input = await readCorpusQualificationInput(
      parseCorpusArtifactLocator(selected),
      {
        read,
        download: (artifact, maxBytes) =>
          downloadReleaseArtifact(client, artifact, maxBytes),
      },
    );
    if (current) {
      assert.deepEqual(
        [input.source.runId, input.source.attempt],
        [Number(manifest.runId), Number(manifest.attempt)],
        "Produced corpus evidence must belong to the current release attempt",
      );
    }
    manifest = await sealCorpusQualification(manifest, input, {
      env,
      readCurrentMain,
    });
  }
  if (sameRunInput) {
    const input = JSON.parse(readFileSync(sameRunInput, "utf8"));
    assert.equal(input.source.route, "fresh");
    assert.equal(
      input.source.runId,
      Number(manifest.runId),
      "Fresh corpus proof requires the same run",
    );
    manifest = await sealCorpusQualification(manifest, input, {
      env,
      readCurrentMain,
    });
  }
  mkdirSync(".release/qualification-manifest", { recursive: true });
  writeFileSync(
    ".release/qualification-manifest/manifest.json",
    JSON.stringify(manifest, null, 2) + "\n",
    { flag: "wx" },
  );
}

/** Recheck compact admission references after the release-only jobs finish. */
export async function verifyPromotedAdmission({
  read,
  ci,
  commit,
  matrixSha256,
  now,
}) {
  assertPromotedCi(ci, { commit, matrixSha256, now });
  for (const source of new Map(
    [ci.main, ci.build].map((origin) => [origin.runId, origin]),
  ).values()) {
    const run = await read(`/actions/runs/${source.runId}`);
    assert.ok(
      run.id === source.runId &&
        run.run_attempt === source.attempt &&
        run.path === ".github/workflows/ci.yml" &&
        run.event === source.event &&
        run.head_sha === source.providerHead &&
        run.status === "completed" &&
        run.conclusion === "success" &&
        run.repository?.full_name === repository &&
        run.repository.id === ci.repositoryId &&
        run.head_repository?.full_name === repository &&
        run.head_repository.id === ci.repositoryId,
      "The original CI execution changed after release admission",
    );
  }
  const direct = ci.build.producerCheckRunId !== undefined;
  const originals = [
    [ci.main.receipt, ci.main],
    [ci.build.receipt, ci.build],
    [ci.candidate, ci.build],
    [ci.packageProof, ci.build],
  ];
  for (const [artifact, source] of new Map(
    originals.map((pair) => [pair[0].id, pair]),
  ).values()) {
    const live = await read(`/actions/artifacts/${artifact.id}`);
    assert.ok(
      live.id === artifact.id &&
        (direct || live.name === artifact.name) &&
        live.digest === artifact.digest &&
        live.size_in_bytes === artifact.bytes &&
        live.expires_at === artifact.expiresAt &&
        live.expired === false &&
        live.workflow_run?.id === source.runId &&
        live.workflow_run.head_sha === source.providerHead &&
        live.workflow_run.repository_id === ci.repositoryId &&
        live.workflow_run.head_repository_id === ci.repositoryId,
      "A required CI artifact changed or expired after admission",
    );
  }
  const latest = await selectExactMainRun({
    context: { repository, repositoryId: ci.repositoryId },
    base: commit,
    workflow: ci.main.snapshot.workflow,
    read,
    now,
  });
  assert.deepEqual(
    [latest.id, latest.run_attempt],
    [ci.main.runId, ci.main.attempt],
    "A newer CI run or attempt superseded the admitted main evidence",
  );
  return ci;
}

async function pages(read, path) {
  const records = [];
  for (let page = 1; page <= 10; page++) {
    const items = await read(path + "&per_page=100&page=" + page);
    assert.ok(
      Array.isArray(items) && items.length <= 100,
      "Invalid GitHub page",
    );
    records.push(...items);
    if (items.length < 100) return records;
  }
  throw new Error("Incomplete code-scanning inventory");
}

export async function readReleaseSecurity({ read, commit, now = Date.now() }) {
  assert.match(commit, /^[0-9a-f]{40}$/u);
  async function checkHead() {
    assert.equal(
      (await read("/git/ref/heads/main")).object.sha,
      commit,
      "Protected main moved",
    );
  }
  await checkHead();
  const rules = await read("/rulesets/21687258");
  assert.equal(rules.enforcement, "active");
  assert.equal(rules.target, "branch");
  assert.ok(
    rules.conditions.ref_name.include.some(
      (ref) => ref === "~DEFAULT_BRANCH" || ref === main,
    ),
  );
  assert.deepEqual(rules.conditions.ref_name.exclude, []);
  const tools = rules.rules
    .filter((r) => r.type === "code_scanning")
    .flatMap((r) => r.parameters.code_scanning_tools);
  assert.deepEqual(
    tools,
    [
      {
        tool: "CodeQL",
        alerts_threshold: "none",
        security_alerts_threshold: "high_or_higher",
      },
    ],
    "Release security rules changed",
  );
  const query = "?ref=refs%2Fheads%2Fmain&tool_name=CodeQL";
  const analyses = [];
  for (let page = 1; page <= 10; page++) {
    const items = await read(
      "/code-scanning/analyses" + query + "&per_page=100&page=" + page,
    );
    assert.ok(Array.isArray(items) && items.length <= 100);
    analyses.push(...items);
    if (
      categories.every((c) =>
        analyses.some(
          (a) =>
            a.commit_sha === commit &&
            a.category === c &&
            a.analysis_key === "dynamic/github-code-scanning/codeql:analyze",
        ),
      ) ||
      items.length < 100
    )
      break;
  }
  const scans = categories.map((category) => {
    const matches = analyses.filter(
      (item) =>
        item.commit_sha === commit &&
        item.ref === main &&
        item.category === category &&
        item.tool?.name === "CodeQL" &&
        item.analysis_key === "dynamic/github-code-scanning/codeql:analyze",
    );
    // Multiple managed rescans of this SHA are legitimate. Never fall back from a failed newer analysis.
    matches.sort((a, b) => b.id - a.id);
    const item = matches[0];
    assert.ok(
      Number.isSafeInteger(item?.id) &&
        item.id > 0 &&
        item.error === "" &&
        !item.warning &&
        Date.parse(item.created_at) <= now &&
        now - Date.parse(item.created_at) <= 7 * 24 * 60 * 60 * 1000 &&
        item.tool.version,
      "Missing or incomplete exact-commit CodeQL analysis for " + category,
    );
    return {
      id: item.id,
      category,
      toolVersion: item.tool.version,
      analyzedAt: item.created_at,
    };
  });
  const alerts = await pages(
    read,
    "/code-scanning/alerts" + query + "&state=open",
  );
  for (const alert of alerts) {
    assert.ok(
      alert.tool?.name === "CodeQL" && alert.state === "open",
      "Unexpected alert scope",
    );
    const severity = alert.rule?.security_severity_level;
    assert.ok(
      [null, "low", "medium"].includes(severity),
      "Blocking or unknown CodeQL alert severity",
    );
  }
  await checkHead();
  return {
    repository,
    ref: main,
    commit,
    scans,
    ruleset: rules.id,
    thresholds: tools,
    openAlerts: alerts.map((a) => a.number),
    observedAt: new Date(now).toISOString(),
  };
}

/** Capture each directly acknowledged qualification role once. Keep the candidate and package-proof
 * outputs where existing readers already look for them, along with coverage and the frozen matrix. */
export function freshProducerQualification(needs, context) {
  const nativeProducers = projectNativeProducers(needs, context);
  const qualification = Object.fromEntries(
    Object.entries(needs).map(([role, job]) => {
      if (!Object.hasOwn(nativeProducers, role) && role !== "consumer_runtimes")
        return [role, job];
      const remove = new Set([
        "check_run_id",
        "producing_attempt",
        "producer_rows",
      ]);
      if (role !== "candidate") {
        remove.add("artifact_id");
        remove.add("artifact_digest");
      }
      return [
        role,
        {
          ...job,
          outputs: Object.fromEntries(
            Object.entries(job.outputs).filter(([field]) => !remove.has(field)),
          ),
        },
      ];
    }),
  );
  return { nativeProducers, qualification };
}
export async function recordQualification(env = process.env) {
  assert.equal(env.GITHUB_REPOSITORY, repository);
  assert.equal(env.GITHUB_REF, main);
  assert.equal(env.GITHUB_EVENT_NAME, "workflow_dispatch");
  for (const key of ["GITHUB_RUN_ID", "GITHUB_RUN_ATTEMPT"])
    assert.match(env[key], /^[1-9][0-9]*$/u);
  const needs = JSON.parse(env.REQUIRED_JOB_RESULTS_JSON);
  const read = createRepositoryReader({
    repository,
    token: env.GH_TOKEN,
    requestLimit: 96,
  });
  const mode = needs.release_admission?.outputs?.mode;
  const producer = needs.corpus_aggregate;
  if (needs.release_dispatch?.outputs?.corpus_shadow === "true") {
    assert.equal(
      producer?.result,
      "success",
      "Requested corpus production did not complete",
    );
    const declared = `${producer.outputs.artifact_id}:${producer.outputs.artifact_digest}`;
    assert.equal(env.CORPUS_CURRENT_RUN_ARTIFACT, declared);
    parseCorpusArtifactLocator(declared);
  } else {
    assert.ok(
      !env.CORPUS_CURRENT_RUN_ARTIFACT,
      "Hosted corpus production was not selected",
    );
  }
  if (env.CORPUS_QUALIFICATION_ARTIFACT)
    assert.equal(
      mode,
      "reuse",
      "A retained corpus artifact requires promoted qualification",
    );
  if (env.CORPUS_QUALIFICATION_INPUT)
    assert.equal(
      mode,
      "fresh",
      "A same-run corpus descriptor requires fresh qualification",
    );
  const qualificationCheckRunId =
    mode === "reuse" || mode === "fresh"
      ? nativeOutputId(env.QUALIFICATION_CHECK_RUN_ID)
      : undefined;
  assert.equal(
    needs.third_party_evidence?.result,
    "success",
    "Missing successful npm measurement aggregate",
  );
  const measurement = needs.third_party_evidence.outputs;
  assert.match(measurement.artifact_id, /^[1-9]\d*$/u);
  assert.match(measurement.artifact_digest, /^[a-f0-9]{64}$/u);
  const npmMeasurement = await readQualificationMeasurement({
    read,
    token: env.GH_TOKEN,
    measurement,
    subject: {
      repository,
      commit: env.GITHUB_SHA,
      runId: env.GITHUB_RUN_ID,
      attempt: env.GITHUB_RUN_ATTEMPT,
    },
  });
  assert.equal(
    npmMeasurement.checkpointObject,
    env.NPM_EVIDENCE_CHECKPOINT || null,
  );
  if (mode === "reuse") {
    assert.ok(FROZEN_RUNTIME_MATRIX, "Missing release runtime matrix");
    const ci = JSON.parse(needs.release_admission.outputs.evidence);
    const inputs = inputHashes();
    assert.equal(
      ci.schemaVersion,
      2,
      "New promotion requires graph-specific producer evidence",
    );
    assert.equal(
      ci.advisorySubjects.root.lockSha256,
      inputs["package-lock.json"],
    );
    // The protected evaluator loads the release tool lock from the same Git
    // revision and checks its input digest before issuing the release decision.
    const security = await readReleaseSecurity({
      commit: env.GITHUB_SHA,
      read,
    });
    await validateReleaseCoordinate({ read, commit: env.GITHUB_SHA });
    await verifyPromotedAdmission({
      read,
      ci,
      commit: env.GITHUB_SHA,
      matrixSha256: runtimeDigest(FROZEN_RUNTIME_MATRIX),
    });
    assert.equal(
      (await read("/git/ref/heads/main")).object.sha,
      env.GITHUB_SHA,
    );
    return writeQualification(
      {
        schemaVersion: 2,
        npmMeasurement,
        repository,
        workflow: qualificationWorkflow,
        commit: env.GITHUB_SHA,
        runId: env.GITHUB_RUN_ID,
        attempt: env.GITHUB_RUN_ATTEMPT,
        consumerResolutionPolicy: 2,
        qualificationMode: "reuse",
        qualificationCheckRunId,
        candidateId: String(ci.candidate.id),
        candidateDigest: ci.candidate.digest.slice("sha256:".length),
        package: ci.package,
        assets: ci.assets,
        integrity: ci.integrity,
        packedConfig: ci.packedConfig,
        runtimeMatrix: FROZEN_RUNTIME_MATRIX,
        ci,
        security,
        inputs,
        qualification: Object.fromEntries(
          Object.entries(needs).map(([name, value]) => [name, value.result]),
        ),
      },
      env,
      read,
    );
  }
  assert.ok(
    ["fresh", "legacy"].includes(mode),
    "Unknown release qualification mode",
  );
  assert.match(env.CANDIDATE_ID, /^[1-9][0-9]*$/u);
  assert.match(env.CANDIDATE_DIGEST, /^[a-f0-9]{64}$/u);
  const { readCandidateBundleSnapshot } =
    await import("./candidate-bundle.mjs");
  const { candidate, contents } = readCandidateBundleSnapshot(
    ".release/manifest-candidate",
  );
  const security = await readReleaseSecurity({
    commit: env.GITHUB_SHA,
    read,
  });
  if (mode === "fresh")
    await validateReleaseCoordinate({ read, commit: env.GITHUB_SHA });
  const candidatePointer = {
    id: Number(env.CANDIDATE_ID),
    digest: "sha256:" + env.CANDIDATE_DIGEST,
  };
  const proofPointer = {
    id: Number(needs.candidate.outputs.proof_id),
    digest: "sha256:" + needs.candidate.outputs.proof_digest,
  };
  const direct =
    mode === "fresh"
      ? freshProducerQualification(needs, {
          runtimeMatrix: FROZEN_RUNTIME_MATRIX,
          runAttempt: Number(env.GITHUB_RUN_ATTEMPT),
          candidate: candidatePointer,
          packageProof: proofPointer,
        })
      : null;
  const pointers = direct
    ? [
        bindNativeProducerArtifact(
          direct.nativeProducers.candidate,
          candidatePointer,
        ),
        bindNativeProducerArtifact(
          direct.nativeProducers.candidate,
          proofPointer,
        ),
        ...Object.values(direct.nativeProducers).filter(
          (binding) => binding.artifactId,
        ),
      ]
    : [];
  const artifactList = await readAcknowledgedInventory(
    createRepositoryReader({
      repository,
      token: env.GH_TOKEN,
      now: () => performance.now(),
      requestLimit: 96,
    }),
    env.GITHUB_RUN_ID,
    [
      ...new Set([
        env.CANDIDATE_ID,
        needs.candidate.outputs.proof_id,
        measurement.artifact_id,
        needs.source_canonical.outputs.ontology_proof_id,
        ...pointers.map((pointer) => String(pointer.artifactId)),
      ]),
    ],
  );
  const nativeRun = {
    id: Number(env.GITHUB_RUN_ID),
    run_attempt: Number(env.GITHUB_RUN_ATTEMPT),
    head_sha: env.GITHUB_SHA,
  };
  for (const pointer of pointers)
    assertNativeProducerArtifact(
      artifactList.find((a) => a.id === pointer.artifactId),
      nativeRun,
      pointer,
      Date.now(),
    );
  const ontologyOutputs = needs.source_canonical.outputs;
  const ontologyComparison = await assertQualificationOntologyComparison({
    read,
    token: env.GH_TOKEN,
    subject: {
      repository,
      workflow: qualificationWorkflow,
      controller: env.GITHUB_SHA,
      runId: env.GITHUB_RUN_ID,
      attempt: env.GITHUB_RUN_ATTEMPT,
    },
    outputs: ontologyOutputs,
    original: artifactList.find(
      ({ id }) => String(id) === ontologyOutputs.ontology_proof_id,
    ),
  });
  const artifacts = selectFreshMeasurementOriginals(
    artifactList,
    npmMeasurement,
    env.CANDIDATE_ID,
    needs.candidate.outputs.proof_id,
    ontologyOutputs.ontology_proof_id,
  ).map(measurementArtifact);
  assert.deepEqual(
    artifacts.find((item) => item.id === npmMeasurement.artifact.id),
    npmMeasurement.artifact,
  );
  assertQualificationCandidate(
    artifactList,
    env.CANDIDATE_ID,
    env.CANDIDATE_DIGEST,
  );
  const manifest = {
    npmMeasurement,
    ontologyComparison,
    artifacts,
    ...(mode === "fresh"
      ? {
          consumerResolutionPolicy: 2,
          qualificationMode: "fresh",
          qualificationCheckRunId,
        }
      : {}),
    schemaVersion: 1,
    repository,
    workflow: qualificationWorkflow,
    commit: env.GITHUB_SHA,
    runId: env.GITHUB_RUN_ID,
    attempt: env.GITHUB_RUN_ATTEMPT,
    candidateId: env.CANDIDATE_ID,
    candidateDigest: env.CANDIDATE_DIGEST,
    package: candidate.package,
    assets: candidate.assets,
    integrity:
      "sha512-" +
      digest(contents[candidate.assets.tarball.name], "sha512", "base64"),
    packedConfig: candidate.packageManifest.publishConfig,
    security,
    inputs: inputHashes(),
    ...(direct ?? { qualification: needs }),
  };
  await writeQualification(manifest, env, read);
}

/** The upload action returns hex while the GitHub artifact record includes its algorithm. */
export function assertQualificationCandidate(artifacts, id, uploadDigest) {
  assert.match(uploadDigest, /^[a-f0-9]{64}$/u);
  const matches = artifacts.filter((a) => String(a.id) === id);
  assert.equal(matches.length, 1, "Missing or ambiguous uploaded candidate");
  assert.equal(matches[0].expired, false);
  assert.equal(
    matches[0].digest,
    "sha256:" + uploadDigest,
    "Candidate upload and REST digests disagree",
  );
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.argv[2] === "preflight") {
    await validateReleaseCoordinate({
      read: createRepositoryReader({ repository, token: process.env.GH_TOKEN }),
      commit: process.env.GITHUB_SHA,
    });
  } else {
    assert.equal(process.argv.length, 2);
    await recordQualification();
  }
}
