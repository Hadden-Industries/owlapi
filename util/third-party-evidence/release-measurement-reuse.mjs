import { mkdir, mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  AcquisitionError,
  REGISTRY_RETRY_MINIMUM_MS,
  acquireRecipientRegistryArtifact,
  authenticatePackument,
  defaultVerifyPackageMetadata,
  fetchJsonWithRetry,
  isTransientRegistryError,
  missingProvenancePredicates,
  packumentUrl,
  selectPackumentVersion,
  validatePacoteVerification,
  validateRegistryKeySnapshot,
} from "../acquire-npm-package-evidence.mjs";
import { validateBundledPackageClaims } from "./archive-evidence.mjs";
import { archiveEvidencePolicy } from "./archive-evidence-policy.mjs";
import { sha256, stableJson } from "./digests.mjs";
import { selectShardArtifacts } from "./evidence-shards.mjs";
import { coordinate } from "./recipient-material-inputs.mjs";
import {
  assertMeasurementCompatibility,
  readMeasurementEnvelope,
} from "../../scripts/npm-measurement-census.mjs";
import { verifyCurrentArchiveCensus } from "./current-archive-census.mjs";
import { validateScanExecutionObservation } from "./scancode.mjs";

const whole = Object.freeze({ count: 1, index: 0 });
const digest = (value) => sha256(stableJson(value));
const exact = (actual, expected, label) => {
  if (stableJson(actual) !== stableJson(expected))
    throw new Error(`Evidence mismatch: ${label}`);
};
const index = (artifacts) => {
  const found = new Map(artifacts.map((item) => [item.artifactId, item]));
  if (found.size !== artifacts.length) throw new Error("Duplicate artifact id");
  return found;
};

function measurementPlan({ baseline, manifest, graph, shard = whole }) {
  if (!/^[0-9a-f]{64}$/u.test(baseline.recipeSha256))
    throw new Error("Missing current measurement recipe");
  let prior = new Map();
  if (baseline.status === "admitted") {
    assertMeasurementCompatibility(
      baseline.compatibility,
      baseline.descriptor.recipeSha256,
      baseline.recipeSha256,
    );
    prior = index(baseline.manifest.artifacts);
  } else if (
    baseline.status !== "miss" ||
    baseline.reason !== "RECIPE_CHANGED" ||
    baseline.compatibility !== undefined
  ) {
    throw new Error("Unrecognized baseline admission");
  }
  // Python minor and the per-file timeout are qualified runtime observations.
  // Bind all other semantics to the actual producer used for current misses.
  const policy = archiveEvidencePolicy();
  if (!["3.14", "3.15"].includes(manifest.policy.scanner.pythonVersion))
    throw new Error("Unsupported recorded ScanCode Python observation");
  policy.scanner.pythonVersion = manifest.policy.scanner.pythonVersion;
  exact(manifest.policy, policy, "candidate measurement policy");
  const targets = index(manifest.artifacts);
  const priorCoordinates = new Map(
    [...prior.values()].map((item) => [coordinate(item), item.artifactId]),
  );
  if (priorCoordinates.size !== prior.size)
    throw new Error("Contradictory baseline registry coordinates");
  return selectShardArtifacts(graph.artifacts, shard).map((identity) => {
    const current = targets.get(identity.artifactId);
    if (!current)
      throw new Error(`Missing candidate artifact: ${identity.artifactId}`);
    for (const [field, value] of Object.entries(identity))
      exact(
        current[field],
        value,
        `current lock ${field} for ${identity.artifactId}`,
      );
    const original = prior.get(identity.artifactId);
    if (!original && priorCoordinates.has(coordinate(identity)))
      throw new Error(
        `Contradictory measured archive for ${coordinate(identity)}`,
      );
    if (original) {
      for (const field of [
        "name",
        "version",
        "resolved",
        "integrity",
        "tarball",
        "archive",
      ])
        exact(
          original[field],
          current[field],
          `baseline ${field} for ${identity.artifactId}`,
        );
      exact(
        original.scan.evidence,
        current.scan.evidence,
        `baseline findings for ${identity.artifactId}`,
      );
      if (
        [original.archive, original.scan, current.scan].some(
          (fact) => fact.state !== "VERIFIED",
        )
      )
        throw new Error(
          `Unverified archive measurement: ${identity.artifactId}`,
        );
    }
    return { current, original };
  });
}

export function planReleaseMeasurements(options) {
  const plan = measurementPlan(options);
  const reused = plan.filter(({ original }) => original).length;
  return { reused, fresh: plan.length - reused };
}

// Two independent reads (our bounded packument and Pacote's verification
// request) must agree even when the package advertises no attestations.
function checkPacoteAdvertisement(verify) {
  return async (options) => {
    const metadata = await verify(options);
    const advertisement = options.versionManifest.dist.attestations ?? null;
    exact(
      metadata._attestations ?? null,
      advertisement,
      "Pacote attestation advertisement",
    );
    if (!advertisement)
      exact(metadata._attestationBundles ?? [], [], "unadvertised bundles");
    return metadata;
  };
}

async function authenticateCurrentRegistry({
  current,
  registryKeys,
  keyById,
  cache,
  fetchImpl,
  sleep,
  verifyPackageMetadata,
}) {
  const identity = current;
  const packument = await fetchJsonWithRetry(packumentUrl(current.name), {
    fetchImpl,
    sleep,
  });
  const { versionManifest, publishedAt } = selectPackumentVersion(
    packument,
    identity,
  );
  authenticatePackument({ identity, versionManifest, publishedAt, keyById });
  const signatures = versionManifest.dist.signatures;
  const advertisement = versionManifest.dist.attestations ?? null;
  const state = advertisement ? "VERIFIED" : "NOT_PUBLISHED";
  let metadataCache = cache;
  for (let attempt = 1; attempt <= 2; attempt++) {
    let metadata;
    try {
      metadata = await verifyPackageMetadata({
        identity,
        versionManifest,
        registryKeys,
        cache: metadataCache,
        hasAttestations: Boolean(advertisement),
      });
    } catch (cause) {
      const transient = isTransientRegistryError(cause);
      throw new AcquisitionError(
        transient ? "EXTERNAL_BLOCKED" : "PRODUCT_FAILURE",
        transient
          ? "PACKAGE_METADATA_UNAVAILABLE"
          : "PACKAGE_METADATA_VERIFICATION_FAILED",
        `Pacote could not authenticate ${identity.artifactId}`,
        { cause },
      );
    }
    validatePacoteVerification({ metadata, identity, versionManifest });
    const attestations = metadata._attestationBundles ?? [];
    const missing = advertisement
      ? missingProvenancePredicates(identity, advertisement, attestations)
      : [];
    if (!missing.length) {
      const envelopeDigest = (kind, evidence) =>
        digest({
          schemaVersion: 1,
          kind,
          artifactId: identity.artifactId,
          evidence,
        });
      exact(
        envelopeDigest("REGISTRY_SIGNATURE", {
          publishedAt,
          signatures,
          keyids: signatures.map(({ keyid }) => keyid),
        }),
        current.registrySignature.evidence.sha256,
        "current registry signature envelope",
      );
      exact(
        envelopeDigest("NPM_PROVENANCE", {
          state,
          advertisement,
          attestations,
        }),
        current.provenance.evidence.sha256,
        "complete current provenance envelope",
      );
      exact(state, current.provenance.state, "current provenance state");
      return;
    }
    if (attempt === 2)
      throw new AcquisitionError(
        "EXTERNAL_BLOCKED",
        "PROVENANCE_ATTESTATIONS_INCOMPLETE",
        `Registry omitted ${missing.join(", ")} for ${identity.artifactId}`,
      );
    await sleep(REGISTRY_RETRY_MINIMUM_MS);
    // Always use an empty private cache on the sole completeness retry.
    metadataCache = await mkdtemp(join(cache, "attestation-retry-"));
  }
}

function record(current, original, execution, archiveCensusSha256) {
  validateScanExecutionObservation(execution);
  return {
    artifactId: current.artifactId,
    measurementOrigin: original ? "BASELINE" : "FRESH",
    tarball: current.tarball,
    archiveSha256: current.archive.evidence.sha256,
    scanSha256: current.scan.evidence.sha256,
    registrySignatureSha256: current.registrySignature.evidence.sha256,
    provenanceSha256: current.provenance.evidence.sha256,
    provenanceState: current.provenance.state,
    ...(execution === undefined ? {} : { execution }),
    ...(archiveCensusSha256 === undefined ? {} : { archiveCensusSha256 }),
  };
}

function buildReceipt(
  { baseline, manifest, graph, subject, shard = whole, registryKeySnapshot },
  records,
) {
  const ids = new Set(records.map(({ artifactId }) => artifactId));
  const occurrences = graph.occurrences.filter(({ artifactId }) =>
    ids.has(artifactId),
  );
  const reused = records.filter(
    ({ measurementOrigin }) => measurementOrigin === "BASELINE",
  ).length;
  const verified = records.filter(
    ({ provenanceState }) => provenanceState === "VERIFIED",
  ).length;
  const receipt = {
    schemaVersion: 1,
    subject,
    shard,
    lockfileSha256: graph.lockfileSha256,
    corpusRoot: manifest.corpusRoot,
    recipeSha256: baseline.recipeSha256,
    ...(baseline.compatibility
      ? { compatibility: baseline.compatibility }
      : {}),
    baselineSha256:
      baseline.status === "admitted" ? digest(baseline.descriptor) : null,
    registryKeySnapshotSha256: digest(registryKeySnapshot),
    occurrencesSha256: digest(occurrences),
    records,
    counters: {
      reused,
      fresh: records.length - reused,
      registrySignatureVerified: records.length,
      provenanceVerified: verified,
      provenanceNotPublished: records.length - verified,
      occurrences: occurrences.length,
    },
  };
  if (Buffer.byteLength(stableJson(receipt)) > 4 * 1024 * 1024)
    throw new RangeError("Release measurement receipt exceeds 4 MiB");
  return receipt;
}

function currentRegistryKeys({ registryKeySnapshot, manifest }) {
  const registryKeys = validateRegistryKeySnapshot(registryKeySnapshot);
  const keyById = new Map(registryKeys.map((key) => [key.keyid, key]));
  // Match the native producer's exact sorted set of used signature keys.
  const used = new Set(
    manifest.artifacts.flatMap(({ registrySignature }) =>
      registrySignature.signatures.map(({ keyid }) => keyid),
    ),
  );
  exact(
    [...used].sort().map((keyid) => keyById.get(keyid) ?? null),
    manifest.registryKeys,
    "current registry key set",
  );
  return { registryKeys, keyById };
}

/** Reconstruct membership, origin and all references from independently
 * verified inputs. Caller authenticates the producing release job/artifact. */
export function verifyReleaseMeasurementShard(options) {
  currentRegistryKeys(options);
  const plan = measurementPlan(options);
  if (options.receipt.records.length !== plan.length)
    throw new Error("Release measurement receipt membership mismatch");
  const records = plan.map(({ current, original }, i) => {
    let census;
    if (original && options.baseline.compatibility) {
      census = options.originalCensuses?.get(original.artifactId);
      if (!/^[a-f0-9]{64}$/u.test(census))
        throw new Error("Missing independent archive census");
    }
    return record(
      current,
      original,
      original ? undefined : options.receipt.records[i].execution,
      census,
    );
  });
  exact(
    options.receipt,
    buildReceipt(options, records),
    "release measurement receipt",
  );
  return options.receipt;
}

/** The target manifest must already have passed the schema, lock graph, and
 * complete content-addressed corpus verifier. Baseline admission belongs to
 * the protected release checkpoint. A hit grants archive measurements only. */
export async function reconcileReleaseMeasurementShard(options) {
  const {
    baseline,
    graph,
    stagingRoot,
    scancode,
    fetchImpl = fetch,
    sleep = delay,
  } = options;
  const { registryKeys, keyById } = currentRegistryKeys(options);
  const plan = measurementPlan(options);
  const records = [];
  const cache = join(stagingRoot, "cache");
  await mkdir(cache, { recursive: true });
  const verifyPackageMetadata = checkPacoteAdvertisement(
    options.verifyPackageMetadata ?? defaultVerifyPackageMetadata,
  );
  for (const { current, original } of plan) {
    const occurrences = graph.occurrences.filter(
      ({ artifactId }) => artifactId === current.artifactId,
    );
    let execution;
    let archiveCensusSha256;
    if (original) {
      const archive = await readMeasurementEnvelope(
        baseline,
        original,
        "archive",
        "ARCHIVE_INVENTORY",
      );
      exact(archive.tarball, current.tarball, "measured archive bytes");
      validateBundledPackageClaims(archive, occurrences);
      await authenticateCurrentRegistry({
        current,
        registryKeys,
        keyById,
        cache,
        fetchImpl,
        sleep,
        verifyPackageMetadata,
      });
      if (baseline.compatibility)
        archiveCensusSha256 = await verifyCurrentArchiveCensus({
          current,
          original,
          baseline,
          archive,
          occurrences,
          stagingRoot,
          readTarballBytes: options.readTarballBytes,
        });
    } else {
      const { evidence } = await acquireRecipientRegistryArtifact({
        identity: current,
        occurrences,
        stagingRoot,
        corpusRoot: join(stagingRoot, "material"),
        registryKeys,
        fetchImpl,
        sleep,
        verifyPackageMetadata,
        scancode,
        downloadTarball: options.downloadTarball,
        scanArtifact: options.scanArtifact,
      });
      for (const field of [
        "artifactId",
        "tarball",
        "archive",
        "registrySignature",
        "provenance",
      ])
        exact(
          evidence[field],
          current[field],
          `fresh ${field} for ${current.artifactId}`,
        );
      exact(
        evidence.scan.evidence,
        current.scan.evidence,
        `fresh findings for ${current.artifactId}`,
      );
      exact(evidence.scan.state, current.scan.state, "fresh scan state");
      execution = evidence.scan.execution;
    }
    records.push(record(current, original, execution, archiveCensusSha256));
  }
  return buildReceipt(options, records);
}
