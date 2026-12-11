/** Refresh current package scope and review facts; historical records stay in Git. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { format } from "prettier";
import { findNpmCliCandidates } from "../scripts/assert-workflow-runtime.mjs";
import {
  REVIEW_DIGEST_ALGORITHM,
  reviewFactsDigest,
} from "../scripts/review-facts.mjs";

export function refreshReviewFacts(
  kind,
  document,
  { write = false, thirdPartyDigest, scopeAuthority } = {},
) {
  if (kind === "rights") {
    if (!thirdPartyDigest)
      throw new Error("Third-party facts digest is required");
    if (
      scopeAuthority !== undefined &&
      !isDeepStrictEqual(document.package.scopeAuthority, scopeAuthority)
    ) {
      if (!write) throw new Error("Stored package source scope is stale");
      document.package.scopeAuthority = scopeAuthority;
    }
    if (
      document.externalDependencies.inventoryFactsSha256 !== thirdPartyDigest
    ) {
      if (!write) throw new Error("Stored third-party facts binding is stale");
      document.externalDependencies.inventoryFactsSha256 = thirdPartyDigest;
    }
  }
  const unchanged =
    document.review.digestAlgorithm === REVIEW_DIGEST_ALGORITHM &&
    document.review.factsSha256 === reviewFactsDigest(kind, document);
  if (!unchanged) {
    if (!write)
      throw new Error("Review digest migration or facts refresh required");
    document.review.status = "PENDING_HUMAN_REVIEW";
    for (const key of [
      "reviewer",
      "reviewedOn",
      "capacity",
      "conclusion",
      "authority",
    ])
      if (key in document.review) document.review[key] = null;
    if (kind === "scopedName")
      document.decision.outcome = "PENDING_HUMAN_REVIEW";
    document.review.digestAlgorithm = REVIEW_DIGEST_ALGORITHM;
    document.review.factsSha256 = reviewFactsDigest(kind, document);
  }
  return document;
}

function readPackageScopeAuthority(root) {
  const npmCli = process.env.npm_execpath ?? findNpmCliCandidates()[0];
  if (!npmCli)
    throw new Error("A native npm CLI is required to read the packlist");
  const reports = JSON.parse(
    execFileSync(
      process.execPath,
      [npmCli, "pack", "--dry-run", "--json", "--ignore-scripts"],
      { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    ),
  );
  const packs = Array.isArray(reports) ? reports : Object.values(reports);
  if (packs.length !== 1 || !packs[0]?.files?.length)
    throw new Error("Expected one nonempty npm packlist for the root package");
  const paths = packs[0].files.map(({ path }) => path).sort();
  const manifest = createHash("sha256");
  for (const path of paths) {
    const digest = createHash("sha256")
      .update(readFileSync(join(root, path)))
      .digest("hex");
    manifest.update(`${digest}  ${path}\n`);
  }
  return {
    method: "npm pack --dry-run --json plus local source-byte hashing",
    fileCount: paths.length,
    sourceManifestSha256: manifest.digest("hex"),
  };
}

async function main() {
  const write = process.argv.slice(2).includes("--write");
  if (process.argv.slice(2).some((arg) => arg !== "--write"))
    throw new Error("Only --write is supported");
  const records = [
    ["thirdParty", "docs/provenance/third-party-material.json"],
    ["rights", "docs/provenance/rights-inventory.json"],
    ["dependencies", "docs/dependency-governance.json"],
    ["scopedName", "docs/provenance/scoped-package-name-review.json"],
  ];
  const root = fileURLToPath(new URL("../", import.meta.url));
  const scopeAuthority = readPackageScopeAuthority(root);
  let thirdPartyDigest;
  const updates = [];
  for (const [kind, path] of records) {
    const file = join(root, path);
    const current = readFileSync(file, "utf8");
    const document = JSON.parse(current);
    refreshReviewFacts(kind, document, {
      write,
      thirdPartyDigest,
      scopeAuthority,
    });
    if (kind === "thirdParty") thirdPartyDigest = document.review.factsSha256;
    if (write) {
      const next = await format(JSON.stringify(document, null, 2), {
        parser: "json-stringify",
      });
      if (current !== next) updates.push({ file, next });
    }
  }
  for (const { file, next } of updates) writeFileSync(file, next);
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  await main();
