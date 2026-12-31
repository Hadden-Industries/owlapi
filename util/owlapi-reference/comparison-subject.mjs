/** Source and installed-package helpers for ontology qualification. */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { existsSync, lstatSync, realpathSync } from "node:fs";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { isStrictDescendantPath } from "../../scripts/release-file-utils.mjs";
import { fileURLToPath, pathToFileURL } from "node:url";

import { assertPackageIdentity } from "../../scripts/package-identity.mjs";
import { currentResolutionPlatform } from "../../scripts/release-consumer-resolution.mjs";
import { bindRetainedConsumerLock } from "./comparison-release-evidence.mjs";
import { comparisonIdentity, sha256 } from "./comparison-evidence.mjs";

const REPOSITORY_ROOT = fileURLToPath(new URL("../../", import.meta.url));

/** Fingerprint installed bytes. Checkout campaigns can scope the walk to pinned
 * occurrences. Measurements require an unscoped tree without npm shims. */
export async function installedContentFiles(
  consumerDirectory,
  locations,
  { rejectBinEntries = false } = {},
) {
  const files = [];
  async function visit(relative, packageRoot) {
    for (const entry of await readdir(join(consumerDirectory, relative), {
      withFileTypes: true,
    })) {
      // Check names before skipping directories or following any entry.
      if (
        rejectBinEntries &&
        entry.name.toLowerCase() === ".bin" &&
        basename(relative).toLowerCase() === "node_modules"
      )
        throw new Error(
          `Unexpected npm executable entry: ${relative}/${entry.name}`,
        );
      if (
        entry.name === ".bin" &&
        entry.isDirectory() &&
        basename(relative) === "node_modules"
      )
        continue;
      if (relative === packageRoot && entry.name === "node_modules") continue;
      // npm's private install cache repeats the host-relative candidate alias.
      if (
        relative === "node_modules" &&
        entry.name === ".package-lock.json" &&
        entry.isFile()
      )
        continue;
      const child = relative + "/" + entry.name;
      if (entry.isDirectory()) await visit(child, packageRoot);
      else {
        if (!entry.isFile())
          throw new Error(`Unexpected installed dependency entry: ${child}`);
        files.push([
          child,
          sha256(await readFile(join(consumerDirectory, child))),
        ]);
      }
    }
  }
  if (locations) {
    for (const location of locations) await visit(location, location);
  } else await visit("node_modules");
  files.sort(([left], [right]) => (left < right ? -1 : left === right ? 0 : 1));
  return files;
}

export async function installedContentDigest(consumerDirectory, locations) {
  return comparisonIdentity(
    await installedContentFiles(consumerDirectory, locations),
  );
}
const writeJson = (path, value) =>
  writeFile(path, `${JSON.stringify(value, null, 2)}\n`, { flag: "wx" });

/** Legacy SOURCE hashes the ordered path/hash list in its original wire format. */
export const sourceInventoryDigest = (files) => sha256(JSON.stringify(files));

/** Bind source-mode evidence to actual bytes, including uncommitted task changes. */
export const captureSourceIdentity = async (repository) => {
  const git = (...args) =>
    execFileSync("git", ["-C", repository, ...args], {
      encoding: "utf8",
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
    });
  const paths = [
    ...new Set(
      git("ls-files", "--cached", "--others", "--exclude-standard", "-z")
        .split("\0")
        .filter(Boolean),
    ),
  ].sort();
  const files = [];
  for (const path of paths) {
    try {
      files.push({
        path,
        sha256: sha256(await readFile(join(repository, path))),
      });
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      files.push({ path, sha256: null });
    }
  }
  return {
    mode: "SOURCE",
    head: git("rev-parse", "HEAD").trim(),
    contentSha256: sourceInventoryDigest(files),
    files,
  };
};

/** Resolve existing ancestors before deciding where a new evidence directory will be created. */
export function physicalComparisonPath(path) {
  const pending = [];
  for (let cursor = resolve(path); ; cursor = dirname(cursor)) {
    if (lstatSync(cursor, { throwIfNoEntry: false }))
      return join(realpathSync(cursor), ...pending.reverse());
    if (dirname(cursor) === cursor)
      throw Error("Comparison output has no existing filesystem root");
    pending.push(basename(cursor));
  }
}

/** Generated evidence must not become a new input in the source fingerprint. */
export const assertSourceQualificationOutputDirectory = (
  repository,
  outputDirectory,
) => {
  const relativeOutput = relative(
    realpathSync(repository),
    physicalComparisonPath(outputDirectory),
  );
  if (
    isAbsolute(relativeOutput) ||
    relativeOutput === ".." ||
    relativeOutput.startsWith(`..${sep}`)
  )
    return;
  if (relativeOutput) {
    const ignored = spawnSync(
      "git",
      [
        "-C",
        repository,
        "check-ignore",
        "--quiet",
        "--no-index",
        "--",
        `${relativeOutput}${sep}`,
      ],
      {
        encoding: "utf8",
        windowsHide: true,
      },
    );
    if (ignored.error) throw ignored.error;
    if (ignored.status === 0) return;
    if (ignored.status !== 1)
      throw new Error(
        `Cannot determine output-directory ignore status: ${ignored.stderr}`,
      );
  }
  throw new Error(
    "Source-mode --output must be outside the owlapi checkout or in a Git-ignored directory",
  );
};

export function assertRegistryQualificationOutputDirectory(output) {
  const resolvedOutput = existsSync(output)
    ? realpathSync(output)
    : join(realpathSync(dirname(output)), basename(output));
  const resolvedRepository = realpathSync(REPOSITORY_ROOT);
  if (
    resolvedOutput === resolvedRepository ||
    isStrictDescendantPath(resolvedRepository, resolvedOutput)
  )
    throw new Error(
      "Public-registry qualification requires output outside the owlapi checkout.",
    );
}

export { loadPublicApi } from "./comparison-public-api.mjs";

/** Verify the retained tarball and installed package against the caller's
 * pinned version, defaulting both identity checks to the checkout version. */
export const installCandidate = async (
  candidateDirectory,
  outputDirectory,
  {
    consumerLock,
    offline = false,
    expectedVersion,
    measurement = false,
    measurementCache,
  } = {},
) => {
  const candidate = JSON.parse(
    await readFile(join(candidateDirectory, "candidate-manifest.json"), "utf8"),
  );
  assertPackageIdentity(candidate.package, expectedVersion);
  if (basename(candidate.tarball.fileName) !== candidate.tarball.fileName)
    throw new Error("Candidate tarball must be a basename");
  const tarballPath = resolve(candidateDirectory, candidate.tarball.fileName);
  const tarball = await readFile(tarballPath);
  if (sha256(tarball) !== candidate.tarball.sha256)
    throw new Error("Candidate tarball digest mismatch");
  if (!process.env.npm_execpath)
    throw new Error("Run candidate qualification through npm");
  const platform =
    measurement && currentResolutionPlatform(process.env.npm_execpath);
  if (measurementCache !== undefined && !(measurement && offline))
    throw new Error("Private cache requires offline measurement");
  const consumerDirectory = join(outputDirectory, "consumer");
  await mkdir(consumerDirectory);
  let lock = consumerLock;
  if (!lock) {
    try {
      lock = JSON.parse(
        await readFile(
          join(candidateDirectory, "lockless-consumer-package-lock.json"),
          "utf8",
        ),
      );
    } catch (error) {
      if (error.code !== "ENOENT" || offline) throw error;
    }
  }
  const bound =
    lock &&
    bindRetainedConsumerLock(lock, {
      tarballPath,
      integrity:
        "sha512-" + createHash("sha512").update(tarball).digest("base64"),
    });
  if (bound)
    await writeJson(join(consumerDirectory, "package-lock.json"), bound);
  await writeJson(join(consumerDirectory, "package.json"), {
    name: bound?.packages[""].name ?? "owlapi-ontology-qualification",
    ...(bound ? { version: bound.packages[""].version } : {}),
    private: true,
    type: "module",
    dependencies: { owlapi: pathToFileURL(tarballPath).href },
  });
  const log = execFileSync(
    process.execPath,
    [
      process.env.npm_execpath,
      bound ? "ci" : "install",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      // Only the root archive may come from disk, including on measurement replay.
      ...(expectedVersion !== undefined || measurement
        ? [
            "--allow-file=root",
            "--allow-directory=none",
            "--allow-git=none",
            "--allow-remote=none",
            // Measurement inventories forbid npm shims on install and replay.
            "--no-bin-links",
            // Keep install and ci independent of caller omit settings. npm
            // still skips optional packages incompatible with this platform.
            "--include=optional",
          ]
        : []),
      // CLI settings override both npm_config_* and user configuration.
      // Clear any configured libc when the host has no measured libc.
      ...(platform
        ? [
            "--no-force",
            "--os=" + platform.os,
            "--cpu=" + platform.cpu,
            "--libc=" + (platform.libc ?? ""),
          ]
        : []),
      ...(offline ? ["--offline"] : []),
      ...(measurementCache !== undefined ? ["--cache", measurementCache] : []),
    ],
    {
      cwd: consumerDirectory,
      encoding: "utf8",
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  await writeFile(join(outputDirectory, "candidate-install.log"), log);
  assertPackageIdentity(
    JSON.parse(
      await readFile(
        join(consumerDirectory, "node_modules", "owlapi", "package.json"),
        "utf8",
      ),
    ),
    expectedVersion,
  );
  return {
    packageDirectory: join(consumerDirectory, "node_modules", "owlapi"),
    consumerDirectory,
    identity: candidate,
  };
};
