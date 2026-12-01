/** Independently reacquire the bytes needed for the narrowly admitted registry-client patch. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdtemp, opendir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { readPublicRegistry } from "../../scripts/public-registry-read.mjs";
import { isStrictDescendantPath } from "../../scripts/release-file-utils.mjs";
import {
  archiveCensusDigest,
  readMeasurementEnvelope,
  scanInputCensus,
} from "../../scripts/npm-measurement-census.mjs";
import {
  ARCHIVE_LIMITS,
  inspectPackageTarball,
  materializePackageForScan,
  validateBundledPackageClaims,
} from "./archive-evidence.mjs";
import {
  compareCodeUnits,
  sha256,
  stableJson,
  verifySha512Sri,
} from "./digests.mjs";
import {
  bindScanCoverage,
  SCANCODE_PRE_SCAN_EXCLUDED_FILE_SUFFIXES,
} from "./scancode.mjs";

const exact = (actual, expected, description) =>
  assert.equal(stableJson(actual), stableJson(expected), description);
function retainedFile({ bytes, ...facts }) {
  const digest = sha256(bytes);
  return {
    ...facts,
    blob: {
      kind: "PACKAGE_EVIDENCE_FILE",
      sha256: digest,
      bytes: bytes.length,
      path: "blobs/sha256/" + digest.slice(0, 2) + "/" + digest,
    },
  };
}

async function materializedEntries(root) {
  const rows = [];
  async function visit(relative) {
    const dir = await opendir(join(root, relative));
    for await (const entry of dir) {
      const path = relative ? relative + "/" + entry.name : entry.name;
      if (entry.isDirectory()) {
        rows.push({ path, type: "DIRECTORY" });
        await visit(path);
      } else {
        assert.ok(entry.isFile(), "Unexpected scan input file type");
        const digest = createHash("sha256");
        let size = 0;
        for await (const chunk of createReadStream(join(root, path))) {
          size += chunk.length;
          assert.ok(
            size <= ARCHIVE_LIMITS.entryBytes,
            "Materialized input exceeds the archive entry limit",
          );
          digest.update(chunk);
        }
        rows.push({
          path,
          type: "FILE",
          size,
          sha256: digest.digest("hex"),
        });
      }
    }
  }
  await visit("");
  return rows.sort((a, b) => compareCodeUnits(a.path, b.path));
}

export async function verifyCurrentArchiveCensus({
  current,
  original,
  baseline,
  archive,
  occurrences,
  stagingRoot,
  readTarballBytes = readPublicRegistry,
}) {
  const url = new URL(current.resolved);
  assert.ok(
    url.origin === "https://registry.npmjs.org" &&
      url.href === current.resolved &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname.endsWith(".tgz"),
    "Census requires an official npm tarball URL",
  );
  assert.ok(
    current.tarball.bytes > 0 &&
      current.tarball.bytes <= ARCHIVE_LIMITS.compressedBytes,
  );
  const bytes = await readTarballBytes(url, {
    maxBytes: current.tarball.bytes,
  });
  verifySha512Sri(bytes, current.integrity);
  exact(
    { bytes: bytes.length, sha256: sha256(bytes) },
    current.tarball,
    "Downloaded census tarball differs",
  );
  const scratch = await mkdtemp(join(resolve(stagingRoot), "archive-census-"));
  assert.ok(isStrictDescendantPath(resolve(stagingRoot), scratch));
  try {
    const tgz = join(scratch, "package.tgz");
    await writeFile(tgz, bytes, { flag: "wx" });
    const inventory = await inspectPackageTarball(tgz, current);
    validateBundledPackageClaims(inventory, occurrences);
    const observed = {
      ...inventory,
      tarball: current.tarball,
      evidenceFiles: inventory.evidenceFiles.map(retainedFile),
    };
    if (inventory.bundledPackages)
      observed.bundledPackages = inventory.bundledPackages.map(retainedFile);
    exact(
      observed,
      archive,
      "Fresh archive inventory differs from the signed measurement",
    );
    const excluded = SCANCODE_PRE_SCAN_EXCLUDED_FILE_SUFFIXES;
    exact(
      excluded,
      baseline.manifest.policy.scanner.preScanExcludedFileSuffixes,
      "Signed scanner exclusion policy differs",
    );
    const scan = await readMeasurementEnvelope(
      baseline,
      original,
      "scan",
      "SCANCODE_FINDINGS",
    );
    const { archiveCoverage, ...findings } = scan;
    assert.equal(findings.artifactId, current.artifactId);
    exact(
      findings.scanner.preScanExcludedFileSuffixes,
      excluded,
      "Original scan exclusion policy differs",
    );
    const census = scanInputCensus(inventory, excluded);
    const excludedPaths = new Set(census.excluded.map((entry) => entry.path));
    assert.ok(
      findings.files.every((file) => !excludedPaths.has(file.path)),
      "Source scan reports an excluded materialization input",
    );
    exact(
      bindScanCoverage(findings, inventory, current.artifactId).archiveCoverage,
      archiveCoverage,
      "Original findings do not cover the current archive census",
    );
    const scanRoot = join(scratch, "scan");
    await materializePackageForScan(tgz, inventory, scanRoot, {
      excludedFileSuffixes: excluded,
    });
    const included = await materializedEntries(scanRoot);
    exact(
      included,
      census.included,
      "Materialized input differs from the signed archive census",
    );
    return archiveCensusDigest(baseline.compatibility, current, inventory, {
      included,
      excluded: census.excluded,
    });
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
