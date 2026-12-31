import assert from "node:assert/strict";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { npmSemver } from "../../scripts/npm-semver.mjs";
import {
  assertRegistryTarballUrl,
  NPM_REGISTRY,
  PACKAGE_NAME,
} from "../../scripts/package-identity.mjs";
import { readGzipTarFile } from "../../scripts/release-artifacts.mjs";
import { assertInstalledCampaignFiles } from "../owlapi-reference/comparison-campaign.mjs";
import { sha256 } from "../owlapi-reference/comparison-evidence.mjs";
import {
  installCandidate,
  installedContentFiles,
} from "../owlapi-reference/comparison-subject.mjs";
import { inspectPackageTarball } from "../third-party-evidence/archive-evidence.mjs";
import { verifyResolution } from "./resolution.mjs";

function exactVersion(version) {
  assert.ok(
    typeof version === "string" && npmSemver.valid(version) === version,
    "Expected an exact package coordinate",
  );
}

/** Install in caller-owned empty scratch. Only identity is public run data. */
export async function installSubject(
  { source, name = PACKAGE_NAME, version, archive },
  directory,
) {
  assert.ok(
    name === PACKAGE_NAME &&
      ((source === "npm" && archive === undefined) ||
        (source === "archive" &&
          typeof archive === "string" &&
          archive.endsWith(".tgz"))),
    "Invalid subject coordinate",
  );
  if (source === "npm" || version !== undefined) exactVersion(version);
  assert.equal(
    (await readdir(directory)).length,
    0,
    "Subject scratch must be empty",
  );
  const npm = createRequire(process.env.npm_execpath);
  const bytes =
    source === "npm"
      ? await registryBytes(npm, directory, name, version)
      : await readFile(archive);
  version ??= JSON.parse(readGzipTarFile(bytes, "package.json")).version;
  exactVersion(version);
  const fileName = "package.tgz";
  const path = join(directory, fileName);
  await writeFile(path, bytes, { flag: "wx" });
  const inventory = await inspectPackageTarball(path, { name, version });
  const expected = archiveFiles(inventory, "node_modules/owlapi");
  // npm may resolve a shrinkwrap or bundled graph before normal registry selection.
  assert.ok(
    !expected.some(
      ([file]) =>
        file === "node_modules/owlapi/npm-shrinkwrap.json" ||
        file.startsWith("node_modules/owlapi/node_modules/"),
    ),
    "Unsupported embedded dependency graph",
  );
  for (const field of [
    "dependencies",
    "optionalDependencies",
    "peerDependencies",
  ]) {
    for (const [dependency, spec] of Object.entries(
      inventory.packageMetadata[field] ?? {},
    )) {
      assert.ok(
        typeof spec === "string" &&
          npm("npm-package-arg").resolve(dependency, spec).registry,
        "Expected a registry dependency",
      );
    }
  }

  const digest = sha256(bytes);
  if (source === "npm") {
    const support = JSON.parse(
      await readFile(
        new URL("../../docs/release/support-designation.json", import.meta.url),
        "utf8",
      ),
    );
    if (version === support.stable)
      assert.equal(
        digest,
        support.tarballSha256,
        "Stable npm archive digest mismatch",
      );
  }
  await writeFile(
    join(directory, "candidate-manifest.json"),
    JSON.stringify({
      package: { name, version },
      tarball: { fileName, sha256: digest },
    }),
    { flag: "wx" },
  );
  const { consumerDirectory, packageDirectory } = await installCandidate(
    directory,
    directory,
    { expectedVersion: version },
  );

  // npm's hidden lock describes the installed tree, excluding skipped optional
  // dependencies. Only use it to locate occurrences, never as the byte oracle.
  const lock = JSON.parse(
    await readFile(
      join(consumerDirectory, "node_modules/.package-lock.json"),
      "utf8",
    ),
  );
  for (const [location, entry] of Object.entries(lock.packages)) {
    if (location === "node_modules/owlapi" || !location) continue;
    const dependency = entry.name ?? location.split("node_modules/").at(-1);
    const data = await registryBytes(
      npm,
      directory,
      dependency,
      entry.version,
      entry,
    );
    const file = join(directory, "dependency.tgz");
    await writeFile(file, data);
    const inspected = await inspectPackageTarball(file, {
      name: dependency,
      version: entry.version,
    });
    for (const pair of archiveFiles(inspected, location)) expected.push(pair);
  }

  const verifyFiles = async () =>
    assertInstalledCampaignFiles(
      await installedContentFiles(consumerDirectory),
      expected,
    );
  const installed = await verifyFiles();
  // Only authenticated manifests can define the graph. Ancestor lookups can
  // change independently of the files inside the consumer.
  const { runtimeEdges, recheck } = await verifyResolution(
    consumerDirectory,
    lock.packages,
  );
  return {
    runtimeEdges,
    consumerDirectory,
    packageDirectory,
    identity: {
      source,
      name,
      version,
      archive: digest,
      installed,
    },
    async verify() {
      const digest = await verifyFiles();
      await recheck();
      return digest;
    },
  };
}

/** Map archive paths to the actual alias or nested dependency location. */
function archiveFiles({ archiveRoot, entries }, location) {
  return entries
    .filter((entry) => entry.type === "FILE")
    .map(({ path, sha256 }) => [
      location + "/" + path.slice(archiveRoot.length + 1),
      sha256,
    ]);
}

/** Authenticate against the public registry even when the install used a local cache. */
async function registryBytes(npm, directory, name, version, entry) {
  exactVersion(version);
  const spec = npm("npm-package-arg").resolve(name, version);
  assert.ok(
    spec.type === "version" && spec.name === name,
    "Expected a registry package coordinate",
  );
  const options = {
    registry: NPM_REGISTRY,
    cache: join(directory, "cache"),
    ignoreScripts: true,
  };
  const pacote = npm("pacote");
  const manifest = await pacote.manifest(spec, options);
  assert.equal(manifest.name, name);
  assert.equal(manifest.version, version);
  const { tarball, integrity } = manifest.dist;
  if (entry) {
    assert.equal(entry.resolved, tarball, "Unexpected dependency URL");
    assert.equal(entry.integrity, integrity, "Unexpected dependency integrity");
    assert.ok(
      tarball.startsWith(NPM_REGISTRY),
      "Expected a public registry dependency",
    );
  } else assertRegistryTarballUrl(tarball);
  assert.match(integrity, /^sha512-/u);
  const bytes = await pacote.tarball(tarball, { ...options, integrity });
  assert.ok(
    npm("ssri").checkData(bytes, integrity),
    "Registry archive integrity mismatch",
  );
  return bytes;
}
