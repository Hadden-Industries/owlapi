import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { productionDependencyDeclarations } from "./recipient-material-inputs.mjs";
import {
  originalCensusHashes,
  scanInputCensus,
} from "../../scripts/npm-measurement-census.mjs";
import {
  planReleaseMeasurements,
  reconcileReleaseMeasurementShard,
  verifyReleaseMeasurementShard,
} from "./release-measurement-reuse.mjs";
import {
  mkdir,
  cp,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { performance } from "node:perf_hooks";
import { once } from "node:events";
import { gzipSync } from "node:zlib";
import { jest } from "@jest/globals";

import {
  AcquisitionError,
  acquireEvidence,
  compareCommittedEvidence,
  collectNativeScancodeReport,
  executeWindowsScancode,
  fetchJsonWithRetry,
  parseAcquisitionArguments,
  publishEvidence,
} from "../acquire-npm-package-evidence.mjs";
import {
  mergeEvidenceShardDirectories,
  parseMergeArguments,
} from "../merge-npm-package-evidence.mjs";
import {
  parseParityArguments,
  verifyEvidenceAggregateParity,
} from "../verify-npm-package-evidence-parity.mjs";
import {
  verifyEvidenceManifest,
  verifyEvidenceShard,
} from "./evidence-manifest.mjs";
import { verifyRepositoryEvidence } from "../verify-npm-package-evidence.mjs";
import { computeCorpusRoot, retainBlob } from "./blob-store.mjs";
import { stableJson } from "./digests.mjs";
import { normalizeLockedRegistryGraph } from "./lock-graph.mjs";
import {
  RECIPIENT_MATERIAL_NAME,
  collectRecipientMaterial,
  prepareRecipientMaterial,
  readRecipientMaterial,
  verifyRetainedMaterialDecision,
} from "./recipient-material.mjs";
import { mergeEvidenceShardDocuments } from "./evidence-shards.mjs";
import {
  npmRegistryKeyId,
  registrySignaturePayload,
} from "./registry-signatures.mjs";

const BLOCK_BYTES = 512;
const temporaryRoots = [];
const servers = [];

afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map(
        (server) =>
          new Promise((resolveClose, rejectClose) =>
            server.close((error) =>
              error ? rejectClose(error) : resolveClose(),
            ),
          ),
      ),
  );
  await Promise.all(
    temporaryRoots.splice(0).map((root) => rm(root, { recursive: true })),
  );
});

const writeString = (buffer, offset, length, value) => {
  Buffer.from(value).copy(buffer, offset, 0, length);
};

const writeOctal = (buffer, offset, length, value) => {
  writeString(
    buffer,
    offset,
    length,
    `${value.toString(8).padStart(length - 1, "0")}\0`,
  );
};

const makeTarball = (entries) => {
  const chunks = [];
  for (const { path, body } of entries) {
    const bytes = Buffer.from(body);
    const header = Buffer.alloc(BLOCK_BYTES);
    writeString(header, 0, 100, path);
    writeOctal(header, 100, 8, 0o644);
    writeOctal(header, 108, 8, 0);
    writeOctal(header, 116, 8, 0);
    writeOctal(header, 124, 12, bytes.length);
    writeOctal(header, 136, 12, 0);
    header.fill(0x20, 148, 156);
    header[156] = "0".charCodeAt(0);
    writeString(header, 257, 6, "ustar\0");
    writeString(header, 263, 2, "00");
    const checksum = header.reduce((sum, byte) => sum + byte, 0);
    writeString(header, 148, 8, `${checksum.toString(8).padStart(6, "0")}\0 `);
    chunks.push(header, bytes);
    const padding = (BLOCK_BYTES - (bytes.length % BLOCK_BYTES)) % BLOCK_BYTES;
    if (padding > 0) {
      chunks.push(Buffer.alloc(padding));
    }
  }
  chunks.push(Buffer.alloc(BLOCK_BYTES * 2));
  return gzipSync(Buffer.concat(chunks), { mtime: 0 });
};

const integrity = (bytes) =>
  `sha512-${createHash("sha512").update(bytes).digest("base64")}`;

const makeRegistryFixture = ({
  name = "alpha",
  version = "1.0.0",
  archiveRoot = "package",
  additionalEntries = [],
  bundled = false,
  licenceFile = true,
  declarations = {},
  resolved = `https://registry.npmjs.org/alpha/-/alpha-${version}.tgz`,
} = {}) => {
  const tarball = makeTarball([
    {
      path: `${archiveRoot}/package.json`,
      body: `${JSON.stringify({
        name,
        version,
        license: "MIT",
        ...declarations,
        ...(bundled ? { bundleDependencies: ["@scope/child"] } : {}),
      })}\n`,
    },
    ...(licenceFile
      ? [{ path: `${archiveRoot}/LICENSE`, body: "MIT licence fixture\n" }]
      : []),
    { path: `${archiveRoot}/index.js`, body: "export default 1;\n" },
    ...additionalEntries,
    ...(bundled
      ? [
          {
            path: `${archiveRoot}/node_modules/@scope/child/package.json`,
            body: JSON.stringify({
              name: "@scope/child",
              version: "2.0.0",
              license: "ISC",
            }),
          },
        ]
      : []),
  ]);
  const lockedIntegrity = integrity(tarball);
  const publishedAt = "2024-01-01T00:00:00.000Z";
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const publicDer = publicKey.export({ format: "der", type: "spki" });
  const keyid = npmRegistryKeyId(publicDer);
  const signature = {
    keyid,
    sig: sign(
      "sha256",
      Buffer.from(registrySignaturePayload(name, version, lockedIntegrity)),
      privateKey,
    ).toString("base64"),
  };
  const key = {
    expires: null,
    keyid,
    keytype: "ecdsa-sha2-nistp256",
    scheme: "ecdsa-sha2-nistp256",
    key: publicDer.toString("base64"),
  };
  const versionManifest = {
    name,
    version,
    license: "MIT",
    dist: {
      tarball: resolved,
      integrity: lockedIntegrity,
      signatures: [signature],
    },
  };
  const packument = {
    name,
    versions: { [version]: versionManifest },
    time: { [version]: publishedAt },
  };
  const lockfileBytes = Buffer.from(
    `${JSON.stringify({
      lockfileVersion: 3,
      packages: {
        "": { name: "fixture", version: "1.0.0" },
        "node_modules/alpha": {
          name,
          version,
          resolved,
          integrity: lockedIntegrity,
          license: "MIT",
          ...declarations,
          ...(bundled ? { bundleDependencies: ["@scope/child"] } : {}),
        },
        ...(bundled
          ? {
              "node_modules/alpha/node_modules/@scope/child": {
                version: "2.0.0",
                inBundle: true,
                license: "ISC",
              },
            }
          : {}),
      },
    })}\n`,
  );
  return {
    tarball,
    lockedIntegrity,
    resolved,
    publishedAt,
    signature,
    key,
    packument,
    versionManifest,
    lockfileBytes,
  };
};

const startRegistryServer = async (fixture, overrides = {}) => {
  const attempts = new Map();
  const server = createServer((request, response) => {
    const count = (attempts.get(request.url) || 0) + 1;
    attempts.set(request.url, count);
    if (overrides.handle?.({ request, response, count })) {
      return;
    }
    if (request.url === "/-/npm/v1/keys") {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ keys: [fixture.key] }));
      return;
    }
    if (request.url === `/${encodeURIComponent(fixture.packument.name)}`) {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(fixture.packument));
      return;
    }
    if (request.url === new URL(fixture.resolved).pathname) {
      response.setHeader("content-type", "application/octet-stream");
      response.end(overrides.tarball || fixture.tarball);
      return;
    }
    response.statusCode = 404;
    response.end("not found");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  servers.push(server);
  const address = server.address();
  return {
    attempts,
    origin: `http://127.0.0.1:${address.port}`,
  };
};

const mappedFetch = (origin) => async (input, init) => {
  const requested = new URL(input);
  return fetch(
    new URL(`${requested.pathname}${requested.search}`, origin),
    init,
  );
};

const fixtureDownload = async ({ identity, destination, fetchImpl }) => {
  const response = await fetchImpl(identity.resolved, { redirect: "error" });
  if (!response.ok) {
    throw new Error(`tarball response ${response.status}`);
  }
  await writeFile(destination, Buffer.from(await response.arrayBuffer()));
  return { resolved: identity.resolved, integrity: identity.integrity };
};

const fixtureMetadataVerification = async ({ identity, versionManifest }) => ({
  _resolved: identity.resolved,
  _integrity: identity.integrity,
  _signatures: versionManifest.dist.signatures,
  _attestationBundles: [],
});

const fixtureScan = async ({ artifactId, inputRoot, inventory }) => ({
  headers: [
    {
      tool_name: "scancode-toolkit",
      tool_version: "32.5.0",
      output_format_version: "4.1.0",
      options: {
        input: [inputRoot],
        "--license": true,
        "--copyright": true,
        "--package": true,
        "--info": true,
        "--generated": true,
        "--unknown-licenses": true,
        "--license-text": true,
        "--license-references": true,
        "--processes": 1,
      },
      errors: [],
      warnings: [],
      message: artifactId,
    },
  ],
  packages: [],
  dependencies: [],
  license_detections: [],
  // Real ScanCode 4.1 reports the scanned root and materialized directories even
  // when the authenticated tar header did not contain those directory entries.
  files: [
    {
      path: basename(inputRoot),
      type: "directory",
      name: basename(inputRoot),
      size: 0,
      scan_errors: [],
    },
    ...inventory.entries.map((entry) => ({
      path: `${basename(inputRoot)}/${entry.path}`,
      type: entry.type === "FILE" ? "file" : "directory",
      name: entry.path.split("/").at(-1),
      size: entry.size,
      sha256: entry.sha256,
      scan_errors: [],
    })),
  ],
});

const fixtureScanWithout =
  (...archivePaths) =>
  async (options) => {
    const report = await fixtureScan(options);
    const omittedPaths = new Set(
      archivePaths.map(
        (archivePath) => `${basename(options.inputRoot)}/${archivePath}`,
      ),
    );
    report.files = report.files.filter(({ path }) => !omittedPaths.has(path));
    return report;
  };

const recipientDigest = (bytes) =>
  createHash("sha256").update(bytes).digest("hex");

const materialRecordSha256 = async (directory) =>
  recipientDigest(await readFile(join(directory, RECIPIENT_MATERIAL_NAME)));

const recipientFixture = async (fixture) => {
  const registry = await startRegistryServer(fixture);
  const repositoryRoot = await mkdtemp(join(tmpdir(), "owlapi-recipient-"));
  temporaryRoots.push(repositoryRoot);
  await writeFile(
    join(repositoryRoot, "package-lock.json"),
    fixture.lockfileBytes,
  );
  const { manifest } = await acquireEvidence({
    repositoryRoot,
    fetchImpl: mappedFetch(registry.origin),
    downloadTarball: fixtureDownload,
    verifyPackageMetadata: fixtureMetadataVerification,
    scanArtifact: fixtureLicenceScan,
    write: true,
  });
  expect(manifest.artifacts[0].integrity).toBe(fixture.lockedIntegrity);
  return { repositoryRoot, manifest };
};

async function fixtureLicenceScan(options) {
  const report = await fixtureScan(options);
  const file = report.files.find(({ path }) => path.endsWith("/LICENSE"));
  if (file) file.detected_license_expression_spdx = "MIT";
  return report;
}

const observedFixture = (
  fixture,
  { bundled = false, rootSpecifier = null } = {},
) => {
  const { name, version } = fixture.versionManifest;
  const location = "node_modules/alpha";
  // These expected manifest bytes are independent of the acquisition's archive
  // readers and are sensitive to a byte substitution with identical JSON shape.
  const installed = `{"name":"${name}","version":"${version}","license":"MIT"${bundled ? ',"bundleDependencies":["@scope/child"]' : ""}}\n`;
  const child = `${location}/node_modules/@scope/child`;
  const lockfileBytes = rootSpecifier
    ? Buffer.from(
        JSON.stringify({
          lockfileVersion: 3,
          packages: {
            ...JSON.parse(fixture.lockfileBytes).packages,
            "node_modules/owlapi": {
              name: "@hadden-industries/owlapi",
              version: "1.0.0",
            },
          },
        }),
      )
    : fixture.lockfileBytes;
  return {
    lockfileBytes,
    resolution: {
      schemaVersion: 1,
      dependencyName: rootSpecifier,
      tarballSha256: recipientDigest("fixture candidate"),
      lockSha256: recipientDigest(lockfileBytes),
      manifests: {
        ".": recipientDigest("fixture root manifest"),
        [location]: recipientDigest(installed),
        ...(bundled
          ? {
              [child]: recipientDigest(
                '{"name":"@scope/child","version":"2.0.0","license":"ISC"}',
              ),
            }
          : {}),
      },
      graph: {
        nodes: [
          { location: ".", name: "fixture", version: "1.0.0" },
          {
            location,
            name,
            version,
            integrity: fixture.lockedIntegrity,
            resolved: fixture.resolved,
          },
          ...(bundled
            ? [
                {
                  location: child,
                  name: "@scope/child",
                  version: "2.0.0",
                  bundledIn: location,
                  integrity: fixture.lockedIntegrity,
                  resolved: fixture.resolved,
                },
              ]
            : []),
        ],
        edges: [],
      },
    },
    location,
    child,
    installed,
  };
};

it("rejects an installed manifest change under an unchanged recipient lock", async () => {
  const fixture = makeRegistryFixture();
  const { repositoryRoot, manifest } = await recipientFixture(fixture);
  const { resolution, lockfileBytes, location, installed } =
    observedFixture(fixture);
  const options = { repositoryRoot, lockfileBytes, resolution };
  const directory = join(repositoryRoot, "matching");
  await expect(
    collectRecipientMaterial({ ...options, directory }),
  ).resolves.toMatchObject({
    status: "PASSED",
    artifacts: [
      { source: "CANONICAL_CORPUS", archive: manifest.artifacts[0].archive },
    ],
    decisions: [
      {
        disposition: "STANDING_EXTERNAL_RUNTIME_RULE",
        installedManifestSha256: recipientDigest(installed),
      },
    ],
  });
  await expect(
    readRecipientMaterial({ ...options, directory }),
  ).resolves.toMatchObject({ status: "PASSED" });
  const changed = structuredClone(resolution);
  changed.manifests[location] = recipientDigest(`${installed} `);
  await expect(
    collectRecipientMaterial({
      ...options,
      directory: join(repositoryRoot, "mutated"),
      resolution: changed,
    }),
  ).rejects.toThrow(/installed manifest (differs|does not match)/iu);
  const contradictory = makeRegistryFixture({
    additionalEntries: [
      { path: "package/added.txt", body: "Different fixed release bytes" },
    ],
  });
  expect(contradictory.lockedIntegrity).not.toBe(fixture.lockedIntegrity);
  await expect(
    collectRecipientMaterial({
      ...observedFixture(contradictory),
      repositoryRoot,
      directory: join(repositoryRoot, "contradictory"),
    }),
  ).rejects.toThrow(/contradictory canonical archive for alpha@1\.0\.0/iu);
});

it("binds a bundled installed manifest to its owning archive", async () => {
  const fixture = makeRegistryFixture({ bundled: true });
  const { repositoryRoot, manifest } = await recipientFixture(fixture);
  const { child, resolution, lockfileBytes } = observedFixture(fixture, {
    bundled: true,
  });
  const options = { repositoryRoot, lockfileBytes, resolution };
  const decision = await collectRecipientMaterial({
    ...options,
    directory: join(repositoryRoot, "bundle"),
  });
  expect(decision.status).toBe("REQUIRES_HUMAN_REVIEW");
  expect(
    decision.decisions.find(({ location }) => location === child),
  ).toMatchObject({
    artifactId: manifest.artifacts[0].artifactId,
    archiveMember: "package/node_modules/@scope/child/package.json",
    installedManifestSha256: recipientDigest(
      '{"name":"@scope/child","version":"2.0.0","license":"ISC"}',
    ),
    scope: "BUNDLED_IN_EXTERNAL_RUNTIME_ARCHIVE",
    reasons: expect.arrayContaining([
      "BUNDLED_MATERIAL_REQUIRES_RIGHTS_DISPOSITION",
    ]),
  });
  resolution.manifests[child] = recipientDigest("changed bundled manifest");
  await expect(
    collectRecipientMaterial({
      ...options,
      directory: join(repositoryRoot, "mutated-bundle"),
    }),
  ).rejects.toThrow(/installed manifest differs.*@scope\/child/iu);
});

it("compares optional overrides with the native npm lock declarations", async () => {
  const metadata = {
    dependencies: { shared: "^1", required: "^3" },
    optionalDependencies: { shared: "^2" },
  };
  const PackageJson = createRequire(process.env.npm_execpath)(
    "@npmcli/package-json",
  );
  const normalized = new PackageJson().fromContent(structuredClone(metadata));
  await normalized.normalize({ steps: ["optionalDedupe"] });
  expect(normalized.content.dependencies).toEqual({ required: "^3" });
  expect(productionDependencyDeclarations(metadata)).toEqual(
    productionDependencyDeclarations(normalized.content),
  );
  expect(metadata.dependencies.shared).toBe("^1");
});

it("rejects a lock that claims a broader parent range than the authenticated installed manifest", async () => {
  const parent = makeRegistryFixture({
    declarations: { dependencies: { beta: "^1" } },
  });
  const child = makeRegistryFixture({
    name: "beta",
    version: "2.0.0",
    resolved: "https://registry.npmjs.org/beta/-/beta-2.0.0.tgz",
  });
  const registry = await startRegistryServer(parent, {
    handle: ({ request, response }) => {
      const payload = new Map([
        ["/-/npm/v1/keys", JSON.stringify({ keys: [parent.key, child.key] })],
        ["/beta", JSON.stringify(child.packument)],
        ["/beta/-/beta-2.0.0.tgz", child.tarball],
      ]).get(request.url);
      if (payload) response.end(payload);
      return !!payload;
    },
  });
  const repositoryRoot = await mkdtemp(join(tmpdir(), "owlapi-parent-range-"));
  temporaryRoots.push(repositoryRoot);
  const authenticated = JSON.parse(parent.lockfileBytes);
  authenticated.packages["node_modules/beta"] = JSON.parse(
    child.lockfileBytes,
  ).packages["node_modules/alpha"];
  await writeFile(
    join(repositoryRoot, "package-lock.json"),
    stableJson(authenticated),
  );
  await acquireEvidence({
    repositoryRoot,
    fetchImpl: mappedFetch(registry.origin),
    downloadTarball: fixtureDownload,
    verifyPackageMetadata: fixtureMetadataVerification,
    scanArtifact: fixtureLicenceScan,
    write: true,
  });
  const forged = structuredClone(authenticated);
  forged.packages["node_modules/alpha"].dependencies.beta = "*";
  const lockfileBytes = Buffer.from(stableJson(forged));
  const { resolution } = observedFixture(parent);
  resolution.lockSha256 = recipientDigest(lockfileBytes);
  resolution.manifests["node_modules/alpha"] = recipientDigest(
    '{"name":"alpha","version":"1.0.0","license":"MIT","dependencies":{"beta":"^1"}}\n',
  );
  resolution.manifests["node_modules/beta"] = recipientDigest(
    '{"name":"beta","version":"2.0.0","license":"MIT"}\n',
  );
  resolution.graph.nodes.push({
    location: "node_modules/beta",
    name: "beta",
    version: "2.0.0",
    integrity: child.lockedIntegrity,
    resolved: child.resolved,
  });
  // npm's virtual graph can validly resolve this * edge from the forged lock.
  // The installed parent manifest still contains the exact narrower bytes.
  resolution.graph.edges = [
    {
      from: "node_modules/alpha",
      name: "beta",
      to: "node_modules/beta",
      type: "prod",
      spec: "*",
    },
  ];
  await expect(
    collectRecipientMaterial({
      repositoryRoot,
      lockfileBytes,
      resolution,
      directory: join(repositoryRoot, "forged-range"),
    }),
  ).rejects.toThrow(
    /authenticated dependency declarations differ at node_modules\/alpha/iu,
  );
});

it("retains and independently reads an authenticated fresh patch once across recipient observations", async () => {
  const canonical = makeRegistryFixture();
  const { repositoryRoot } = await recipientFixture(canonical);
  const novel = makeRegistryFixture({ version: "1.0.1" });
  const registry = await startRegistryServer(novel);
  const evidenceDirectory = join(repositoryRoot, "recipient-archives");
  const canonicalManifestPath = join(
    repositoryRoot,
    "docs/provenance/npm-package-evidence.json",
  );
  const canonicalOriginal = await readFile(canonicalManifestPath);
  const source = {
    repositoryRoot,
    evidenceDirectory,
    trustedRegistryKeySnapshot: {
      schemaVersion: 1,
      registryOrigin: "https://registry.npmjs.org",
      keys: [novel.key],
    },
  };
  const first = {
    ...observedFixture(novel),
    directory: join(repositoryRoot, "first"),
  };
  const second = {
    ...observedFixture(novel, { rootSpecifier: "owlapi" }),
    directory: join(repositoryRoot, "second"),
  };
  let scans = 0;
  const prepared = await prepareRecipientMaterial({
    ...source,
    fetchImpl: mappedFetch(registry.origin),
    downloadTarball: fixtureDownload,
    verifyPackageMetadata: fixtureMetadataVerification,
    scanArtifact: async (options) => {
      scans++;
      return fixtureLicenceScan(options);
    },
  });
  const a = await prepared.collect(first);
  const b = await prepared.collect(second);
  expect(scans).toBe(1);
  expect(await readFile(canonicalManifestPath)).toEqual(canonicalOriginal);
  expect(await readFile(join(repositoryRoot, "package-lock.json"))).toEqual(
    canonical.lockfileBytes,
  );
  expect(a.artifacts).toEqual(b.artifacts);
  expect(a.subject.resolutionSha256).not.toBe(b.subject.resolutionSha256);
  const [archive] = a.artifacts;
  const measurementOrigin = {
    runId: 1,
    attempt: 1,
    jobId: 2,
    commit: "a".repeat(40),
    artifactSha256: "b".repeat(64),
    materialSha256: "c".repeat(64),
  };
  const receiving = await prepareRecipientMaterial({
    repositoryRoot,
    trustedRegistryKeySnapshot: source.trustedRegistryKeySnapshot,
    trustedArchiveMeasurements: [
      { record: archive, origin: measurementOrigin },
    ],
    downloadTarball: async () => {
      throw new Error("Unexpected archive acquisition during admitted replay");
    },
  });
  expect(receiving.missingArchiveMeasurements(first)).toEqual([]);
  const replayed = await receiving.collect({
    ...first,
    directory: join(repositoryRoot, "received-measurement"),
  });
  expect(replayed).toMatchObject({
    status: "PASSED",
    artifacts: [{ artifactId: archive.artifactId, measurementOrigin }],
  });
  const changedArchive = makeRegistryFixture({
    version: "1.0.1",
    additionalEntries: [
      { path: "package/added.txt", body: "changed immutable identity" },
    ],
  });
  expect(() =>
    receiving.missingArchiveMeasurements(observedFixture(changedArchive)),
  ).toThrow(/contradictory measured archive/iu);
  expect(a).toMatchObject({
    status: "PASSED",
    decisions: [
      { version: "1.0.1", disposition: "STANDING_EXTERNAL_RUNTIME_RULE" },
    ],
  });
  expect(archive).toMatchObject({
    source: "RECIPIENT_ARCHIVE",
    integrity: novel.lockedIntegrity,
    archiveTarball: {
      sha256: recipientDigest(novel.tarball),
      bytes: novel.tarball.length,
    },
  });
  await expect(readRecipientMaterial({ ...source, ...first })).rejects.toThrow(
    /requires its authenticated material record digest/iu,
  );
  const firstProof = {
    ...first,
    recordSha256: await materialRecordSha256(first.directory),
  };
  const secondProof = {
    ...second,
    recordSha256: await materialRecordSha256(second.directory),
  };
  await expect(
    readRecipientMaterial({ ...source, ...firstProof }),
  ).resolves.toEqual(a);
  const compactInputs = {
    ...firstProof,
    repositoryRoot,
    trustedRegistryKeySnapshot: source.trustedRegistryKeySnapshot,
    recordBytes: await readFile(join(first.directory, RECIPIENT_MATERIAL_NAME)),
  };
  await expect(
    verifyRetainedMaterialDecision(compactInputs),
  ).resolves.toMatchObject({
    record: a,
    verification: "AUTHENTICATED_COLLECTOR_METADATA",
    novelArtifactIds: [archive.artifactId],
  });
  await expect(
    verifyRetainedMaterialDecision({
      ...compactInputs,
      requireDirectNovel: true,
    }),
  ).rejects.toThrow(/requires authorized archive originals/iu);
  await expect(
    verifyRetainedMaterialDecision({
      ...compactInputs,
      evidenceDirectory,
      requireDirectNovel: true,
    }),
  ).resolves.toMatchObject({ verification: "DIRECT_ARCHIVE_READBACK" });
  const contradicted = structuredClone(a);
  contradicted.artifacts[0].compact.archive.entries[0].sha256 = "f".repeat(64);
  const contradictedBytes = Buffer.from(stableJson(contradicted));
  await expect(
    verifyRetainedMaterialDecision({
      ...compactInputs,
      recordBytes: contradictedBytes,
    }),
  ).rejects.toThrow(/authenticated proof digest/iu);
  await expect(
    verifyRetainedMaterialDecision({
      ...compactInputs,
      recordBytes: contradictedBytes,
      recordSha256: recipientDigest(contradictedBytes),
    }),
  ).rejects.toThrow(/installed manifest differs/iu);
  await expect(
    readRecipientMaterial({ ...source, ...secondProof }),
  ).resolves.toEqual(b);
  // A self-authored registry key in the observation cannot confer registry trust.
  await expect(
    readRecipientMaterial({ repositoryRoot, evidenceDirectory, ...firstProof }),
  ).rejects.toThrow(/No retained registry key/u);
  await writeFile(
    join(evidenceDirectory, archive.archiveTarball.path),
    Buffer.alloc(novel.tarball.length),
  );
  await expect(
    readRecipientMaterial({ ...source, ...firstProof }),
  ).rejects.toThrow(/evidence blob digest mismatch/iu);
});

it("keeps an SPDX-only recipient licence unresolved after readback", async () => {
  const { repositoryRoot } = await recipientFixture(makeRegistryFixture());
  const novel = makeRegistryFixture({ version: "1.0.1", licenceFile: false });
  const registry = await startRegistryServer(novel);
  const options = {
    ...observedFixture(novel),
    directory: join(repositoryRoot, "missing-licence"),
    repositoryRoot,
    trustedRegistryKeySnapshot: {
      schemaVersion: 1,
      registryOrigin: "https://registry.npmjs.org",
      keys: [novel.key],
    },
  };
  const decision = await collectRecipientMaterial({
    ...options,
    fetchImpl: mappedFetch(registry.origin),
    downloadTarball: fixtureDownload,
    verifyPackageMetadata: fixtureMetadataVerification,
    scanArtifact: fixtureScan,
  });
  expect(decision.status).toBe("REQUIRES_HUMAN_REVIEW");
  expect(decision.decisions[0]).toMatchObject({
    licence: "MIT",
    legalFiles: [],
    disposition: "REQUIRES_HUMAN_REVIEW",
    reasons: [
      "MISSING_INSPECTABLE_LICENCE_TEXT",
      "LICENCE_TEXT_NOT_CORROBORATED_BY_SCANCODE",
    ],
  });
  const recordSha256 = await materialRecordSha256(options.directory);
  await expect(
    readRecipientMaterial({ ...options, recordSha256 }),
  ).resolves.toEqual(decision);
  decision.status = "PASSED";
  decision.decisions[0].disposition = "STANDING_EXTERNAL_RUNTIME_RULE";
  decision.decisions[0].reasons = [];
  await writeFile(
    join(options.directory, RECIPIENT_MATERIAL_NAME),
    stableJson(decision),
  );
  await expect(
    readRecipientMaterial({ ...options, recordSha256 }),
  ).rejects.toThrow(/differs from its authenticated proof digest/iu);
  await expect(
    readRecipientMaterial({
      ...options,
      recordSha256: await materialRecordSha256(options.directory),
    }),
  ).rejects.toThrow(/material decision differs/iu);
});

const fixtureScanWithoutDigest =
  (...archivePaths) =>
  async (options) => {
    const report = await fixtureScan(options);
    const selectedPaths = new Set(
      archivePaths.map(
        (archivePath) => `${basename(options.inputRoot)}/${archivePath}`,
      ),
    );
    for (const file of report.files) {
      if (selectedPaths.has(file.path)) {
        delete file.sha256;
      }
    }
    return report;
  };

const retainedNativeFixture = async ({
  perFileTimeoutSeconds,
  changeReport = () => {},
  rawText,
} = {}) => {
  const fixture = makeRegistryFixture();
  const registry = await startRegistryServer(fixture);
  const repositoryRoot = await mkdtemp(
    join(tmpdir(), "owlapi-original-native-report-"),
  );
  temporaryRoots.push(repositoryRoot);
  await writeFile(
    join(repositoryRoot, "package-lock.json"),
    fixture.lockfileBytes,
  );
  let reportPath, report, diagnostic;
  const options = {
    repositoryRoot,
    fetchImpl: mappedFetch(registry.origin),
    downloadTarball: fixtureDownload,
    verifyPackageMetadata: fixtureMetadataVerification,
    sleep: async () => {},
  };
  try {
    await acquireEvidence({
      ...options,
      scanArtifact: async (input) => {
        report = await fixtureScan(input);
        report.headers[0].duration = 1.5;
        if (perFileTimeoutSeconds !== undefined)
          report.headers[0].options["--timeout"] = perFileTimeoutSeconds;
        changeReport(report);
        reportPath = input.outputPath;
        await writeFile(reportPath, rawText ?? JSON.stringify(report));
        return report;
      },
    });
  } catch (error) {
    diagnostic = error;
  }
  expect(diagnostic).toBeInstanceOf(AcquisitionError);
  expect(diagnostic.retainedScanReportsSha256).toMatch(/^[a-f0-9]{64}$/u);
  return {
    fixture,
    options,
    reportPath,
    report,
    diagnostic,
    reuse: {
      reuseScanReports: diagnostic.retainedWorkingRoot,
      reuseScanReportsSha256: diagnostic.retainedScanReportsSha256,
    },
  };
};

describe("acquireEvidence", () => {
  it.each([
    ["linux", 9_600, 3_600_000],
    ["darwin", 9_600, 3_600_000],
    ["win32", 28_800, 10_800_000],
  ])(
    "keeps the %s process deadline inside the analyzer soft timeout and checks the reported timeout",
    async (platform, perFileTimeoutSeconds, processTimeoutMs) => {
      const root = await mkdtemp(join(tmpdir(), "owlapi-native-budget-"));
      temporaryRoots.push(root);
      const outputPath = join(root, "native.json");
      const inputRoot = join(root, "input");
      const report = await fixtureScan({
        inputRoot,
        artifactId: "fixture",
        inventory: { entries: [] },
      });
      const execute = async (_command, args, options) => {
        const requestedTimeout = args[args.indexOf("--timeout") + 1];
        expect(requestedTimeout).toBe(String(perFileTimeoutSeconds));
        expect(options.timeout).toBe(processTimeoutMs);
        // The pinned native scanner can return partial results at this deadline.
        const analyzerTimeoutMs =
          Math.trunc(Number(requestedTimeout) / 2.5) * 1_000;
        expect(options.timeout).toBeLessThan(analyzerTimeoutMs);
        report.headers[0].options["--timeout"] = `${requestedTimeout}.0`;
        await writeFile(outputPath, JSON.stringify(report));
      };
      await expect(
        collectNativeScancodeReport(
          { scancode: "scanner.exe", inputRoot, outputPath },
          { execute, platform },
        ),
      ).resolves.toEqual(report);
      expect(
        JSON.parse(await readFile(outputPath, "utf8")).headers[0].options[
          "--timeout"
        ],
      ).toBe(`${perFileTimeoutSeconds}.0`);
      await expect(
        collectNativeScancodeReport(
          { scancode: "scanner.exe", inputRoot, outputPath },
          {
            platform,
            execute: async () => {
              report.headers[0].options["--timeout"] = "600.0";
              await writeFile(outputPath, JSON.stringify(report));
            },
          },
        ),
      ).rejects.toMatchObject({ code: "SCANCODE_EXECUTION_FAILED" });
    },
  );

  it.each([
    ["linux", "9600.0"],
    ["win32", "28800.0"],
  ])(
    "refuses an otherwise valid %s native report when elapsed process time reaches the deadline",
    async (platform, rawTimeout) => {
      const root = await mkdtemp(join(tmpdir(), "owlapi-native-budget-"));
      temporaryRoots.push(root);
      const outputPath = join(root, "native.json");
      const inputRoot = join(root, "input");
      const report = await fixtureScan({
        inputRoot,
        artifactId: "fixture",
        inventory: { entries: [] },
      });
      report.headers[0].options["--timeout"] = rawTimeout;
      await writeFile(outputPath, JSON.stringify(report));
      let elapsed = 0;
      const clock = jest
        .spyOn(performance, "now")
        .mockImplementation(() => elapsed);
      try {
        await expect(
          collectNativeScancodeReport(
            { scancode: "scanner.exe", inputRoot, outputPath },
            {
              platform,
              execute: async (_command, _args, { timeout }) => {
                elapsed = timeout;
              },
            },
          ),
        ).rejects.toMatchObject({
          code: "SCANCODE_EXECUTION_FAILED",
          message: expect.stringContaining("process deadline"),
        });
      } finally {
        clock.mockRestore();
      }
    },
  );

  (process.platform === "win32" ? it : it.skip)(
    "terminates the Windows launcher's child on watchdog expiry",
    async () => {
      const root = await mkdtemp(join(tmpdir(), "owlapi-windows-watchdog-"));
      temporaryRoots.push(root);
      const pidFile = join(root, "pids.json");
      const launcher = `
        const { spawn } = require("node:child_process");
        const { writeFileSync } = require("node:fs");
        const worker = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30_000)"], {
          stdio: "inherit", windowsHide: true
        });
        writeFileSync(process.argv[1], JSON.stringify([process.pid, worker.pid]));
      `;
      await expect(
        executeWindowsScancode(process.execPath, ["-e", launcher, pidFile], {
          timeout: 3_000,
          windowsHide: true,
          shell: false,
        }),
      ).rejects.toThrow(
        /^Native ScanCode exceeded its 3000 ms process deadline$/u,
      );
      const pids = JSON.parse(await readFile(pidFile, "utf8"));
      for (const pid of pids) {
        expect(() => process.kill(pid, 0)).toThrow(
          expect.objectContaining({ code: "ESRCH" }),
        );
      }
    },
    20_000,
  );

  it.each([
    ["2026-11-25T102406.781657", "2026-11-25T102454.781656"],
    ["2026-11-25T10:24:06", "2026-11-25T10:24:53.999999"],
  ])(
    "reuses a default-budget report bounded by native timestamps %s and %s",
    async (start, end) => {
      const cached = await retainedNativeFixture({
        changeReport: ({ headers: [header] }) => {
          delete header.duration;
          header.start_timestamp = start;
          header.end_timestamp = end;
        },
      });
      const result = await acquireEvidence({
        ...cached.options,
        ...cached.reuse,
        write: true,
        scanArtifact: async () => {
          throw new Error("must reuse");
        },
      });
      expect(result.manifest.artifacts[0].scan).not.toHaveProperty("execution");
    },
  );

  it.each([
    [undefined, undefined, 47.999999],
    [120, 120, 47.999999],
    [600, 600, 239.999999],
    ["120.0", 120, 47.999999],
    ["600.0", 600, 239.999999],
    ["9600.0", 9_600, 3599.999999],
    ["28800.0", 28_800, 10799.999999],
  ])(
    "reuses only complete originally bound native wire budget %j as stored budget %s",
    async (rawTimeout, expectedBudget, duration) => {
      const cached = await retainedNativeFixture({
        perFileTimeoutSeconds: rawTimeout,
        changeReport: ({ headers: [header] }) => {
          header.duration = duration;
        },
      });
      const original = await readFile(cached.reportPath);
      let scans = 0;
      const result = await acquireEvidence({
        ...cached.options,
        ...cached.reuse,
        write: true,
        scanArtifact: async () => {
          scans++;
          throw new Error("must reuse");
        },
      });
      expect(scans).toBe(0);
      expect(await readFile(cached.reportPath)).toEqual(original);
      if (expectedBudget === undefined)
        expect(result.manifest.artifacts[0].scan).not.toHaveProperty(
          "execution",
        );
      else
        expect(result.manifest.artifacts[0].scan.execution).toEqual({
          perFileTimeoutSeconds: expectedBudget,
        });
    },
  );

  it.each([
    [
      "unobserved elapsed time",
      ({ headers: [header] }) => {
        delete header.duration;
      },
    ],
    [
      "default-budget cutoff",
      ({ headers: [header] }) => {
        header.duration = 48;
      },
    ],
    [
      "explicit 600-second budget at its silent cutoff",
      ({ headers: [header] }) => {
        header.options["--timeout"] = "600.0";
        header.duration = 240;
      },
    ],
    [
      "process cap below the analyzer cutoff",
      ({ headers: [header] }) => {
        header.options["--timeout"] = "9600.0";
        header.duration = 3600;
      },
    ],
    [
      "three-hour Windows process cap below the analyzer cutoff",
      ({ headers: [header] }) => {
        header.options["--timeout"] = "28800.0";
        header.duration = 10800;
      },
    ],
    [
      "timestamp interval reaching the cutoff despite a short duration",
      ({ headers: [header] }) => {
        header.start_timestamp = "2026-11-25T102406.781657";
        header.end_timestamp = "2026-11-25T102454.781657";
      },
    ],
    [
      "scanner errors",
      (report) => {
        report.files.find(({ type }) => type === "file").scan_errors = [
          "original scanner timeout",
        ];
      },
    ],
    [
      "incomplete native coverage",
      (report) => {
        report.files = report.files.filter(({ name }) => name !== "index.js");
      },
    ],
  ])(
    "retains original %s and collects fresh complete native findings",
    async (_name, changeReport) => {
      const cached = await retainedNativeFixture({ changeReport });
      const original = await readFile(cached.reportPath);
      let scans = 0;
      const result = await acquireEvidence({
        ...cached.options,
        ...cached.reuse,
        write: true,
        scanArtifact: async (input) => {
          scans++;
          const report = await fixtureScan(input);
          report.headers[0].options["--timeout"] = "600.0";
          return report;
        },
      });
      expect(scans).toBe(1);
      expect(result.manifest.artifacts[0].scan.execution).toEqual({
        perFileTimeoutSeconds: 600,
      });
      expect(await readFile(cached.reportPath)).toEqual(original);
    },
  );

  it.each([
    [
      "elapsed duration",
      (report) => {
        report.headers[0].duration = 0.1;
      },
    ],
    [
      "licensing text",
      (report) => {
        report.files.find(({ type }) => type === "file").copyrights = [
          { copyright: "tampered" },
        ];
      },
    ],
    [
      "timeout header",
      (report) => {
        report.headers[0].options["--timeout"] = "600.0";
      },
    ],
  ])(
    "refuses post-diagnostic %s edits even with unchanged body coverage",
    async (_name, tamper) => {
      const cached = await retainedNativeFixture({
        perFileTimeoutSeconds: "120.0",
      });
      tamper(cached.report);
      await writeFile(cached.reportPath, JSON.stringify(cached.report));
      await expect(
        acquireEvidence({ ...cached.options, ...cached.reuse, write: true }),
      ).rejects.toMatchObject({ code: "REUSED_SCAN_REPORT_BINDING_MISMATCH" });
    },
  );

  it.each([
    [
      "string duration",
      ({ headers: [header] }) => {
        header.duration = "1.5";
      },
    ],
    [
      "invalid calendar date",
      ({ headers: [header] }) => {
        header.start_timestamp = "2026-02-31T120000";
      },
    ],
    [
      "reversed native timestamps",
      ({ headers: [header] }) => {
        header.start_timestamp = "2026-11-25T102406.781657";
        header.end_timestamp = "2026-11-25T102406.781656";
      },
    ],
    [
      "partial one-file input root",
      (report) => {
        report.headers[0].options.input[0] += "/package/LICENSE";
      },
    ],
    [
      "changed body digest",
      (report) => {
        report.files.find(({ type }) => type === "file").sha256 = "0".repeat(
          64,
        );
      },
    ],
    [
      "invalid semantic options",
      (report) => {
        report.headers[0].options["--license"] = false;
      },
    ],
  ])(
    "refuses bound %s instead of treating it as a fresh scan cache miss",
    async (_name, changeReport) => {
      const cached = await retainedNativeFixture({ changeReport });
      let scans = 0;
      await expect(
        acquireEvidence({
          ...cached.options,
          ...cached.reuse,
          write: true,
          scanArtifact: async () => {
            scans++;
          },
        }),
      ).rejects.toMatchObject({ code: "REUSED_SCAN_REPORT_INVALID" });
      expect(scans).toBe(0);
    },
  );

  it("refuses malformed bound native JSON and changed original tar bytes", async () => {
    const malformed = await retainedNativeFixture({ rawText: "{malformed" });
    await expect(
      acquireEvidence({
        ...malformed.options,
        ...malformed.reuse,
        write: true,
      }),
    ).rejects.toMatchObject({ code: "REUSED_SCAN_REPORT_INVALID" });
    const cached = await retainedNativeFixture();
    const [tar] = await readdir(
      join(cached.diagnostic.retainedWorkingRoot, "tarballs"),
    );
    await writeFile(
      join(cached.diagnostic.retainedWorkingRoot, "tarballs", tar),
      "changed tar",
    );
    await expect(
      acquireEvidence({ ...cached.options, ...cached.reuse, write: true }),
    ).rejects.toMatchObject({ code: "REUSED_SCAN_REPORT_INVALID" });
  });
  it.each([
    "alpha",
    "@scope/alpha",
    "@scope/alpha/../../other?x=1#fragment",
    "alpha%2fother",
    "alpha\\other",
  ])(
    "requests exactly one encoded registry component for alias identity %s",
    async (name) => {
      const fixture = makeRegistryFixture({ name });
      const registry = await startRegistryServer(fixture);
      const repositoryRoot = await mkdtemp(
        join(tmpdir(), "owlapi-registry-name-test-"),
      );
      temporaryRoots.push(repositoryRoot);
      await writeFile(
        join(repositoryRoot, "package-lock.json"),
        fixture.lockfileBytes,
      );
      const requested = [];
      const result = await acquireEvidence({
        repositoryRoot,
        fetchImpl: async (input, init) => {
          requested.push(new URL(input));
          return mappedFetch(registry.origin)(input, init);
        },
        downloadTarball: fixtureDownload,
        verifyPackageMetadata: fixtureMetadataVerification,
        scanArtifact: fixtureScan,
        sleep: async () => {},
        write: true,
      });
      expect(result.manifest.artifacts[0].name).toBe(name);
      const metadata = requested.find(
        (url) => url.pathname === `/${encodeURIComponent(name)}`,
      );
      expect(metadata).toBeDefined();
      expect(metadata.origin).toBe("https://registry.npmjs.org");
      expect(metadata.search).toBe("");
      expect(metadata.hash).toBe("");
      expect(decodeURIComponent(metadata.pathname.slice(1))).toBe(name);
    },
  );

  it.each([
    ["dot", "."],
    ["parent segment", ".."],
    ["unpaired high surrogate", "bad\uD800name"],
  ])(
    "rejects a package identity that cannot round-trip as a URL component: %s",
    async (_label, name) => {
      const fixture = makeRegistryFixture({ name });
      const repositoryRoot = await mkdtemp(
        join(tmpdir(), "owlapi-registry-invalid-name-test-"),
      );
      temporaryRoots.push(repositoryRoot);
      await writeFile(
        join(repositoryRoot, "package-lock.json"),
        fixture.lockfileBytes,
      );
      await expect(
        acquireEvidence({
          repositoryRoot,
          registryKeySnapshot: {
            schemaVersion: 1,
            registryOrigin: "https://registry.npmjs.org",
            keys: [fixture.key],
          },
          fetchImpl: async () => {
            throw new Error("Invalid identity must not be requested");
          },
          sleep: async () => {},
          write: true,
        }),
      ).rejects.toMatchObject({ code: "REGISTRY_PACKAGE_NAME_INVALID" });
    },
  );

  it.each([false, true])(
    "reuses only fully verified immutable evidence without downloading or rescanning unchanged artifacts (bundled=%s)",
    async (bundled) => {
      const fixture = makeRegistryFixture({ bundled });
      const registry = await startRegistryServer(fixture);
      const baselineRoot = await mkdtemp(
        join(tmpdir(), "owlapi-evidence-baseline-"),
      );
      const repositoryRoot = await mkdtemp(
        join(tmpdir(), "owlapi-evidence-update-"),
      );
      temporaryRoots.push(baselineRoot, repositoryRoot);
      await writeFile(
        join(baselineRoot, "package-lock.json"),
        fixture.lockfileBytes,
      );
      const options = {
        fetchImpl: mappedFetch(registry.origin),
        downloadTarball: fixtureDownload,
        verifyPackageMetadata: fixtureMetadataVerification,
        scanArtifact: async (input) => {
          const report = await fixtureScan(input);
          if (bundled) report.headers[0].options["--timeout"] = 120;
          return report;
        },
        write: true,
        sleep: async () => {},
      };
      const baseline = await acquireEvidence({
        ...options,
        repositoryRoot: baselineRoot,
      });
      const changedLock = JSON.parse(fixture.lockfileBytes);
      changedLock.packages[""].version = "1.1.0";
      changedLock.packages["node_modules/nested/node_modules/alpha"] = {
        ...changedLock.packages["node_modules/alpha"],
        dev: true,
      };
      await writeFile(
        join(repositoryRoot, "package-lock.json"),
        stableJson(changedLock),
      );
      await mkdir(join(repositoryRoot, "docs/provenance/evidence/npm"), {
        recursive: true,
      });
      await writeFile(
        join(repositoryRoot, "docs/provenance/evidence/npm/README.md"),
        "Repository-owned corpus documentation\n",
      );
      let downloads = 0;
      let scans = 0;
      const updated = await acquireEvidence({
        ...options,
        repositoryRoot,
        reuseEvidenceFrom: baselineRoot,
        downloadTarball: async (...args) => {
          downloads += 1;
          return fixtureDownload(...args);
        },
        scanArtifact: async (...args) => {
          scans += 1;
          return fixtureScan(...args);
        },
      });
      expect(downloads).toBe(0);
      expect(scans).toBe(0);
      if (bundled)
        expect(updated.manifest.artifacts[0].scan.execution).toEqual({
          perFileTimeoutSeconds: 120,
        });
      expect(
        await readFile(
          join(repositoryRoot, "docs/provenance/evidence/npm/README.md"),
          "utf8",
        ),
      ).toBe("Repository-owned corpus documentation\n");
      for (const field of [
        "archive",
        "scan",
        "registrySignature",
        "provenance",
        "tarball",
      ]) {
        expect(updated.manifest.artifacts[0][field]).toEqual(
          baseline.manifest.artifacts[0][field],
        );
      }
      expect(updated.manifest.artifacts[0].occurrencePaths).toHaveLength(
        bundled ? 3 : 2,
      );
      expect(updated.manifest.occurrences).toHaveLength(bundled ? 3 : 2);
      expect(updated.manifest.lockfile.sha256).not.toBe(
        baseline.manifest.lockfile.sha256,
      );
      await expect(
        verifyEvidenceManifest({
          manifest: updated.manifest,
          lockfileBytes: Buffer.from(stableJson(changedLock)),
          blobRoot: join(repositoryRoot, "docs/provenance/evidence/npm"),
        }),
      ).resolves.toBeDefined();

      const damaged = baseline.manifest.blobs[0];
      await writeFile(
        join(baselineRoot, "docs/provenance/evidence/npm", damaged.path),
        "corrupt evidence",
      );
      await expect(
        acquireEvidence({
          ...options,
          repositoryRoot,
          reuseEvidenceFrom: baselineRoot,
        }),
      ).rejects.toThrow(/evidence|blob/i);
      expect(
        JSON.parse(
          await readFile(
            join(repositoryRoot, "docs/provenance/npm-package-evidence.json"),
            "utf8",
          ),
        ),
      ).toEqual(updated.manifest);
    },
  );

  it("parses explicit baseline reuse without changing the default fresh-acquisition route", () => {
    expect(
      parseAcquisitionArguments(["--reuse-evidence=C:/prior-evidence"]),
    ).toMatchObject({ reuseEvidenceFrom: "C:/prior-evidence" });
    expect(() =>
      parseAcquisitionArguments(["--reuse-evidence=a", "--reuse-evidence=b"]),
    ).toThrow(/Duplicate/);
    expect(
      parseAcquisitionArguments([
        "--reuse-evidence=old",
        "--shard-count=2",
        "--shard-index=0",
        "--output=out",
      ]),
    ).toMatchObject({
      reuseEvidenceFrom: "old",
      shard: { count: 2, index: 0, outputRoot: "out" },
    });
    expect(() =>
      parseAcquisitionArguments([
        "--reuse-evidence=old",
        "--shard-count=2",
        "--shard-index=0",
        "--output=out",
        "--write",
      ]),
    ).toThrow(/write.*shard/iu);
  });

  it("reuses only exact selected current IDs into distinct shards and rejects incomplete overlapping or stale merges", async () => {
    const alpha = makeRegistryFixture();
    const beta = makeRegistryFixture({
      name: "beta",
      resolved: "https://registry.npmjs.org/beta/-/beta-1.0.0.tgz",
    });
    const registry = await startRegistryServer(alpha, {
      handle: ({ request, response }) => {
        if (request.url === "/-/npm/v1/keys") {
          response.end(JSON.stringify({ keys: [alpha.key, beta.key] }));
          return true;
        }
        if (request.url === "/beta") {
          response.end(JSON.stringify(beta.packument));
          return true;
        }
        if (request.url === "/beta/-/beta-1.0.0.tgz") {
          response.end(beta.tarball);
          return true;
        }
        return false;
      },
    });
    const baselineRoot = await mkdtemp(
      join(tmpdir(), "owlapi-shard-reuse-baseline-"),
    );
    const repositoryRoot = await mkdtemp(
      join(tmpdir(), "owlapi-shard-reuse-candidate-"),
    );
    temporaryRoots.push(baselineRoot, repositoryRoot);
    const lock = JSON.parse(alpha.lockfileBytes);
    lock.packages["node_modules/beta"] = JSON.parse(
      beta.lockfileBytes,
    ).packages["node_modules/alpha"];
    await writeFile(join(baselineRoot, "package-lock.json"), stableJson(lock));
    const options = {
      fetchImpl: mappedFetch(registry.origin),
      downloadTarball: fixtureDownload,
      verifyPackageMetadata: fixtureMetadataVerification,
      sleep: async () => {},
    };
    const baseline = await acquireEvidence({
      ...options,
      repositoryRoot: baselineRoot,
      write: true,
      scanArtifact: async (input) => {
        const report = await fixtureScan(input);
        report.headers[0].options["--timeout"] = 120;
        return report;
      },
    });
    lock.packages[""].version = "1.1.0";
    const lockfileBytes = Buffer.from(stableJson(lock));
    await writeFile(join(repositoryRoot, "package-lock.json"), lockfileBytes);
    const graph = normalizeLockedRegistryGraph(lockfileBytes);
    const inputRoot = join(repositoryRoot, "shards");
    const results = [];
    for (let index = 0; index < 2; index++) {
      const outputRoot = join(inputRoot, `shard-${index}`);
      const result = await acquireEvidence({
        ...options,
        repositoryRoot,
        reuseEvidenceFrom: baselineRoot,
        shard: { count: 2, index, outputRoot },
        downloadTarball: async () => {
          throw new Error("unchanged selected artifacts must not download");
        },
        scanArtifact: async () => {
          throw new Error("unchanged selected artifacts must not rescan");
        },
      });
      const expectedIds = graph.artifacts
        .filter(
          ({ artifactId }) =>
            Number.parseInt(artifactId.slice(0, 8), 16) % 2 === index,
        )
        .map(({ artifactId }) => artifactId);
      expect(
        result.shard.artifacts.map(({ artifactId }) => artifactId),
      ).toEqual(expectedIds);
      expect(
        result.shard.occurrences.every(({ artifactId }) =>
          expectedIds.includes(artifactId),
        ),
      ).toBe(true);
      for (const artifact of result.shard.artifacts) {
        const original = baseline.manifest.artifacts.find(
          ({ artifactId }) => artifactId === artifact.artifactId,
        );
        expect(artifact.scan).toEqual(original.scan);
        expect(artifact.scan.execution).toEqual({ perFileTimeoutSeconds: 120 });
      }
      await expect(
        verifyEvidenceShard({
          shard: result.shard,
          lockfileBytes,
          blobRoot: outputRoot,
        }),
      ).resolves.toBeDefined();
      results.push(result.shard);
    }
    const merged = await mergeEvidenceShardDirectories({
      repositoryRoot,
      inputRoot,
      outputRoot: join(repositoryRoot, "aggregate"),
    });
    expect(
      merged.manifest.artifacts.map(({ artifactId }) => artifactId),
    ).toEqual(graph.artifacts.map(({ artifactId }) => artifactId));
    for (const shards of [results.slice(0, 1), [results[0], results[0]]])
      expect(() => mergeEvidenceShardDocuments({ graph, shards })).toThrow();
    const stale = structuredClone(results);
    stale[0].lockfile.sha256 = "0".repeat(64);
    expect(() =>
      mergeEvidenceShardDocuments({ graph, shards: stale }),
    ).toThrow();
  });

  it("compares identical findings across recorded Python runtimes without accepting semantic policy changes", async () => {
    const fixture = makeRegistryFixture();
    const registry = await startRegistryServer(fixture);
    const repositoryRoot = await mkdtemp(
      join(tmpdir(), "owlapi-runtime-parity-"),
    );
    temporaryRoots.push(repositoryRoot);
    await writeFile(
      join(repositoryRoot, "package-lock.json"),
      fixture.lockfileBytes,
    );
    const result = await acquireEvidence({
      repositoryRoot,
      fetchImpl: mappedFetch(registry.origin),
      downloadTarball: fixtureDownload,
      verifyPackageMetadata: fixtureMetadataVerification,
      scanArtifact: fixtureScan,
      write: true,
      sleep: async () => {},
    });
    const historical = structuredClone(result.manifest);
    historical.policy.scanner.pythonVersion = "3.14";
    const manifestPath = join(
      repositoryRoot,
      "docs/provenance/npm-package-evidence.json",
    );
    await writeFile(manifestPath, stableJson(historical));
    result.manifest.artifacts[0].scan.execution = {
      perFileTimeoutSeconds: 600,
    };
    expect(historical.artifacts[0].scan).not.toHaveProperty("execution");
    await expect(
      compareCommittedEvidence({
        repositoryRoot,
        manifest: result.manifest,
        lockfileBytes: fixture.lockfileBytes,
      }),
    ).resolves.toMatchObject({ artifactCount: 1 });
    expect(await readFile(manifestPath, "utf8")).toBe(stableJson(historical));
    const invalidObservation = structuredClone(result.manifest);
    invalidObservation.artifacts[0].scan.execution.perFileTimeoutSeconds = 9_601;
    await expect(
      compareCommittedEvidence({
        repositoryRoot,
        manifest: invalidObservation,
        lockfileBytes: fixture.lockfileBytes,
      }),
    ).rejects.toThrow();
    const changed = structuredClone(result.manifest);
    changed.policy.scanner.executionOptions = ["--processes", "2"];
    await expect(
      compareCommittedEvidence({
        repositoryRoot,
        manifest: changed,
        lockfileBytes: fixture.lockfileBytes,
      }),
    ).rejects.toThrow();
    const unknownRuntime = structuredClone(result.manifest);
    unknownRuntime.policy.scanner.pythonVersion = "3.13";
    await expect(
      compareCommittedEvidence({
        repositoryRoot,
        manifest: unknownRuntime,
        lockfileBytes: fixture.lockfileBytes,
      }),
    ).rejects.toThrow();
  });

  it("retains original scanner diagnostics and working files on failure without publishing evidence", async () => {
    const fixture = makeRegistryFixture();
    const registry = await startRegistryServer(fixture);
    const repositoryRoot = await mkdtemp(
      join(tmpdir(), "owlapi-retained-acquisition-"),
    );
    temporaryRoots.push(repositoryRoot);
    await writeFile(
      join(repositoryRoot, "package-lock.json"),
      fixture.lockfileBytes,
    );
    const provenanceRoot = join(repositoryRoot, "docs/provenance");
    await mkdir(join(provenanceRoot, "evidence/npm"), { recursive: true });
    const previousManifest = "original committed evidence manifest\n";
    await writeFile(
      join(provenanceRoot, "npm-package-evidence.json"),
      previousManifest,
    );
    await writeFile(
      join(provenanceRoot, "evidence/npm/original"),
      "original evidence bytes\n",
    );
    const rawDiagnostic =
      '{"errors":["original scanner failure"],"files":[]}\n';
    let reportPath, scanRoot, failure;
    try {
      await acquireEvidence({
        repositoryRoot,
        fetchImpl: mappedFetch(registry.origin),
        downloadTarball: fixtureDownload,
        verifyPackageMetadata: fixtureMetadataVerification,
        scanArtifact: async ({ inputRoot, outputPath }) => {
          scanRoot = inputRoot;
          reportPath = outputPath;
          await writeFile(outputPath, rawDiagnostic);
          throw new Error("original scanner failure");
        },
        write: true,
        sleep: async () => {},
      });
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(AcquisitionError);
    expect(failure).toMatchObject({
      classification: "CONTROL_FAILURE",
      code: "SCANCODE_EXECUTION_FAILED",
    });
    expect(failure.retainedWorkingRoot).toBe(dirname(dirname(reportPath)));
    expect(failure.message).toContain(failure.retainedWorkingRoot);
    expect(failure.retainedScanReportsSha256).toMatch(/^[a-f0-9]{64}$/u);
    expect(failure.message).toContain(failure.retainedScanReportsSha256);
    expect(failure.message).toContain("original scanner failure");
    expect(await readFile(reportPath, "utf8")).toBe(rawDiagnostic);
    expect(
      JSON.parse(
        await readFile(join(scanRoot, "package/package.json"), "utf8"),
      ),
    ).toMatchObject({ name: "alpha", version: "1.0.0" });
    expect(
      await readdir(join(failure.retainedWorkingRoot, "tarballs")),
    ).toHaveLength(1);
    expect(
      await readdir(join(failure.retainedWorkingRoot, "corpus/blobs/sha256")),
    ).not.toHaveLength(0);
    expect(
      await readFile(join(provenanceRoot, "npm-package-evidence.json"), "utf8"),
    ).toBe(previousManifest);
    expect(
      await readFile(join(provenanceRoot, "evidence/npm/original"), "utf8"),
    ).toBe("original evidence bytes\n");
  });

  it("acquires, authenticates, scans and writes a platform-neutral fixture corpus", async () => {
    const fixture = makeRegistryFixture({ archiveRoot: "alpha" });
    const registry = await startRegistryServer(fixture);
    const repositoryRoot = await mkdtemp(
      join(tmpdir(), "owlapi-acquire-test-"),
    );
    temporaryRoots.push(repositoryRoot);
    await writeFile(
      join(repositoryRoot, "package-lock.json"),
      fixture.lockfileBytes,
    );

    const result = await acquireEvidence({
      repositoryRoot,
      fetchImpl: mappedFetch(registry.origin),
      downloadTarball: fixtureDownload,
      verifyPackageMetadata: fixtureMetadataVerification,
      scanArtifact: fixtureScan,
      write: true,
      sleep: async () => {},
    });

    expect(
      (await readdir(join(repositoryRoot, ".release"))).some((name) =>
        name.startsWith("npm-evidence-"),
      ),
    ).toBe(false);

    expect(result.manifest).toMatchObject({
      package: { name: "fixture", version: "1.0.0" },
      summary: {
        occurrenceCount: 1,
        artifactCount: 1,
        registrySignatureVerifiedCount: 1,
        provenanceNotPublishedCount: 1,
        archiveVerifiedCount: 1,
        scanVerifiedCount: 1,
      },
    });
    const artifact = result.manifest.artifacts[0];
    expect(artifact).toMatchObject({
      name: "alpha",
      version: "1.0.0",
      resolved: fixture.resolved,
      integrity: fixture.lockedIntegrity,
      registrySignature: { publishedAt: fixture.publishedAt },
    });
    await expect(
      verifyEvidenceManifest({
        manifest: result.manifest,
        lockfileBytes: fixture.lockfileBytes,
        blobRoot: join(repositoryRoot, "docs", "provenance", "evidence", "npm"),
      }),
    ).resolves.toMatchObject({ artifactCount: 1 });
    const retainedLicence = result.manifest.blobs.find(
      ({ kind }) => kind === "PACKAGE_EVIDENCE_FILE",
    );
    const retainedArchive = result.manifest.blobs.find(
      ({ kind }) => kind === "ARCHIVE_INVENTORY",
    );
    const archiveEnvelope = JSON.parse(
      await readFile(
        join(
          repositoryRoot,
          "docs",
          "provenance",
          "evidence",
          "npm",
          retainedArchive.path,
        ),
        "utf8",
      ),
    );
    expect(archiveEnvelope.evidence.archiveRoot).toBe("alpha");
    expect(archiveEnvelope.evidence.physicalEntryCount).toBe(3);
    expect(archiveEnvelope.evidence.duplicateEntries).toEqual([]);
    await expect(
      readFile(
        join(
          repositoryRoot,
          "docs",
          "provenance",
          "evidence",
          "npm",
          retainedLicence.path,
        ),
        "utf8",
      ),
    ).resolves.toBe("MIT licence fixture\n");
    await expect(readdir(join(repositoryRoot, ".release"))).resolves.toEqual(
      [],
    );
  });

  it("uses one supplied, validated registry-key snapshot without refetching keys", async () => {
    const fixture = makeRegistryFixture();
    const registry = await startRegistryServer(fixture);
    const repositoryRoot = await mkdtemp(
      join(tmpdir(), "owlapi-registry-key-snapshot-test-"),
    );
    temporaryRoots.push(repositoryRoot);
    await writeFile(
      join(repositoryRoot, "package-lock.json"),
      fixture.lockfileBytes,
    );

    const result = await acquireEvidence({
      repositoryRoot,
      fetchImpl: mappedFetch(registry.origin),
      registryKeySnapshot: {
        schemaVersion: 1,
        registryOrigin: "https://registry.npmjs.org",
        keys: [fixture.key],
      },
      downloadTarball: fixtureDownload,
      verifyPackageMetadata: fixtureMetadataVerification,
      scanArtifact: fixtureScan,
      sleep: async () => {},
      write: true,
    });

    expect(result.manifest.registryKeys).toEqual([fixture.key]);
    expect(registry.attempts.has("/-/npm/v1/keys")).toBe(false);
  });

  it("records authenticated zero-byte and hidden files that ScanCode does not report", async () => {
    const fixture = makeRegistryFixture({
      additionalEntries: [
        {
          path: "package/.gitattributes",
          body: "* text=auto\n",
        },
        { path: "package/docs/empty.md", body: "" },
      ],
    });
    const registry = await startRegistryServer(fixture);
    const repositoryRoot = await mkdtemp(
      join(tmpdir(), "owlapi-scan-coverage-test-"),
    );
    temporaryRoots.push(repositoryRoot);
    await writeFile(
      join(repositoryRoot, "package-lock.json"),
      fixture.lockfileBytes,
    );

    const result = await acquireEvidence({
      repositoryRoot,
      fetchImpl: mappedFetch(registry.origin),
      downloadTarball: fixtureDownload,
      verifyPackageMetadata: fixtureMetadataVerification,
      scanArtifact: fixtureScanWithout(
        "package/.gitattributes",
        "package/docs/empty.md",
      ),
      write: true,
      sleep: async () => {},
    });
    const retainedScan = result.manifest.blobs.find(
      ({ kind }) => kind === "SCANCODE_FINDINGS",
    );
    const scanEnvelope = JSON.parse(
      await readFile(
        join(
          repositoryRoot,
          "docs",
          "provenance",
          "evidence",
          "npm",
          retainedScan.path,
        ),
        "utf8",
      ),
    );

    expect(scanEnvelope.evidence.archiveCoverage).toEqual({
      authenticatedFileCount: 5,
      reportedFileCount: 3,
      digestVerifiedFileCount: 3,
      incompleteIdentityFiles: [],
      omittedFiles: [
        {
          path: "package/.gitattributes",
          reason: "HIDDEN_PATH_NOT_REPORTED",
          size: 12,
          sha256: createHash("sha256").update("* text=auto\n").digest("hex"),
        },
        {
          path: "package/docs/empty.md",
          reason: "EMPTY_FILE_NOT_REPORTED",
          size: 0,
          sha256: createHash("sha256").update("").digest("hex"),
        },
      ],
    });
  });

  it("records a reported empty file whose ScanCode digest is absent", async () => {
    const fixture = makeRegistryFixture({
      additionalEntries: [{ path: "package/docs/empty.md", body: "" }],
    });
    const registry = await startRegistryServer(fixture);
    const repositoryRoot = await mkdtemp(
      join(tmpdir(), "owlapi-scan-coverage-test-"),
    );
    temporaryRoots.push(repositoryRoot);
    await writeFile(
      join(repositoryRoot, "package-lock.json"),
      fixture.lockfileBytes,
    );

    const result = await acquireEvidence({
      repositoryRoot,
      fetchImpl: mappedFetch(registry.origin),
      downloadTarball: fixtureDownload,
      verifyPackageMetadata: fixtureMetadataVerification,
      scanArtifact: fixtureScanWithoutDigest("package/docs/empty.md"),
      write: true,
      sleep: async () => {},
    });
    const retainedScan = result.manifest.blobs.find(
      ({ kind }) => kind === "SCANCODE_FINDINGS",
    );
    const scanEnvelope = JSON.parse(
      await readFile(
        join(
          repositoryRoot,
          "docs",
          "provenance",
          "evidence",
          "npm",
          retainedScan.path,
        ),
        "utf8",
      ),
    );

    expect(scanEnvelope.evidence.archiveCoverage).toEqual({
      authenticatedFileCount: 4,
      reportedFileCount: 4,
      digestVerifiedFileCount: 3,
      incompleteIdentityFiles: [
        {
          path: "package/docs/empty.md",
          reason: "EMPTY_FILE_DIGEST_NOT_REPORTED",
          size: 0,
          sha256: createHash("sha256").update("").digest("hex"),
        },
      ],
      omittedFiles: [],
    });
  });

  it("records native Node binaries intentionally excluded from ScanCode", async () => {
    const fixture = makeRegistryFixture({
      additionalEntries: [
        { path: "package/native/addon.node", body: Buffer.from([0, 1, 2, 3]) },
      ],
    });
    const registry = await startRegistryServer(fixture);
    const repositoryRoot = await mkdtemp(
      join(tmpdir(), "owlapi-scan-coverage-test-"),
    );
    temporaryRoots.push(repositoryRoot);
    await writeFile(
      join(repositoryRoot, "package-lock.json"),
      fixture.lockfileBytes,
    );

    const result = await acquireEvidence({
      repositoryRoot,
      fetchImpl: mappedFetch(registry.origin),
      downloadTarball: fixtureDownload,
      verifyPackageMetadata: fixtureMetadataVerification,
      scanArtifact: fixtureScanWithout("package/native/addon.node"),
      write: true,
      sleep: async () => {},
    });
    const retainedScan = result.manifest.blobs.find(
      ({ kind }) => kind === "SCANCODE_FINDINGS",
    );
    const scanEnvelope = JSON.parse(
      await readFile(
        join(
          repositoryRoot,
          "docs",
          "provenance",
          "evidence",
          "npm",
          retainedScan.path,
        ),
        "utf8",
      ),
    );

    expect(scanEnvelope.evidence.archiveCoverage).toEqual({
      authenticatedFileCount: 4,
      reportedFileCount: 3,
      digestVerifiedFileCount: 3,
      incompleteIdentityFiles: [],
      omittedFiles: [
        {
          path: "package/native/addon.node",
          reason: "NATIVE_NODE_BINARY_NOT_SCANNED",
          size: 4,
          sha256: createHash("sha256")
            .update(Buffer.from([0, 1, 2, 3]))
            .digest("hex"),
        },
      ],
    });
  });

  it("fails closed when ScanCode omits a digest for a non-empty file", async () => {
    const fixture = makeRegistryFixture();
    const registry = await startRegistryServer(fixture);
    const repositoryRoot = await mkdtemp(
      join(tmpdir(), "owlapi-scan-coverage-test-"),
    );
    temporaryRoots.push(repositoryRoot);
    await writeFile(
      join(repositoryRoot, "package-lock.json"),
      fixture.lockfileBytes,
    );

    await expect(
      acquireEvidence({
        repositoryRoot,
        fetchImpl: mappedFetch(registry.origin),
        downloadTarball: fixtureDownload,
        verifyPackageMetadata: fixtureMetadataVerification,
        scanArtifact: fixtureScanWithoutDigest("package/index.js"),
        write: true,
        sleep: async () => {},
      }),
    ).rejects.toMatchObject({
      name: "AcquisitionError",
      classification: "PRODUCT_FAILURE",
      code: "SCANCODE_FINDINGS_INVALID",
    });
  });

  it.each(["package/LICENSE", "package/index.js"])(
    "fails closed when ScanCode omits required authenticated file %s",
    async (omittedPath) => {
      const fixture = makeRegistryFixture();
      const registry = await startRegistryServer(fixture);
      const repositoryRoot = await mkdtemp(
        join(tmpdir(), "owlapi-scan-coverage-test-"),
      );
      temporaryRoots.push(repositoryRoot);
      await writeFile(
        join(repositoryRoot, "package-lock.json"),
        fixture.lockfileBytes,
      );

      await expect(
        acquireEvidence({
          repositoryRoot,
          fetchImpl: mappedFetch(registry.origin),
          downloadTarball: fixtureDownload,
          verifyPackageMetadata: fixtureMetadataVerification,
          scanArtifact: fixtureScanWithout(omittedPath),
          write: true,
          sleep: async () => {},
        }),
      ).rejects.toMatchObject({
        name: "AcquisitionError",
        classification: "PRODUCT_FAILURE",
        code: "SCANCODE_FINDINGS_INVALID",
      });
    },
  );

  it("fails authentication when downloaded bytes do not match the locked SRI", async () => {
    const fixture = makeRegistryFixture();
    const registry = await startRegistryServer(fixture, {
      tarball: Buffer.from("not the locked tarball"),
    });
    const repositoryRoot = await mkdtemp(
      join(tmpdir(), "owlapi-acquire-test-"),
    );
    temporaryRoots.push(repositoryRoot);
    await writeFile(
      join(repositoryRoot, "package-lock.json"),
      fixture.lockfileBytes,
    );

    await expect(
      acquireEvidence({
        repositoryRoot,
        fetchImpl: mappedFetch(registry.origin),
        downloadTarball: fixtureDownload,
        verifyPackageMetadata: fixtureMetadataVerification,
        scanArtifact: fixtureScan,
        write: true,
        sleep: async () => {},
      }),
    ).rejects.toMatchObject({
      name: "AcquisitionError",
      classification: "PRODUCT_FAILURE",
      code: "TARBALL_AUTHENTICATION_FAILED",
    });
  });

  describe("npm provenance attestations", () => {
    const publishType =
      "https://github.com/npm/attestation/tree/main/specs/publish/v0.1";
    const buildV1 = "https://slsa.dev/provenance/v1";
    const buildV02 = "https://slsa.dev/provenance/v0.2";

    // Exercise acquisition at the Pacote boundary. The synthetic bundles stand
    // for native verifier successes; detached signature verification is Pacote's job.
    const setup = async (
      buildType = buildV1,
      fixture = makeRegistryFixture(),
    ) => {
      const { name, version, dist } = fixture.versionManifest;
      if (buildType) {
        dist.attestations = {
          url: `https://registry.npmjs.org/-/npm/v1/attestations/${name}@${version}`,
          provenance: { predicateType: buildType },
        };
      }
      const makeBundle = (predicateType) => {
        const publish = predicateType === publishType;
        const keyid = publish ? fixture.key.keyid : "";
        const statement = {
          predicateType,
          subject: [
            {
              name: `pkg:npm/${name}@${version}`,
              digest: {
                sha512: Buffer.from(
                  fixture.lockedIntegrity.slice(7),
                  "base64",
                ).toString("hex"),
              },
            },
          ],
          predicate: publish
            ? { name, version, registry: "https://registry.npmjs.org" }
            : {},
        };
        return {
          predicateType,
          bundle: {
            dsseEnvelope: {
              payloadType: "application/vnd.in-toto+json",
              payload: Buffer.from(JSON.stringify(statement)).toString(
                "base64",
              ),
              signatures: [{ keyid }],
            },
            verificationMaterial: publish
              ? { publicKey: { hint: keyid } }
              : {
                  x509CertificateChain: {
                    certificates: [{ rawBytes: "fixture" }],
                  },
                },
          },
        };
      };
      const registry = await startRegistryServer(fixture);
      const repositoryRoot = await mkdtemp(
        join(tmpdir(), "owlapi-provenance-"),
      );
      temporaryRoots.push(repositoryRoot);
      await writeFile(
        join(repositoryRoot, "package-lock.json"),
        fixture.lockfileBytes,
      );
      const calls = [];
      const options = {
        repositoryRoot,
        fetchImpl: mappedFetch(registry.origin),
        downloadTarball: fixtureDownload,
        scanArtifact: fixtureScan,
        sleep: async () => {},
        write: true,
      };
      const run = (...observations) =>
        acquireEvidence({
          ...options,
          pacoteClient: {
            manifest: async (spec, verification) => {
              const observation = observations[calls.length];
              calls.push(verification);
              expect(spec).toBe(`${name}@${version}`);
              expect(verification).toMatchObject({
                resolved: fixture.resolved,
                integrity: fixture.lockedIntegrity,
                preferOnline: true,
                verifySignatures: true,
                verifyAttestations: Boolean(buildType),
              });
              if (observation instanceof Error) throw observation;
              return {
                _resolved: fixture.resolved,
                _integrity: fixture.lockedIntegrity,
                _signatures: dist.signatures,
                _attestationBundles: observation,
              };
            },
          },
        });
      const blobRoot = join(repositoryRoot, "docs/provenance/evidence/npm");
      return { run, calls, makeBundle, blobRoot, options, fixture };
    };

    async function releaseFixture(buildType, registryOptions = {}) {
      const { run, makeBundle, options, fixture, blobRoot } = await setup(
        buildType,
        makeRegistryFixture(registryOptions),
      );
      const complete = buildType
        ? [buildType, publishType, "https://example.org/extra"].map(makeBundle)
        : [];
      const { manifest } = await run(complete);
      const recipeSha256 = "a".repeat(64);
      const release = {
        subject: {
          repository: "fixture/owlapi",
          commit: "a".repeat(40),
          runId: 1,
          attempt: 1,
        },
        manifest,
        graph: normalizeLockedRegistryGraph(fixture.lockfileBytes),
        baseline: {
          status: "admitted",
          recipeSha256,
          descriptor: { recipeSha256 },
          manifest: structuredClone(manifest),
          readBlob: (reference) => readFile(join(blobRoot, reference.path)),
        },
        registryKeySnapshot: {
          schemaVersion: 1,
          registryOrigin: "https://registry.npmjs.org",
          keys: [fixture.key],
        },
        stagingRoot: join(options.repositoryRoot, "release"),
        fetchImpl: options.fetchImpl,
        sleep: jest.fn(async () => {}),
        scanArtifact: jest.fn(options.scanArtifact),
        downloadTarball: jest.fn(options.downloadTarball),
      };
      const observation = async (parameters, bundles = complete) => ({
        ...(await fixtureMetadataVerification(parameters)),
        _attestations: fixture.versionManifest.dist.attestations,
        _attestationBundles: bundles,
      });
      release.verifyPackageMetadata = jest.fn(observation);
      return { release, complete, fixture, observation };
    }

    async function compatibleFixture() {
      const { release, fixture } = await releaseFixture(null, {
        bundled: true,
      });
      release.baseline.recipeSha256 = "b".repeat(64);
      release.baseline.compatibility = {
        schemaVersion: 1,
        policy: "REGISTRY_GLOB_PATCH_WITH_ARCHIVE_CENSUS",
        sourceRecipeSha256: release.baseline.descriptor.recipeSha256,
        candidateRecipeSha256: release.baseline.recipeSha256,
        measurementSha256: "c".repeat(64),
      };
      release.readTarballBytes = jest.fn(async () => fixture.tarball);
      return release;
    }

    it("reopens the registry tarball and signed findings on a cross-recipe hit and binds the reconstructed census", async () => {
      const release = await compatibleFixture();
      const receipt = await reconcileReleaseMeasurementShard(release);
      expect(release.readTarballBytes).toHaveBeenCalledWith(
        new URL(release.graph.artifacts[0].resolved),
        { maxBytes: release.manifest.artifacts[0].tarball.bytes },
      );
      expect(release.verifyPackageMetadata).toHaveBeenCalledTimes(1);
      expect(release.scanArtifact).not.toHaveBeenCalled();
      expect(receipt.compatibility).toEqual(release.baseline.compatibility);
      const originalCensuses = await originalCensusHashes(
        release.baseline,
        release.manifest.artifacts,
      );
      expect(receipt.records[0].archiveCensusSha256).toBe(
        originalCensuses.get(receipt.records[0].artifactId),
      );
      expect(
        verifyReleaseMeasurementShard({
          ...release,
          receipt,
          originalCensuses,
        }),
      ).toBe(receipt);
      expect(() =>
        verifyReleaseMeasurementShard({ ...release, receipt }),
      ).toThrow("Missing independent archive census");
      receipt.records[0].archiveCensusSha256 = "0".repeat(64);
      expect(() =>
        verifyReleaseMeasurementShard({
          ...release,
          receipt,
          originalCensuses,
        }),
      ).toThrow();
    });

    it("uses the native producer for a cold archive under the guarded patch", async () => {
      const release = await compatibleFixture();
      release.baseline.manifest.artifacts = [];
      const originalCensuses = await originalCensusHashes(
        release.baseline,
        release.manifest.artifacts,
      );
      const receipt = await reconcileReleaseMeasurementShard(release);
      expect(receipt.records[0].measurementOrigin).toBe("FRESH");
      expect(receipt.records[0]).not.toHaveProperty("archiveCensusSha256");
      expect(release.downloadTarball).toHaveBeenCalledTimes(1);
      expect(release.scanArtifact).toHaveBeenCalledTimes(1);
      expect(release.readTarballBytes).not.toHaveBeenCalled();
      expect(
        verifyReleaseMeasurementShard({
          ...release,
          receipt,
          originalCensuses,
        }),
      ).toBe(receipt);
    });

    it.each(["tarball", "archive", "scan", "recipe"])(
      "refuses a cross-recipe hit with altered %s inputs",
      async (field) => {
        const release = await compatibleFixture();
        if (field === "tarball")
          release.readTarballBytes.mockResolvedValue(
            Buffer.from("substituted bytes"),
          );
        else if (field === "recipe")
          release.baseline.compatibility.sourceRecipeSha256 =
            release.baseline.recipeSha256;
        else {
          const [original] = release.baseline.manifest.artifacts;
          const reference = original[field].evidence;
          const envelope = JSON.parse(
            await release.baseline.readBlob(reference),
          );
          if (field === "archive")
            envelope.evidence.entries[0].sha256 = "0".repeat(64);
          else envelope.evidence.archiveCoverage.digestVerifiedFileCount++;
          const bytes = Buffer.from(stableJson(envelope));
          const changed = {
            ...reference,
            sha256: createHash("sha256").update(bytes).digest("hex"),
            bytes: bytes.length,
          };
          const readBlob = release.baseline.readBlob;
          release.baseline.readBlob = (ref) =>
            ref.sha256 === changed.sha256 ? bytes : readBlob(ref);
          original[field].evidence = changed;
          release.manifest.artifacts[0][field].evidence = changed;
        }
        await expect(
          reconcileReleaseMeasurementShard(release),
        ).rejects.toThrow();
        expect(release.scanArtifact).not.toHaveBeenCalled();
      },
    );

    it("includes descendants of .node directories and excludes native regular files case-insensitively", () => {
      const file = (path) => ({
        path,
        type: "FILE",
        size: 1,
        sha256: "f".repeat(64),
      });
      const entries = [file("p/a.node/LICENSE"), file("p/native.NODE")];
      expect(scanInputCensus({ entries }, [".node"])).toEqual({
        included: [
          { path: "p", type: "DIRECTORY" },
          { path: "p/a.node", type: "DIRECTORY" },
          entries[0],
        ],
        excluded: [entries[1]],
      });
    });

    it("release reuse reauthenticates scoped legacy provenance with one fresh-cache retry and retains extra bundles", async () => {
      const { release, complete, observation } = await releaseFixture(
        buildV02,
        { name: "@scope/alpha" },
      );
      release.verifyPackageMetadata.mockImplementationOnce((parameters) =>
        observation(parameters, [complete[0]]),
      );
      const receipt = await reconcileReleaseMeasurementShard(release);
      expect(release.verifyPackageMetadata).toHaveBeenCalledTimes(2);
      expect(receipt).not.toHaveProperty("baseline");
      expect(receipt.baselineSha256).toBe(
        createHash("sha256")
          .update(stableJson(release.baseline.descriptor))
          .digest("hex"),
      );
      const caches = release.verifyPackageMetadata.mock.calls.map(
        ([{ cache }]) => cache,
      );
      expect(caches[0]).not.toBe(caches[1]);
      expect(release.sleep).toHaveBeenCalledTimes(1);
      expect(release.scanArtifact).not.toHaveBeenCalled();
      expect(release.downloadTarball).not.toHaveBeenCalled();
      expect(receipt.counters).toMatchObject({
        reused: 1,
        fresh: 0,
        provenanceVerified: 1,
      });
      expect(verifyReleaseMeasurementShard({ ...release, receipt })).toEqual(
        receipt,
      );
      release.verifyPackageMetadata.mockImplementation((p) =>
        observation(p, complete.slice(0, 2)),
      );
      await expect(reconcileReleaseMeasurementShard(release)).rejects.toThrow(
        /complete current provenance/iu,
      );
      release.verifyPackageMetadata.mockImplementation((p) =>
        observation(p, [complete[0]]),
      );
      await expect(
        reconcileReleaseMeasurementShard(release),
      ).rejects.toMatchObject({ code: "PROVENANCE_ATTESTATIONS_INCOMPLETE" });
    });

    it("release reuse checks current key, packument, signature, absence of provenance and bundled lock claims", async () => {
      const { release, fixture } = await releaseFixture(null, {
        bundled: true,
      });
      const receipt = await reconcileReleaseMeasurementShard(release);
      expect(receipt.counters).toMatchObject({
        reused: 1,
        fresh: 0,
        provenanceNotPublished: 1,
        occurrences: 2,
      });
      expect(release.verifyPackageMetadata).toHaveBeenCalledWith(
        expect.objectContaining({ hasAttestations: false }),
      );
      const stale = structuredClone(receipt);
      stale.subject.attempt++;
      expect(() =>
        verifyReleaseMeasurementShard({ ...release, receipt: stale }),
      ).toThrow(/receipt/iu);
      const wrongOrigin = structuredClone(receipt);
      wrongOrigin.records[0].measurementOrigin = "FRESH";
      expect(() =>
        verifyReleaseMeasurementShard({ ...release, receipt: wrongOrigin }),
      ).toThrow(/receipt/iu);
      const changedKeys = structuredClone(release.registryKeySnapshot);
      changedKeys.keys[0].expires = "2024-01-02T00:00:00Z";
      await expect(
        reconcileReleaseMeasurementShard({
          ...release,
          registryKeySnapshot: changedKeys,
        }),
      ).rejects.toThrow(/current registry key/iu);
      const graph = JSON.parse(stableJson(release.graph));
      graph.occurrences.find(({ bundled }) => bundled).bundled.version =
        "999.0.0";
      await expect(
        reconcileReleaseMeasurementShard({ ...release, graph }),
      ).rejects.toThrow(/bundled/iu);
      const { dist } = fixture.versionManifest;
      dist.signatures[0].sig = "AA==";
      await expect(
        reconcileReleaseMeasurementShard(release),
      ).rejects.toMatchObject({ code: "REGISTRY_SIGNATURE_INVALID" });
      dist.integrity = integrity(Buffer.from("different archive"));
      await expect(
        reconcileReleaseMeasurementShard(release),
      ).rejects.toMatchObject({ code: "PACKUMENT_IDENTITY_MISMATCH" });
    });

    it.each(["new archive", "changed recipe"])(
      "release reuse executes and checks a fresh measurement on %s",
      async (reason) => {
        const { release } = await releaseFixture(null);
        if (reason === "new archive") release.baseline.manifest.artifacts = [];
        else
          release.baseline = {
            status: "miss",
            reason: "RECIPE_CHANGED",
            recipeSha256: "b".repeat(64),
          };
        expect(planReleaseMeasurements(release)).toEqual({
          fresh: 1,
          reused: 0,
        });
        const receipt = await reconcileReleaseMeasurementShard(release);
        expect(receipt.records[0].measurementOrigin).toBe("FRESH");
        expect(release.scanArtifact).toHaveBeenCalledTimes(1);
        expect(release.downloadTarball).toHaveBeenCalledTimes(1);
        expect(verifyReleaseMeasurementShard({ ...release, receipt })).toBe(
          receipt,
        );
        release.manifest.artifacts[0].tarball.bytes++;
        release.stagingRoot += "-retry";
        await expect(reconcileReleaseMeasurementShard(release)).rejects.toThrow(
          /fresh tarball/iu,
        );
      },
    );

    it("release reuse fails closed on contradictory archive measurements and rejected current cryptographic evidence", async () => {
      const { release } = await releaseFixture(buildV1);
      release.verifyPackageMetadata.mockRejectedValueOnce(
        new Error("invalid Sigstore signature"),
      );
      await expect(
        reconcileReleaseMeasurementShard(release),
      ).rejects.toMatchObject({ code: "PACKAGE_METADATA_VERIFICATION_FAILED" });
      const readBlob = release.baseline.readBlob;
      release.baseline.readBlob = async (ref) =>
        Buffer.concat([await readBlob(ref), Buffer.from(" ")]);
      await expect(reconcileReleaseMeasurementShard(release)).rejects.toThrow(
        /baseline archive envelope/iu,
      );
      release.baseline.manifest.artifacts[0].scan.evidence.sha256 = "0".repeat(
        64,
      );
      expect(() => planReleaseMeasurements(release)).toThrow(
        /baseline findings/iu,
      );
    });

    it("release reuse binds new lock occurrences without transplanting historical lock or rights facts", async () => {
      const { release, fixture } = await releaseFixture(null);
      const oldReceipt = await reconcileReleaseMeasurementShard(release);
      const lock = JSON.parse(fixture.lockfileBytes);
      const added = "node_modules/alias";
      lock.packages[added] = {
        ...lock.packages["node_modules/alpha"],
        dev: true,
        license: "SEE LICENSE IN LICENSE",
      };
      release.graph = normalizeLockedRegistryGraph(
        Buffer.from(stableJson(lock)),
      );
      const target = release.manifest.artifacts[0];
      Object.assign(target, release.graph.artifacts[0]);
      release.manifest.lockfile.sha256 = release.graph.lockfileSha256;
      release.manifest.occurrences = release.graph.occurrences;
      release.manifest.summary.occurrenceCount = 2;
      const receipt = await reconcileReleaseMeasurementShard(release);
      expect(receipt.counters).toMatchObject({
        reused: 1,
        fresh: 0,
        occurrences: 2,
      });
      expect(receipt.lockfileSha256).not.toBe(oldReceipt.lockfileSha256);
      expect(receipt.occurrencesSha256).not.toBe(oldReceipt.occurrencesSha256);
      expect(() =>
        verifyReleaseMeasurementShard({ ...release, receipt: oldReceipt }),
      ).toThrow(/receipt/iu);
      expect(target.lockfileLicenses).toContain("SEE LICENSE IN LICENSE");
      const original = release.baseline.manifest.artifacts[0];
      original.artifactId = "0".repeat(64);
      expect(() => planReleaseMeasurements(release)).toThrow(
        /contradictory measured archive/iu,
      );
    });

    it.each([buildV1, buildV02])(
      "retains both signed predicates and extra verified bundles for %s",
      async (type) => {
        const { run, calls, blobRoot, makeBundle } = await setup(type);
        const complete = [type, publishType, "https://example.org/extra"].map(
          makeBundle,
        );
        const result = await run(complete);
        expect(calls).toHaveLength(1);
        const { provenance } = result.manifest.artifacts[0];
        expect(provenance.state).toBe("VERIFIED");
        const retained = JSON.parse(
          await readFile(join(blobRoot, provenance.evidence.path)),
        );
        expect(retained.evidence.attestations).toEqual(complete);
      },
    );

    it("retains an unadvertised package as NOT_PUBLISHED", async () => {
      const { run, calls } = await setup(null);
      const { manifest } = await run(undefined);
      expect(calls).toHaveLength(1);
      expect(manifest.artifacts[0].provenance.state).toBe("NOT_PUBLISHED");
    });

    it("reauthenticates a build-only observation in a fresh cache and retains the complete response", async () => {
      const { run, calls, makeBundle, blobRoot } = await setup();
      const build = makeBundle(buildV1);
      const complete = [makeBundle(publishType), build];
      const { manifest } = await run([build], complete);
      expect(calls).toHaveLength(2);
      expect(calls[0].cache).not.toBe(calls[1].cache);
      const blob = manifest.artifacts[0].provenance.evidence;
      expect(
        JSON.parse(await readFile(join(blobRoot, blob.path))).evidence
          .attestations,
      ).toEqual(complete);
    });

    it("fails closed on two incomplete responses without combining their proofs", async () => {
      const { run, calls, makeBundle } = await setup();
      await expect(
        run(
          [makeBundle(buildV1)],
          [makeBundle(publishType), makeBundle(buildV02)],
        ),
      ).rejects.toMatchObject({
        classification: "EXTERNAL_BLOCKED",
        code: "PROVENANCE_ATTESTATIONS_INCOMPLETE",
        message: expect.stringContaining(buildV1),
      });
      expect(calls).toHaveLength(2);
    });

    it("rejects an unsigned wrapper disagreeing with its signed statement immediately", async () => {
      const { run, calls, makeBundle } = await setup();
      const mislabeled = { ...makeBundle(buildV1), predicateType: publishType };
      await expect(
        run([makeBundle(buildV1), mislabeled]),
      ).rejects.toMatchObject({
        classification: "PRODUCT_FAILURE",
        code: "PROVENANCE_VERIFICATION_FAILED",
      });
      expect(calls).toHaveLength(1);
    });

    it("requires a registry-backed signer for the npm publish claim", async () => {
      const { run, calls, makeBundle } = await setup();
      const publish = makeBundle(publishType);
      publish.bundle.verificationMaterial =
        makeBundle(buildV1).bundle.verificationMaterial;
      await expect(run([makeBundle(buildV1), publish])).rejects.toMatchObject({
        classification: "PRODUCT_FAILURE",
        code: "PROVENANCE_VERIFICATION_FAILED",
      });
      expect(calls).toHaveLength(1);
    });

    it("propagates a cryptographic rejection on the second observation", async () => {
      const { run, calls, makeBundle } = await setup();
      const invalid = Object.assign(new Error("invalid signature"), {
        code: "EINTEGRITY",
      });
      await expect(run([makeBundle(buildV1)], invalid)).rejects.toMatchObject({
        classification: "PRODUCT_FAILURE",
        code: "PACKAGE_METADATA_VERIFICATION_FAILED",
      });
      expect(calls).toHaveLength(2);
    });

    it("rejects a previously retained build-only receipt even with matching corpus digests", async () => {
      const { run, options, blobRoot, makeBundle } = await setup();
      const { manifest } = await run([
        makeBundle(publishType),
        makeBundle(buildV1),
      ]);
      const artifact = manifest.artifacts[0];
      const original = artifact.provenance.evidence;
      const envelope = JSON.parse(
        await readFile(join(blobRoot, original.path)),
      );
      envelope.evidence.attestations = [makeBundle(buildV1)];
      const partial = {
        ...(await retainBlob(blobRoot, stableJson(envelope))),
        kind: original.kind,
      };
      artifact.provenance.evidence = partial;
      manifest.blobs = manifest.blobs.map((blob) =>
        blob.sha256 === original.sha256 ? partial : blob,
      );
      manifest.summary.retainedBytes += partial.bytes - original.bytes;
      manifest.corpusRoot = computeCorpusRoot(manifest.blobs);
      await writeFile(
        join(
          options.repositoryRoot,
          "docs/provenance/npm-package-evidence.json",
        ),
        stableJson(manifest),
      );
      await expect(
        acquireEvidence({
          ...options,
          reuseEvidenceFrom: options.repositoryRoot,
        }),
      ).rejects.toMatchObject({
        code: "REUSE_PROVENANCE_INCOMPLETE",
        message: expect.stringContaining(publishType),
      });
    });
  });

  it("classifies exhausted Pacote metadata transport as externally blocked", async () => {
    const fixture = makeRegistryFixture();
    const registry = await startRegistryServer(fixture);
    const repositoryRoot = await mkdtemp(
      join(tmpdir(), "owlapi-metadata-network-test-"),
    );
    temporaryRoots.push(repositoryRoot);
    await writeFile(
      join(repositoryRoot, "package-lock.json"),
      fixture.lockfileBytes,
    );
    const unavailableMetadata = async () => {
      const error = new Error("registry timed out");
      error.code = "ETIMEDOUT";
      throw error;
    };

    await expect(
      acquireEvidence({
        repositoryRoot,
        fetchImpl: mappedFetch(registry.origin),
        downloadTarball: fixtureDownload,
        verifyPackageMetadata: unavailableMetadata,
        scanArtifact: fixtureScan,
        sleep: async () => {},
      }),
    ).rejects.toMatchObject({
      classification: "EXTERNAL_BLOCKED",
      code: "PACKAGE_METADATA_UNAVAILABLE",
    });
  });

  it("keeps Pacote cryptographic metadata rejection as a product failure", async () => {
    const fixture = makeRegistryFixture();
    const registry = await startRegistryServer(fixture);
    const repositoryRoot = await mkdtemp(
      join(tmpdir(), "owlapi-metadata-integrity-test-"),
    );
    temporaryRoots.push(repositoryRoot);
    await writeFile(
      join(repositoryRoot, "package-lock.json"),
      fixture.lockfileBytes,
    );
    const invalidMetadata = async () => {
      const error = new Error("signature verification failed");
      error.code = "EINTEGRITY";
      throw error;
    };

    await expect(
      acquireEvidence({
        repositoryRoot,
        fetchImpl: mappedFetch(registry.origin),
        downloadTarball: fixtureDownload,
        verifyPackageMetadata: invalidMetadata,
        scanArtifact: fixtureScan,
        sleep: async () => {},
      }),
    ).rejects.toMatchObject({
      classification: "PRODUCT_FAILURE",
      code: "PACKAGE_METADATA_VERIFICATION_FAILED",
    });
  });

  it("writes a verifiable shard and reconstructs the same full corpus", async () => {
    const fixture = makeRegistryFixture();
    const registry = await startRegistryServer(fixture);
    const repositoryRoot = await mkdtemp(join(tmpdir(), "owlapi-shard-test-"));
    temporaryRoots.push(repositoryRoot);
    await writeFile(
      join(repositoryRoot, "package-lock.json"),
      fixture.lockfileBytes,
    );
    const shardSetRoot = join(repositoryRoot, "shards");
    const shardRoot = join(shardSetRoot, "shard-0");
    const aggregateRoot = join(repositoryRoot, "aggregate");

    const result = await acquireEvidence({
      repositoryRoot,
      fetchImpl: mappedFetch(registry.origin),
      downloadTarball: fixtureDownload,
      verifyPackageMetadata: fixtureMetadataVerification,
      scanArtifact: fixtureScan,
      shard: { count: 1, index: 0, outputRoot: shardRoot },
      sleep: async () => {},
    });

    expect(result).toMatchObject({
      wrote: false,
      shard: {
        shard: { count: 1, index: 0 },
        summary: { artifactCount: 1 },
      },
    });
    await expect(
      verifyEvidenceShard({
        shard: result.shard,
        lockfileBytes: fixture.lockfileBytes,
        blobRoot: shardRoot,
      }),
    ).resolves.toMatchObject({ artifactCount: 1 });

    const merged = await mergeEvidenceShardDirectories({
      repositoryRoot,
      inputRoot: shardSetRoot,
      outputRoot: aggregateRoot,
    });
    expect(merged.manifest.summary).toMatchObject({ artifactCount: 1 });
    await expect(
      verifyEvidenceManifest({
        manifest: merged.manifest,
        lockfileBytes: fixture.lockfileBytes,
        blobRoot: join(aggregateRoot, "corpus"),
      }),
    ).resolves.toMatchObject({ artifactCount: 1 });
    await expect(
      verifyEvidenceAggregateParity({
        repositoryRoot,
        leftRoot: aggregateRoot,
        rightRoot: aggregateRoot,
      }),
    ).resolves.toMatchObject({
      corpusRoot: merged.manifest.corpusRoot,
      summary: { artifactCount: 1 },
    });
    const observedRoot = join(repositoryRoot, "observed-aggregate");
    await cp(aggregateRoot, observedRoot, { recursive: true });
    const observed = structuredClone(merged.manifest);
    observed.policy.scanner.pythonVersion = "3.14";
    observed.artifacts[0].scan.execution = { perFileTimeoutSeconds: 600 };
    await writeFile(
      join(observedRoot, "npm-package-evidence.json"),
      stableJson(observed),
    );
    await expect(
      verifyEvidenceAggregateParity({
        repositoryRoot,
        leftRoot: aggregateRoot,
        rightRoot: observedRoot,
      }),
    ).resolves.toMatchObject({ corpusRoot: merged.manifest.corpusRoot });
    observed.artifacts[0].scan.execution.perFileTimeoutSeconds = -1;
    await writeFile(
      join(observedRoot, "npm-package-evidence.json"),
      stableJson(observed),
    );
    await expect(
      verifyEvidenceAggregateParity({
        repositoryRoot,
        leftRoot: aggregateRoot,
        rightRoot: observedRoot,
      }),
    ).rejects.toThrow();
  });

  it("recanonicalizes a verified legacy aggregate without registry or scanner access", async () => {
    const fixture = makeRegistryFixture();
    const registry = await startRegistryServer(fixture);
    const repositoryRoot = await mkdtemp(
      join(tmpdir(), "owlapi-recanonicalize-test-"),
    );
    temporaryRoots.push(repositoryRoot);
    await writeFile(
      join(repositoryRoot, "package-lock.json"),
      fixture.lockfileBytes,
    );
    const shardSetRoot = join(repositoryRoot, "shards");
    const shardRoot = join(shardSetRoot, "shard-0");
    const aggregateRoot = join(repositoryRoot, "aggregate");
    const outputRoot = join(repositoryRoot, "recanonicalized");
    const completedRoot = join(repositoryRoot, "archive-complete");

    await acquireEvidence({
      repositoryRoot,
      fetchImpl: mappedFetch(registry.origin),
      downloadTarball: fixtureDownload,
      verifyPackageMetadata: fixtureMetadataVerification,
      scanArtifact: fixtureScan,
      shard: { count: 1, index: 0, outputRoot: shardRoot },
      sleep: async () => {},
    });
    await mergeEvidenceShardDirectories({
      repositoryRoot,
      inputRoot: shardSetRoot,
      outputRoot: aggregateRoot,
    });

    const manifestPath = join(aggregateRoot, "npm-package-evidence.json");
    const corpusRoot = join(aggregateRoot, "corpus");
    const legacy = JSON.parse(await readFile(manifestPath, "utf8"));
    const artifact = legacy.artifacts[0];
    const previousScan = artifact.scan.evidence;
    const envelope = JSON.parse(
      await readFile(join(corpusRoot, previousScan.path), "utf8"),
    );
    const packageUid =
      "pkg:npm/alpha@1.0.0?uuid=11111111-1111-4111-8111-111111111111";
    delete envelope.evidence.scanner.normalizationVersion;
    envelope.evidence.packages = [
      {
        name: "alpha",
        package_uid: packageUid,
        purl: "pkg:npm/alpha@1.0.0",
        type: "npm",
        version: "1.0.0",
      },
    ];
    envelope.evidence.dependencies = [
      {
        dependency_uid:
          "pkg:npm/beta@2.0.0?uuid=22222222-2222-4222-8222-222222222222",
        for_package_uid: packageUid,
        purl: "pkg:npm/beta@2.0.0",
      },
    ];
    envelope.evidence.files[0].date = "2026-08-27";
    envelope.evidence.files[0].for_packages = [packageUid];
    const replacement = {
      ...(await retainBlob(corpusRoot, stableJson(envelope))),
      kind: "SCANCODE_FINDINGS",
    };
    artifact.scan.evidence = replacement;
    const previousArchive = artifact.archive.evidence;
    const archiveEnvelope = JSON.parse(
      await readFile(join(corpusRoot, previousArchive.path), "utf8"),
    );
    delete archiveEnvelope.evidence.duplicateEntries;
    delete archiveEnvelope.evidence.physicalEntryCount;
    const legacyArchive = {
      ...(await retainBlob(corpusRoot, stableJson(archiveEnvelope))),
      kind: "ARCHIVE_INVENTORY",
    };
    artifact.archive.evidence = legacyArchive;
    legacy.blobs = legacy.blobs.map((reference) =>
      reference.kind === previousScan.kind &&
      reference.sha256 === previousScan.sha256
        ? replacement
        : reference.kind === previousArchive.kind &&
            reference.sha256 === previousArchive.sha256
          ? legacyArchive
          : reference,
    );
    delete legacy.policy.scanner.normalizationVersion;
    legacy.summary.retainedBytes = legacy.blobs.reduce(
      (total, reference) => total + reference.bytes,
      0,
    );
    legacy.corpusRoot = computeCorpusRoot(legacy.blobs);
    await writeFile(manifestPath, stableJson(legacy));

    const { recanonicalizeEvidenceAggregate } =
      await import("../recanonicalize-npm-package-evidence.mjs");
    const result = await recanonicalizeEvidenceAggregate({
      repositoryRoot,
      inputRoot: aggregateRoot,
      outputRoot,
    });

    expect(result.manifest.policy.scanner.normalizationVersion).toBe(1);
    const normalizedScan = result.manifest.artifacts[0].scan.evidence;
    const normalizedEnvelope = JSON.parse(
      await readFile(join(outputRoot, "corpus", normalizedScan.path), "utf8"),
    );
    expect(normalizedEnvelope.evidence.packages[0]).toMatchObject({
      purl: "pkg:npm/alpha@1.0.0",
    });
    expect(normalizedEnvelope.evidence.packages[0]).not.toHaveProperty(
      "package_uid",
    );
    expect(normalizedEnvelope.evidence.dependencies[0]).toMatchObject({
      for_package_purl: "pkg:npm/alpha@1.0.0",
      purl: "pkg:npm/beta@2.0.0",
    });
    expect(normalizedEnvelope.evidence.files[0]).not.toHaveProperty("date");
    await expect(
      verifyEvidenceManifest({
        manifest: result.manifest,
        lockfileBytes: fixture.lockfileBytes,
        blobRoot: join(outputRoot, "corpus"),
      }),
    ).rejects.toMatchObject({ code: "ARCHIVE_INVENTORY_INVALID" });
    expect(JSON.parse(await readFile(manifestPath, "utf8"))).toEqual(legacy);

    const { completeArchiveEvidenceAggregate } =
      await import("../complete-npm-archive-evidence.mjs");
    const completed = await completeArchiveEvidenceAggregate({
      repositoryRoot,
      inputRoot: outputRoot,
      outputRoot: completedRoot,
      downloadTarball: fixtureDownload,
      fetchImpl: mappedFetch(registry.origin),
    });
    const completedArchive = completed.manifest.artifacts[0].archive.evidence;
    const completedArchiveEnvelope = JSON.parse(
      await readFile(
        join(completedRoot, "corpus", completedArchive.path),
        "utf8",
      ),
    );
    expect(completedArchiveEnvelope.evidence).toMatchObject({
      duplicateEntries: [],
      physicalEntryCount: 3,
    });
    await expect(
      verifyEvidenceManifest({
        manifest: completed.manifest,
        lockfileBytes: fixture.lockfileBytes,
        blobRoot: join(completedRoot, "corpus"),
      }),
    ).resolves.toMatchObject({ artifactCount: 1 });

    const { promoteEvidenceAggregate } =
      await import("../promote-npm-package-evidence.mjs");
    const committedCorpusRoot = join(
      repositoryRoot,
      "docs",
      "provenance",
      "evidence",
      "npm",
    );
    await mkdir(committedCorpusRoot, { recursive: true });
    await writeFile(
      join(committedCorpusRoot, ".gitattributes"),
      "blobs/** -text !eol\n",
    );
    await expect(
      promoteEvidenceAggregate({ repositoryRoot, inputRoot: completedRoot }),
    ).resolves.toMatchObject({
      manifestSha256: completed.output.manifestSha256,
      summary: { artifactCount: 1 },
    });
    await expect(
      verifyEvidenceManifest({
        manifest: completed.manifest,
        lockfileBytes: fixture.lockfileBytes,
        blobRoot: committedCorpusRoot,
      }),
    ).resolves.toMatchObject({ artifactCount: 1 });
    await expect(
      readFile(join(committedCorpusRoot, ".gitattributes"), "utf8"),
    ).resolves.toBe("blobs/** -text !eol\n");
    await expect(
      promoteEvidenceAggregate({ repositoryRoot, inputRoot: completedRoot }),
    ).rejects.toThrow("Committed npm evidence already exists");
    await expect(
      promoteEvidenceAggregate({
        repositoryRoot,
        inputRoot: completedRoot,
        expectedCurrentManifestSha256: completed.output.manifestSha256,
      }),
    ).resolves.toMatchObject({
      manifestSha256: completed.output.manifestSha256,
      summary: { artifactCount: 1 },
    });
  });

  it("rejects a shard whose retained blob bytes were altered", async () => {
    const fixture = makeRegistryFixture();
    const registry = await startRegistryServer(fixture);
    const repositoryRoot = await mkdtemp(join(tmpdir(), "owlapi-shard-test-"));
    temporaryRoots.push(repositoryRoot);
    await writeFile(
      join(repositoryRoot, "package-lock.json"),
      fixture.lockfileBytes,
    );
    const shardSetRoot = join(repositoryRoot, "shards");
    const shardRoot = join(shardSetRoot, "shard-0");

    const { shard } = await acquireEvidence({
      repositoryRoot,
      fetchImpl: mappedFetch(registry.origin),
      downloadTarball: fixtureDownload,
      verifyPackageMetadata: fixtureMetadataVerification,
      scanArtifact: fixtureScan,
      shard: { count: 1, index: 0, outputRoot: shardRoot },
      sleep: async () => {},
    });
    const retained = shard.blobs[0];
    await writeFile(join(shardRoot, retained.path), "altered evidence\n");

    await expect(
      mergeEvidenceShardDirectories({
        repositoryRoot,
        inputRoot: shardSetRoot,
        outputRoot: join(repositoryRoot, "aggregate"),
      }),
    ).rejects.toThrow(/blob.*verification|digest|byte length/iu);
  });
});

describe("fetchJsonWithRetry", () => {
  it("retries transient 5xx responses with a fixed bound", async () => {
    const fixture = makeRegistryFixture();
    const registry = await startRegistryServer(fixture, {
      handle: ({ request, response, count }) => {
        if (request.url !== "/flaky") {
          return false;
        }
        if (count < 3) {
          response.statusCode = 503;
          response.end("try later");
        } else {
          response.setHeader("content-type", "application/json");
          response.end(JSON.stringify({ ok: true }));
        }
        return true;
      },
    });

    await expect(
      fetchJsonWithRetry(`${registry.origin}/flaky`, {
        fetchImpl: fetch,
        sleep: async () => {},
      }),
    ).resolves.toEqual({ ok: true });
    expect(registry.attempts.get("/flaky")).toBe(3);
  });

  it("retries 429 and 408 responses while honoring a capped Retry-After", async () => {
    const fixture = makeRegistryFixture();
    const delays = [];
    const registry = await startRegistryServer(fixture, {
      handle: ({ request, response, count }) => {
        if (request.url !== "/rate-limited") {
          return false;
        }
        if (count === 1) {
          response.statusCode = 429;
          response.setHeader("retry-after", "2");
          response.end("slow down");
        } else if (count === 2) {
          response.statusCode = 408;
          response.end("request timed out");
        } else {
          response.setHeader("content-type", "application/json");
          response.end(JSON.stringify({ ok: true }));
        }
        return true;
      },
    });

    await expect(
      fetchJsonWithRetry(`${registry.origin}/rate-limited`, {
        fetchImpl: fetch,
        random: () => 0,
        sleep: async (milliseconds) => delays.push(milliseconds),
      }),
    ).resolves.toEqual({ ok: true });
    expect(delays).toEqual([2_000, 60_000]);
  });

  it("caps an HTTP-date Retry-After and never retries invalid JSON", async () => {
    const fixture = makeRegistryFixture();
    const delays = [];
    const now = Date.parse("2026-08-27T12:00:00.000Z");
    const registry = await startRegistryServer(fixture, {
      handle: ({ request, response, count }) => {
        if (request.url === "/dated" && count === 1) {
          response.statusCode = 503;
          response.setHeader("retry-after", "Wed, 27 Aug 2026 12:05:00 GMT");
          response.end("later");
          return true;
        }
        if (request.url === "/dated") {
          response.setHeader("content-type", "application/json");
          response.end(JSON.stringify({ ok: true }));
          return true;
        }
        if (request.url === "/invalid-json") {
          response.setHeader("content-type", "application/json");
          response.end("not json");
          return true;
        }
        return false;
      },
    });

    await expect(
      fetchJsonWithRetry(`${registry.origin}/dated`, {
        fetchImpl: fetch,
        now: () => now,
        random: () => 0,
        sleep: async (milliseconds) => delays.push(milliseconds),
      }),
    ).resolves.toEqual({ ok: true });
    expect(delays).toEqual([60_000]);
    await expect(
      fetchJsonWithRetry(`${registry.origin}/invalid-json`, {
        fetchImpl: fetch,
        sleep: async () => {
          throw new Error("invalid JSON must not be retried");
        },
      }),
    ).rejects.toMatchObject({ classification: "PRODUCT_FAILURE" });
    expect(registry.attempts.get("/invalid-json")).toBe(1);
  });

  it("classifies persistent 5xx but never retries a 4xx response", async () => {
    const fixture = makeRegistryFixture();
    const registry = await startRegistryServer(fixture, {
      handle: ({ request, response }) => {
        if (request.url === "/blocked") {
          response.statusCode = 503;
          response.end("unavailable");
          return true;
        }
        if (request.url === "/missing") {
          response.statusCode = 404;
          response.end("missing");
          return true;
        }
        return false;
      },
    });

    await expect(
      fetchJsonWithRetry(`${registry.origin}/blocked`, {
        fetchImpl: fetch,
        sleep: async () => {},
      }),
    ).rejects.toMatchObject({ classification: "EXTERNAL_BLOCKED" });
    expect(registry.attempts.get("/blocked")).toBe(3);
    await expect(
      fetchJsonWithRetry(`${registry.origin}/missing`, {
        fetchImpl: fetch,
        sleep: async () => {},
      }),
    ).rejects.toMatchObject({ classification: "PRODUCT_FAILURE" });
    expect(registry.attempts.get("/missing")).toBe(1);
  });
});

describe("registry-key snapshot CLI", () => {
  it("writes one canonical, exclusive same-run registry-key snapshot", async () => {
    const fixture = makeRegistryFixture();
    const registry = await startRegistryServer(fixture);
    const directory = await mkdtemp(
      join(tmpdir(), "owlapi-registry-key-writer-test-"),
    );
    temporaryRoots.push(directory);
    const outputPath = join(directory, "keys", "npm-registry-keys.json");
    const { snapshotRegistryKeys } =
      await import("../snapshot-npm-registry-keys.mjs");

    const snapshot = await snapshotRegistryKeys({
      outputPath,
      fetchImpl: mappedFetch(registry.origin),
      sleep: async () => {},
    });

    expect(JSON.parse(await readFile(outputPath, "utf8"))).toEqual(snapshot);
    expect(snapshot).toMatchObject({
      schemaVersion: 1,
      registryOrigin: "https://registry.npmjs.org",
      keys: [fixture.key],
    });
    await expect(
      snapshotRegistryKeys({
        outputPath,
        fetchImpl: mappedFetch(registry.origin),
        sleep: async () => {},
      }),
    ).rejects.toMatchObject({ code: "EEXIST" });
  });
});

describe("acquisition CLI", () => {
  it("requires the original native diagnostic binding for explicit raw-report reuse", () => {
    const binding = "a".repeat(64);
    expect(
      parseAcquisitionArguments([
        "--reuse-scan-reports=C:/original",
        `--reuse-scan-reports-sha256=${binding}`,
      ]),
    ).toMatchObject({
      reuseScanReports: "C:/original",
      reuseScanReportsSha256: binding,
    });
    for (const arguments_ of [
      ["--reuse-scan-reports=C:/original"],
      [`--reuse-scan-reports-sha256=${binding}`],
      ["--reuse-scan-reports=x", "--reuse-scan-reports-sha256=invalid"],
    ])
      expect(() => parseAcquisitionArguments(arguments_)).toThrow(
        /original diagnostic SHA-256/u,
      );
  });
  it("requires an explicit write switch to replace committed evidence", () => {
    expect(parseAcquisitionArguments([])).toEqual({
      write: false,
      scancode: null,
      shard: null,
      registryKeysPath: null,
    });
    expect(
      parseAcquisitionArguments([
        "--write",
        "--scancode=C:/tools/scancode.exe",
      ]),
    ).toEqual({
      write: true,
      scancode: "C:/tools/scancode.exe",
      shard: null,
      registryKeysPath: null,
    });
    expect(
      parseAcquisitionArguments([
        "--shard-count=32",
        "--shard-index=7",
        "--output=.release/evidence-shard",
        "--scancode=C:/tools/scancode.exe",
      ]),
    ).toEqual({
      write: false,
      scancode: "C:/tools/scancode.exe",
      registryKeysPath: null,
      shard: {
        count: 32,
        index: 7,
        outputRoot: ".release/evidence-shard",
      },
    });
    expect(
      parseAcquisitionArguments(
        [
          "--shard-count=32",
          "--shard-index-env=EVIDENCE_SHARD_INDEX",
          "--output=.release/evidence-shard",
          "--scancode-env=SCANCODE_COMMAND",
        ],
        {
          EVIDENCE_SHARD_INDEX: "7",
          SCANCODE_COMMAND: ".release/tools/scancode/venv/bin/scancode",
        },
      ),
    ).toEqual({
      write: false,
      scancode: ".release/tools/scancode/venv/bin/scancode",
      registryKeysPath: null,
      shard: {
        count: 32,
        index: 7,
        outputRoot: ".release/evidence-shard",
      },
    });
    expect(
      parseAcquisitionArguments([
        "--shard-count=32",
        "--shard-index=7",
        "--output=.release/evidence-shard",
        "--registry-keys=.release/registry-keys/npm-registry-keys.json",
      ]),
    ).toEqual({
      write: false,
      scancode: null,
      registryKeysPath: ".release/registry-keys/npm-registry-keys.json",
      shard: {
        count: 32,
        index: 7,
        outputRoot: ".release/evidence-shard",
      },
    });
  });

  it("rejects unknown or duplicate arguments", () => {
    expect(() => parseAcquisitionArguments(["--unknown"])).toThrow(
      /unknown acquisition argument/iu,
    );
    expect(() => parseAcquisitionArguments(["--write", "--write"])).toThrow(
      /duplicate acquisition argument/iu,
    );
    expect(() =>
      parseAcquisitionArguments(["--scancode=C:/tools/scancode.bat"]),
    ).toThrow(/native executable/iu);
    expect(() =>
      parseAcquisitionArguments(["--shard-count=32", "--shard-index=7"]),
    ).toThrow(/output/iu);
    expect(() =>
      parseAcquisitionArguments([
        "--write",
        "--shard-count=32",
        "--shard-index=7",
        "--output=.release/evidence-shard",
      ]),
    ).toThrow(/write.*shard|shard.*write/iu);
    expect(() =>
      parseAcquisitionArguments(
        [
          "--shard-count=32",
          "--shard-index-env=EVIDENCE_SHARD_INDEX",
          "--output=.release/evidence-shard",
          "--scancode-env=SCANCODE_COMMAND",
        ],
        { EVIDENCE_SHARD_INDEX: "7" },
      ),
    ).toThrow(/SCANCODE_COMMAND/iu);
  });

  it("exposes stable failure classifications", () => {
    expect(
      new AcquisitionError("EXTERNAL_BLOCKED", "NETWORK", "example"),
    ).toMatchObject({
      name: "AcquisitionError",
      classification: "EXTERNAL_BLOCKED",
      code: "NETWORK",
    });
  });

  it("preserves the immediate cause in command-line diagnostics", () => {
    const cause = new Error(
      "Archive entries do not share a single package root",
    );
    const error = new AcquisitionError(
      "PRODUCT_FAILURE",
      "ARCHIVE_INSPECTION_FAILED",
      "Archive inspection failed for artifact-id",
      { cause },
    );

    expect(error.message).toBe(
      "Archive inspection failed for artifact-id: Archive entries do not share a single package root",
    );
    expect(error.cause).toBe(cause);
  });
});

describe("shard aggregation CLIs", () => {
  it("parses closed merge and parity argument surfaces", () => {
    expect(
      parseMergeArguments([
        "--input=.release/shards",
        "--output=.release/aggregate",
        "--verify-committed",
      ]),
    ).toEqual({
      inputRoot: ".release/shards",
      outputRoot: ".release/aggregate",
      verifyCommitted: true,
      write: false,
    });
    expect(
      parseParityArguments([
        "--left=.release/ubuntu",
        "--right=.release/windows",
      ]),
    ).toEqual({
      allowLegacyScancodeNormalization: false,
      leftRoot: ".release/ubuntu",
      rightRoot: ".release/windows",
    });
    expect(
      parseParityArguments([
        "--left=.release/ubuntu",
        "--right=.release/windows",
        "--allow-legacy-scancode-normalization",
      ]),
    ).toEqual({
      allowLegacyScancodeNormalization: true,
      leftRoot: ".release/ubuntu",
      rightRoot: ".release/windows",
    });
  });

  it("rejects incomplete, duplicate, and mutating merge combinations", () => {
    expect(() => parseMergeArguments(["--input=.release/shards"])).toThrow(
      /input and --output/iu,
    );
    expect(() =>
      parseMergeArguments([
        "--input=.release/shards",
        "--output=.release/aggregate",
        "--write",
        "--verify-committed",
      ]),
    ).toThrow(/mutually exclusive/iu);
    expect(() =>
      parseParityArguments([
        "--left=.release/ubuntu",
        "--left=.release/windows",
      ]),
    ).toThrow(/duplicate|right/iu);
  });

  it("warns during evidence refresh and fails verification when .json-quality.json references a retired blob path", async () => {
    const fixture = makeRegistryFixture();
    const registry = await startRegistryServer(fixture);
    const repositoryRoot = await mkdtemp(
      join(tmpdir(), "owlapi-retired-blob-check-"),
    );
    temporaryRoots.push(repositoryRoot);
    await writeFile(
      join(repositoryRoot, "package-lock.json"),
      fixture.lockfileBytes,
    );

    const firstWarnings = [];
    const first = await acquireEvidence({
      repositoryRoot,
      fetchImpl: mappedFetch(registry.origin),
      downloadTarball: fixtureDownload,
      verifyPackageMetadata: fixtureMetadataVerification,
      scanArtifact: fixtureScan,
      write: true,
      warn: (message) => firstWarnings.push(message),
      sleep: async () => {},
    });
    const pinnedBlob = `docs/provenance/evidence/npm/${first.manifest.artifacts[0].scan.evidence.path}`;
    await writeFile(
      join(repositoryRoot, ".json-quality.json"),
      JSON.stringify({
        schemaVersion: 4,
        exceptions: [
          {
            paths: [pinnedBlob],
            owner: "native npm evidence verifier",
            reason: "Pin active ScanCode blob",
            allowSourceRewrites: false,
          },
        ],
      }),
    );

    await expect(
      verifyRepositoryEvidence({ repositoryRoot }),
    ).resolves.toMatchObject({ artifactCount: 1 });
    expect(firstWarnings).toEqual([]);

    // Rotate the scan blob (different finding text => different blob hash)
    const refreshWarnings = [];
    const refreshed = await acquireEvidence({
      repositoryRoot,
      fetchImpl: mappedFetch(registry.origin),
      downloadTarball: fixtureDownload,
      verifyPackageMetadata: fixtureMetadataVerification,
      scanArtifact: async (options) => {
        const report = await fixtureScan(options);
        report.files[1].copyrights = [
          { copyright: "Copyright (c) Rotated Test" },
        ];
        return report;
      },
      write: true,
      warn: (message) => refreshWarnings.push(message),
      sleep: async () => {},
    });
    expect(
      `docs/provenance/evidence/npm/${refreshed.manifest.artifacts[0].scan.evidence.path}`,
    ).not.toBe(pinnedBlob);
    expect(refreshWarnings).toHaveLength(1);
    expect(refreshWarnings[0]).toContain(pinnedBlob);
    expect(refreshWarnings[0]).toContain("retired by refresh");

    // Also confirm direct publishEvidence returns the retired path list
    const published = await publishEvidence({
      repositoryRoot,
      stagingCorpus: join(repositoryRoot, "docs/provenance/evidence/npm"),
      manifest: refreshed.manifest,
      warn: () => {},
    });
    expect(published).toEqual({
      retiredJsonQualityBlobPaths: [],
      missingJsonQualityBlobPaths: [pinnedBlob],
    });

    await expect(
      verifyRepositoryEvidence({ repositoryRoot }),
    ).rejects.toMatchObject({
      name: "EvidenceVerificationError",
      classification: "CONTROL_FAILURE",
      code: "JSON_QUALITY_RETIRED_BLOB_REFERENCE",
      message: expect.stringContaining(pinnedBlob),
    });
  });
});
