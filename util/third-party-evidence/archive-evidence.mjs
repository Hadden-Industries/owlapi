import { createHash } from "node:crypto";
import { mkdir, open, rm, stat, writeFile } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { basename } from "node:path/posix";
import { pipeline } from "node:stream/promises";
import { isDeepStrictEqual, TextDecoder } from "node:util";
import * as zlib from "node:zlib";
import { compareCodeUnits } from "./digests.mjs";

export const ARCHIVE_LIMITS = Object.freeze({
  compressedBytes: 100 * 1024 * 1024,
  expandedBytes: 512 * 1024 * 1024,
  entries: 100_000,
  entryBytes: 128 * 1024 * 1024,
  pathBytes: 4096,
  retainedEvidenceBytes: 16 * 1024 * 1024,
});

const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });
const REGULAR_FILE_TYPES = new Set(["File", "OldFile", "ContiguousFile"]);
const DIRECTORY_TYPES = new Set(["Directory", "GNUDumpDir"]);
const WINDOWS_RESERVED_NAME =
  /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/iu;
const containsControlCharacter = (value) =>
  [...value].some((character) => character.codePointAt(0) <= 0x1f);

const assertLimit = (actual, limit, label) => {
  if (!Number.isSafeInteger(limit) || limit < 0) {
    throw new TypeError(`Invalid ${label}`);
  }
  if (actual > limit) {
    throw new Error(`Archive exceeds ${label}`);
  }
};

const validatePath = (path, limits) => {
  if (
    typeof path !== "string" ||
    !path ||
    path.includes("\0") ||
    path.includes("\\") ||
    path.includes("\uFFFD") ||
    path.startsWith("/") ||
    path.startsWith("//") ||
    /^[A-Za-z]:/u.test(path)
  ) {
    throw new Error(`Unsafe archive path: ${String(path)}`);
  }
  assertLimit(
    Buffer.byteLength(path, "utf8"),
    limits.pathBytes,
    "path byte limit",
  );
  const normalized = path.endsWith("/") ? path.slice(0, -1) : path;
  const segments = normalized.split("/");
  if (
    segments.some(
      (segment) =>
        !segment ||
        segment === ".." ||
        (segment !== "." &&
          (containsControlCharacter(segment) ||
            /[<>:"|?*]/u.test(segment) ||
            /[. ]$/u.test(segment) ||
            WINDOWS_RESERVED_NAME.test(segment))),
    )
  ) {
    throw new Error(`Unsafe archive path: ${path}`);
  }
  // POSIX treats `.` as the current directory. Canonicalize that harmless
  // historical tar spelling before collision checks while continuing to reject
  // traversal, empty components and every Windows-ambiguous representation.
  const canonical = segments.filter((segment) => segment !== ".").join("/");
  if (!canonical) {
    throw new Error(`Unsafe archive path: ${path}`);
  }
  return canonical;
};

const namedEvidenceKind = (path) => {
  const name = basename(path);
  if (
    /^third[ _.-]?party[ _.-]?(?:notices?|licen[cs]es?)(?:[._ -].*)?$/iu.test(
      name,
    )
  ) {
    return "THIRD_PARTY_LICENCE";
  }
  if (/^(?:licen[cs]e|copying|unlicense)(?:[._ -].*)?$/iu.test(name)) {
    return "LICENCE";
  }
  if (/^notice(?:[._ -].*)?$/iu.test(name)) {
    return "NOTICE";
  }
  if (/^copyright(?:[._ -].*)?$/iu.test(name)) {
    return "COPYRIGHT";
  }
  if (/^authors?(?:[._ -].*)?$/iu.test(name)) {
    return "AUTHORS";
  }
  if (/^patents?(?:[._ -].*)?$/iu.test(name)) {
    return "PATENTS";
  }
  return null;
};

const isReadme = (path) => /^readme(?:[._ -].*)?$/iu.test(basename(path));

const classifyEvidence = (path, bytes) => {
  const named = namedEvidenceKind(path);
  if (named) {
    return named;
  }
  if (
    isReadme(path) &&
    (() => {
      try {
        return /\b(?:copyright|licen[cs](?:e|ed|ing)|spdx|third[ -]?party)\b/iu.test(
          UTF8_DECODER.decode(bytes),
        );
      } catch {
        // A binary or legacy-encoded README is still inventoried and scanned;
        // it simply cannot be selected by this text-specific heuristic.
        return false;
      }
    })()
  ) {
    return "README_ATTRIBUTION";
  }
  return null;
};

const normalizePackageIdentity = (packageMetadata) => ({
  name: packageMetadata.name,
  version: packageMetadata.version,
  license: packageMetadata.license ?? null,
  author: packageMetadata.author ?? null,
  repository: packageMetadata.repository ?? null,
  homepage: packageMetadata.homepage ?? null,
});

const bundledManifestPath = (path, root) =>
  path.startsWith(`${root}/`) &&
  /^node_modules\/(?:@[^/\s]+\/)?[^/\s]+(?:\/node_modules\/(?:@[^/\s]+\/)?[^/\s]+)*\/package\.json$/u.test(
    path.slice(root.length + 1),
  );

/** Claims are lock-derived; identities and manifests come only from the
 * authenticated owning archive, including transitive hoisted bundles. */
export function validateBundledPackageClaims(inventory, occurrences = []) {
  const packages = inventory.bundledPackages ?? [];
  if (!Array.isArray(packages))
    throw new TypeError("Invalid bundled package inventory");
  const byPath = new Map();
  const entries = new Map(
    inventory.entries.map((entry) => [entry.path, entry]),
  );
  for (const member of packages) {
    const entry = entries.get(member.path);
    if (
      !bundledManifestPath(member.path, inventory.archiveRoot) ||
      byPath.has(member.path) ||
      entry?.type !== "FILE" ||
      entry.sha256 !== member.sha256 ||
      entry.size !== member.size ||
      !member.packageMetadata ||
      typeof member.packageMetadata !== "object" ||
      Array.isArray(member.packageMetadata) ||
      typeof member.packageMetadata.name !== "string" ||
      !member.packageMetadata.name ||
      typeof member.packageMetadata.version !== "string" ||
      !member.packageMetadata.version
    )
      throw new TypeError(`Invalid bundled package manifest: ${member.path}`);
    byPath.set(member.path, member);
  }
  const physicalManifests = inventory.entries.filter(
    ({ path, type }) =>
      type === "FILE" && bundledManifestPath(path, inventory.archiveRoot),
  );
  if (
    physicalManifests.length !== byPath.size ||
    physicalManifests.some(({ path }) => !byPath.has(path))
  )
    throw new TypeError("Bundled package manifest census is incomplete");
  const claims = occurrences.filter(({ bundled }) => bundled);
  if (!packages.length && !claims.length) return;
  const declaration =
    inventory.packageMetadata.bundleDependencies ??
    inventory.packageMetadata.bundledDependencies;
  if (
    inventory.packageMetadata.bundleDependencies !== undefined &&
    inventory.packageMetadata.bundledDependencies !== undefined &&
    !isDeepStrictEqual(
      inventory.packageMetadata.bundleDependencies,
      inventory.packageMetadata.bundledDependencies,
    )
  )
    throw new TypeError("Conflicting owning package bundle declarations");
  const names =
    declaration === true
      ? Object.keys({
          ...inventory.packageMetadata.dependencies,
          ...inventory.packageMetadata.optionalDependencies,
        })
      : declaration;
  if (
    !Array.isArray(names) ||
    !names.length ||
    new Set(names).size !== names.length ||
    names.some(
      (name) =>
        typeof name !== "string" || !/^(?:@[^/@\s]+\/)?[^/@\s]+$/u.test(name),
    )
  )
    throw new TypeError(
      "Bundled manifests require an owning package bundle declaration",
    );
  for (const name of names)
    if (
      !byPath.has(`${inventory.archiveRoot}/node_modules/${name}/package.json`)
    )
      throw new TypeError(`Missing declared bundled package manifest: ${name}`);
  for (const { bundled } of claims) {
    const actualDeclaration =
      declaration === true ? true : [...declaration].sort(compareCodeUnits);
    if (
      bundled.ownerBundleDependencies !== undefined &&
      !isDeepStrictEqual(bundled.ownerBundleDependencies, actualDeclaration)
    )
      throw new TypeError(
        "Locked and owning archive bundle declarations disagree",
      );
    const path = `${inventory.archiveRoot}/${bundled.packageJsonPath}`;
    const member = byPath.get(path);
    if (
      !member ||
      member.packageMetadata.name !== bundled.name ||
      member.packageMetadata.version !== bundled.version
    )
      throw new TypeError(
        `Bundled package identity mismatch or missing manifest: ${path}`,
      );
  }
}

const ignoredArchiveEntry = () =>
  new Error("Unsupported or oversized ignored archive entry");

const GZIP_MAGIC = Buffer.from([0x1f, 0x8b]);
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
// Match the native v8 reader's streaming expansion ratio.
const TAR_DECOMPRESSION_RATIO = 1000;

async function withArchiveInput(path, limits, read) {
  const file = await open(path, "r");
  try {
    const { size } = await file.stat();
    assertLimit(size, limits.compressedBytes, "compressed byte limit");
    const magic = Buffer.alloc(ZSTD_MAGIC.length);
    const { bytesRead } = await file.read(magic, 0, magic.length, 0);
    const header = magic.subarray(0, bytesRead);
    let decompress;
    if (header.subarray(0, GZIP_MAGIC.length).equals(GZIP_MAGIC)) {
      decompress = zlib.createGunzip;
    } else if (header.equals(ZSTD_MAGIC)) {
      decompress = zlib.createZstdDecompress;
      if (!decompress)
        throw new Error(
          "This Node.js version cannot decompress Zstandard archives",
        );
    }
    const input = file.createReadStream({ start: 0, autoClose: false });
    if (!decompress) {
      try {
        await read(input, () => size);
      } finally {
        input.destroy();
      }
      return;
    }

    let compressedBytes = 0;
    async function* countCompressedInput(source) {
      for await (const chunk of source) {
        compressedBytes += chunk.length;
        assertLimit(compressedBytes, size, "compressed byte limit");
        yield chunk;
      }
    }
    // Credit each input chunk before decoding and wait before feeding another.
    const decompressed = decompress({ writableHighWaterMark: 1 });
    const decoding = pipeline(input, countCompressedInput, decompressed);
    const reading = read(
      decompressed,
      () => compressedBytes * TAR_DECOMPRESSION_RATIO,
    );
    try {
      await Promise.all([decoding, reading]);
    } finally {
      input.destroy();
      decompressed.destroy();
      await Promise.allSettled([decoding, reading]);
    }
  } finally {
    await file.close();
  }
}

/** Consume native parser events, including entries that list() skips. */
async function readProducerArchive(path, visit, limits) {
  const { Parser } = await import("tar");
  const parser = new Parser({ strict: true, platform: "posix" });
  let member;
  let ended = false;
  let suppliedBytes = 0;
  const drain = async () => {
    for (let event = parser.next(); event; event = parser.next()) {
      switch (event.type) {
        case "entry":
          if (event.entry.ignore) throw ignoredArchiveEntry();
          member = visit(event.entry);
          break;
        case "body":
          member.write(event.data);
          break;
        case "entryEnd":
          await member.finish();
          member = undefined;
          break;
        case "end":
          ended = true;
          return;
        default:
          throw new Error("Unexpected native archive parser event");
      }
    }
  };

  await withArchiveInput(path, limits, async (input, currentByteLimit) => {
    for await (const chunk of input) {
      const start = suppliedBytes;
      suppliedBytes += chunk.length;
      assertLimit(
        suppliedBytes,
        currentByteLimit(),
        "archive stream byte limit",
      );
      if (!ended) {
        parser.push(chunk);
        await drain();
      }
      // The native parser ends at the first null header. Only padding may follow.
      if (
        ended &&
        chunk
          .subarray(Math.max(0, parser.offset - start))
          .some((byte) => byte !== 0)
      ) {
        throw new Error("Archive contains data after its end marker");
      }
    }
    if (!ended) {
      parser.end();
      await drain();
      if (parser.offset !== suppliedBytes)
        throw new Error("Archive contains a truncated header");
    }
    if (member || !ended)
      throw new Error("Archive ended before inventory completion");
  });
}

/** The recipient workflow supplies the v7 list parser bundled with its admitted npm. */
export const npmTarArchiveReader = (list) => (path, visit) =>
  new Promise((resolve, reject) => {
    const input = createReadStream(path);
    const parser = list({ strict: true, noResume: true, win32: false });
    const pending = [];
    let failed = false;
    const fail = (error) => {
      if (failed) return;
      failed = true;
      input.destroy();
      parser.abort(error);
      reject(error);
    };
    parser.on("entry", (entry) => {
      try {
        const member = visit(entry);
        const completed = new Promise((resolveEntry, rejectEntry) => {
          entry.on("data", (chunk) => {
            try {
              member.write(chunk);
            } catch (error) {
              rejectEntry(error);
              fail(error);
            }
          });
          entry.once("error", rejectEntry);
          entry.once("end", () => {
            try {
              resolveEntry(member.finish());
            } catch (error) {
              rejectEntry(error);
            }
          });
        });
        completed.catch(fail);
        pending.push(completed);
        entry.resume();
      } catch (error) {
        fail(error);
      }
    });
    parser.on("error", fail);
    input.on("error", fail);
    parser.on("end", () => Promise.all(pending).then(resolve, fail));
    parser.on("ignoredEntry", () => fail(ignoredArchiveEntry()));
    input.pipe(parser);
  });

function consumeMember(
  path,
  size,
  retain,
  onComplete,
  identity = "Archive entry",
) {
  const hash = createHash("sha256");
  const chunks = [];
  let received = 0;
  return {
    write(chunk) {
      received += chunk.length;
      if (received > size)
        throw new Error(`${identity} size mismatch for ${path}`);
      hash.update(chunk);
      if (retain) chunks.push(Buffer.from(chunk));
    },
    finish() {
      if (received !== size)
        throw new Error(`${identity} size mismatch for ${path}`);
      return onComplete({
        sha256: hash.digest("hex"),
        bytes: retain ? Buffer.concat(chunks, received) : undefined,
      });
    },
  };
}

/** Inspect exact archive members with the release caller's admitted tar parser. */
export const inspectPackageTarball = async (
  tarballPath,
  expected,
  {
    limits = ARCHIVE_LIMITS,
    retainMembers,
    readArchive = readProducerArchive,
  } = {},
) => {
  const selected = new Set(retainMembers ?? []);
  if (
    retainMembers !== undefined &&
    (!Array.isArray(retainMembers) ||
      selected.size !== retainMembers.length ||
      retainMembers.some((path) => validatePath(path, limits) !== path))
  ) {
    throw new Error("Invalid retained archive member selection");
  }
  const retainedMembers = new Map();
  const compressed = await stat(tarballPath);
  assertLimit(compressed.size, limits.compressedBytes, "compressed byte limit");

  const entries = [];
  const physicalEntries = [];
  const evidenceFiles = [];
  const bundledPackages = new Map();
  const foldedPaths = new Map();
  let physicalEntryCount = 0;
  let expandedBytes = 0;
  let retainedEvidenceBytes = 0;
  let retainedMemberBytes = 0;
  let archiveRoot;
  let packageBytes;

  await readArchive(
    tarballPath,
    (entry) => {
      // The pinned npm parser can normalize an entry path before exposing it.
      // Validate its decoded header too.
      const rawPath = validatePath(entry.header?.path, limits);
      const path = validatePath(entry.path, limits);
      if (rawPath !== path) {
        throw new Error(`Unsafe archive path representation: ${rawPath}`);
      }
      const entryRoot = path.split("/", 1)[0];
      if (archiveRoot && entryRoot !== archiveRoot) {
        throw new Error(
          `Archive entries do not share a single package root: ${archiveRoot} and ${entryRoot}`,
        );
      }
      archiveRoot ??= entryRoot;
      const folded = path.toLocaleLowerCase("en-US");
      const collision = foldedPaths.get(folded);
      if (collision && collision !== path) {
        throw new Error(
          `Archive path case-folding collision: ${collision} and ${path}`,
        );
      }
      foldedPaths.set(folded, path);

      physicalEntryCount += 1;
      assertLimit(physicalEntryCount, limits.entries, "entry count limit");
      const size = Number(entry.size || 0);
      if (!Number.isSafeInteger(size) || size < 0) {
        throw new Error(`Invalid archive entry size for ${path}`);
      }
      assertLimit(size, limits.entryBytes, "entry byte limit");
      expandedBytes += size;
      assertLimit(expandedBytes, limits.expandedBytes, "expanded byte limit");

      const regular = REGULAR_FILE_TYPES.has(entry.type);
      if (!regular && !DIRECTORY_TYPES.has(entry.type)) {
        throw new Error(
          `Unsupported archive entry type ${entry.type} at ${path}`,
        );
      }
      const manifest = regular && path === `${archiveRoot}/package.json`;
      const bundled = regular && bundledManifestPath(path, archiveRoot);
      const retained = regular && selected.has(path);
      const possibleEvidence =
        regular && (namedEvidenceKind(path) !== null || isReadme(path));
      const retain = manifest || bundled || retained || possibleEvidence;
      return consumeMember(path, size, retain, ({ sha256, bytes }) => {
        physicalEntries.push({
          path,
          type: regular ? "FILE" : "DIRECTORY",
          size,
          sha256,
        });
        if (manifest) packageBytes = bytes;
        if (retained) {
          retainedMemberBytes += size;
          assertLimit(
            retainedMemberBytes,
            limits.retainedEvidenceBytes,
            "retained member byte limit",
          );
          retainedMembers.set(path, { path, size, sha256, bytes });
        }
        if (bundled) {
          retainedEvidenceBytes += size;
          assertLimit(
            retainedEvidenceBytes,
            limits.retainedEvidenceBytes,
            "retained evidence byte limit",
          );
          let packageMetadata;
          try {
            packageMetadata = JSON.parse(UTF8_DECODER.decode(bytes));
          } catch (error) {
            throw new Error(`Invalid bundled package JSON: ${path}`, {
              cause: error,
            });
          }
          bundledPackages.set(path, {
            path,
            size,
            sha256,
            packageMetadata,
            bytes,
          });
        }
        const kind = possibleEvidence ? classifyEvidence(path, bytes) : null;
        if (kind) {
          retainedEvidenceBytes += size;
          assertLimit(
            retainedEvidenceBytes,
            limits.retainedEvidenceBytes,
            "retained evidence byte limit",
          );
          evidenceFiles.push({ path, kind, size, sha256, bytes });
        }
      });
    },
    limits,
  );

  if (!archiveRoot) {
    throw new Error("Archive contains no package entries");
  }

  physicalEntries.sort((left, right) =>
    compareCodeUnits(left.path, right.path),
  );
  const occurrencesByPath = new Map();
  for (const entry of physicalEntries) {
    const occurrence = occurrencesByPath.get(entry.path);
    if (!occurrence) {
      occurrencesByPath.set(entry.path, { entry, occurrenceCount: 1 });
      entries.push(entry);
      continue;
    }
    if (
      occurrence.entry.type !== entry.type ||
      occurrence.entry.size !== entry.size ||
      occurrence.entry.sha256 !== entry.sha256
    ) {
      throw new Error(`Conflicting duplicate archive path: ${entry.path}`);
    }
    occurrence.occurrenceCount += 1;
  }
  const duplicateEntries = [...occurrencesByPath.values()]
    .filter(({ occurrenceCount }) => occurrenceCount > 1)
    .map(({ entry, occurrenceCount }) => ({
      ...entry,
      occurrenceCount,
    }));

  // Evidence retention is canonical by path even when an immutable historical
  // npm tarball repeats the same bytes. Physical duplicates still count toward
  // every archive safety ceiling above and remain explicit in the inventory.
  const uniqueEvidenceFiles = new Map();
  for (const evidence of evidenceFiles) {
    uniqueEvidenceFiles.set(evidence.path, evidence);
  }
  evidenceFiles.splice(
    0,
    evidenceFiles.length,
    ...uniqueEvidenceFiles.values(),
  );

  evidenceFiles.sort((left, right) => compareCodeUnits(left.path, right.path));
  const packageMetadataPath = `${archiveRoot}/package.json`;
  const packageEntry = entries.find(
    ({ path, type }) => path === packageMetadataPath && type === "FILE",
  );
  if (!packageEntry) {
    throw new Error(`Archive is missing ${packageMetadataPath}`);
  }
  if (
    !packageBytes ||
    packageBytes.length !== packageEntry.size ||
    createHash("sha256").update(packageBytes).digest("hex") !==
      packageEntry.sha256
  ) {
    throw new Error(`Unable to read ${packageMetadataPath} from archive`);
  }
  let packageMetadata;
  try {
    packageMetadata = JSON.parse(UTF8_DECODER.decode(packageBytes));
  } catch (error) {
    throw new Error(`${packageMetadataPath} is not valid UTF-8 JSON`, {
      cause: error,
    });
  }
  if (
    packageMetadata.name !== expected.name ||
    packageMetadata.version !== expected.version
  ) {
    throw new Error(
      `Package identity mismatch: expected ${expected.name}@${expected.version}, received ${String(packageMetadata.name)}@${String(packageMetadata.version)}`,
    );
  }

  if (selected.size !== retainedMembers.size) {
    throw new Error("Missing retained regular archive member");
  }

  const result = {
    archiveRoot,
    compressedBytes: compressed.size,
    expandedBytes,
    physicalEntryCount,
    duplicateEntries,
    packageIdentity: normalizePackageIdentity(packageMetadata),
    packageMetadata,
    entries,
    evidenceFiles,
    ...(bundledPackages.size
      ? {
          bundledPackages: [...bundledPackages.values()].sort((left, right) =>
            compareCodeUnits(left.path, right.path),
          ),
        }
      : {}),
    ...(retainMembers === undefined
      ? {}
      : {
          retainedMembers: [...retainedMembers.values()].sort((left, right) =>
            compareCodeUnits(left.path, right.path),
          ),
        }),
  };
  validateBundledPackageClaims(result);
  return result;
};

const materializedPath = (destinationRoot, archivePath) => {
  const root = resolve(destinationRoot);
  const target = resolve(root, ...archivePath.split("/"));
  if (!target.startsWith(`${root}${sep}`)) {
    throw new Error(
      `Archive path escapes the scan destination: ${archivePath}`,
    );
  }
  return target;
};

const normalizeExcludedFileSuffixes = (suffixes) => {
  if (
    !Array.isArray(suffixes) ||
    suffixes.some(
      (suffix) =>
        typeof suffix !== "string" ||
        !/^\.[a-z0-9]+$/u.test(suffix) ||
        suffix !== suffix.toLowerCase(),
    ) ||
    new Set(suffixes).size !== suffixes.length
  ) {
    throw new TypeError(
      "Excluded scan file suffixes must be unique lowercase extensions",
    );
  }
  return [...suffixes];
};

const analyzeArchiveInventory = (inventory, limits) => {
  if (
    !Array.isArray(inventory?.entries) ||
    inventory.entries.length === 0 ||
    !Array.isArray(inventory?.duplicateEntries) ||
    !Array.isArray(inventory?.evidenceFiles) ||
    !Number.isSafeInteger(inventory?.physicalEntryCount) ||
    inventory.physicalEntryCount < 1 ||
    !Number.isSafeInteger(inventory?.compressedBytes) ||
    inventory.compressedBytes < 1 ||
    !Number.isSafeInteger(inventory?.expandedBytes) ||
    inventory.expandedBytes < 0 ||
    typeof inventory.archiveRoot !== "string" ||
    inventory.archiveRoot.length === 0
  ) {
    throw new TypeError("A validated archive inventory is required");
  }
  assertLimit(
    inventory.compressedBytes,
    limits.compressedBytes,
    "compressed byte limit",
  );
  assertLimit(
    inventory.physicalEntryCount,
    limits.entries,
    "entry count limit",
  );

  const expectedByPath = new Map();
  const foldedPaths = new Map();
  let maximumEntryBytes = 0;
  let maximumPathBytes = 0;
  for (const entry of inventory.entries) {
    const path = validatePath(entry.path, limits);
    if (path !== entry.path) {
      throw new TypeError(
        `Non-canonical validated inventory path: ${entry.path}`,
      );
    }
    if (path.split("/", 1)[0] !== inventory.archiveRoot) {
      throw new TypeError(
        `Validated inventory path is outside archive root ${inventory.archiveRoot}: ${path}`,
      );
    }
    if (
      !["DIRECTORY", "FILE"].includes(entry.type) ||
      !Number.isSafeInteger(entry.size) ||
      entry.size < 0 ||
      !/^[0-9a-f]{64}$/u.test(entry.sha256)
    ) {
      throw new TypeError(`Invalid validated inventory entry: ${path}`);
    }
    assertLimit(entry.size, limits.entryBytes, "entry byte limit");
    if (expectedByPath.has(path)) {
      throw new TypeError(`Duplicate validated inventory path: ${path}`);
    }
    const folded = path.toLocaleLowerCase("en-US");
    const collision = foldedPaths.get(folded);
    if (collision && collision !== path) {
      throw new TypeError(
        `Validated inventory path case-folding collision: ${collision} and ${path}`,
      );
    }
    expectedByPath.set(path, entry);
    foldedPaths.set(folded, path);
    maximumEntryBytes = Math.max(maximumEntryBytes, entry.size);
    maximumPathBytes = Math.max(
      maximumPathBytes,
      Buffer.byteLength(path, "utf8"),
    );
  }

  const expectedOccurrences = new Map(
    [...expectedByPath.keys()].map((path) => [path, 1]),
  );
  for (const duplicate of inventory.duplicateEntries) {
    const expected = expectedByPath.get(duplicate.path);
    if (
      !expected ||
      duplicate.type !== expected.type ||
      duplicate.size !== expected.size ||
      duplicate.sha256 !== expected.sha256 ||
      !Number.isSafeInteger(duplicate.occurrenceCount) ||
      duplicate.occurrenceCount < 2 ||
      expectedOccurrences.get(duplicate.path) !== 1
    ) {
      throw new TypeError(
        `Invalid duplicate-entry inventory for ${String(duplicate.path)}`,
      );
    }
    expectedOccurrences.set(duplicate.path, duplicate.occurrenceCount);
  }
  const expectedPhysicalEntryCount = [...expectedOccurrences.values()].reduce(
    (sum, count) => sum + count,
    0,
  );
  if (inventory.physicalEntryCount !== expectedPhysicalEntryCount) {
    throw new TypeError("Validated physical entry count is inconsistent");
  }
  const expandedBytes = [...expectedByPath].reduce(
    (total, [path, entry]) =>
      total + entry.size * expectedOccurrences.get(path),
    0,
  );
  if (
    !Number.isSafeInteger(expandedBytes) ||
    inventory.expandedBytes !== expandedBytes
  ) {
    throw new TypeError("Validated expanded byte count is inconsistent");
  }
  assertLimit(expandedBytes, limits.expandedBytes, "expanded byte limit");

  const evidencePaths = new Set();
  let retainedEvidenceBytes = 0;
  for (const evidence of inventory.evidenceFiles) {
    const entry = expectedByPath.get(evidence?.path);
    if (
      !entry ||
      entry.type !== "FILE" ||
      evidencePaths.has(evidence.path) ||
      evidence.size !== entry.size ||
      evidence.sha256 !== entry.sha256
    ) {
      throw new TypeError(
        `Invalid retained legal-evidence inventory for ${String(evidence?.path)}`,
      );
    }
    evidencePaths.add(evidence.path);
    retainedEvidenceBytes += evidence.size;
  }
  assertLimit(
    retainedEvidenceBytes,
    limits.retainedEvidenceBytes,
    "retained evidence byte limit",
  );
  for (const member of inventory.bundledPackages ?? [])
    retainedEvidenceBytes += member.size;
  assertLimit(
    retainedEvidenceBytes,
    limits.retainedEvidenceBytes,
    "retained evidence byte limit",
  );
  validateBundledPackageClaims(inventory);

  return {
    expectedByPath,
    expectedOccurrences,
    measurements: {
      compressedBytes: inventory.compressedBytes,
      expandedBytes,
      maximumEntryBytes,
      maximumPathBytes,
      physicalEntryCount: inventory.physicalEntryCount,
      retainedEvidenceBytes,
    },
  };
};

export const validateArchiveInventory = (
  inventory,
  { limits = ARCHIVE_LIMITS } = {},
) => analyzeArchiveInventory(inventory, limits).measurements;

export const materializePackageForScan = async (
  tarballPath,
  inventory,
  destinationRoot,
  { limits = ARCHIVE_LIMITS, excludedFileSuffixes = [] } = {},
) => {
  const excludedSuffixes = normalizeExcludedFileSuffixes(excludedFileSuffixes);
  const { expectedByPath, expectedOccurrences } = analyzeArchiveInventory(
    inventory,
    limits,
  );

  try {
    await mkdir(destinationRoot, { recursive: false });
  } catch (error) {
    if (error?.code === "EEXIST") {
      throw new Error(
        `Scan materialization requires a fresh scan destination`,
        {
          cause: error,
        },
      );
    }
    throw error;
  }

  const seenCounts = new Map();
  let physicalEntryCount = 0;
  let expandedBytes = 0;

  try {
    await readProducerArchive(
      tarballPath,
      (entry) => {
        const rawPath = validatePath(entry.header?.path, limits);
        const path = validatePath(entry.path, limits);
        const expected = expectedByPath.get(path);
        const directory = DIRECTORY_TYPES.has(entry.type);
        const type = directory ? "DIRECTORY" : "FILE";
        const size = Number(entry.size || 0);
        if (
          rawPath !== path ||
          !expected ||
          expected.type !== type ||
          (!directory && !REGULAR_FILE_TYPES.has(entry.type)) ||
          !Number.isSafeInteger(size) ||
          size < 0 ||
          size !== expected.size
        ) {
          throw new Error(
            `Tarball no longer matches the validated inventory: ${path}`,
          );
        }
        assertLimit(size, limits.entryBytes, "entry byte limit");
        physicalEntryCount += 1;
        assertLimit(physicalEntryCount, limits.entries, "entry count limit");
        expandedBytes += size;
        assertLimit(expandedBytes, limits.expandedBytes, "expanded byte limit");
        const occurrenceCount = (seenCounts.get(path) || 0) + 1;
        if (occurrenceCount > expectedOccurrences.get(path)) {
          throw new Error(
            `Tarball no longer matches the validated inventory: ${path}`,
          );
        }
        seenCounts.set(path, occurrenceCount);

        // Exclusions apply only to authenticated files, even when a directory
        // name ends in a native add-on suffix.
        const copyFile =
          !directory &&
          occurrenceCount === 1 &&
          !excludedSuffixes.some((suffix) =>
            path.toLowerCase().endsWith(suffix),
          );
        return consumeMember(
          path,
          size,
          copyFile,
          async ({ sha256, bytes }) => {
            if (sha256 !== expected.sha256) {
              throw new Error(
                `Tarball content no longer matches the validated inventory: ${path}`,
              );
            }
            if (occurrenceCount > 1) return;
            const target = materializedPath(destinationRoot, path);
            if (directory) {
              await mkdir(target, { recursive: true });
            } else if (copyFile) {
              await mkdir(dirname(target), { recursive: true });
              await writeFile(target, bytes, { flag: "wx", mode: 0o600 });
            }
          },
          "Tarball content",
        );
      },
      limits,
    );

    if (
      physicalEntryCount !== inventory.physicalEntryCount ||
      [...expectedOccurrences].some(
        ([path, count]) => seenCounts.get(path) !== count,
      )
    ) {
      throw new Error("Tarball no longer matches the validated inventory");
    }
    return join(destinationRoot, inventory.archiveRoot);
  } catch (error) {
    await rm(destinationRoot, { recursive: true, force: true });
    throw error;
  }
};
