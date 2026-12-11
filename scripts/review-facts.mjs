import { createHash } from "node:crypto";
import { stableJson } from "./canonical-json.mjs";

export const REVIEW_DIGEST_ALGORITHM = "sha256-sorted-json-v1";
export const artifactTransportPackageEvidence =
  "tooling/artifact-transport/docs/provenance/npm-package-evidence.json";
export const artifactTransportReviewBindings = Object.freeze([
  "tooling/artifact-transport/package.json",
  "tooling/artifact-transport/package-lock.json",
  artifactTransportPackageEvidence,
  ".github/actions/retain-artifact/dist/third-party-licenses.txt",
]);
const requireReview = (condition, message) => {
  if (!condition) throw new Error(message);
};
const calendarDate = (value) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(value))
    return undefined;
  const date = Date.parse(value);
  if (
    Number.isFinite(date) &&
    new Date(date).toISOString().slice(0, 10) === value
  )
    return date;
  return undefined;
};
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
export function assertReviewedFacts(kind, document, path, now = Date.now()) {
  const { review } = document;
  requireReview(review?.status === "REVIEWED", path + " requires human review");
  const metadata =
    kind === "scopedName" ? ["authority"] : ["capacity", "conclusion"];
  const date = calendarDate(review.reviewedOn);
  requireReview(
    Object.keys(review).length === metadata.length + 5 &&
      [review.reviewer, ...metadata.map((key) => review[key])].every(
        (value) => typeof value === "string" && value.trim().length > 0,
      ) &&
      date !== undefined &&
      review.digestAlgorithm === REVIEW_DIGEST_ALGORITHM &&
      (kind !== "scopedName" ||
        (review.reviewer === "Maksym Shostak" &&
          document.decision?.outcome === "APPROVED_WITH_MITIGATIONS")) &&
      (kind !== "artifactTransport" ||
        !Object.hasOwn(document, "reviewStatus")),
    path + " has invalid owner review metadata",
  );
  requireReview(date <= now, path + " owner review date is in the future");
  if (kind === "dependencies") {
    const auditDate = calendarDate(document.productionAudit?.performedOn);
    requireReview(
      auditDate !== undefined && date >= auditDate,
      path + " owner review must be on or after the production audit date",
    );
  }
  requireReview(
    review.factsSha256 === reviewFactsDigest(kind, document),
    path + " owner review facts digest is stale",
  );
}
