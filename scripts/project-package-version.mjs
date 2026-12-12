import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { format } from "prettier";
import semver from "semver";
import { PACKAGE_NAME, releaseChannel } from "./package-identity.mjs";
import { projectReleaseEvidenceSchema } from "./release-version-schema.mjs";
import {
  projectNoticeInventory,
  projectReadmeDocumentation,
} from "./release-documentation.mjs";
import {
  renderApiView,
  renderCompatibilityView,
} from "../util/generate-java-api-surface.mjs";

const root = new URL("../", import.meta.url);
export const VERSION_PROJECTION_PATHS = Object.freeze([
  "README.md",
  "NOTICE",
  "package-lock.json",
  "docs/compatibility/capabilities.json",
  "docs/compatibility/dependency-seams.json",
  "docs/compatibility/java-api-surface.json",
  "docs/compatibility/current-api-delta.md",
  "API.md",
  "docs/compatibility/java-api-surface.md",
  "docs/release/publication-control.json",
  "docs/release/publication-control.schema.json",
  "docs/release/availability-policy.json",
  "docs/release/release-evidence.schema.json",
]);

/** Pure projection of current declarations, never evidence, approvals or first-release targets.
 * Computes every output before the CLI writes any file. No installation or network work.
 */
export async function projectPackageVersion(files, manifest) {
  assert.equal(manifest.name, PACKAGE_NAME, "Unexpected package name");
  assert.equal(typeof manifest.version, "string", "Missing package version");
  assert.equal(
    semver.valid(manifest.version),
    manifest.version,
    "Invalid package version",
  );
  const version = manifest.version;
  const coordinate = `${PACKAGE_NAME}@${version}`;
  const channel = releaseChannel(version);
  assert.equal(
    manifest.publishConfig.tag,
    channel,
    "Select publishConfig.tag for this release channel before synchronization",
  );
  const output = { ...files };
  output.NOTICE = projectNoticeInventory(files.NOTICE, manifest);
  output["README.md"] = await format(
    projectReadmeDocumentation(files["README.md"], manifest, {
      requireRepositoryLinks: true,
    }),
    {
      parser: "markdown",
      endOfLine: "lf",
      proseWrap: "preserve",
      embeddedLanguageFormatting: "off",
    },
  );
  const read = (path) => JSON.parse(files[path]);
  const put = async (path, value) => {
    output[path] = await format(JSON.stringify(value), {
      parser: "json-stringify",
      endOfLine: "lf",
    });
  };

  const lock = read("package-lock.json");
  assert.equal(lock.name, PACKAGE_NAME);
  assert.equal(lock.packages[""].name, PACKAGE_NAME);
  lock.version = version;
  lock.packages[""].version = version;
  await put("package-lock.json", lock);
  for (const [path, key] of [
    ["docs/compatibility/capabilities.json", "release"],
    ["docs/compatibility/dependency-seams.json", "packageVersion"],
  ]) {
    const record = read(path);
    record[key] = version;
    await put(path, record);
  }

  // Re-render the existing registry's version and digest only. Rebuilding its Java
  // inventory remains the separate source generator's responsibility.
  const registryPath = "docs/compatibility/java-api-surface.json";
  const registry = read(registryPath);
  assert.equal(registry.packageName, PACKAGE_NAME);
  const deltaPath = "docs/compatibility/current-api-delta.md";
  const delta = files[deltaPath];
  const priorDigest = createHash("sha256")
    .update(files[registryPath])
    .digest("hex");
  const priorHeading = `# Java API inventory from 0.1.0 to ${registry.packageVersion}\n`;
  const priorBinding = `The current registry has SHA-256 \`${priorDigest}\`.`;
  // Only a version-only change can reuse the comparison with the published
  // source. A changed registry must first be compared against that source.
  assert.ok(
    delta.includes(priorHeading) && delta.includes(priorBinding),
    "Stale API comparison. Run node util/compare-java-api-surface.mjs --write",
  );
  registry.packageVersion = version;
  await put(registryPath, registry);
  const digest = createHash("sha256")
    .update(output[registryPath])
    .digest("hex");
  output[deltaPath] = delta
    .replace(priorHeading, `# Java API inventory from 0.1.0 to ${version}\n`)
    .replace(priorBinding, `The current registry has SHA-256 \`${digest}\`.`);
  for (const [path, render] of [
    ["API.md", renderApiView],
    ["docs/compatibility/java-api-surface.md", renderCompatibilityView],
  ])
    output[path] = await format(render(registry, digest), {
      parser: "markdown",
      endOfLine: "lf",
    });

  const publicationPath = "docs/release/publication-control.json";
  const publication = read(publicationPath);
  if (
    publication.coordinate !== coordinate ||
    publication.channel !== channel
  ) {
    Object.assign(publication, {
      coordinate,
      channel,
      enabled: false,
      mode: "UNRESOLVED",
      reconciliation: null,
      reviewedOn: null,
      reason:
        "Candidate identity projected from package.json. Staging requires a signed owner intent for the exact qualified bytes under staged-publication-policy.json.",
    });
  }
  await put(publicationPath, publication);

  const publicationSchemaPath = "docs/release/publication-control.schema.json";
  const publicationSchema = read(publicationSchemaPath);
  // The alpha and rc.1 bootstrap exceptions remain closed historical identities.
  const oidc = publicationSchema.allOf.find((branch) =>
    branch.then.oneOf?.some(
      (choice) => choice.properties.mode.const === "DIRECT_OIDC",
    ),
  );
  assert.ok(oidc, "Missing OIDC publication schema");
  if (!publicationSchema.properties.coordinate.enum.includes(coordinate)) {
    publicationSchema.properties.coordinate.enum.push(coordinate);
  }
  const prospective = publicationSchema.properties.coordinate.enum.filter(
    (value) =>
      releaseChannel(value.slice(value.lastIndexOf("@") + 1)) === "pilot",
  );
  publicationSchema.properties.channel = {
    enum: prospective.length ? ["next", "latest", "pilot"] : ["next", "latest"],
  };
  publicationSchema.allOf = publicationSchema.allOf.filter(
    (branch) => branch.$comment !== "Staged publication only",
  );
  if (prospective.length)
    publicationSchema.allOf.push({
      $comment: "Staged publication only",
      if: { type: "object", properties: { coordinate: { enum: prospective } } },
      then: {
        type: "object",
        properties: {
          reconciliation: { type: "null" },
          enabled: { const: false },
          mode: { const: "UNRESOLVED" },
        },
      },
    });
  publicationSchema.allOf = publicationSchema.allOf.filter(
    (branch) => branch.$comment !== "Generated SemVer channel projection",
  );
  for (const projectedChannel of ["next", "latest", "pilot"]) {
    const coordinates = publicationSchema.properties.coordinate.enum.filter(
      (value) =>
        releaseChannel(value.slice(value.lastIndexOf("@") + 1)) ===
        projectedChannel,
    );
    if (coordinates.length)
      publicationSchema.allOf.push({
        $comment: "Generated SemVer channel projection",
        if: {
          type: "object",
          properties: { coordinate: { enum: coordinates } },
        },
        then: {
          type: "object",
          properties: { channel: { const: projectedChannel } },
        },
      });
  }
  await put(publicationSchemaPath, publicationSchema);

  const availabilityPath = "docs/release/availability-policy.json";
  const availability = read(availabilityPath);
  availability.coordinate = coordinate;
  // previousVersion is an independently accepted published predecessor, not a projection.
  await put(availabilityPath, availability);
  const evidencePath = "docs/release/release-evidence.schema.json";
  await put(
    evidencePath,
    projectReleaseEvidenceSchema(read(evidencePath), version),
  );
  return output;
}

export async function synchronizePackageVersion({ write = false } = {}) {
  const manifest = JSON.parse(
    readFileSync(new URL("package.json", root), "utf8"),
  );
  const files = Object.fromEntries(
    VERSION_PROJECTION_PATHS.map((path) => [
      path,
      readFileSync(new URL(path, root), "utf8").replace(/\r\n/gu, "\n"),
    ]),
  );
  const output = await projectPackageVersion(files, manifest);
  const changed = VERSION_PROJECTION_PATHS.filter(
    (path) => output[path] !== files[path],
  );
  if (write)
    for (const path of changed)
      writeFileSync(new URL(path, root), output[path]);
  return changed;
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  assert.equal(process.argv.length, 3, "Use --check or --write");
  const mode = process.argv[2];
  assert.ok(["--check", "--write"].includes(mode), "Use --check or --write");
  const changed = await synchronizePackageVersion({
    write: mode === "--write",
  });
  process.stdout.write(`${JSON.stringify({ mode, changed })}\n`);
  if (mode === "--check" && changed.length) process.exitCode = 1;
}
