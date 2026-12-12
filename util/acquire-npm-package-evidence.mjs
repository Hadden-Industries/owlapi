import {
  PUBLIC_REGISTRY_ORIGIN,
  EVIDENCE_SHARD_NAME as SHARD_MANIFEST_NAME,
  EVIDENCE_MANIFEST_NAME,
} from "./third-party-evidence/format.mjs";
import { execFile, execFileSync } from "node:child_process";
import { createHash, createPublicKey, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  access,
  cp,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { promisify, TextDecoder } from "node:util";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

import {
  ARCHIVE_LIMITS,
  inspectPackageTarball,
  materializePackageForScan,
  validateBundledPackageClaims,
} from "./third-party-evidence/archive-evidence.mjs";
import { retainBlob } from "./third-party-evidence/blob-store.mjs";
import { archiveEvidencePolicy } from "./third-party-evidence/archive-evidence-policy.mjs";
import {
  compareCodeUnits,
  sha256,
  stableJson,
  verifySha512Sri,
} from "./third-party-evidence/digests.mjs";
import {
  createEvidenceManifest,
  findRetiredJsonQualityBlobReferences,
  formatRetiredJsonQualityBlobMessage,
  verifyEvidenceShard,
  verifyEvidenceManifest,
  comparableEvidenceFacts,
} from "./third-party-evidence/evidence-manifest.mjs";
import {
  createEvidenceShard,
  selectShardArtifacts,
} from "./third-party-evidence/evidence-shards.mjs";
import { normalizeLockedRegistryGraph } from "./third-party-evidence/lock-graph.mjs";
import {
  npmRegistryKeyId,
  verifyRegistrySignature,
} from "./third-party-evidence/registry-signatures.mjs";
import {
  IncompleteScanCoverageError,
  DEFAULT_NATIVE_SCAN_BUDGET,
  WINDOWS_NATIVE_SCAN_BUDGET,
  SCANCODE_PRE_SCAN_EXCLUDED_FILE_SUFFIXES,
  SCANCODE_TOOL,
  bindScanCoverage,
  buildScancodeArguments,
  normalizeScancodeReport,
  scanExecutionObservation,
} from "./third-party-evidence/scancode.mjs";

const executeFile = promisify(execFile);
const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });

const PUBLIC_REGISTRY = `${PUBLIC_REGISTRY_ORIGIN}/`;
const REGISTRY_KEYS_URL = `${PUBLIC_REGISTRY_ORIGIN}/-/npm/v1/keys`;
const NPM_PUBLISH_PREDICATE =
  "https://github.com/npm/attestation/tree/main/specs/publish/v0.1";
const DEFAULT_REPOSITORY_ROOT = fileURLToPath(new URL("../", import.meta.url));
const MAX_JSON_BYTES = 64 * 1024 * 1024;

const REGISTRY_RETRY_MINIMUM_MS = 10_000;
const REGISTRY_RETRY_MAXIMUM_MS = 60_000;
const REGISTRY_RETRY_FACTOR = 10;
const PACOTE_NETWORK_OPTIONS = Object.freeze({
  fetchRetries: 2,
  fetchRetryFactor: REGISTRY_RETRY_FACTOR,
  fetchRetryMintimeout: REGISTRY_RETRY_MINIMUM_MS,
  fetchRetryMaxtimeout: REGISTRY_RETRY_MAXIMUM_MS,
  fetchTimeout: 300_000,
});
let defaultPacoteClientPromise = null;

// Pacote is needed only for live registry operations. Keeping it behind that
// boundary lets pure helpers and injected transports load under every supported
// Node/Jest combination without evaluating Pacote's mixed CJS/ESM dependency tree.
const resolvePacoteClient = (pacoteClient) => {
  if (pacoteClient !== null && pacoteClient !== undefined) {
    return Promise.resolve(pacoteClient);
  }
  defaultPacoteClientPromise ??= import("pacote").then(
    ({ default: importedPacoteClient }) => importedPacoteClient,
  );
  return defaultPacoteClientPromise;
};
const TRANSIENT_NETWORK_CODES = new Set([
  "EAI_AGAIN",
  "ECONNABORTED",
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTUNREACH",
  "ENETDOWN",
  "ENETUNREACH",
  "ENOTFOUND",
  "ETIMEDOUT",
  "FETCH_ERROR",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_SOCKET",
]);

export class AcquisitionError extends Error {
  constructor(classification, code, message, options = undefined) {
    // Error.stack omits `cause` in Node's plain string representation, which is
    // what GitHub Actions receives below. Carry the immediate cause into the
    // message while preserving the structured Error.cause chain for callers.
    const causeMessage = options?.cause?.message;
    super(
      typeof causeMessage === "string" && causeMessage.length > 0
        ? `${message}: ${causeMessage}`
        : message,
      options,
    );
    this.name = "AcquisitionError";
    this.classification = classification;
    this.code = code;
    if (options?.retainedWorkingRoot !== undefined)
      this.retainedWorkingRoot = options.retainedWorkingRoot;
    if (options?.retainedScanReportsSha256 !== undefined)
      this.retainedScanReportsSha256 = options.retainedScanReportsSha256;
  }
}

const fail = (classification, code, message, cause) => {
  throw new AcquisitionError(classification, code, message, { cause });
};

const productFailure = (code, message, cause) =>
  fail("PRODUCT_FAILURE", code, message, cause);

const controlFailure = (code, message, cause) =>
  fail("CONTROL_FAILURE", code, message, cause);

const externalBlocked = (code, message, cause) =>
  fail("EXTERNAL_BLOCKED", code, message, cause);

const exists = async (path) => {
  try {
    await access(path);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") {
      return false;
    }
    throw error;
  }
};

/** Bind existing original native reports in typed failure diagnostics, not in
 * another journal. Callers must retain that originally observed binding. */
const nativeScanReportsDigest = async (workingRoot) => {
  const directory = join(workingRoot, "reports");
  const members = (await exists(directory))
    ? await readdir(directory, { withFileTypes: true })
    : [];
  if (members.length > ARCHIVE_LIMITS.entries)
    throw new Error("Too many retained native reports");
  const records = [];
  for (const entry of members.sort((left, right) =>
    compareCodeUnits(left.name, right.name),
  )) {
    if (!entry.isFile() || !/^[a-f0-9]{64}\.json$/u.test(entry.name))
      throw new Error("Unexpected retained native report member");
    const path = join(directory, entry.name);
    const before = await stat(path);
    const hash = createHash("sha256");
    let length = 0;
    for await (const chunk of createReadStream(path)) {
      length += chunk.length;
      if (length > before.size)
        throw new Error("Native report changed during diagnostic binding");
      hash.update(chunk);
    }
    const after = await stat(path);
    if (
      length !== before.size ||
      after.size !== before.size ||
      after.mtimeMs !== before.mtimeMs ||
      after.ctimeMs !== before.ctimeMs
    )
      throw new Error("Native report changed during diagnostic binding");
    records.push({ path: `reports/${entry.name}`, sha256: hash.digest("hex") });
  }
  return {
    sha256: sha256(stableJson(records)),
    reportHashes: new Map(
      records.map((record) => [record.path, record.sha256]),
    ),
  };
};

const delay = (milliseconds) =>
  new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds));

const retryAfterMilliseconds = (response, now) => {
  const value = response?.headers?.get("retry-after")?.trim();
  if (!value) {
    return null;
  }
  if (/^\d+$/u.test(value)) {
    return Number(value) * 1_000;
  }
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - now()) : null;
};

const registryRetryDelay = ({ attempt, response, now, random }) => {
  const requested = retryAfterMilliseconds(response, now);
  if (requested !== null) {
    return Math.min(requested, REGISTRY_RETRY_MAXIMUM_MS);
  }
  const base = Math.min(
    REGISTRY_RETRY_MINIMUM_MS * REGISTRY_RETRY_FACTOR ** (attempt - 1),
    REGISTRY_RETRY_MAXIMUM_MS,
  );
  const jitterCeiling = Math.min(1_000, REGISTRY_RETRY_MAXIMUM_MS - base);
  return base + Math.floor(random() * (jitterCeiling + 1));
};

const retryableRegistryStatus = (status) =>
  status === 408 || status === 429 || (status >= 500 && status <= 599);

const isTransientRegistryError = (error) => {
  const visited = new Set();
  let current = error;
  while (current && typeof current === "object" && !visited.has(current)) {
    visited.add(current);
    if (
      TRANSIENT_NETWORK_CODES.has(current.code) ||
      retryableRegistryStatus(current.statusCode ?? current.status ?? 0)
    ) {
      return true;
    }
    current = current.cause;
  }
  return false;
};

const readBoundedResponse = async (response, maximumBytes) => {
  const contentLength = response.headers.get("content-length");
  if (
    contentLength !== null &&
    (!/^\d+$/u.test(contentLength) || Number(contentLength) > maximumBytes)
  ) {
    productFailure(
      "REGISTRY_RESPONSE_TOO_LARGE",
      `Registry JSON response exceeds ${maximumBytes} bytes`,
    );
  }
  if (!response.body) {
    productFailure(
      "REGISTRY_RESPONSE_EMPTY",
      "Registry JSON response is empty",
    );
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    const bytes = Buffer.from(chunk);
    total += bytes.length;
    if (total > maximumBytes) {
      productFailure(
        "REGISTRY_RESPONSE_TOO_LARGE",
        `Registry JSON response exceeds ${maximumBytes} bytes`,
      );
    }
    chunks.push(bytes);
  }
  try {
    return JSON.parse(UTF8_DECODER.decode(Buffer.concat(chunks, total)));
  } catch (error) {
    productFailure(
      "REGISTRY_RESPONSE_INVALID_JSON",
      "Registry response is not valid UTF-8 JSON",
      error,
    );
  }
};

export const fetchJsonWithRetry = async (
  url,
  {
    fetchImpl = fetch,
    sleep = delay,
    now = Date.now,
    random = Math.random,
    attempts = 3,
    maximumBytes = MAX_JSON_BYTES,
  } = {},
) => {
  if (!Number.isSafeInteger(attempts) || attempts < 1 || attempts > 5) {
    throw new TypeError("Registry retry attempts must be between one and five");
  }
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    let response;
    try {
      response = await fetchImpl(url, {
        headers: { accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error) {
      lastError = error;
      if (attempt === attempts) {
        externalBlocked(
          "REGISTRY_NETWORK_UNAVAILABLE",
          `Registry request could not complete after ${attempts} attempts: ${url}`,
          error,
        );
      }
      await sleep(registryRetryDelay({ attempt, now, random }));
      continue;
    }
    if (retryableRegistryStatus(response.status)) {
      lastError = new Error(`Registry HTTP ${response.status}`);
      if (attempt === attempts) {
        externalBlocked(
          response.status === 429
            ? "REGISTRY_RATE_LIMITED"
            : response.status === 408
              ? "REGISTRY_REQUEST_TIMEOUT"
              : "REGISTRY_SERVER_UNAVAILABLE",
          `Registry remained unavailable after ${attempts} attempts: ${url}`,
          lastError,
        );
      }
      await response.body?.cancel();
      await sleep(registryRetryDelay({ attempt, response, now, random }));
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      productFailure(
        "REGISTRY_RESPONSE_REJECTED",
        `Registry rejected ${url} with HTTP ${response.status}`,
      );
    }
    return readBoundedResponse(response, maximumBytes);
  }
  externalBlocked(
    "REGISTRY_NETWORK_UNAVAILABLE",
    `Registry request could not complete: ${url}`,
    lastError,
  );
};

const assertPublicRegistryUrl = (value, label) => {
  let url;
  try {
    url = new URL(value);
  } catch (error) {
    productFailure("REGISTRY_URL_INVALID", `${label} is not a URL`, error);
  }
  if (
    url.origin !== PUBLIC_REGISTRY_ORIGIN ||
    url.username ||
    url.password ||
    url.port ||
    url.hash
  ) {
    productFailure(
      "REGISTRY_URL_INVALID",
      `${label} is outside the public npm registry`,
    );
  }
  return url.href;
};

const packumentUrl = (name) => {
  let url;
  try {
    // The complete package identity, including an npm alias's underlying name,
    // is one path component. Delimiters must never become URL structure.
    url = new URL(`${PUBLIC_REGISTRY_ORIGIN}/${encodeURIComponent(name)}`);
  } catch (error) {
    productFailure(
      "REGISTRY_PACKAGE_NAME_INVALID",
      "Package name cannot be encoded as a registry URL component",
      error,
    );
  }
  // WHATWG URL parsing normalizes dot segments even after percent encoding.
  // Reject an identity that cannot survive the actual consumer unchanged.
  if (
    url.origin !== PUBLIC_REGISTRY_ORIGIN ||
    url.search ||
    url.hash ||
    decodeURIComponent(url.pathname.slice(1)) !== name
  ) {
    productFailure(
      "REGISTRY_PACKAGE_NAME_INVALID",
      "Registry URL would change the package identity",
    );
  }
  return url.href;
};

const validateRegistryKey = (key) => {
  if (
    !key ||
    key.keytype !== "ecdsa-sha2-nistp256" ||
    key.scheme !== "ecdsa-sha2-nistp256" ||
    typeof key.key !== "string" ||
    typeof key.keyid !== "string" ||
    !(key.expires === null || typeof key.expires === "string")
  ) {
    productFailure("REGISTRY_KEY_INVALID", "Registry returned an invalid key");
  }
  const publicDer = Buffer.from(key.key, "base64");
  if (publicDer.length === 0 || publicDer.toString("base64") !== key.key) {
    productFailure(
      "REGISTRY_KEY_INVALID",
      `Registry key ${key.keyid} is not canonical Base64`,
    );
  }
  const expected = npmRegistryKeyId(publicDer);
  if (key.keyid !== expected) {
    productFailure(
      "REGISTRY_KEY_INVALID",
      `Registry key identifier does not match its bytes: ${key.keyid}`,
    );
  }
  try {
    const publicKey = createPublicKey({
      key: publicDer,
      format: "der",
      type: "spki",
    });
    if (publicKey.asymmetricKeyType !== "ec") {
      throw new TypeError("not an EC key");
    }
  } catch (error) {
    productFailure(
      "REGISTRY_KEY_INVALID",
      `Registry key is not a valid P-256 public key: ${key.keyid}`,
      error,
    );
  }
  return { ...key };
};

export const validateRegistryKeySnapshot = (snapshot) => {
  if (
    !snapshot ||
    snapshot.schemaVersion !== 1 ||
    snapshot.registryOrigin !== PUBLIC_REGISTRY_ORIGIN ||
    !Array.isArray(snapshot.keys) ||
    snapshot.keys.length === 0 ||
    stableJson(Object.keys(snapshot).sort(compareCodeUnits)) !==
      stableJson(["keys", "registryOrigin", "schemaVersion"])
  ) {
    productFailure(
      "REGISTRY_KEYS_MISSING",
      "npm registry key snapshot is invalid or empty",
    );
  }
  const keys = snapshot.keys.map(validateRegistryKey);
  const keyids = new Set();
  for (const key of keys) {
    if (keyids.has(key.keyid)) {
      productFailure(
        "REGISTRY_KEY_DUPLICATE",
        `npm registry key snapshot contains duplicate key ${key.keyid}`,
      );
    }
    keyids.add(key.keyid);
  }
  return keys;
};

export const createRegistryKeySnapshot = async ({
  fetchImpl = fetch,
  sleep = delay,
} = {}) => {
  const response = await fetchJsonWithRetry(REGISTRY_KEYS_URL, {
    fetchImpl,
    sleep,
    maximumBytes: 2 * 1024 * 1024,
  });
  const snapshot = {
    schemaVersion: 1,
    registryOrigin: PUBLIC_REGISTRY_ORIGIN,
    keys: response?.keys,
  };
  return {
    ...snapshot,
    keys: validateRegistryKeySnapshot(snapshot),
  };
};

const registryKeysForPacote = (keys) =>
  keys.map((key) => ({
    ...key,
    pemkey: createPublicKey({
      key: Buffer.from(key.key, "base64"),
      format: "der",
      type: "spki",
    }).export({ format: "pem", type: "spki" }),
  }));

const defaultVerifyPackageMetadata = async ({
  identity,
  hasAttestations,
  registryKeys,
  cache,
  pacoteClient,
}) => {
  const resolvedPacoteClient = await resolvePacoteClient(pacoteClient);
  return resolvedPacoteClient.manifest(`${identity.name}@${identity.version}`, {
    registry: PUBLIC_REGISTRY,
    cache,
    resolved: identity.resolved,
    integrity: identity.integrity,
    fullMetadata: true,
    preferOnline: true,
    verifySignatures: true,
    verifyAttestations: hasAttestations,
    [`//${new URL(PUBLIC_REGISTRY_ORIGIN).host}/:_keys`]:
      registryKeysForPacote(registryKeys),
    ...PACOTE_NETWORK_OPTIONS,
  });
};

export const downloadLockedRegistryTarball = async ({
  identity,
  destination,
  cache,
  pacoteClient,
}) => {
  const resolvedPacoteClient = await resolvePacoteClient(pacoteClient);
  return resolvedPacoteClient.tarball.file(
    `${identity.name}@${identity.version}`,
    destination,
    {
      registry: PUBLIC_REGISTRY,
      cache,
      resolved: identity.resolved,
      integrity: identity.integrity,
      preferOnline: true,
      ...PACOTE_NETWORK_OPTIONS,
    },
  );
};

// execFile exposes the full output only on close. Keep a small prefix of
// each stream in case inherited handles prevent the close event entirely.
function diagnosticPrefix(stream, maxBuffer) {
  const limit = 64 * 1024;
  const bytes = Buffer.alloc(Math.min(limit, maxBuffer ?? limit));
  let length = 0;
  function capture(chunk) {
    const written = Buffer.isBuffer(chunk)
      ? chunk.copy(bytes, length)
      : bytes.write(chunk, length);
    length += written;
    if (length === bytes.length || written < Buffer.byteLength(chunk))
      stream.off("data", capture);
  }
  stream?.on("data", capture);
  return () => bytes.toString("utf8", 0, length);
}

// Windows distlib launches a Python worker. Keep the launcher alive for
// taskkill, and preserve output when the process tree has closed. An
// uncertain stop must leave the owning workspace available to its workers.
export const executeWindowsScancode = async (
  command,
  args,
  { timeout, ...options },
) => {
  const running = executeFile(command, args, options);
  const child = running.child;
  const stdout = diagnosticPrefix(child.stdout, options.maxBuffer);
  const stderr = diagnosticPrefix(child.stderr, options.maxBuffer);
  let failure;
  let timer;
  const expired = Symbol("deadline");
  const wait = (ms) =>
    new Promise((resolve) => {
      timer = setTimeout(resolve, ms, expired);
    });
  try {
    const result = await Promise.race([running, wait(timeout)]);
    if (result !== expired) return result;
    failure = new Error(
      `Native ScanCode exceeded its ${timeout} ms process deadline`,
    );
    const live = () =>
      Number.isSafeInteger(child.pid) &&
      child.pid > 0 &&
      !child.killed &&
      child.exitCode === null &&
      child.signalCode === null;
    // A pid from a completed launcher may already have been reassigned.
    if (!live()) {
      failure.scancodeTreeUnsettled = true;
      throw failure;
    }
    try {
      execFileSync(
        join(process.env.SystemRoot, "System32", "taskkill.exe"),
        ["/PID", String(child.pid), "/T", "/F"],
        { timeout: 10_000, windowsHide: true, shell: false, stdio: "pipe" },
      );
    } catch (error) {
      failure.scancodeTreeUnsettled = true;
      failure.cause = error;
      failure.message +=
        " (process-tree cleanup failed: " + error.message + ")";
      try {
        if (live()) child.kill();
      } catch (launcherError) {
        failure.launcherError = launcherError;
      }
    }
    // A failed tree stop can still close the launcher and yield its logs.
    // That close cannot certify worker exit or authorize workspace cleanup.
    const closed = await Promise.race([
      running.catch((error) => error),
      wait(10_000),
    ]);
    if (closed === expired) failure.scancodeTreeUnsettled = true;
    else {
      failure.stdout = closed.stdout;
      failure.stderr = closed.stderr;
    }
    throw failure;
  } finally {
    clearTimeout(timer);
    if (failure?.scancodeTreeUnsettled) {
      failure.stdout ??= stdout();
      failure.stderr ??= stderr();
      // Releasing local handles does not require a live or trusted PID.
      child.stdin?.destroy();
      child.stdout?.destroy();
      child.stderr?.destroy();
      child.unref();
    }
  }
};

export const collectNativeScancodeReport = async (
  { scancode, inputRoot, outputPath },
  {
    platform = process.platform,
    execute = platform === "win32" ? executeWindowsScancode : executeFile,
  } = {},
) => {
  if (typeof scancode !== "string" || scancode.length === 0) {
    controlFailure(
      "SCANCODE_COMMAND_REQUIRED",
      `A pinned ScanCode ${SCANCODE_TOOL.version} command path is required`,
    );
  }
  if (/\.(?:bat|cmd)$/iu.test(scancode)) {
    controlFailure(
      "SCANCODE_NATIVE_COMMAND_REQUIRED",
      "ScanCode must be invoked through a native executable without a command shell",
    );
  }
  const { perFileTimeoutSeconds, processTimeoutMs } =
    platform === "win32"
      ? WINDOWS_NATIVE_SCAN_BUDGET
      : DEFAULT_NATIVE_SCAN_BUDGET;
  const arguments_ = buildScancodeArguments({
    outputPath,
    inputRoot,
    perFileTimeoutSeconds,
  });
  try {
    const startedAt = performance.now();
    await execute(scancode, arguments_, {
      timeout: processTimeoutMs,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
      shell: false,
    });
    // Reject a late completion even if the child-process timer was delayed.
    if (performance.now() - startedAt >= processTimeoutMs)
      throw new Error(
        `Native ScanCode exceeded its ${processTimeoutMs} ms process deadline`,
      );
    const report = JSON.parse(await readFile(outputPath, "utf8"));
    if (
      scanExecutionObservation(report)?.perFileTimeoutSeconds !==
      perFileTimeoutSeconds
    )
      throw new Error(
        `Native ScanCode report does not confirm the requested ${perFileTimeoutSeconds}-second per-file budget`,
      );
    return report;
  } catch (error) {
    controlFailure(
      "SCANCODE_EXECUTION_FAILED",
      `Pinned ScanCode execution failed: ${error.message}`,
      error,
    );
  }
};

const retainEnvelope = async (corpusRoot, kind, artifactId, evidence) => ({
  ...(await retainBlob(
    corpusRoot,
    stableJson({ schemaVersion: 1, kind, artifactId, evidence }),
  )),
  kind,
});

const selectPackumentVersion = (packument, identity) => {
  const versionManifest = packument?.versions?.[identity.version];
  const publishedAt = packument?.time?.[identity.version];
  if (
    packument?.name !== identity.name ||
    versionManifest?.name !== identity.name ||
    versionManifest?.version !== identity.version ||
    versionManifest?.dist?.tarball !== identity.resolved ||
    versionManifest?.dist?.integrity !== identity.integrity ||
    !Array.isArray(versionManifest?.dist?.signatures) ||
    versionManifest.dist.signatures.length === 0 ||
    typeof publishedAt !== "string" ||
    !Number.isFinite(Date.parse(publishedAt))
  ) {
    productFailure(
      "PACKUMENT_IDENTITY_MISMATCH",
      `Packument does not match ${identity.name}@${identity.version}`,
    );
  }
  if (versionManifest.dist.attestations) {
    assertPublicRegistryUrl(
      versionManifest.dist.attestations.url,
      "npm attestation URL",
    );
  }
  return { versionManifest, publishedAt };
};

const authenticatePackument = ({
  identity,
  versionManifest,
  publishedAt,
  keyById,
}) => {
  for (const signature of versionManifest.dist.signatures) {
    const key = keyById.get(signature.keyid);
    if (!key) {
      productFailure(
        "REGISTRY_SIGNATURE_KEY_MISSING",
        `No registry key matches ${signature.keyid}`,
      );
    }
    try {
      verifyRegistrySignature({
        identity: { ...identity, publishedAt },
        signature,
        key,
      });
    } catch (error) {
      productFailure(
        "REGISTRY_SIGNATURE_INVALID",
        `Registry signature failed for ${identity.name}@${identity.version}`,
        error,
      );
    }
  }
};

const validatePacoteVerification = ({
  metadata,
  identity,
  versionManifest,
}) => {
  if (
    metadata?._resolved !== identity.resolved ||
    metadata?._integrity !== identity.integrity ||
    stableJson(metadata?._signatures) !==
      stableJson(versionManifest.dist.signatures)
  ) {
    productFailure(
      "PACOTE_VERIFICATION_MISMATCH",
      `Pacote did not verify the exact locked identity for ${identity.artifactId}`,
    );
  }
};

// Pacote authenticates each returned bundle and its package subject. Its
// predicateType wrapper is unsigned, and it does not check for missing bundles.
const missingProvenancePredicates = (
  identity,
  advertisement,
  attestations = [],
) => {
  const buildPredicate = advertisement?.provenance?.predicateType;
  if (
    typeof buildPredicate !== "string" ||
    !/^https:\/\/slsa\.dev\/provenance\/v\d+(?:\.\d+)*$/u.test(buildPredicate)
  ) {
    productFailure(
      "PROVENANCE_VERIFICATION_FAILED",
      `Missing or invalid advertised SLSA predicate for ${identity.artifactId}`,
    );
  }
  const missing = new Set([buildPredicate, NPM_PUBLISH_PREDICATE]);
  if (!Array.isArray(attestations)) {
    productFailure(
      "PROVENANCE_VERIFICATION_FAILED",
      `Invalid attestation collection for ${identity.artifactId}`,
    );
  }
  for (const attestation of attestations) {
    const envelope = attestation?.bundle?.dsseEnvelope;
    const material = attestation?.bundle?.verificationMaterial;
    let statement;
    try {
      statement = JSON.parse(
        UTF8_DECODER.decode(Buffer.from(envelope.payload, "base64")),
      );
    } catch {
      productFailure(
        "PROVENANCE_VERIFICATION_FAILED",
        `Invalid signed attestation payload for ${identity.artifactId}`,
      );
    }
    const predicateType = statement?.predicateType;
    if (
      envelope.payloadType !== "application/vnd.in-toto+json" ||
      typeof predicateType !== "string" ||
      predicateType !== attestation.predicateType
    ) {
      productFailure(
        "PROVENANCE_VERIFICATION_FAILED",
        `Signed attestation type disagrees with registry metadata for ${identity.artifactId}`,
      );
    }
    const certificate =
      material?.certificate ??
      material?.x509CertificateChain?.certificates?.[0];
    if (
      predicateType === buildPredicate &&
      (!certificate?.rawBytes || material.publicKey)
    ) {
      productFailure(
        "PROVENANCE_VERIFICATION_FAILED",
        `Missing build signing certificate for ${identity.artifactId}`,
      );
    }
    if (predicateType === NPM_PUBLISH_PREDICATE) {
      const keyid = envelope.signatures?.[0]?.keyid;
      const publish = statement.predicate;
      if (
        !keyid ||
        certificate ||
        material?.publicKey?.hint !== keyid ||
        publish?.registry !== PUBLIC_REGISTRY_ORIGIN ||
        publish.name !== identity.name ||
        publish.version !== identity.version
      ) {
        productFailure(
          "PROVENANCE_VERIFICATION_FAILED",
          `Invalid npm publish attestation for ${identity.artifactId}`,
        );
      }
    }
    missing.delete(predicateType);
  }
  return [...missing];
};

// commoncode.timeutils.time2tstamp emits UTC ISO datetimes, normally with
// path-safe (colonless) times. Python omits the fraction at an exact second.
const scanTimestampMicroseconds = (value) => {
  const match =
    typeof value === "string" &&
    /^(\d{4}-\d{2}-\d{2})T(\d{2})(:?)(\d{2})\3(\d{2})(?:\.(\d{6}))?$/u.exec(
      value,
    );
  if (!match || match[0] !== value)
    throw new Error("Malformed retained native scan timestamp");
  const [, date, hour, , minute, second, fraction] = match;
  const iso = `${date}T${hour}:${minute}:${second}.000Z`;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== iso)
    throw new Error("Invalid retained native scan timestamp");
  return BigInt(ms) * 1_000n + BigInt(fraction ?? "0");
};

const retainedScanFinishedWithinBudget = (header, execution) => {
  // ScanCode 32.5.0 omits the --timeout option at its 120-second default.
  const timeout = execution?.perFileTimeoutSeconds ?? 120;
  // Replay binds the guard to the original reported option, independent of
  // the platform performing recovery. Historical Windows scans also used 9600.
  const originalBudget =
    timeout === WINDOWS_NATIVE_SCAN_BUDGET.perFileTimeoutSeconds
      ? WINDOWS_NATIVE_SCAN_BUDGET
      : DEFAULT_NATIVE_SCAN_BUDGET;
  const limitMs = Math.min(
    Math.trunc(timeout / 2.5) * 1_000,
    originalBudget.processTimeoutMs,
  );
  const { duration, start_timestamp: start, end_timestamp: end } = header;
  if (duration !== undefined && (!Number.isFinite(duration) || duration < 0))
    throw new Error("Malformed retained native scan duration");
  const startUs =
    start === undefined ? undefined : scanTimestampMicroseconds(start);
  const endUs = end === undefined ? undefined : scanTimestampMicroseconds(end);
  if (startUs !== undefined && endUs !== undefined) {
    if (endUs < startUs)
      throw new Error("Reversed retained native scan timestamps");
    if (endUs - startUs >= BigInt(limitMs) * 1_000n) return false;
  } else if (duration === undefined) {
    return false;
  }
  return duration === undefined || duration * 1_000 < limitMs;
};

/** Raw-report replay uses the original input root and the current authenticated
 * archive census. It never upgrades a failed/partial report into scan evidence. */
const reusableScanReport = async ({
  reuseScanReports,
  reuseScanReportHashes,
  identity,
  inventory,
}) => {
  if (reuseScanReports === null) return null;
  const reportPath = join(
    reuseScanReports,
    "reports",
    `${identity.artifactId}.json`,
  );
  const expectedReportHash = reuseScanReportHashes.get(
    `reports/${identity.artifactId}.json`,
  );
  const reportExists = await exists(reportPath);
  if (expectedReportHash === undefined && !reportExists) return null;
  if (expectedReportHash === undefined || !reportExists)
    controlFailure(
      "REUSED_SCAN_REPORT_INVALID",
      "Retained native report membership changed after its original binding",
    );
  const originalInputRoot = join(reuseScanReports, "scan", identity.artifactId);
  const tarballPath = join(
    reuseScanReports,
    "tarballs",
    `${identity.artifactId}.tgz`,
  );
  try {
    const [reportStat, tarStat, inputStat] = await Promise.all([
      stat(reportPath),
      stat(tarballPath),
      stat(originalInputRoot),
    ]);
    if (
      !reportStat.isFile() ||
      reportStat.size > MAX_JSON_BYTES ||
      !tarStat.isFile() ||
      tarStat.size > ARCHIVE_LIMITS.compressedBytes ||
      !inputStat.isDirectory()
    )
      throw new Error(
        "Retained native scan inputs exceed their existing file bounds",
      );
    verifySha512Sri(await readFile(tarballPath), identity.integrity);
    const reportBytes = await readFile(reportPath);
    if (sha256(reportBytes) !== expectedReportHash)
      throw new Error(
        "Retained native report changed after its original diagnostic binding",
      );
    const report = JSON.parse(UTF8_DECODER.decode(reportBytes));
    const header = report?.headers?.length === 1 && report.headers[0];
    const input = header?.options?.input;
    const comparedPath = (path) =>
      process.platform === "win32"
        ? resolve(path).toLowerCase()
        : resolve(path);
    if (
      !Array.isArray(input) ||
      input.length !== 1 ||
      typeof input[0] !== "string" ||
      comparedPath(input[0]) !== comparedPath(originalInputRoot)
    )
      throw new Error(
        "Retained native report does not name its exact original input root",
      );
    const execution = scanExecutionObservation(report);
    const finishedWithinBudget = retainedScanFinishedWithinBudget(
      header,
      execution,
    );
    let failed = false;
    const inspectErrors = (value) => {
      if (!value || typeof value !== "object") return;
      for (const [key, child] of Object.entries(value)) {
        if (key === "errors" || key === "scan_errors") {
          if (
            !Array.isArray(child) ||
            child.some((entry) => typeof entry !== "string")
          )
            throw new Error("Malformed retained native scanner errors");
          failed ||= child.length > 0;
        }
        inspectErrors(child);
      }
    };
    inspectErrors(report);
    if (
      !Array.isArray(header.errors) ||
      !Array.isArray(report.files) ||
      report.files.some(
        (file) =>
          !file || typeof file !== "object" || !Array.isArray(file.scan_errors),
      )
    )
      throw new Error(
        "Retained native report is missing its original resource/error inventory",
      );
    // This information-only projection validates the actual reported byte
    // identities even for a recognizable failed native scan. It is never kept
    // as findings; successful replay normalizes the untouched original below.
    const information = normalizeScancodeReport(
      {
        headers: [{ ...header, errors: [] }],
        files: report.files.map(
          ({ path, type, name, size, sha256: digest }) => ({
            path,
            type,
            name,
            size,
            sha256: digest,
            scan_errors: [],
          }),
        ),
      },
      { artifactId: identity.artifactId, inputRoot: originalInputRoot },
    );
    try {
      bindScanCoverage(information, inventory, identity.artifactId);
    } catch (error) {
      if (error instanceof IncompleteScanCoverageError) return null;
      throw error;
    }
    if (failed) return null;
    const normalized = bindScanCoverage(
      normalizeScancodeReport(report, {
        artifactId: identity.artifactId,
        inputRoot: originalInputRoot,
      }),
      inventory,
      identity.artifactId,
    );
    return finishedWithinBudget ? { report, normalized, execution } : null;
  } catch (error) {
    controlFailure(
      "REUSED_SCAN_REPORT_INVALID",
      `Retained native report cannot be reused for ${identity.artifactId}`,
      error,
    );
  }
};

const acquireArtifact = async ({
  identity,
  occurrences = [],
  stagingRoot,
  corpusRoot,
  cache,
  fetchImpl,
  sleep,
  registryKeys,
  keyById,
  downloadTarball,
  verifyPackageMetadata,
  scanArtifact,
  pacoteClient,
  scancode,
  reuseScanReports = null,
  reuseScanReportHashes = null,
  retainTarball = false,
}) => {
  const packument = await fetchJsonWithRetry(packumentUrl(identity.name), {
    fetchImpl,
    sleep,
  });
  const { versionManifest, publishedAt } = selectPackumentVersion(
    packument,
    identity,
  );
  authenticatePackument({
    identity,
    versionManifest,
    publishedAt,
    keyById,
  });
  const advertisement = versionManifest.dist.attestations;
  let metadata;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      metadata = await verifyPackageMetadata({
        identity,
        versionManifest,
        hasAttestations: Boolean(advertisement),
        registryKeys,
        cache: attempt === 1 ? cache : join(cache, identity.artifactId),
        pacoteClient,
      });
    } catch (error) {
      if (isTransientRegistryError(error)) {
        externalBlocked(
          "PACKAGE_METADATA_UNAVAILABLE",
          `Pacote metadata transport remained unavailable for ${identity.artifactId}`,
          error,
        );
      }
      productFailure(
        "PACKAGE_METADATA_VERIFICATION_FAILED",
        `Pacote metadata verification failed for ${identity.artifactId}`,
        error,
      );
    }
    validatePacoteVerification({ metadata, identity, versionManifest });
    if (!advertisement) break;
    const missing = missingProvenancePredicates(
      identity,
      advertisement,
      metadata._attestationBundles,
    );
    if (!missing.length) break;
    if (attempt === 2) {
      externalBlocked(
        "PROVENANCE_ATTESTATIONS_INCOMPLETE",
        `Registry did not return required attestations for ${identity.artifactId}: ${missing.join(", ")}`,
      );
    }
    await sleep(REGISTRY_RETRY_MINIMUM_MS);
  }

  const tarballPath = join(
    stagingRoot,
    "tarballs",
    `${identity.artifactId}.tgz`,
  );
  const scanRoot = join(stagingRoot, "scan", identity.artifactId);
  const reportPath = join(
    stagingRoot,
    "reports",
    `${identity.artifactId}.json`,
  );
  await mkdir(dirname(tarballPath), { recursive: true });
  await mkdir(dirname(reportPath), { recursive: true });
  let downloadResult;
  try {
    downloadResult = await downloadTarball({
      identity,
      destination: tarballPath,
      cache,
      pacoteClient,
      fetchImpl,
    });
  } catch (error) {
    if (isTransientRegistryError(error)) {
      externalBlocked(
        "TARBALL_DOWNLOAD_UNAVAILABLE",
        `Tarball download was externally blocked for ${identity.artifactId}`,
        error,
      );
    }
    productFailure(
      "TARBALL_DOWNLOAD_FAILED",
      `Tarball download failed for ${identity.artifactId}`,
      error,
    );
  }
  if (
    downloadResult?.resolved !== identity.resolved ||
    String(downloadResult?.integrity) !== identity.integrity
  ) {
    productFailure(
      "TARBALL_DOWNLOAD_IDENTITY_MISMATCH",
      `Downloaded tarball identity changed for ${identity.artifactId}`,
    );
  }
  const compressed = await stat(tarballPath);
  if (compressed.size > ARCHIVE_LIMITS.compressedBytes) {
    productFailure(
      "TARBALL_LIMIT_EXCEEDED",
      `Tarball exceeds the compressed-byte safety limit for ${identity.artifactId}`,
    );
  }
  const tarballBytes = await readFile(tarballPath);
  try {
    verifySha512Sri(tarballBytes, identity.integrity);
  } catch (error) {
    productFailure(
      "TARBALL_AUTHENTICATION_FAILED",
      `Tarball SRI mismatch for ${identity.artifactId}`,
      error,
    );
  }
  const tarball = {
    sha256: sha256(tarballBytes),
    bytes: tarballBytes.length,
  };
  let inventory;
  try {
    inventory = await inspectPackageTarball(tarballPath, identity);
    validateBundledPackageClaims(inventory, occurrences);
  } catch (error) {
    productFailure(
      "ARCHIVE_INSPECTION_FAILED",
      `Archive inspection failed for ${identity.artifactId}`,
      error,
    );
  }

  const blobs = [];
  const evidenceFiles = [];
  for (const evidenceFile of inventory.evidenceFiles) {
    const { bytes, ...facts } = evidenceFile;
    const blob = {
      ...(await retainBlob(corpusRoot, bytes)),
      kind: "PACKAGE_EVIDENCE_FILE",
    };
    blobs.push(blob);
    evidenceFiles.push({ ...facts, blob });
  }
  const archiveEvidence = {
    archiveRoot: inventory.archiveRoot,
    compressedBytes: inventory.compressedBytes,
    duplicateEntries: inventory.duplicateEntries,
    expandedBytes: inventory.expandedBytes,
    physicalEntryCount: inventory.physicalEntryCount,
    packageIdentity: inventory.packageIdentity,
    packageMetadata: inventory.packageMetadata,
    tarball,
    entries: inventory.entries,
    evidenceFiles,
  };
  if (inventory.bundledPackages?.length) {
    archiveEvidence.bundledPackages = [];
    for (const { bytes, ...member } of inventory.bundledPackages) {
      const blob = {
        ...(await retainBlob(corpusRoot, bytes)),
        kind: "PACKAGE_EVIDENCE_FILE",
      };
      blobs.push(blob);
      archiveEvidence.bundledPackages.push({ ...member, blob });
    }
  }
  const archiveBlob = await retainEnvelope(
    corpusRoot,
    "ARCHIVE_INVENTORY",
    identity.artifactId,
    archiveEvidence,
  );
  blobs.push(archiveBlob);

  const signatures = versionManifest.dist.signatures;
  const signatureBlob = await retainEnvelope(
    corpusRoot,
    "REGISTRY_SIGNATURE",
    identity.artifactId,
    {
      publishedAt,
      signatures,
      keyids: signatures.map(({ keyid }) => keyid),
    },
  );
  blobs.push(signatureBlob);

  const attestations = metadata._attestationBundles || [];
  const provenanceState = versionManifest.dist.attestations
    ? "VERIFIED"
    : "NOT_PUBLISHED";
  const provenanceBlob = await retainEnvelope(
    corpusRoot,
    "NPM_PROVENANCE",
    identity.artifactId,
    {
      state: provenanceState,
      advertisement: versionManifest.dist.attestations || null,
      attestations,
    },
  );
  blobs.push(provenanceBlob);

  try {
    await mkdir(dirname(scanRoot), { recursive: true });
    await materializePackageForScan(tarballPath, inventory, scanRoot, {
      excludedFileSuffixes: SCANCODE_PRE_SCAN_EXCLUDED_FILE_SUFFIXES,
    });
  } catch (error) {
    controlFailure(
      "SCAN_MATERIALIZATION_FAILED",
      `Authenticated package could not be materialized for ${identity.artifactId}`,
      error,
    );
  }
  let rawScan;
  const reusedScan = await reusableScanReport({
    reuseScanReports,
    reuseScanReportHashes,
    identity,
    inventory,
  });
  try {
    rawScan = reusedScan
      ? reusedScan.report
      : await scanArtifact({
          artifactId: identity.artifactId,
          inputRoot: scanRoot,
          outputPath: reportPath,
          inventory,
          scancode,
        });
  } catch (error) {
    if (error instanceof AcquisitionError) {
      throw error;
    }
    controlFailure(
      "SCANCODE_EXECUTION_FAILED",
      `ScanCode execution failed for ${identity.artifactId}`,
      error,
    );
  }
  let normalizedScan;
  let execution;
  try {
    execution = scanExecutionObservation(rawScan);
    normalizedScan = reusedScan
      ? reusedScan.normalized
      : normalizeScancodeReport(rawScan, {
          artifactId: identity.artifactId,
          inputRoot: scanRoot,
        });
    if (!reusedScan)
      normalizedScan = bindScanCoverage(
        normalizedScan,
        inventory,
        identity.artifactId,
      );
  } catch (error) {
    productFailure(
      "SCANCODE_FINDINGS_INVALID",
      `ScanCode findings are incomplete for ${identity.artifactId}`,
      error,
    );
  }
  const scanBlob = await retainEnvelope(
    corpusRoot,
    "SCANCODE_FINDINGS",
    identity.artifactId,
    normalizedScan,
  );
  blobs.push(scanBlob);

  const acquired = {
    evidence: {
      artifactId: identity.artifactId,
      tarball,
      archive: { state: "VERIFIED", evidence: archiveBlob },
      registrySignature: {
        state: "VERIFIED",
        publishedAt,
        signatures,
        evidence: signatureBlob,
      },
      provenance: { state: provenanceState, evidence: provenanceBlob },
      scan: {
        state: "VERIFIED",
        evidence: scanBlob,
        ...(execution === undefined ? {} : { execution }),
      },
    },
    blobs,
    keyids: signatures.map(({ keyid }) => keyid),
    ...(retainTarball
      ? {
          tarballBlob: await retainBlob(corpusRoot, tarballBytes),
          materialEvidence: { archive: archiveEvidence, scan: normalizedScan },
        }
      : {}),
  };
  // The enclosing acquisition owns cleanup after the complete corpus succeeds.
  // A later failure must retain every original report and native input tree.
  return acquired;
};

/** Collect unreviewed originals for a lock-derived identity in a separate recipient store. */
export const acquireRecipientRegistryArtifact = async ({
  identity,
  occurrences,
  stagingRoot,
  corpusRoot,
  registryKeys,
  fetchImpl = fetch,
  sleep = delay,
  downloadTarball = downloadLockedRegistryTarball,
  verifyPackageMetadata = defaultVerifyPackageMetadata,
  scanArtifact = collectNativeScancodeReport,
  pacoteClient = null,
  scancode = null,
}) => {
  const { name, version, resolved, integrity, artifactId } = identity;
  if (
    artifactId !== sha256(stableJson({ name, version, resolved, integrity })) ||
    assertPublicRegistryUrl(resolved, "Recipient tarball URL") !== resolved
  ) {
    throw new TypeError("Invalid lock-derived recipient archive identity");
  }
  const keyById = new Map(registryKeys.map((key) => [key.keyid, key]));
  return acquireArtifact({
    identity,
    occurrences,
    stagingRoot,
    corpusRoot,
    cache: join(stagingRoot, "cache"),
    fetchImpl,
    sleep,
    registryKeys,
    keyById,
    downloadTarball,
    verifyPackageMetadata,
    scanArtifact,
    pacoteClient,
    scancode,
    retainTarball: true,
  });
};

export const publishEvidence = async ({
  repositoryRoot,
  stagingCorpus,
  manifest,
  warn = (message) => process.stderr.write(`${message}\n`),
}) => {
  const provenanceRoot = join(repositoryRoot, "docs", "provenance");
  const evidenceParent = join(provenanceRoot, "evidence");
  const destinationCorpus = join(evidenceParent, "npm");
  const destinationManifest = join(provenanceRoot, EVIDENCE_MANIFEST_NAME);
  const operation = randomUUID();
  const pendingCorpus = join(evidenceParent, `.npm.${operation}.pending`);
  const backupCorpus = join(evidenceParent, `.npm.${operation}.backup`);
  const pendingManifest = join(
    provenanceRoot,
    `.npm-package-evidence.${operation}.pending.json`,
  );
  const backupManifest = join(
    provenanceRoot,
    `.npm-package-evidence.${operation}.backup.json`,
  );
  await mkdir(evidenceParent, { recursive: true });
  await cp(stagingCorpus, pendingCorpus, {
    recursive: true,
    errorOnExist: true,
    force: false,
  });
  for (const filename of [".gitattributes", "README.md"]) {
    const repositoryOwnedPath = join(destinationCorpus, filename);
    if (await exists(repositoryOwnedPath)) {
      // Repository policy and documentation are not acquired evidence. Preserve
      // them across the atomic corpus swap without admitting them to the CAS.
      await writeFile(
        join(pendingCorpus, filename),
        await readFile(repositoryOwnedPath),
        { flag: "wx" },
      );
    }
  }
  await writeFile(pendingManifest, stableJson(manifest), { flag: "wx" });
  const hadCorpus = await exists(destinationCorpus);
  const hadManifest = await exists(destinationManifest);
  let previousManifest = null;
  if (hadManifest) {
    try {
      previousManifest = JSON.parse(
        await readFile(destinationManifest, "utf8"),
      );
    } catch (_error) {
      previousManifest = null;
    }
  }
  const jsonQualityCheck = await findRetiredJsonQualityBlobReferences({
    repositoryRoot,
    manifest,
    previousManifest,
  });
  let installedCorpus = false;
  let installedManifest = false;
  try {
    if (hadCorpus) {
      await rename(destinationCorpus, backupCorpus);
    }
    if (hadManifest) {
      await rename(destinationManifest, backupManifest);
    }
    await rename(pendingCorpus, destinationCorpus);
    installedCorpus = true;
    await rename(pendingManifest, destinationManifest);
    installedManifest = true;
    await rm(backupCorpus, { recursive: true, force: true });
    await rm(backupManifest, { force: true });
  } catch (error) {
    if (installedManifest) {
      await rm(destinationManifest, { force: true });
    }
    if (installedCorpus) {
      await rm(destinationCorpus, { recursive: true, force: true });
    }
    if (hadManifest && (await exists(backupManifest))) {
      await rename(backupManifest, destinationManifest);
    }
    if (hadCorpus && (await exists(backupCorpus))) {
      await rename(backupCorpus, destinationCorpus);
    }
    throw error;
  } finally {
    await rm(pendingCorpus, { recursive: true, force: true });
    await rm(pendingManifest, { force: true });
  }
  if (jsonQualityCheck.missing.length > 0) {
    warn(`Warning: ${formatRetiredJsonQualityBlobMessage(jsonQualityCheck)}`);
  }
  return {
    retiredJsonQualityBlobPaths: jsonQualityCheck.retired,
    missingJsonQualityBlobPaths: jsonQualityCheck.missing,
  };
};

const publishEvidenceShard = async ({
  repositoryRoot,
  outputRoot,
  stagingCorpus,
  shard,
}) => {
  const destination = resolve(repositoryRoot, outputRoot);
  if (await exists(destination)) {
    controlFailure(
      "SHARD_OUTPUT_EXISTS",
      `Evidence shard output already exists: ${destination}`,
    );
  }
  const pending = `${destination}.${randomUUID()}.pending`;
  await mkdir(dirname(destination), { recursive: true });
  try {
    await cp(stagingCorpus, pending, {
      recursive: true,
      errorOnExist: true,
      force: false,
    });
    await writeFile(join(pending, SHARD_MANIFEST_NAME), stableJson(shard), {
      flag: "wx",
    });
    await rename(pending, destination);
  } finally {
    await rm(pending, { recursive: true, force: true });
  }
};

// Reuse is explicit and offline-verified against its own original lockfile.
// Current graph identity, policy, and final closure are still checked afresh.
const readReusableEvidence = async (repositoryRoot) => {
  const provenanceRoot = join(repositoryRoot, "docs", "provenance");
  const [manifest, lockfileBytes, schema] = await Promise.all([
    readFile(join(provenanceRoot, EVIDENCE_MANIFEST_NAME), "utf8").then(
      JSON.parse,
    ),
    readFile(join(repositoryRoot, "package-lock.json")),
    readFile(
      join(
        DEFAULT_REPOSITORY_ROOT,
        "docs/provenance/npm-package-evidence.schema.json",
      ),
      "utf8",
    ).then(JSON.parse),
  ]);
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  addFormats(ajv);
  const validate = ajv.compile(schema);
  if (!validate(manifest)) {
    controlFailure(
      "REUSE_MANIFEST_INVALID",
      `Reusable evidence violates its schema: ${stableJson(validate.errors)}`,
    );
  }
  const blobRoot = join(provenanceRoot, "evidence", "npm");
  await verifyEvidenceManifest({ manifest, lockfileBytes, blobRoot });
  if (stableJson(manifest.policy) !== stableJson(archiveEvidencePolicy())) {
    controlFailure(
      "REUSE_POLICY_MISMATCH",
      "Reusable evidence was acquired under a different policy",
    );
  }
  return {
    manifest,
    blobRoot,
    byArtifact: new Map(
      manifest.artifacts.map((artifact) => [artifact.artifactId, artifact]),
    ),
  };
};

const retainReusableArtifact = async (
  artifact,
  sourceRoot,
  destinationRoot,
) => {
  const evidence = Object.fromEntries(
    [
      "artifactId",
      "tarball",
      "archive",
      "registrySignature",
      "provenance",
      "scan",
    ].map((key) => [key, artifact[key]]),
  );
  const references = [
    artifact.archive.evidence,
    artifact.registrySignature.evidence,
    artifact.provenance.evidence,
    artifact.scan.evidence,
  ];
  const archive = JSON.parse(
    await readFile(join(sourceRoot, artifact.archive.evidence.path), "utf8"),
  );
  references.push(...archive.evidence.evidenceFiles.map(({ blob }) => blob));
  references.push(
    ...(archive.evidence.bundledPackages ?? []).map(({ blob }) => blob),
  );
  for (const reference of references) {
    const bytes = await readFile(join(sourceRoot, reference.path));
    const retained = await retainBlob(destinationRoot, bytes);
    if (
      retained.sha256 !== reference.sha256 ||
      retained.bytes !== reference.bytes
    ) {
      controlFailure(
        "REUSE_BLOB_CHANGED",
        "Reusable evidence changed after verification",
      );
    }
    if (reference.kind === "NPM_PROVENANCE") {
      const { advertisement, attestations } = JSON.parse(bytes).evidence;
      if (!advertisement && artifact.provenance.state === "NOT_PUBLISHED")
        continue;
      const missing = missingProvenancePredicates(
        artifact,
        advertisement,
        attestations,
      );
      if (missing.length) {
        controlFailure(
          "REUSE_PROVENANCE_INCOMPLETE",
          `Reusable provenance lacks required attestations for ${artifact.artifactId}: ${missing.join(", ")}`,
        );
      }
    }
  }
  return {
    evidence,
    blobs: references,
    keyids: artifact.registrySignature.signatures.map(({ keyid }) => keyid),
  };
};

/** Compare exact evidence semantics while preserving the historical interpreter observation. */
export const compareCommittedEvidence = async ({
  repositoryRoot,
  manifest,
  lockfileBytes,
}) => {
  const provenanceRoot = join(repositoryRoot, "docs", "provenance");
  let committed;
  try {
    committed = JSON.parse(
      await readFile(join(provenanceRoot, EVIDENCE_MANIFEST_NAME), "utf8"),
    );
  } catch (error) {
    controlFailure(
      "COMMITTED_EVIDENCE_UNAVAILABLE",
      "Verify-only acquisition requires committed npm package evidence",
      error,
    );
  }
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  addFormats(ajv);
  const validate = ajv.compile(
    JSON.parse(
      await readFile(
        join(
          DEFAULT_REPOSITORY_ROOT,
          "docs/provenance/npm-package-evidence.schema.json",
        ),
        "utf8",
      ),
    ),
  );
  for (const document of [committed, manifest]) {
    if (!validate(document))
      controlFailure(
        "COMMITTED_EVIDENCE_SCHEMA_INVALID",
        `Evidence comparison requires valid runtime and semantic policy records: ${stableJson(validate.errors)}`,
      );
  }
  // Original Python and per-file budget observations stay in their source
  // documents. Every normalized finding, digest and policy field remains exact.
  if (
    stableJson(comparableEvidenceFacts(committed)) !==
    stableJson(comparableEvidenceFacts(manifest))
  ) {
    controlFailure(
      "COMMITTED_EVIDENCE_DIFFERENT",
      "Fresh npm package evidence differs from the committed corpus",
    );
  }
  return verifyEvidenceManifest({
    manifest: committed,
    lockfileBytes,
    blobRoot: join(provenanceRoot, "evidence", "npm"),
  });
};

export const acquireEvidence = async ({
  repositoryRoot = DEFAULT_REPOSITORY_ROOT,
  fetchImpl = fetch,
  sleep = delay,
  downloadTarball = downloadLockedRegistryTarball,
  verifyPackageMetadata = defaultVerifyPackageMetadata,
  scanArtifact = collectNativeScancodeReport,
  pacoteClient = null,
  scancode = null,
  registryKeySnapshot = null,
  registryKeysPath = null,
  write = false,
  shard = null,
  reuseEvidenceFrom = null,
  reuseScanReports = null,
  reuseScanReportsSha256 = null,
  warn = undefined,
} = {}) => {
  const reusable =
    reuseEvidenceFrom === null
      ? null
      : await readReusableEvidence(resolve(repositoryRoot, reuseEvidenceFrom));
  let reuseScanReportHashes = null;
  if ((reuseScanReports === null) !== (reuseScanReportsSha256 === null))
    throw new TypeError(
      "Retained native report reuse requires its original diagnostic SHA-256 binding",
    );
  if (reuseScanReports !== null) {
    if (typeof reuseScanReports !== "string" || !reuseScanReports.length)
      throw new TypeError(
        "Retained scan report reuse requires an explicit working root",
      );
    reuseScanReports = resolve(repositoryRoot, reuseScanReports);
    if (!(await stat(reuseScanReports)).isDirectory())
      throw new TypeError(
        "Retained scan report working root must be a directory",
      );
    if (
      typeof reuseScanReportsSha256 !== "string" ||
      !/^[a-f0-9]{64}$/u.test(reuseScanReportsSha256)
    )
      throw new TypeError(
        "Retained native report binding must be an original SHA-256 diagnostic",
      );
    const binding = await nativeScanReportsDigest(reuseScanReports);
    if (binding.sha256 !== reuseScanReportsSha256)
      controlFailure(
        "REUSED_SCAN_REPORT_BINDING_MISMATCH",
        "Retained native reports differ from their original failure diagnostic binding",
      );
    reuseScanReportHashes = binding.reportHashes;
  }
  const lockfileBytes = await readFile(
    join(repositoryRoot, "package-lock.json"),
  );
  const graph = normalizeLockedRegistryGraph(lockfileBytes);
  const releaseRoot = join(repositoryRoot, ".release");
  const stagingRoot = join(releaseRoot, `npm-evidence-${randomUUID()}`);
  const corpusRoot = join(stagingRoot, "corpus");
  const cache = join(stagingRoot, "cache");
  await mkdir(corpusRoot, { recursive: true });
  let completed = false;
  try {
    if (registryKeySnapshot !== null && registryKeysPath !== null) {
      throw new TypeError(
        "Registry keys must come from either a snapshot value or a snapshot path",
      );
    }
    let resolvedKeySnapshot = registryKeySnapshot;
    if (registryKeysPath !== null) {
      try {
        resolvedKeySnapshot = JSON.parse(
          await readFile(resolve(repositoryRoot, registryKeysPath), "utf8"),
        );
      } catch (error) {
        controlFailure(
          "REGISTRY_KEY_SNAPSHOT_UNAVAILABLE",
          `Registry key snapshot could not be read: ${registryKeysPath}`,
          error,
        );
      }
    }
    if (resolvedKeySnapshot === null) {
      resolvedKeySnapshot = await createRegistryKeySnapshot({
        fetchImpl,
        sleep,
      });
    }
    const registryKeys = validateRegistryKeySnapshot(resolvedKeySnapshot);
    const keyById = new Map();
    for (const key of registryKeys) {
      keyById.set(key.keyid, key);
    }
    for (const key of reusable?.manifest.registryKeys ?? []) {
      const current = keyById.get(key.keyid);
      if (current && stableJson(current) !== stableJson(key)) {
        controlFailure(
          "REUSE_REGISTRY_KEY_CONFLICT",
          `Conflicting registry key evidence for ${key.keyid}`,
        );
      }
      keyById.set(key.keyid, key);
    }

    const artifacts = [];
    const blobs = [];
    const usedKeyids = new Set();
    const selectedArtifacts = shard
      ? selectShardArtifacts(graph.artifacts, shard)
      : graph.artifacts;
    for (const identity of selectedArtifacts) {
      const previous = reusable?.byArtifact.get(identity.artifactId);
      const acquired = previous
        ? await retainReusableArtifact(previous, reusable.blobRoot, corpusRoot)
        : await acquireArtifact({
            identity,
            occurrences: graph.occurrences.filter(
              ({ artifactId }) => artifactId === identity.artifactId,
            ),
            stagingRoot,
            corpusRoot,
            cache,
            fetchImpl,
            sleep,
            registryKeys,
            keyById,
            downloadTarball,
            verifyPackageMetadata,
            scanArtifact,
            pacoteClient,
            scancode,
            reuseScanReports,
            reuseScanReportHashes,
          });
      artifacts.push(acquired.evidence);
      blobs.push(...acquired.blobs);
      acquired.keyids.forEach((keyid) => usedKeyids.add(keyid));
    }
    const retainedKeys = [...usedKeyids].map((keyid) => keyById.get(keyid));
    const policy = archiveEvidencePolicy();
    if (shard) {
      const shardDocument = createEvidenceShard({
        graph,
        policy,
        registryKeys: retainedKeys,
        artifacts,
        blobs,
        shard,
      });
      const summary = await verifyEvidenceShard({
        shard: shardDocument,
        lockfileBytes,
        blobRoot: corpusRoot,
      });
      await publishEvidenceShard({
        repositoryRoot,
        outputRoot: shard.outputRoot,
        stagingCorpus: corpusRoot,
        shard: shardDocument,
      });
      completed = true;
      return { shard: shardDocument, summary, wrote: false };
    }

    const manifest = createEvidenceManifest({
      graph,
      policy,
      registryKeys: retainedKeys,
      artifacts,
      blobs,
    });
    const summary = await verifyEvidenceManifest({
      manifest,
      lockfileBytes,
      blobRoot: corpusRoot,
    });

    if (write) {
      await publishEvidence({
        repositoryRoot,
        stagingCorpus: corpusRoot,
        manifest,
        ...(warn ? { warn } : {}),
      });
    } else {
      await compareCommittedEvidence({
        repositoryRoot,
        manifest,
        lockfileBytes,
      });
    }
    completed = true;
    return { manifest, summary, wrote: write };
  } catch (error) {
    let reportBinding;
    let bindingDiagnostic;
    try {
      reportBinding = (await nativeScanReportsDigest(stagingRoot)).sha256;
      bindingDiagnostic = `; original native reports SHA-256 ${reportBinding}`;
    } catch (bindingError) {
      bindingDiagnostic = `; native report binding unavailable: ${bindingError.message}`;
    }
    throw new AcquisitionError(
      error instanceof AcquisitionError
        ? error.classification
        : "CONTROL_FAILURE",
      error instanceof AcquisitionError ? error.code : "ACQUISITION_FAILED",
      `Original acquisition working files retained at ${stagingRoot}${bindingDiagnostic}`,
      {
        cause: error,
        retainedWorkingRoot: stagingRoot,
        retainedScanReportsSha256: reportBinding,
      },
    );
  } finally {
    if (completed) await rm(stagingRoot, { recursive: true, force: true });
  }
};

export const parseAcquisitionArguments = (
  arguments_,
  environment = process.env,
) => {
  if (!Array.isArray(arguments_)) {
    throw new TypeError("Acquisition arguments must be an array");
  }
  let write = false;
  let scancode = null;
  let shardCount = null;
  let shardIndex = null;
  let outputRoot = null;
  let registryKeysPath = null;
  let reuseEvidenceFrom = null;
  let reuseScanReports = null;
  let reuseScanReportsSha256 = null;
  const seen = new Set();
  for (const argument of arguments_) {
    const key = argument === "--write" ? "--write" : argument.split("=", 1)[0];
    const semanticKey = key.replace(/-env$/u, "");
    if (seen.has(semanticKey)) {
      throw new TypeError(`Duplicate acquisition argument: ${semanticKey}`);
    }
    seen.add(semanticKey);
    if (argument.startsWith("--reuse-evidence=") && argument.length > 17) {
      reuseEvidenceFrom = argument.slice(17);
    } else if (
      argument.startsWith("--reuse-scan-reports=") &&
      argument.length > 21
    ) {
      reuseScanReports = argument.slice(21);
    } else if (
      argument.startsWith("--reuse-scan-reports-sha256=") &&
      argument.length > 28
    ) {
      reuseScanReportsSha256 = argument.slice(28);
    } else if (argument === "--write") {
      write = true;
    } else if (argument.startsWith("--scancode=") && argument.length > 11) {
      scancode = argument.slice(11);
    } else if (argument.startsWith("--scancode-env=") && argument.length > 15) {
      const name = argument.slice(15);
      if (!/^[A-Z][A-Z0-9_]*$/u.test(name)) {
        throw new TypeError(`Invalid environment variable name: ${name}`);
      }
      scancode = environment[name];
      if (typeof scancode !== "string" || scancode.length === 0) {
        throw new TypeError(
          `Acquisition environment variable ${name} is not set`,
        );
      }
    } else if (argument.startsWith("--shard-count=") && argument.length > 14) {
      shardCount = argument.slice(14);
    } else if (argument.startsWith("--shard-index=") && argument.length > 14) {
      shardIndex = argument.slice(14);
    } else if (
      argument.startsWith("--shard-index-env=") &&
      argument.length > 18
    ) {
      const name = argument.slice(18);
      if (!/^[A-Z][A-Z0-9_]*$/u.test(name)) {
        throw new TypeError(`Invalid environment variable name: ${name}`);
      }
      shardIndex = environment[name];
      if (typeof shardIndex !== "string" || shardIndex.length === 0) {
        throw new TypeError(
          `Acquisition environment variable ${name} is not set`,
        );
      }
    } else if (argument.startsWith("--output=") && argument.length > 9) {
      outputRoot = argument.slice(9);
    } else if (
      argument.startsWith("--registry-keys=") &&
      argument.length > 16
    ) {
      registryKeysPath = argument.slice(16);
    } else {
      throw new TypeError(`Unknown acquisition argument: ${argument}`);
    }
  }
  if (scancode !== null && /\.(?:bat|cmd)$/iu.test(scancode)) {
    throw new TypeError(
      "ScanCode must be a native executable, not a batch or command script",
    );
  }
  const shardArguments = [shardCount, shardIndex, outputRoot];
  const hasShardArgument = shardArguments.some((value) => value !== null);
  if (hasShardArgument && shardArguments.some((value) => value === null)) {
    throw new TypeError(
      "Shard acquisition requires --shard-count, --shard-index, and --output",
    );
  }
  let shard = null;
  if (hasShardArgument) {
    if (!/^\d+$/u.test(shardCount) || !/^\d+$/u.test(shardIndex)) {
      throw new TypeError("Shard count and index must be decimal integers");
    }
    shard = {
      count: Number(shardCount),
      index: Number(shardIndex),
      outputRoot,
    };
    // Validate the coordinate before any network or filesystem work begins.
    selectShardArtifacts([], shard);
    if (write) {
      throw new TypeError("--write cannot be combined with shard acquisition");
    }
  }
  if (
    (reuseScanReports === null) !== (reuseScanReportsSha256 === null) ||
    (reuseScanReportsSha256 !== null &&
      !/^[a-f0-9]{64}$/u.test(reuseScanReportsSha256))
  )
    throw new TypeError(
      "Retained scan report reuse requires its original diagnostic SHA-256 binding",
    );
  return {
    write,
    scancode,
    shard,
    registryKeysPath,
    ...(reuseEvidenceFrom === null ? {} : { reuseEvidenceFrom }),
    ...(reuseScanReports === null ? {} : { reuseScanReports }),
    ...(reuseScanReportsSha256 === null ? {} : { reuseScanReportsSha256 }),
  };
};

const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isMain) {
  try {
    const options = parseAcquisitionArguments(process.argv.slice(2));
    const result = await acquireEvidence(options);
    process.stdout.write(
      stableJson({
        status: options.shard
          ? "SHARD_WRITTEN"
          : options.write
            ? "WRITTEN"
            : "VERIFIED",
        summary: result.summary,
      }),
    );
  } catch (error) {
    process.stderr.write(`${error.stack || error.message}\n`);
    process.exitCode = 1;
  }
}

export {
  REGISTRY_RETRY_MINIMUM_MS,
  authenticatePackument,
  defaultVerifyPackageMetadata,
  isTransientRegistryError,
  missingProvenancePredicates,
  packumentUrl,
  selectPackumentVersion,
  validatePacoteVerification,
};
