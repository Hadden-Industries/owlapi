import { expect, test } from "@jest/globals";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { REVIEW_DIGEST_ALGORITHM, reviewFactsDigest } from "./review-facts.mjs";
import {
  assertPrivateStageInventory,
  assertStageAuthority,
  readReviewedStageInputs,
  stageRightsInputs,
} from "./release-stage-authorization.mjs";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const now = Date.parse("2026-11-18T10:00:00Z");
const coordinate = "@hadden-industries/owlapi@0.1.0";
const dependencyReview = "docs/dependency-governance.json";

test("the signed intent requires exactly the five approved review record paths", () => {
  expect([...stageRightsInputs].sort()).toEqual([
    "docs/dependency-governance.json",
    "docs/provenance/rights-inventory.json",
    "docs/provenance/scoped-package-name-review.json",
    "docs/provenance/third-party-material.json",
    "tooling/artifact-transport/rights-review.json",
  ]);
});

test("publication cannot treat a status-only JSON record as an owner review", () => {
  const statusOnly = Buffer.from('{"review":{"status":"REVIEWED"}}');
  expect(() => readReviewedStageInputs(() => statusOnly)).toThrow(
    /owner review/u,
  );
});

function stageAuthorityFixture() {
  const tarballSha256 = "a".repeat(64);
  const benchmark = Buffer.from(
    JSON.stringify({ decision: "ACCEPTED", tarballSha256 }),
  );
  const rightsInputs = Object.fromEntries(
    stageRightsInputs.map((path) => [path, sha(path)]),
  );
  return {
    policy: {
      schemaVersion: 1,
      authorization: "SIGNED_OWNER_INTENT",
      emergencyStop: false,
    },
    intent: {
      rights: "ACCEPTED",
      benchmark: "ACCEPTED",
      rightsInputs,
      benchmarkEvidenceSha256: sha(benchmark),
    },
    manifest: {
      assets: { tarball: { sha256: tarballSha256 } },
      inputs: { ...rightsInputs },
    },
    reviewed: { ...rightsInputs },
    benchmark,
  };
}

test("a signed version decision needs no per-version enabling commit", () => {
  const args = stageAuthorityFixture();
  expect(() => assertStageAuthority(args)).not.toThrow();
  args.policy.emergencyStop = true;
  expect(() => assertStageAuthority(args)).toThrow(/disabled/u);
  args.policy.emergencyStop = false;
  args.reviewed[stageRightsInputs[0]] = "b".repeat(64);
  expect(() => assertStageAuthority(args)).toThrow(/rights evidence/u);
});

test("new stage admission requires dependency governance in the signed intent and original qualification", () => {
  const args = stageAuthorityFixture();
  expect(stageRightsInputs).toContain(dependencyReview);
  expect(() => assertStageAuthority(args)).not.toThrow();
  delete args.intent.rightsInputs[dependencyReview];
  expect(() => assertStageAuthority(args)).toThrow(/rights input/u);
  args.intent.rightsInputs[dependencyReview] = sha(dependencyReview);
  delete args.manifest.inputs[dependencyReview];
  expect(() => assertStageAuthority(args)).toThrow(/dependency-governance/u);
});

test("changing or rehashing a reviewed dependency record after signing requires new qualification and intent", () => {
  const args = stageAuthorityFixture();
  args.reviewed[dependencyReview] = sha("replacement review");
  expect(() => assertStageAuthority(args)).toThrow(/dependency-governance/u);
  args.intent.rightsInputs[dependencyReview] = args.reviewed[dependencyReview];
  expect(() => assertStageAuthority(args)).toThrow(/dependency-governance/u);
  args.manifest.inputs[dependencyReview] = args.reviewed[dependencyReview];
  expect(() => assertStageAuthority(args)).not.toThrow();
  const otherReview = stageRightsInputs[0];
  [args.reviewed[otherReview], args.reviewed[dependencyReview]] = [
    args.reviewed[dependencyReview],
    args.reviewed[otherReview],
  ];
  expect(() => assertStageAuthority(args)).toThrow(/rights-inventory/u);
});

function reviewedStageFixture() {
  const actualBytes = (path) =>
    readFileSync(new URL("../" + path, import.meta.url));
  const reviewKinds = {
    "docs/provenance/rights-inventory.json": "rights",
    "docs/provenance/third-party-material.json": "thirdParty",
    "docs/provenance/scoped-package-name-review.json": "scopedName",
    "tooling/artifact-transport/rights-review.json": "artifactTransport",
    "docs/dependency-governance.json": "dependencies",
  };
  const auditDate = JSON.parse(actualBytes(dependencyReview)).productionAudit
    .performedOn;
  const observedNow = Date.parse(auditDate) + 1_000;
  function attest(path, document, reviewedOn = auditDate) {
    const kind = reviewKinds[path];
    delete document.reviewStatus;
    document.review = {
      status: "REVIEWED",
      reviewer: kind === "scopedName" ? "Maksym Shostak" : "Test reviewer",
      reviewedOn,
      digestAlgorithm: REVIEW_DIGEST_ALGORITHM,
      factsSha256: reviewFactsDigest(kind, document),
      ...(kind === "scopedName"
        ? { authority: "Fixture authority" }
        : { capacity: "Fixture authority", conclusion: "Fixture conclusion" }),
    };
    return Buffer.from(JSON.stringify(document));
  }
  const records = new Map(
    Object.entries(reviewKinds).map(([path, kind]) => {
      const current = JSON.parse(actualBytes(path));
      if (kind === "scopedName")
        current.decision.outcome = "APPROVED_WITH_MITIGATIONS";
      return [path, attest(path, current)];
    }),
  );
  const read = (path) =>
    path in reviewKinds ? records.get(path) : actualBytes(path);
  return { actualBytes, records, read, attest, observedNow, auditDate };
}

test("publication reads the five actual reviewed records and rechecks every read", () => {
  const { actualBytes, records, read, observedNow } = reviewedStageFixture();
  const load = (source = read) =>
    readReviewedStageInputs(source, { now: observedNow });
  expect(load()).toEqual(
    Object.fromEntries([...records].map(([path, bytes]) => [path, sha(bytes)])),
  );
  const artifactReview = "tooling/artifact-transport/rights-review.json";
  expect(() =>
    load((path) =>
      path === artifactReview
        ? Buffer.from('{"reviewStatus":"REVIEWED"}')
        : read(path),
    ),
  ).toThrow(/artifact-transport.*owner review metadata/u);
  const revised = JSON.parse(records.get(dependencyReview));
  revised.recordedOn = "2026-10-28";
  records.set(dependencyReview, Buffer.from(JSON.stringify(revised)));
  expect(() => load()).toThrow(/dependency-governance.*facts digest is stale/u);
  const artifactLock = "tooling/artifact-transport/package-lock.json";
  // The actual transport bytes are checked independently of the signed record.
  revised.recordedOn = JSON.parse(actualBytes(dependencyReview)).recordedOn;
  records.set(dependencyReview, Buffer.from(JSON.stringify(revised)));
  expect(() =>
    load((path) => (path === artifactLock ? Buffer.from("{}") : read(path))),
  ).toThrow(/Stale isolated artifact-tool rights evidence/u);
  records.set(
    dependencyReview,
    Buffer.from('{"review":{"status":"PENDING_HUMAN_REVIEW"}}'),
  );
  expect(() => load()).toThrow(/dependency-governance.*human review/u);
  records.delete(dependencyReview);
  expect(() => load()).toThrow(/dependency-governance/u);
});

test("binds the reviewed rights inventory to the independently reviewed third-party facts", () => {
  const { records, read, attest, observedNow } = reviewedStageFixture();
  const path = "docs/provenance/rights-inventory.json";
  const document = JSON.parse(records.get(path));
  document.externalDependencies.inventoryFactsSha256 = "0".repeat(64);
  records.set(path, attest(path, document));
  expect(() => readReviewedStageInputs(read, { now: observedNow })).toThrow(
    /third-party inventory facts/u,
  );
});

test("binds the isolation summary to the already hash-verified npm package evidence", () => {
  const { records, read, attest, observedNow } = reviewedStageFixture();
  const path = "tooling/artifact-transport/rights-review.json";
  const document = JSON.parse(records.get(path));
  document.automatedEvidence.summary.scanVerifiedCount -= 1;
  records.set(path, attest(path, document));
  expect(() => readReviewedStageInputs(read, { now: observedNow })).toThrow(
    /artifact-tool.*summary/u,
  );
});

test.each(["-000001-01", "2026-02-31", "2026-01"])(
  "rejects a digested audit without a complete calendar date (%s)",
  (performedOn) => {
    const { records, read, attest, observedNow } = reviewedStageFixture();
    const document = JSON.parse(records.get(dependencyReview));
    document.productionAudit.performedOn = performedOn;
    records.set(dependencyReview, attest(dependencyReview, document));
    expect(() => readReviewedStageInputs(read, { now: observedNow })).toThrow(
      /production audit date/u,
    );
  },
);

test("requires completed reviews to be current and to follow the production audit date", () => {
  const { records, read, attest, observedNow, auditDate } =
    reviewedStageFixture();
  const document = JSON.parse(records.get(dependencyReview));
  const auditInstant = Date.parse(auditDate);
  const isoDay = (milliseconds) =>
    new Date(milliseconds).toISOString().slice(0, 10);
  const load = () => readReviewedStageInputs(read, { now: observedNow });
  expect(load).not.toThrow();
  records.set(
    dependencyReview,
    attest(dependencyReview, document, isoDay(auditInstant - 86_400_000)),
  );
  expect(load).toThrow(/production audit date/u);
  records.set(
    dependencyReview,
    attest(dependencyReview, document, isoDay(auditInstant + 86_400_000)),
  );
  expect(load).toThrow(/owner review date is in the future/u);
  records.set(
    dependencyReview,
    attest(dependencyReview, document, "2026-02-31"),
  );
  expect(load).toThrow(/invalid owner review metadata/u);
});

test("private read must establish that no stage is pending after every relevant writer", () => {
  const inventory = {
    coordinate,
    observedAt: new Date(now - 1000).toISOString(),
    pendingCount: 0,
    inventorySha256: "e".repeat(64),
  };
  expect(() =>
    assertPrivateStageInventory(inventory, {
      coordinate,
      lastWriterAt: now - 2000,
      now,
    }),
  ).not.toThrow();
  expect(() =>
    assertPrivateStageInventory(inventory, {
      coordinate,
      lastWriterAt: now - 500,
      now,
    }),
  ).toThrow(/stale/u);
  expect(() =>
    assertPrivateStageInventory(
      { ...inventory, pendingCount: 1 },
      { coordinate, lastWriterAt: now - 2000, now },
    ),
  ).toThrow(/pending/u);
  expect(() =>
    assertPrivateStageInventory(
      { ...inventory, observedAt: "2026-11-19T10:00:00Z" },
      { coordinate, lastWriterAt: now - 2000, now },
    ),
  ).toThrow(/stale/u);
});
