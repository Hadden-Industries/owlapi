import {
  readAcknowledgedInventory,
  readWorkflowRuns,
} from "./github-evidence-reader.mjs";
import {
  matchesLogicalArtifact,
  selectArtifactGroups,
} from "../tooling/artifact-transport/identity.mjs";
import assert from "node:assert/strict";
import { validateStagedReleaseEvidence } from "./staged-evidence.mjs";
import { isStrictDescendantPath } from "./release-file-utils.mjs";
import { tmpdir } from "node:os";
import { isDeepStrictEqual } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { GitHubReleaseClient, assertReleaseAssets } from "./github-release.mjs";
import { PACKAGE_NAME, NPM_REGISTRY } from "./package-identity.mjs";
import { npmSemver } from "./npm-semver.mjs";
import {
  readPublicRegistry,
  RegistryReadError,
} from "./public-registry-read.mjs";
import {
  historicalEvidenceName,
  isHistoricalRelease,
  readHistoricalRelease,
} from "./historical-release-evidence.mjs";
import {
  readCheckpoint,
  verifyReservations,
  priorDisposition,
} from "./release-history-checkpoint.mjs";
import {
  assertPriorOperations,
  queuedFirstAttempt,
  hash,
  originArtifact,
  originalBytes,
} from "./staged-release.mjs";
import { crc32 } from "node:zlib";
import { readZipArchiveFilesWith } from "./release-zip-core.mjs";
import {
  findNpmCliCandidates,
  observeNpmVersion,
  selectNpmCliForVersion,
} from "./assert-workflow-runtime.mjs";
import { CI_RUNTIME } from "./runtime-policy.mjs";
import { classificationWorkflow } from "./release-public-producer.mjs";
import {
  signClassificationReceipt,
  verifyClassificationReceiptSignature,
} from "./release-classification-signature.mjs";
import {
  PACKAGE_FILE_STEM,
  REPOSITORY as repository,
} from "./release-identity.mjs";

const labels = ["pilot", "latest", "next"];
const isRc = (v) => /^\d+\.\d+\.\d+-rc\.\d+$/u.test(v);
const line = (v) => v.split("-")[0];
const valid = (v) =>
  typeof v === "string" &&
  npmSemver.valid(v) === v &&
  (/^\d+\.\d+\.\d+$/u.test(v) || isRc(v));
const tagsOnly = (tags) =>
  Object.fromEntries(labels.map((k) => [k, tags[k] ?? null]));

/** Project a stable support record from the settled classification and immutable completion. */
export function supportDesignationFromReceipt({
  previous,
  version,
  receipt,
  completion,
  controller,
  previousSha256,
}) {
  assert.ok(
    previous.schemaVersion === 1 &&
      valid(version) &&
      !isRc(version) &&
      receipt.state === "SETTLED" &&
      completion.state === "IMMUTABLE_VERIFIED" &&
      completion.version === version &&
      Number.isSafeInteger(receipt.releaseId) &&
      receipt.releaseId > 0 &&
      receipt.releaseId === completion.releaseId &&
      receipt.github?.latest === receipt.releaseId &&
      receipt.github.prerelease === false &&
      receipt.tags?.latest === version,
    "The support designation requires the same verified stable release",
  );
  assert.deepEqual(receipt.tags, tagsOnly(receipt.tags));
  for (const sha of [completion.tagObject, completion.source, controller])
    assert.match(sha, /^[a-f0-9]{40}$/u);
  assert.match(receipt.runId, /^[1-9]\d{0,15}$/u);
  assert.match(receipt.attempt, /^[1-9]\d{0,2}$/u);
  assert.match(receipt.operationSha256, /^[a-f0-9]{64}$/u);
  assert.match(previousSha256, /^[a-f0-9]{64}$/u);
  const tarballs = completion.assets.filter(
    ({ name }) => name === `${PACKAGE_FILE_STEM}-${version}.tgz`,
  );
  assert.equal(
    tarballs.length,
    1,
    "Expected the exact immutable release tarball",
  );
  assert.match(tarballs[0].sha256, /^[a-f0-9]{64}$/u);
  return {
    schemaVersion: 1,
    stable: version,
    preview: previous.preview,
    supportedRc: previous.supportedRc,
    releaseId: receipt.releaseId,
    tagObject: completion.tagObject,
    source: completion.source,
    tarballSha256: tarballs[0].sha256,
    tags: receipt.tags,
    classificationVerification: {
      runId: receipt.runId,
      attempt: receipt.attempt,
      controller,
      operationSha256: receipt.operationSha256,
      previousSha256,
    },
  };
}

export async function signSupportDesignation(
  proposal,
  env,
  sign = signClassificationReceipt,
) {
  assert.equal(
    env.GITHUB_REF_PROTECTED,
    "true",
    "Support designation signing requires protected main",
  );
  const bytes = Buffer.from(JSON.stringify(proposal, null, 2) + "\n");
  return { bytes, signature: await sign(bytes) };
}

export function planChannels(op) {
  assert.ok(
    [
      "promote",
      "preview",
      "close-preview",
      "withdraw",
      "retire-pilot",
    ].includes(op.type),
  );
  assert.ok(valid(op.version));
  assert.deepEqual(Object.keys(op.before).sort(), [...labels].sort());
  assert.ok(Object.values(op.before).every((v) => v === null || valid(v)));
  const after = { ...op.before },
    stable = op.support.stable,
    preview = op.support.preview;
  assert.ok(stable === null || (valid(stable) && !isRc(stable)));
  assert.ok(preview === null || (valid(preview) && !isRc(preview)));
  let classify = false;
  if (op.type === "promote") {
    assert.ok(
      !isRc(op.version) &&
        (stable === null || npmSemver.gte(op.version, stable)),
    );
    after.latest = op.version;
    classify = true;
  } else if (op.type === "preview") {
    assert.ok(
      isRc(op.version) &&
        (stable === null ||
          (npmSemver.gt(line(op.version), stable) &&
            (preview === line(op.version) || op.openLine === true))),
    );
    if (op.before.next !== null)
      assert.ok(
        npmSemver.gt(op.version, op.before.next) ||
          op.version === op.before.next,
      );
    after.next = op.version;
  } else if (op.type === "close-preview") {
    assert.ok(stable !== null && op.version === stable);
    after.next = null;
  } else if (op.type === "retire-pilot") {
    assert.equal(
      stable,
      op.version,
      "Pilot retirement requires the designated stable release",
    );
    assert.equal(op.before.latest, stable);
    assert.ok(valid(op.retiredVersion));
    assert.ok([null, op.retiredVersion].includes(op.before.pilot));
    after.pilot = null;
  } else {
    assert.ok(Array.isArray(op.restore) && op.restore.length > 0);
    const seen = new Set();
    for (const { tag, target } of op.restore) {
      assert.ok(["latest", "next"].includes(tag) && !seen.has(tag));
      seen.add(tag);
      assert.equal(op.before[tag], op.version);
      if (target !== null) {
        assert.ok(valid(target) && npmSemver.lt(target, op.version));
        assert.ok(
          tag === "next" || stable === null ? isRc(target) : !isRc(target),
        );
        if (tag === "next" && stable !== null)
          assert.equal(line(target), preview);
      }
      after[tag] = target;
    }
  }
  assert.deepEqual(
    op.after,
    after,
    "Signed desired labels contradict support policy",
  );
  return { after, classify };
}
async function waitForLabelReadback({ before, after, read, now, sleep }) {
  const deadline = now() + 300_000;
  let interval = 1_000;
  while (now() < deadline) {
    let retryAfter = 0;
    try {
      const observed = tagsOnly(
        await read({
          attempts: 1,
          timeoutMs: Math.min(15_000, deadline - now()),
        }),
      );
      if (now() >= deadline) break;
      if (isDeepStrictEqual(observed, after)) return;
      assert.deepEqual(observed, before, "Conflicting registry effect");
    } catch (error) {
      if (!(error instanceof RegistryReadError && error.transient)) throw error;
      retryAfter = error.retryAfterMs;
    }
    await sleep(
      Math.max(0, Math.min(deadline - now(), Math.max(interval, retryAfter))),
    );
    interval = Math.min(15_000, interval * 2);
  }
  throw new Error(
    "Acknowledged registry effect remains unsettled after five minutes",
  );
}

export async function applyLabels(
  op,
  {
    read,
    write,
    record,
    settled = [],
    now = () => performance.now(),
    sleep = delay,
  },
) {
  const { after } = planChannels(op);
  const current = { ...op.before };
  for (const effect of settled) {
    assert.ok(labels.includes(effect.tag) && effect.before !== effect.after);
    assert.equal(current[effect.tag], effect.before);
    assert.equal(effect.after, after[effect.tag]);
    assert.equal(effect.state, "SETTLED");
    current[effect.tag] = effect.after;
  }
  const initial = tagsOnly(await read());
  if (op.type === "retire-pilot" && initial.pilot === null) {
    assert.deepEqual(initial, after, "Registry preimage changed");
    return after;
  }
  assert.deepEqual(initial, current, "Registry preimage changed");
  for (const tag of labels.filter((k) => current[k] !== after[k])) {
    assert.deepEqual(
      tagsOnly(await read()),
      current,
      "Concurrent registry change",
    );
    const effect = { tag, before: current[tag], after: after[tag] };
    record({ ...effect, state: "REQUESTED" });
    const acknowledgement = await write(tag, after[tag]);
    assert.equal(
      String(acknowledgement).trim(),
      (effect.after === null ? "-" : "+") +
        tag +
        ": " +
        PACKAGE_NAME +
        "@" +
        (effect.after ?? effect.before),
      "Missing native npm mutation acknowledgement",
    );
    record({
      ...effect,
      state: "ACKNOWLEDGED",
      acknowledgement: String(acknowledgement).trim(),
    });
    const expected = { ...current, [tag]: after[tag] };
    await waitForLabelReadback({
      before: current,
      after: expected,
      read,
      now,
      sleep,
    });
    current[tag] = after[tag];
    record({ ...effect, state: "SETTLED" });
  }
  return after;
}

export function assertChannelCompletionEvidence(completion, evidence) {
  validateStagedReleaseEvidence(evidence);
  assert.deepEqual(
    [
      completion.releaseId,
      completion.source,
      completion.tagObject,
      completion.version,
    ],
    [
      evidence.releaseId,
      evidence.source,
      evidence.tagObject,
      evidence.stage.version,
    ],
  );
  assert.equal(
    completion.releaseEvidenceSchema ?? 7,
    evidence.schemaVersion,
    "Channel completion names a different immutable evidence format",
  );
  const archive = completion.assets.find(
    ({ name }) => name === evidence.archive.name,
  );
  assert.deepEqual(
    [archive?.bytes, archive?.sha256],
    [evidence.archive.bytes, evidence.archive.sha256],
  );
  assert.deepEqual(
    completion.publicAdvisory,
    evidence.publicAdvisory,
    "Channel completion does not bind the admitted public advisory evidence",
  );
}

async function releasedEvidence(client, release, proof) {
  const name = historicalEvidenceName(proof.version);
  const selected = release.assets.find((item) => item.name === name);
  const expected = proof.assets.find((item) => item.name === name);
  assert.ok(
    selected && expected && expected.bytes <= 4 * 1024 * 1024,
    "Missing bounded immutable release evidence",
  );
  const { downloadAsset } = await import("./verify-immutable-release.mjs");
  const root = realpathSync(tmpdir());
  const directory = mkdtempSync(join(root, "owlapi-channel-evidence-"));
  assert.ok(isStrictDescendantPath(root, directory));
  try {
    const path = await downloadAsset({
      repository,
      token: client.token,
      asset: selected,
      directory,
    });
    const bytes = readFileSync(path);
    assert.equal(bytes.length, expected.bytes);
    assert.equal(hash(bytes), expected.sha256);
    return JSON.parse(bytes);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export async function verifiedChannelRelease(client, checkpoint, version) {
  const historical = isHistoricalRelease(version);
  const proof = historical
    ? readHistoricalRelease(
        version,
        checkpoint.files.get(historicalEvidenceName(version)),
      )
    : JSON.parse(checkpoint.files.get("immutable-" + version + ".json"));
  if (!historical) assert.equal(proof.state, "IMMUTABLE_VERIFIED");
  assert.equal(proof.version, version);
  assert.ok(Number.isSafeInteger(proof.releaseId) && proof.releaseId > 0);
  const release = await client.read("/releases/" + proof.releaseId);
  assert.equal(release.id, proof.releaseId);
  assert.equal(release.immutable, true);
  assert.equal(release.draft, false);
  if (historical)
    assert.equal(
      release.prerelease,
      true,
      "Historical RC classification changed",
    );
  assert.equal(release.tag_name, "v" + version);
  const ref = await client.read("/git/ref/tags/v" + version);
  assert.equal(ref.object.type, "tag");
  assert.equal(ref.object.sha, proof.tagObject);
  assertReleaseAssets({ assets: release.assets, expected: proof.assets });
  if (!historical)
    assertChannelCompletionEvidence(
      proof,
      await releasedEvidence(client, release, proof),
    );
  return release;
}

const pilotEndpoint =
  NPM_REGISTRY +
  "-/package/" +
  PACKAGE_NAME.replaceAll("/", "%2f") +
  "/dist-tags/pilot";
const npmStep = "Apply approved npm labels (npm)";
const refusalPrefix = "owlapi-pilot-refusal ";

export function nativePilotRefusal(error) {
  if (
    !Number.isSafeInteger(error?.status) ||
    error.status <= 0 ||
    error.signal !== null ||
    error.code !== undefined ||
    error.error
  )
    return null;
  try {
    const native = JSON.parse(error.stdout)?.error;
    if (native?.code !== "E401" || typeof native.summary !== "string")
      return null;
    const match = /^401 Unauthorized - DELETE (\S+)(?: - [\s\S]*)?$/u.exec(
      native.summary,
    );
    if (match?.[1] !== pilotEndpoint) return null;
    return {
      npmCode: "E401",
      exitStatus: error.status,
      httpStatus: 401,
      method: "DELETE",
      endpoint: pilotEndpoint,
    };
  } catch {
    return null;
  }
}

export function verifyPilotRefusalLog({ bytes, step, proof, operationSha256 }) {
  assert.ok(
    Buffer.isBuffer(bytes) &&
      bytes.length <= 4 * 1024 * 1024 &&
      bytes.at(-1) === 10,
    "Missing or incomplete original job log",
  );
  assert.equal(step.name, npmStep);
  assert.equal(step.status, "completed");
  assert.equal(step.conclusion, "failure");
  const start = Date.parse(step.started_at),
    end = Date.parse(step.completed_at);
  assert.ok(Number.isFinite(start) && Number.isFinite(end) && end >= start);
  const lines = new TextDecoder("utf-8", { fatal: true })
    .decode(bytes)
    .split(/\r?\n/u);
  const recorded = lines.filter((line) => line.includes(refusalPrefix));
  // GitHub also prints the run command, but the controller's marker occurs only in its output.
  assert.equal(
    recorded.length,
    1,
    "The original npm refusal log is missing or ambiguous",
  );
  const [line] = recorded;
  const index = line.indexOf(" ");
  const time = Date.parse(line.slice(0, index));
  // REST step timestamps have second precision and log prefixes may have fractions.
  assert.ok(
    time >= start && time < end + 1000,
    "Refusal lies outside the native npm step",
  );
  assert.ok(line.slice(index + 1).startsWith(refusalPrefix));
  assert.deepEqual(JSON.parse(line.slice(index + 1 + refusalPrefix.length)), {
    operationSha256,
    ...proof,
  });
  return hash(bytes);
}

const nativeLogExpired = (result) =>
  !result.error &&
  result.status === 1 &&
  /^gh: [^\r\n]+ \(HTTP (?:404|410)\)\s*$/u.test(String(result.stderr));

export function originalPilotLog(result, retained, receipt) {
  if (!result.error && result.status === 0) {
    if (retained)
      assert.ok(
        result.stdout.equals(retained),
        "Retained log differs from the complete native job log",
      );
    return result.stdout;
  }
  assert.ok(
    nativeLogExpired(result) &&
      retained &&
      receipt?.source === "COMPLETE_NATIVE_JOB_LOG" &&
      receipt.bytes === retained.length &&
      hash(retained) === receipt.sha256,
    "The full native job log or a verified expiry fallback is required",
  );
  return retained;
}

function refusalOutcome(disposition) {
  const outcome = { ...disposition };
  delete outcome.origin;
  delete outcome.verification;
  return outcome;
}

const maxRefusalReceipt = 64 * 1024;

async function readLegacyRefusalReceipt(
  client,
  { runId, attempt, controller, artifactId, digest },
  download,
) {
  assert.ok(Number.isSafeInteger(artifactId) && artifactId > 0);
  assert.match(digest, /^sha256:[a-f0-9]{64}$/u);
  const logical = "release-classification-" + runId + "-" + attempt;
  const seen = new Map();
  const identity = (artifact) => [
    artifact.name,
    artifact.digest,
    artifact.size_in_bytes,
    artifact.created_at,
    artifact.expired,
    artifact.workflow_run,
  ];
  const inventory = await readAcknowledgedInventory(
    async (path, options) => {
      const result = await client.read(path, options);
      for (const artifact of result.artifacts ?? []) {
        if (
          matchesLogicalArtifact(artifact.name, logical, {
            run: runId,
            attempt,
            legacy: false,
          })
        ) {
          const snapshot = identity(artifact);
          if (seen.has(artifact.id))
            assert.deepEqual(
              snapshot,
              seen.get(artifact.id),
              "Refusal transport inventory changed",
            );
          seen.set(artifact.id, snapshot);
        }
      }
      return result;
    },
    runId,
    [String(artifactId)],
  );
  const replicas = selectArtifactGroups(inventory, {
    name: logical,
    run: runId,
    attempt,
  }).get(logical);
  assert.equal(
    replicas.length,
    seen.size,
    "Refusal transport inventory changed",
  );
  const selected = replicas.find((item) => item.id === artifactId);
  assert.ok(
    selected && selected.digest === digest,
    "The signed refusal ZIP is missing",
  );
  const jobs = await client.read(
    "/actions/runs/" + runId + "/attempts/" + attempt + "/jobs?per_page=100",
  );
  assert.equal(jobs.total_count, jobs.jobs.length);
  const verifiers = jobs.jobs.filter((job) => job.name === "verify");
  assert.equal(verifiers.length, 1);
  const [job] = verifiers;
  assert.deepEqual(
    [
      String(job.run_id),
      String(job.run_attempt),
      job.head_sha,
      job.status,
      job.conclusion,
    ],
    [String(runId), String(attempt), controller, "completed", "success"],
  );
  const verifySteps = job.steps.filter(
    (step) => step.name === "Settle release classification (verify)",
  );
  assert.equal(verifySteps.length, 1);
  assert.equal(verifySteps[0].conclusion, "success");
  const uploads = job.steps.filter(
    (step) => step.name === "Retain original operation evidence",
  );
  assert.equal(uploads.length, 1);
  const [upload] = uploads;
  assert.equal(upload.conclusion, "success");

  async function verifyZip(descriptor) {
    const artifact = await originArtifact(client, {
      runId,
      attempt,
      commit: controller,
      logical,
      filename: classificationWorkflow,
      artifactId: descriptor.id,
      runArtifacts: [descriptor],
    });
    assert.equal(artifact.expired, false);
    const created = Date.parse(artifact.created_at);
    assert.ok(
      created >= Date.parse(upload.started_at) &&
        created <= Date.parse(upload.completed_at),
    );
    const files = readZipArchiveFilesWith(
      await download(client, artifact, maxRefusalReceipt),
      {
        crc32,
        expectedNames: new Set(["verify.json"]),
        maximumUncompressedBytes: maxRefusalReceipt,
      },
    );
    assert.equal(files.length, 1);
    return files[0].content;
  }

  const receipt = await verifyZip(selected);
  for (const replica of replicas) {
    if (replica.id !== artifactId)
      assert.ok(
        receipt.equals(await verifyZip(replica)),
        "Conflicting refusal retry bytes",
      );
  }
  return receipt;
}

async function readSignedRefusalReceipt(
  files,
  { runId, attempt, controller },
  verify,
) {
  const base = "label-refusal-verify-" + runId + "-" + attempt;
  const receipt = files.get(base + ".json");
  const bundle = files.get(base + ".sigstore.json");
  assert.ok(
    receipt && receipt.length <= maxRefusalReceipt,
    "Missing retained native refusal receipt",
  );
  assert.ok(
    bundle && bundle.length <= maxRefusalReceipt,
    "Missing retained refusal attestation bundle",
  );
  const signature = JSON.parse(bundle);
  assert.ok(
    signature?.messageSignature && !signature.dsseEnvelope,
    "The archived refusal needs a direct signature of its receipt bytes",
  );
  try {
    await verifyClassificationReceiptSignature(
      signature,
      receipt,
      { runId, attempt, controller },
      verify,
    );
  } catch {
    throw new Error(
      "The refusal signature or original verifier identity could not be verified",
    );
  }
  return receipt;
}

// The signed bundle binds the receipt after GitHub removes the job or ZIP.
// Older, explicitly artifact-bound dispositions use their live original ZIP.
export async function readRefusalVerification(
  client,
  checkpoint,
  disposition,
  { download = originalBytes, verify } = {},
) {
  const verification = disposition?.verification;
  const expected = refusalOutcome(disposition);
  assert.ok(
    expected.nativeLog && verification,
    "Missing original read-only refusal verification",
  );
  const { runId, attempt, controller, artifactId, digest } = verification;
  assert.match(String(runId), /^[1-9]\d{0,15}$/u);
  assert.match(String(attempt), /^[1-9]\d{0,3}$/u);
  assert.match(controller, /^[a-f0-9]{40}$/u);
  const receipt =
    artifactId !== undefined || digest !== undefined
      ? await readLegacyRefusalReceipt(client, verification, download)
      : await readSignedRefusalReceipt(checkpoint.files, verification, verify);
  const observed = JSON.parse(receipt);
  assert.deepEqual(
    observed,
    expected,
    "Signed refusal differs from the original native verifier output",
  );
  return observed.nativeLog;
}

export function assertRefusalDisposition(disposition, observed) {
  const expected = refusalOutcome(disposition);
  const compared = { ...observed };
  if (expected.nativeLog === undefined) delete compared.nativeLog;
  assert.deepEqual(expected, compared);
}

async function observePilotRefusal(
  client,
  env,
  checkpoint,
  origin,
  read,
  verified,
) {
  assert.match(origin.runId, /^[1-9]\d{0,15}$/u);
  assert.equal(origin.attempt, "1");
  const original = await readCheckpoint(client, origin.checkpoint);
  const decision = original.files.get("channel-operation.json");
  const op = JSON.parse(decision);
  const operationSha256 = hash(decision);
  assert.equal(origin.operationSha256, operationSha256);
  assert.equal(op.type, "retire-pilot");
  planChannels(op);
  assert.equal(op.controller, origin.controller);
  const path = "/actions/runs/" + origin.runId + "/attempts/1";
  const logical = "release-labels-" + origin.runId + "-1";
  const retained = checkpoint.files.get(
    "origin-" + origin.runId + "-1-" + logical + ".json",
  );
  const saved = retained && JSON.parse(retained);
  const readOriginal = async (path, fallback) => {
    try {
      return await client.read(path);
    } catch (error) {
      if (fallback && [404, 410].includes(error.httpStatus)) return fallback;
      throw error;
    }
  };
  const run = await readOriginal(path, saved?.run);
  assert.equal(original.tag, "owlapi-release-history/labels-" + run.run_number);
  assert.equal(String(run.id), origin.runId);
  assert.equal(run.run_attempt, 1);
  assert.equal(run.conclusion, "failure");
  const artifacts = await originArtifact(
    client,
    {
      runId: origin.runId,
      attempt: "1",
      filename: ".github/workflows/release-labels.yml",
      commit: origin.controller,
      logical,
      refusedLabel: true,
    },
    checkpoint,
  );
  const files = readZipArchiveFilesWith(
    await originalBytes(client, artifacts),
    {
      crc32,
      expectedNames: new Set(["channel-journal.jsonl"]),
    },
  );
  assert.equal(files.length, 1, "No native retirement journal");
  const journal = files[0].content;
  assert.equal(hash(journal), origin.journalSha256);
  const rows = journal.toString("utf8").trimEnd().split("\n").map(JSON.parse);
  assert.equal(rows.length, 2, "Original retirement effect is ambiguous");
  const { diagnostic, ...refused } = rows[1];
  const intent = {
    tag: "pilot",
    before: op.retiredVersion,
    after: null,
    operationSha256,
  };
  assert.deepEqual(rows[0], { ...intent, state: "REQUESTED" });
  assert.deepEqual(refused, { ...intent, state: "OUTCOME_UNKNOWN" });
  assert.deepEqual(diagnostic, {
    npmCode: "E401",
    exitStatus: 1,
    httpStatus: 401,
    method: "DELETE",
    endpoint: pilotEndpoint,
  });
  const jobs = await readOriginal(path + "/jobs?per_page=100", saved?.jobs);
  assert.equal(jobs.total_count, 1);
  assert.equal(jobs.jobs.length, 1);
  const [job] = jobs.jobs;
  assert.deepEqual(
    [
      job.name,
      String(job.run_id),
      job.run_attempt,
      job.head_sha,
      job.status,
      job.conclusion,
    ],
    ["npm", origin.runId, 1, origin.controller, "completed", "failure"],
  );
  assert.ok(Number.isSafeInteger(job.id) && job.id > 0);
  const steps = job.steps.filter((step) => step.name === npmStep);
  assert.equal(steps.length, 1);
  const savedLog = checkpoint.files.get(
    "label-refusal-" + origin.runId + "-1.log",
  );
  if (savedLog) {
    assert.match(origin.logSha256, /^[a-f0-9]{64}$/u);
    assert.equal(hash(savedLog), origin.logSha256);
  }
  if (verified)
    assert.deepEqual(
      [verified.jobId, verified.stepCompletedAt, verified.logSha256],
      [job.id, steps[0].completed_at, origin.logSha256 ?? verified.logSha256],
    );
  const fetched = spawnSync(
    "gh",
    ["api", "repos/" + repository + "/actions/jobs/" + job.id + "/logs"],
    { env, timeout: 20000, maxBuffer: 4 * 1024 * 1024 },
  );
  const reference = nativeLogExpired(fetched)
    ? await readRefusalVerification(client, checkpoint, verified)
    : undefined;
  const nativeLog = originalPilotLog(fetched, savedLog, reference);
  const logSha256 = verifyPilotRefusalLog({
    bytes: nativeLog,
    step: steps[0],
    proof: diagnostic,
    operationSha256,
  });
  if (read)
    assert.deepEqual(
      tagsOnly(await read()),
      op.before,
      "Original refusal no longer matches the preimage",
    );
  return {
    runId: origin.runId,
    attempt: "1",
    operationSha256,
    state: "REQUEST_REFUSED",
    jobId: job.id,
    logSha256,
    nativeLog: {
      source: "COMPLETE_NATIVE_JOB_LOG",
      bytes: nativeLog.length,
      sha256: logSha256,
    },
    stepCompletedAt: steps[0].completed_at,
  };
}

async function main() {
  const mode = process.argv[2],
    env = process.env;
  assert.ok(["npm", "github", "verify"].includes(mode));
  assert.equal(env.GITHUB_REPOSITORY, repository);
  assert.equal(env.GITHUB_REF, "refs/heads/main");
  const client = new GitHubReleaseClient({ repository, token: env.GH_TOKEN });
  const checkpoint = await readCheckpoint(client, env.HISTORY_OBJECT);
  const bytes = checkpoint.files.get("channel-operation.json");
  const op = JSON.parse(bytes);
  if (op.type === "retire-pilot") {
    assert.notEqual(mode, "github", "Pilot retirement has no GitHub writer");
    if (mode === "npm") assert.equal(op.controller, env.GITHUB_SHA);
  }
  if (mode !== "verify")
    await verifyReservations(
      client,
      checkpoint,
      env,
      mode === "npm" ? "labels" : "classification",
      {
        retirementSha: op.type === "retire-pilot" ? hash(bytes) : undefined,
      },
    );
  const designationBytes = readFileSync(
    new URL("../docs/release/support-designation.json", import.meta.url),
  );
  const designation = JSON.parse(designationBytes);
  assert.deepEqual(op.support, {
    stable: designation.stable,
    preview: designation.preview,
  });
  if (mode !== "verify")
    assert.ok(
      !isHistoricalRelease(op.version),
      "Historical releases are read-only",
    );
  const operationSha256 = hash(bytes);
  const { after, classify } = planChannels(op);
  assert.match(op.operationId, /^[a-z0-9][a-z0-9-]{0,100}$/u);
  const read = async (options) =>
    JSON.parse(
      await readPublicRegistry(
        new URL(
          "-/package/" + encodeURIComponent(PACKAGE_NAME) + "/dist-tags",
          NPM_REGISTRY,
        ),
        options,
      ),
    );
  const verifiedRelease = (version) =>
    verifiedChannelRelease(client, checkpoint, version);
  const target = await verifiedRelease(op.version);
  if (op.type === "retire-pilot") {
    assert.equal(target.prerelease, false);
    assert.deepEqual(op.githubBefore, { prerelease: false, latest: target.id });
    await verifiedRelease(op.retiredVersion);
  }
  if (op.type === "withdraw")
    for (const { target } of op.restore)
      if (target !== null) await verifiedRelease(target);
  const githubState = async () => ({
    prerelease: (await client.read("/releases/" + target.id)).prerelease,
    latest:
      (await client.read("/releases/latest", { accept404: true }))?.id ?? null,
  });
  const desired = classify
    ? { prerelease: false, latest: target.id }
    : { ...op.githubBefore };
  let classificationId = target.id;
  if (
    op.type === "withdraw" &&
    !isRc(op.version) &&
    op.githubBefore.latest === target.id
  ) {
    const restore = op.restore.find((r) => r.tag === "latest");
    assert.ok(
      restore,
      "Production withdrawal needs an explicit latest disposition",
    );
    if (restore.target !== null) {
      const previous = await verifiedRelease(restore.target);
      assert.equal(previous.prerelease, false);
      classificationId = previous.id;
      desired.latest = previous.id;
    }
  }
  assert.deepEqual(op.githubAfter, desired);
  const dir = ".release/followup";
  mkdirSync(dir, { recursive: true });
  const journal = join(dir, "channel-journal.jsonl");
  const record = (row) =>
    appendFileSync(
      journal,
      JSON.stringify({ ...row, operationSha256 }) + "\n",
      { flush: true },
    );
  if (
    mode === "verify" &&
    op.type === "retire-pilot" &&
    checkpoint.files.has("label-refusal-origin.json")
  ) {
    const origin = JSON.parse(
      checkpoint.files.get("label-refusal-origin.json"),
    );
    assert.equal(origin.operationSha256, operationSha256);
    assert.deepEqual(await githubState(), op.githubBefore);
    const observed = await observePilotRefusal(
      client,
      env,
      checkpoint,
      origin,
      read,
    );
    assert.equal(env.RUNNER_ENVIRONMENT, "github-hosted");
    assert.ok(env.ACTIONS_ID_TOKEN_REQUEST_TOKEN);
    const receipt = Buffer.from(JSON.stringify(observed) + "\n");
    const signature = await signClassificationReceipt(receipt).catch(() => {
      throw new Error(
        "Unable to obtain a Sigstore signature for the refusal receipt",
      );
    });
    writeFileSync(join(dir, "verify.json"), receipt, { flag: "wx" });
    writeFileSync(
      join(dir, "verify.sigstore.json"),
      JSON.stringify(signature) + "\n",
      {
        flag: "wx",
      },
    );
    return;
  }
  let observedTags;
  if (mode === "npm") {
    assert.equal(
      env.GITHUB_RUN_ATTEMPT,
      "1",
      "Reconcile the original operation",
    );
    assert.ok(
      env.ACTIONS_ID_TOKEN_REQUEST_TOKEN &&
        env.RUNNER_ENVIRONMENT === "github-hosted",
    );
    assert.deepEqual(await githubState(), op.githubBefore);
    const scratch = join(env.RUNNER_TEMP, "owlapi-labels");
    mkdirSync(scratch, { recursive: false });
    // A new dispatch reads all earlier writers. Each possible write needs its original persisted disposition.
    const runs = await readWorkflowRuns(
      (path) => client.read(path),
      "release-labels.yml",
    );
    await assertPriorOperations(client, env, checkpoint, "stage");
    for (const kind of ["draft", "seal", "classification"])
      await assertPriorOperations(client, env, checkpoint, kind);
    const settled = [];
    for (const run of runs.filter((r) => String(r.id) !== env.GITHUB_RUN_ID)) {
      if (queuedFirstAttempt(run, env)) continue;
      assert.equal(run.status, "completed", "Another label operation is open");
      for (let attempt = 1; attempt <= run.run_attempt; attempt++) {
        const jobs = await client.read(
          "/actions/runs/" +
            run.id +
            "/attempts/" +
            attempt +
            "/jobs?per_page=100",
        );
        assert.equal(jobs.total_count, jobs.jobs.length);
        if (
          jobs.jobs.some((j) =>
            j.steps.some(
              (s) =>
                s.name === "Apply approved npm labels (npm)" &&
                s.conclusion !== "skipped",
            ),
          )
        ) {
          const prior = priorDisposition(
            checkpoint,
            "labels-" + run.id + "-" + attempt + ".json",
          );
          assert.equal(prior.runId, String(run.id));
          assert.equal(prior.attempt, String(attempt));
          if (prior.state === "REQUEST_REFUSED") {
            assert.notEqual(
              prior.operationSha256,
              operationSha256,
              "A refused operation needs a fresh signed decision",
            );
            const observed = await observePilotRefusal(
              client,
              env,
              checkpoint,
              prior.origin,
              undefined,
              prior,
            );
            assertRefusalDisposition(prior, observed);
            continue;
          }
          assert.ok(["SETTLED", "RECONCILED"].includes(prior.state));
          if (prior.operationSha256 === operationSha256) {
            assert.equal(
              prior.state,
              "RECONCILED",
              "Operation already settled",
            );
            assert.ok(Array.isArray(prior.effects) && prior.effects.length > 0);
            assert.ok(
              prior.effects.every(
                (e) =>
                  e.acknowledged === true &&
                  e.independentReadback === e.after &&
                  e.state === "SETTLED",
              ),
            );
            settled.push(...prior.effects);
          }
        }
      }
    }
    const ambient = {
      PATH: env.PATH,
      HOME: scratch,
      GITHUB_ACTIONS: "true",
      NPM_CONFIG_FETCH_RETRIES: "0",
      NPM_CONFIG_USERCONFIG: join(scratch, "user.npmrc"),
      NPM_CONFIG_GLOBALCONFIG: join(scratch, "global.npmrc"),
    };
    for (const config of [
      ambient.NPM_CONFIG_USERCONFIG,
      ambient.NPM_CONFIG_GLOBALCONFIG,
    ])
      writeFileSync(config, "", { flag: "wx" });
    for (const [k, v] of Object.entries(env))
      if (
        k.startsWith("ACTIONS_ID_TOKEN_REQUEST_") ||
        (k.startsWith("GITHUB_") && !k.includes("TOKEN"))
      )
        ambient[k] = v;
    const { npmCli } = selectNpmCliForVersion({
      expectedNpm: CI_RUNTIME.npm,
      candidates: findNpmCliCandidates(),
      observeVersion: observeNpmVersion,
    });
    assert.deepEqual(await githubState(), op.githubBefore);
    observedTags = await applyLabels(op, {
      settled,
      read,
      record,
      write: (tag, value) => {
        const result = spawnSync(
          process.execPath,
          [
            npmCli,
            "dist-tag",
            ...(value === null
              ? ["rm", PACKAGE_NAME, tag]
              : ["add", PACKAGE_NAME + "@" + value, tag]),
            "--registry=" + NPM_REGISTRY,
            "--fetch-retries=0",
            ...(op.type === "retire-pilot" ? ["--json"] : []),
          ],
          {
            cwd: scratch,
            env: ambient,
            timeout: 60000,
            encoding: "utf8",
            stdio: "pipe",
            maxBuffer: 256 * 1024,
          },
        );
        if (result.status === 0) return result.stdout;
        if (op.type === "retire-pilot") {
          const diagnostic = nativePilotRefusal(result);
          if (diagnostic) {
            record({
              tag,
              before: op.retiredVersion,
              after: null,
              state: "OUTCOME_UNKNOWN",
              diagnostic,
            });
            process.stderr.write(
              refusalPrefix +
                JSON.stringify({ operationSha256, ...diagnostic }) +
                "\n",
            );
          }
        }
        throw Error("Original npm request must be reconciled");
      },
    });
  } else {
    const labelOrigin = JSON.parse(checkpoint.files.get("label-origin.json"));
    const npmRun = labelOrigin.runId;
    assert.match(labelOrigin.commit, /^[a-f0-9]{40}$/u);
    const a = await originArtifact(
      client,
      {
        runId: npmRun,
        attempt: "1",
        filename: ".github/workflows/release-labels.yml",
        commit: labelOrigin.commit,
        logical: "release-labels-" + npmRun + "-1",
      },
      checkpoint,
    );
    const archive = await originalBytes(client, a);
    assert.equal("sha256:" + hash(archive), a.digest);
    const file = readZipArchiveFilesWith(archive, { crc32 }).filter(
      (f) => f.path === "npm.json",
    );
    assert.equal(file.length, 1);
    const handoff = JSON.parse(file[0].content);
    assert.equal(handoff.operationSha256, operationSha256);
    assert.deepEqual(handoff.tags, after);
    assert.deepEqual(tagsOnly(await read()), after);
    const changeNeeded =
      op.githubBefore.prerelease !== desired.prerelease ||
      op.githubBefore.latest !== desired.latest;
    if (mode === "verify" && changeNeeded) {
      const prior = JSON.parse(
        checkpoint.files.get("classification-origin.json"),
      );
      const evidence = await originArtifact(
        client,
        {
          runId: prior.runId,
          attempt: prior.attempt,
          commit: prior.commit,
          filename: ".github/workflows/release-classification.yml",
          logical:
            "release-classification-" + prior.runId + "-" + prior.attempt,
        },
        checkpoint,
      );
      const files = readZipArchiveFilesWith(
        await originalBytes(client, evidence),
        { crc32 },
      );
      const result = JSON.parse(
        files.find((f) => f.path === "github.json").content,
      );
      assert.equal(result.operationSha256, operationSha256);
      assert.equal(result.state, "SETTLED");
      assert.deepEqual(result.github, desired);
      const journal = files
        .find((f) => f.path === "channel-journal.jsonl")
        .content.toString()
        .trim()
        .split("\n")
        .map((s) => JSON.parse(s));
      assert.deepEqual(
        journal.map((r) => [r.state, r.releaseId, r.operationSha256]),
        [
          ["REQUESTED", classificationId, operationSha256],
          ["ACKNOWLEDGED", classificationId, operationSha256],
        ],
      );
    }
    if (mode === "github") {
      if (changeNeeded) {
        for (const kind of ["stage", "draft", "seal", "labels"])
          await assertPriorOperations(client, env, checkpoint, kind, {
            excludeRun: kind === "labels" ? String(npmRun) : undefined,
          });
        await assertPriorOperations(
          client,
          { ...env, OPERATION_SHA256: operationSha256 },
          checkpoint,
          "classification",
        );
        assert.ok(classify || classificationId !== target.id);
        assert.deepEqual(
          tagsOnly(await read()),
          after,
          "Guarded npm labels moved during classification admission",
        );
        assert.deepEqual(await githubState(), op.githubBefore);
        assert.equal(env.GITHUB_RUN_ATTEMPT, "1");
        record({ state: "REQUESTED", releaseId: classificationId });
        const result = await client.write("/releases/" + classificationId, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ prerelease: false, make_latest: "true" }),
        });
        assert.equal(
          result.state,
          "CONFIRMED",
          "Reconcile original GitHub request",
        );
        record({ state: "ACKNOWLEDGED", releaseId: classificationId });
      }
    }
    assert.deepEqual(await githubState(), desired);
    observedTags = tagsOnly(await read());
    assert.deepEqual(
      observedTags,
      after,
      "Guarded npm labels moved during completion",
    );
  }
  const receipt = {
    state: "SETTLED",
    runId: env.GITHUB_RUN_ID,
    attempt: env.GITHUB_RUN_ATTEMPT,
    operationSha256,
    tags: observedTags,
    releaseId: target.id,
    github: await githubState(),
  };
  const proposal =
    mode === "verify" && op.type === "promote"
      ? supportDesignationFromReceipt({
          previous: designation,
          version: op.version,
          receipt,
          completion: JSON.parse(
            checkpoint.files.get(`immutable-${op.version}.json`),
          ),
          controller: env.GITHUB_SHA,
          previousSha256: hash(designationBytes),
        })
      : undefined;
  writeFileSync(join(dir, mode + ".json"), JSON.stringify(receipt) + "\n", {
    flag: "wx",
  });
  if (proposal) {
    const { bytes, signature } = await signSupportDesignation(proposal, env);
    writeFileSync(join(dir, "support-designation.json"), bytes, { flag: "wx" });
    writeFileSync(
      join(dir, "support-designation.sigstore.json"),
      JSON.stringify(signature) + "\n",
      { flag: "wx" },
    );
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main();
