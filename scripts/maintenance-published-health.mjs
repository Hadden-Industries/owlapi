import { PACKAGE_FILE_STEM, REPOSITORY } from "./release-identity.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { PACKAGE_NAME, NPM_REGISTRY } from "./package-identity.mjs";
import { readPublicRegistry } from "./public-registry-read.mjs";
import { createRepositoryReader } from "./github-evidence-reader.mjs";
import { npmSemver } from "./npm-semver.mjs";

export function maintenanceTarget(designation, observed) {
  assert.equal(designation.schemaVersion, 1);
  for (const tag of ["pilot", "latest", "next"])
    assert.equal(
      observed[tag] ?? null,
      designation.tags[tag],
      "Unexpected public " + tag,
    );
  const version = designation.stable ?? designation.supportedRc;
  if (version === null)
    return { action: "NOT_APPLICABLE", reason: "NO_SUPPORTED_RELEASE" };
  assert.equal(npmSemver.valid(version), version);
  if (designation.stable !== null)
    assert.equal(npmSemver.prerelease(version), null);
  else assert.equal(designation.tags.next, version);
  return {
    action: "QUERY",
    coordinate: PACKAGE_NAME + "@" + version,
    version,
    releaseId: designation.releaseId,
  };
}
/** Read the designated immutable release and its current registry identity. */
export async function verifyPublishedSupport(
  designation,
  { read, readRegistry = readPublicRegistry } = {},
) {
  const tags = JSON.parse(
    await readRegistry(
      new URL(
        "-/package/" + encodeURIComponent(PACKAGE_NAME) + "/dist-tags",
        NPM_REGISTRY,
      ),
    ),
  );
  const target = maintenanceTarget(designation, tags);
  if (target.action !== "QUERY") return { target, tags };
  const lookup =
    read ??
    createRepositoryReader({
      repository: REPOSITORY,
      token: process.env.GH_TOKEN,
    });
  const release = await lookup("/releases/" + designation.releaseId);
  assert.equal(release.immutable, true);
  assert.equal(release.tag_name, "v" + target.version);
  const ref = await lookup("/git/ref/tags/" + release.tag_name);
  assert.equal(ref.object.sha, designation.tagObject);
  const tag = await lookup("/git/tags/" + ref.object.sha);
  assert.equal(tag.object.sha, designation.source);
  const packageAsset = release.assets.find(
    (asset) => asset.name === `${PACKAGE_FILE_STEM}-${target.version}.tgz`,
  );
  assert.equal(packageAsset?.digest, "sha256:" + designation.tarballSha256);
  const metadata = JSON.parse(
    await readRegistry(
      new URL(
        encodeURIComponent(PACKAGE_NAME) + "/" + target.version,
        NPM_REGISTRY,
      ),
    ),
  );
  assert.equal(metadata.name, PACKAGE_NAME);
  assert.equal(metadata.version, target.version);
  return { target, tags, release, tag, packageAsset, metadata };
}

async function main() {
  const designation = JSON.parse(
    readFileSync(
      new URL("../docs/release/support-designation.json", import.meta.url),
    ),
  );
  const { target, tags } = await verifyPublishedSupport(designation);
  process.stdout.write(JSON.stringify({ ...target, tags }, null, 2) + "\n");
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  await main();
