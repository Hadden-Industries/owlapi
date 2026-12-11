/** Checks shared by the read-only stage admission and the protected writer. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  artifactTransportPackageEvidence,
  artifactTransportReviewBindings,
  assertReviewedFacts,
} from "./review-facts.mjs";

const hex = (value) =>
  typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
const reviews = {
  "docs/provenance/rights-inventory.json": "rights",
  "docs/provenance/third-party-material.json": "thirdParty",
  "docs/provenance/scoped-package-name-review.json": "scopedName",
  "tooling/artifact-transport/rights-review.json": "artifactTransport",
  "docs/dependency-governance.json": "dependencies",
};
export const stageRightsInputs = Object.freeze(Object.keys(reviews));

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function readReviewedStageInputs(readBytes, { now = Date.now() } = {}) {
  let rightsInventoryFacts;
  let thirdPartyFacts;
  const reviewed = Object.fromEntries(
    stageRightsInputs.map((path) => {
      const bytes = readBytes(path);
      assert.ok(Buffer.isBuffer(bytes), "Missing rights input " + path);
      const document = JSON.parse(bytes);
      const kind = reviews[path];
      if (kind === "artifactTransport" && !document.review)
        assert.fail(path + " requires human review with owner review metadata");
      assertReviewedFacts(kind, document, path, now);
      if (kind === "rights")
        rightsInventoryFacts =
          document.externalDependencies?.inventoryFactsSha256;
      if (kind === "thirdParty") thirdPartyFacts = document.review.factsSha256;
      if (kind === "artifactTransport") {
        const { inputs } = document.automatedEvidence;
        assert.ok(
          document.schemaVersion === 1 &&
            document.scope === "DEVELOPMENT_ACTION_TRANSPORT_ONLY" &&
            document.automatedEvidence.verifier ===
              "util/verify-npm-package-evidence.mjs",
          "Unknown isolated artifact-tool rights evidence",
        );
        assert.deepEqual(
          Object.keys(inputs).sort(),
          [...artifactTransportReviewBindings].sort(),
        );
        let packageSummary;
        for (const input of artifactTransportReviewBindings) {
          const current = readBytes(input);
          assert.ok(
            Buffer.isBuffer(current) && inputs[input] === digest(current),
            "Stale isolated artifact-tool rights evidence for " + input,
          );
          if (input === artifactTransportPackageEvidence)
            packageSummary = JSON.parse(current).summary;
        }
        assert.ok(
          packageSummary &&
            typeof packageSummary === "object" &&
            !Array.isArray(packageSummary),
          "Missing isolated artifact-tool package evidence summary",
        );
        assert.deepEqual(
          document.automatedEvidence.summary,
          packageSummary,
          "Reviewed isolated artifact-tool summary differs from package evidence",
        );
      }
      return [path, digest(bytes)];
    }),
  );
  assert.equal(
    rightsInventoryFacts,
    thirdPartyFacts,
    "Reviewed rights inventory does not bind the reviewed third-party inventory facts",
  );
  return reviewed;
}

/** Facts come from the original manifest and the actual executing Git tree. */
export function assertStageAuthority({
  policy,
  intent,
  manifest,
  reviewed,
  benchmark,
}) {
  assert.deepEqual(
    policy,
    {
      schemaVersion: 1,
      authorization: "SIGNED_OWNER_INTENT",
      emergencyStop: false,
    },
    "The staged publication policy is disabled or unknown",
  );
  assert.equal(intent.rights, "ACCEPTED");
  assert.equal(intent.benchmark, "ACCEPTED");
  assert.ok(
    Buffer.isBuffer(benchmark),
    "Missing signed benchmark disposition bytes",
  );
  const { decision, tarballSha256 } = JSON.parse(benchmark);
  assert.equal(decision, "ACCEPTED");
  assert.equal(tarballSha256, manifest.assets.tarball.sha256);
  assert.equal(
    createHash("sha256").update(benchmark).digest("hex"),
    intent.benchmarkEvidenceSha256,
    "Benchmark decision is not bound to the authorized evidence",
  );
  assert.deepEqual(
    Object.keys(intent.rightsInputs ?? {}).sort(),
    [...stageRightsInputs].sort(),
    "Signed rights inputs differ from the required publication records",
  );
  for (const path of stageRightsInputs) {
    assert.ok(
      hex(intent.rightsInputs[path]) &&
        manifest.inputs?.[path] === intent.rightsInputs[path] &&
        reviewed[path] === intent.rightsInputs[path],
      "Signed rights evidence is different or no longer reviewed for " + path,
    );
  }
}

/** An absent public version is insufficient. Bind a fresh private owner read. */
export function assertPrivateStageInventory(
  inventory,
  { coordinate, lastWriterAt, now = Date.now() },
) {
  const observedAt = Date.parse(inventory?.observedAt);
  assert.ok(
    inventory?.coordinate === coordinate &&
      inventory.pendingCount === 0 &&
      hex(inventory.inventorySha256) &&
      Number.isFinite(observedAt) &&
      observedAt <= now &&
      observedAt > lastWriterAt &&
      now - observedAt <= 60 * 60_000,
    "Fresh owner-observed private stage inventory is missing, stale or contains a pending stage",
  );
}
