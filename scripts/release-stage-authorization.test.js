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

test("publication reads the five actual reviewed records and rechecks every read", () => {
  const actualBytes = (path) =>
    readFileSync(new URL("../" + path, import.meta.url));
  const reviewKinds = {
    "docs/provenance/rights-inventory.json": "rights",
    "docs/provenance/third-party-material.json": "thirdParty",
    "docs/provenance/scoped-package-name-review.json": "scopedName",
    "tooling/artifact-transport/rights-review.json": "artifactTransport",
    "docs/dependency-governance.json": "dependencies",
  };
  const records = new Map(
    Object.entries(reviewKinds).map(([path, kind]) => {
      const current = JSON.parse(actualBytes(path));
      delete current.reviewStatus;
      current.review = {
        status: "REVIEWED",
        reviewer: kind === "scopedName" ? "Maksym Shostak" : "Test reviewer",
        reviewedOn: "2026-10-29",
        digestAlgorithm: REVIEW_DIGEST_ALGORITHM,
        factsSha256: reviewFactsDigest(kind, current),
        ...(kind === "scopedName"
          ? { authority: "Fixture authority" }
          : {
              capacity: "Fixture authority",
              conclusion: "Fixture conclusion",
            }),
      };
      return [path, Buffer.from(JSON.stringify(current))];
    }),
  );
  const read = (path) =>
    path in reviewKinds ? records.get(path) : actualBytes(path);
  expect(readReviewedStageInputs(read)).toEqual(
    Object.fromEntries([...records].map(([path, bytes]) => [path, sha(bytes)])),
  );
  const artifactReview = "tooling/artifact-transport/rights-review.json";
  expect(() =>
    readReviewedStageInputs((path) =>
      path === artifactReview
        ? Buffer.from('{"reviewStatus":"REVIEWED"}')
        : read(path),
    ),
  ).toThrow(/artifact-transport.*owner review metadata/u);
  const revised = JSON.parse(records.get(dependencyReview));
  revised.recordedOn = "2026-10-28";
  records.set(dependencyReview, Buffer.from(JSON.stringify(revised)));
  expect(() => readReviewedStageInputs(read)).toThrow(
    /dependency-governance.*facts digest is stale/u,
  );
  const artifactLock = "tooling/artifact-transport/package-lock.json";
  // The actual transport bytes are checked independently of the signed record.
  revised.recordedOn = JSON.parse(actualBytes(dependencyReview)).recordedOn;
  records.set(dependencyReview, Buffer.from(JSON.stringify(revised)));
  expect(() =>
    readReviewedStageInputs((path) =>
      path === artifactLock ? Buffer.from("{}") : read(path),
    ),
  ).toThrow(/Stale isolated artifact-tool rights evidence/u);
  records.set(
    dependencyReview,
    Buffer.from('{"review":{"status":"PENDING_HUMAN_REVIEW"}}'),
  );
  expect(() => readReviewedStageInputs(read)).toThrow(
    /dependency-governance.*human review/u,
  );
  records.delete(dependencyReview);
  expect(() => readReviewedStageInputs(read)).toThrow(/dependency-governance/u);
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
