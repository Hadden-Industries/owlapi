import { readFileSync } from "node:fs";
import {
  buildProducerReleaseGates,
  PRODUCER_RELEASE_POLICY,
} from "./producer-release-policy.mjs";
const historical = JSON.parse(
  readFileSync(new URL("../docs/release/gates.json", import.meta.url), "utf8"),
);
test("current release graph removes application prerequisites and preserves producer parity/material/security", () => {
  const active = buildProducerReleaseGates(historical);
  const ids = new Set(active.requirements.map((row) => row.requirementId));
  expect(
    active.requirements.find(
      (row) => row.requirementId === "P19-PUBLIC-AVAILABILITY-001",
    ).owner,
  ).toBe("RELEASE_CUSTODIAN");
  expect(
    active.leafGates.find(
      (row) => row.ownerRequirementId === "P19-PUBLIC-AVAILABILITY-001",
    ).owner,
  ).toBe("RELEASE_CUSTODIAN");
  for (const amendment of PRODUCER_RELEASE_POLICY.replacements) {
    expect(ids.has(amendment.historicalRequirementId)).toBe(false);
    if (amendment.requirementId)
      expect(ids.has(amendment.requirementId)).toBe(true);
  }
  for (const row of active.requirements)
    for (const dependency of row.prerequisiteRequirementIds)
      expect(ids.has(dependency)).toBe(true);
  expect(
    active.requirements.find(
      (row) => row.requirementId === "P21-PRODUCER-CHECKPOINT-001",
    ).prerequisiteRequirementIds,
  ).toEqual(["P21-INTEGRATION-001", "P21-PARITY-001", "P21-OWL-CONTRACT-001"]);
  for (const id of [
    "P19-RIGHTS-001",
    "P19-SECURITY-GOVERNANCE-001",
    "P22-JAVA-001",
  ]) {
    const prior = historical.requirements.find(
      (row) => row.requirementId === id,
    );
    expect(
      active.requirements.find((row) => row.requirementId === id)
        .requirementDigest,
    ).toBe(prior.requirementDigest);
  }
  expect(
    active.checklistGates.some((row) =>
      row.coveredRequirementIds.includes("P20-WEBVOWL-DEPENDENCIES-001"),
    ),
  ).toBe(false);
});
test("resource and size budgets require PASS while performance advises the owner", () => {
  const requirementId = "P20-PRODUCER-RESOURCES-001";
  const active = buildProducerReleaseGates(historical);
  // The catalogue carries a digest, so check the approved wording at its source.
  expect(
    PRODUCER_RELEASE_POLICY.replacements.find(
      (row) => row.historicalRequirementId === "P20-RESOURCES-001",
    ),
  ).toEqual({
    historicalRequirementId: "P20-RESOURCES-001",
    requirementId,
    preserveOwner: true,
    obligation:
      "The exact retained tarball passes the approved finite-resource, installed-package-size and browser-bundle-size budgets, with raw measurements, comparison inputs (including baselines) and decisions retained as blocking gate evidence. Performance results are retained and shown to the repository owner, including every result that is beyond a limit, inconclusive or not measured. They advise. The owner's signed benchmark disposition decides.",
    downstreamOwner: "Consumers set their own performance acceptance.",
  });
  const required = {
    owner: "PACKAGE_MAINTAINER",
    applicability: { mode: "ALWAYS" },
    blocking: "REQUIRED",
    permittedFinalResults: ["PASS"],
    waiverPolicy: "NO_ORDINARY_WAIVER",
  };
  expect(
    active.requirements.find((row) => row.requirementId === requirementId),
  ).toMatchObject({ ...required, childGateIds: [`${requirementId}-VERIFY`] });
  expect(
    active.leafGates.find((row) => row.ownerRequirementId === requirementId),
  ).toMatchObject({
    ...required,
    gateId: `${requirementId}-VERIFY`,
    checklistGateIds: ["P20-CHECK-009"],
  });
  expect(
    active.checklistGates.find((row) => row.gateId === "P20-CHECK-009")
      .coveredRequirementIds,
  ).toEqual([requirementId]);
});
test("migration cannot turn old PASS flags into current producer qualification", () => {
  const first = buildProducerReleaseGates(historical);
  const changed = JSON.parse(JSON.stringify(PRODUCER_RELEASE_POLICY));
  changed.replacements[0].obligation += " Changed producer guarantee.";
  expect(
    buildProducerReleaseGates(historical, changed).catalogue.policySha256,
  ).not.toBe(first.catalogue.policySha256);
  changed.replacements.push(changed.replacements[0]);
  expect(() => buildProducerReleaseGates(historical, changed)).toThrow(
    /inventory/,
  );
});
