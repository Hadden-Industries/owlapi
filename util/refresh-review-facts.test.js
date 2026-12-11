import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { isStrictDescendantPath } from "../scripts/release-file-utils.mjs";
import { reviewFactsDigest } from "../scripts/review-facts.mjs";
import {
  refreshRepositoryReviewFacts,
  refreshReviewFacts,
} from "./refresh-review-facts.mjs";

const records = [
  ["thirdParty", "./provenance/third-party-material.json"],
  ["rights", "./provenance/rights-inventory.json"],
  ["dependencies", "./dependency-governance.json"],
  ["scopedName", "./provenance/scoped-package-name-review.json"],
];
const read = (path) =>
  JSON.parse(readFileSync(new URL(`../docs/${path}`, import.meta.url)));
const thirdPartyDigest = read("./provenance/third-party-material.json").review
  .factsSha256;
test.each(records)(
  "%s retains an unchanged review but clears human attestation on changed facts or encoding",
  (kind, path) => {
    const document = read(path);
    Object.assign(document.review, {
      status: "REVIEWED",
      reviewer: "Synthetic reviewer",
      reviewedOn: "2026-10-12",
      capacity: "Synthetic test",
      conclusion: "Synthetic approval",
    });
    const previous = structuredClone(document.review);
    refreshReviewFacts(kind, document, { write: true, thirdPartyDigest });
    expect(document.review).toEqual(previous);
    document.review.digestAlgorithm = "old-insertion-order";
    expect(() =>
      refreshReviewFacts(kind, document, { thirdPartyDigest }),
    ).toThrow("migration");
    refreshReviewFacts(kind, document, { write: true, thirdPartyDigest });
    expect(document.review).toMatchObject({
      status: "PENDING_HUMAN_REVIEW",
      reviewer: null,
      reviewedOn: null,
      capacity: null,
      conclusion: null,
      digestAlgorithm: "sha256-sorted-json-v1",
    });
    if (kind === "scopedName") document.purpose += " changed";
    else document.package.version = "99.0.0";
    expect(() =>
      refreshReviewFacts(kind, document, { thirdPartyDigest }),
    ).toThrow("refresh required");
  },
);
test("check mode rejects a stale stored inventory binding without silently repairing it", () => {
  const document = read("./provenance/rights-inventory.json");
  document.externalDependencies.inventoryFactsSha256 = "0".repeat(64);
  const before = structuredClone(document);
  expect(() =>
    refreshReviewFacts("rights", document, { thirdPartyDigest }),
  ).toThrow("binding is stale");
  expect(document).toEqual(before);
  refreshReviewFacts("rights", document, { write: true, thirdPartyDigest });
  expect(document.externalDependencies.inventoryFactsSha256).toBe(
    thirdPartyDigest,
  );
});

test("a changed package scope invalidates the review even when the material inventory is unchanged", () => {
  const document = read("./provenance/rights-inventory.json");
  Object.assign(document.review, {
    status: "REVIEWED",
    reviewer: "Synthetic reviewer",
    reviewedOn: "2026-10-12",
  });
  const previous = structuredClone(document);
  const scopeAuthority = {
    ...document.package.scopeAuthority,
    sourceManifestSha256: "1".repeat(64),
  };
  expect(() =>
    refreshReviewFacts("rights", document, {
      thirdPartyDigest,
      scopeAuthority,
    }),
  ).toThrow("package source scope is stale");
  expect(document).toEqual(previous);

  refreshReviewFacts("rights", document, {
    write: true,
    thirdPartyDigest,
    scopeAuthority,
  });
  expect(document.package.scopeAuthority).toEqual(scopeAuthority);
  expect(document.review).toMatchObject({
    status: "PENDING_HUMAN_REVIEW",
    reviewer: null,
    reviewedOn: null,
    factsSha256: reviewFactsDigest("rights", document),
  });
  expect(document.review.factsSha256).not.toBe(previous.review.factsSha256);

  const refreshed = structuredClone(document);
  refreshReviewFacts("rights", document, { thirdPartyDigest, scopeAuthority });
  expect(document).toEqual(refreshed);
});

test("accepts identical package scope facts from a different JavaScript realm", () => {
  const document = read("./provenance/rights-inventory.json");
  const scopeAuthority = runInNewContext("JSON.parse(source)", {
    source: JSON.stringify(document.package.scopeAuthority),
  });
  refreshReviewFacts("rights", document, { thirdPartyDigest, scopeAuthority });
});

test("the refresh command binds the bytes of files selected by npm", async () => {
  const parent = resolve(tmpdir());
  const root = mkdtempSync(join(parent, "owlapi-rights-source-"));
  if (!isStrictDescendantPath(parent, root)) {
    throw new Error("Unexpected temporary package path");
  }
  try {
    mkdirSync(join(root, "docs/provenance"), { recursive: true });
    for (const [, path] of records) {
      writeFileSync(join(root, "docs", path), JSON.stringify(read(path)));
    }
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({
        name: "owlapi-rights-fixture",
        version: "1.0.0",
        files: ["index.js"],
      }),
    );
    const source = join(root, "index.js");
    const rights = join(root, "docs/provenance/rights-inventory.json");
    writeFileSync(source, "export const version = 1;\n");
    await refreshRepositoryReviewFacts(root, { write: true });

    const approved = JSON.parse(readFileSync(rights, "utf8"));
    approved.review.status = "REVIEWED";
    approved.review.reviewer = "Synthetic reviewer";
    writeFileSync(rights, JSON.stringify(approved));
    const original = readFileSync(rights, "utf8");
    await refreshRepositoryReviewFacts(root);
    writeFileSync(source, "export const version = 2;\n");

    await expect(refreshRepositoryReviewFacts(root)).rejects.toThrow(
      "package source scope is stale",
    );
    expect(readFileSync(rights, "utf8")).toBe(original);
    await refreshRepositoryReviewFacts(root, { write: true });
    const refreshed = readFileSync(rights, "utf8");
    const document = JSON.parse(refreshed);
    expect(document.package.scopeAuthority.fileCount).toBe(2);
    expect(document.package.scopeAuthority.sourceManifestSha256).not.toBe(
      approved.package.scopeAuthority.sourceManifestSha256,
    );
    expect(document.externalDependencies.inventoryFactsSha256).toBe(
      approved.externalDependencies.inventoryFactsSha256,
    );
    expect(document.review).toMatchObject({
      status: "PENDING_HUMAN_REVIEW",
      reviewer: null,
    });
    await refreshRepositoryReviewFacts(root, { write: true });
    expect(readFileSync(rights, "utf8")).toBe(refreshed);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
