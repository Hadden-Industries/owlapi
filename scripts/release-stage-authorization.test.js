import { expect, test } from "@jest/globals";
import { createHash } from "node:crypto";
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
  const records = new Map(
    stageRightsInputs.map((path) => [
      path,
      Buffer.from(
        JSON.stringify(
          path === "tooling/artifact-transport/rights-review.json"
            ? { reviewStatus: "REVIEWED" }
            : { review: { status: "REVIEWED" }, path },
        ),
      ),
    ]),
  );
  const read = (path) => records.get(path);
  expect(readReviewedStageInputs(read)).toEqual(
    Object.fromEntries([...records].map(([path, bytes]) => [path, sha(bytes)])),
  );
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
