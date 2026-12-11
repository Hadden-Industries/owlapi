import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { stableJson } from "./canonical-json.mjs";

export const REVIEW_DIGEST_ALGORITHM = "sha256-sorted-json-v1";
export const artifactTransportReviewBindings = Object.freeze([
  "tooling/artifact-transport/package.json",
  "tooling/artifact-transport/package-lock.json",
  "tooling/artifact-transport/docs/provenance/npm-package-evidence.json",
  ".github/actions/retain-artifact/dist/third-party-licenses.txt",
]);
const fields = {
  artifactTransport: [
    "schemaVersion",
    "scope",
    "automatedEvidence",
    "limitation",
  ],
  rights: [
    "package",
    "contributors",
    "materialClasses",
    "externalDependencies",
    "unresolvedExternalContributions",
    "conclusion",
  ],
  thirdParty: ["package", "summary", "components", "materials"],
  dependencies: [
    "package",
    "recordedOn",
    "productionAudit",
    "installScriptPolicy",
    "transitiveInventoryAuthority",
    "upgradeGate",
    "dependencies",
    "bundledComponents",
  ],
};
export const reviewFactsDigest = (kind, document) => {
  const keys =
    kind === "scopedName"
      ? Object.keys(document).filter(
          (key) => !["$schema", "schemaVersion", "review"].includes(key),
        )
      : fields[kind];
  if (!keys) throw new TypeError(`Unknown review facts kind: ${kind}`);
  return createHash("sha256")
    .update(
      stableJson(Object.fromEntries(keys.map((key) => [key, document[key]]))),
    )
    .digest("hex");
};

/** Verify the current owner attestation without relying on installed tools. */
export function assertReviewedFacts(kind, document, path) {
  const { review } = document;
  assert.equal(review?.status, "REVIEWED", path + " requires human review");
  const metadata =
    kind === "scopedName" ? ["authority"] : ["capacity", "conclusion"];
  const reviewedOn = review.reviewedOn;
  const date = typeof reviewedOn === "string" && Date.parse(reviewedOn);
  assert.ok(
    Object.keys(review).length === metadata.length + 5 &&
      [review.reviewer, ...metadata.map((key) => review[key])].every(
        (value) => typeof value === "string" && value.trim().length > 0,
      ) &&
      typeof date === "number" &&
      Number.isFinite(date) &&
      new Date(date).toISOString().slice(0, 10) === reviewedOn &&
      review.digestAlgorithm === REVIEW_DIGEST_ALGORITHM &&
      (kind !== "scopedName" ||
        (review.reviewer === "Maksym Shostak" &&
          document.decision?.outcome === "APPROVED_WITH_MITIGATIONS")) &&
      (kind !== "artifactTransport" ||
        !Object.hasOwn(document, "reviewStatus")),
    path + " has invalid owner review metadata",
  );
  assert.equal(
    review.factsSha256,
    reviewFactsDigest(kind, document),
    path + " owner review facts digest is stale",
  );
}
