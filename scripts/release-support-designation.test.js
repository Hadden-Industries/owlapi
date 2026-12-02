import { expect, test } from "@jest/globals";
import * as classification from "./release-channel-operation.mjs";

const source = "a".repeat(40),
  tagObject = "b".repeat(40),
  controller = "c".repeat(40),
  tarballSha256 = "d".repeat(64),
  operationSha256 = "e".repeat(64),
  previousSha256 = "f".repeat(64);
const tags = { pilot: null, latest: "0.2.0", next: "0.3.0-rc.1" };

function verifiedPromotion() {
  return {
    previous: {
      schemaVersion: 1,
      stable: "0.1.0",
      preview: "0.3.0",
      supportedRc: "0.1.0-rc.3",
    },
    version: "0.2.0",
    receipt: {
      state: "SETTLED",
      runId: "72",
      attempt: "1",
      operationSha256,
      tags,
      releaseId: 55,
      github: { prerelease: false, latest: 55 },
    },
    completion: {
      state: "IMMUTABLE_VERIFIED",
      version: "0.2.0",
      releaseId: 55,
      source,
      tagObject,
      assets: [
        { name: "hadden-industries-owlapi-0.2.0.tgz", sha256: tarballSha256 },
      ],
    },
    controller,
    previousSha256,
  };
}

test("the settled stable promotion yields the exact proposed support record", () => {
  expect(
    classification.supportDesignationFromReceipt?.(verifiedPromotion()),
  ).toEqual({
    schemaVersion: 1,
    stable: "0.2.0",
    preview: "0.3.0",
    supportedRc: "0.1.0-rc.3",
    releaseId: 55,
    tagObject,
    source,
    tarballSha256,
    tags,
    classificationVerification: {
      runId: "72",
      attempt: "1",
      controller,
      operationSha256,
      previousSha256,
    },
  });
});

test("a mismatched immutable release or missing stable designation cannot generate the record", () => {
  const mismatched = verifiedPromotion();
  mismatched.completion.releaseId = 56;
  expect(() =>
    classification.supportDesignationFromReceipt(mismatched),
  ).toThrow(/release/u);
  const moved = verifiedPromotion();
  moved.receipt.github.latest = 56;
  expect(() => classification.supportDesignationFromReceipt(moved)).toThrow(
    /release/u,
  );
});

test("the proposal signer requires the native protected-ref flag", async () => {
  const proposal =
    classification.supportDesignationFromReceipt(verifiedPromotion());
  const observed = [];
  const sign = async (value) => {
    observed.push(value);
    return { signed: true };
  };
  await expect(
    classification.signSupportDesignation(
      proposal,
      { GITHUB_REF_PROTECTED: "false" },
      sign,
    ),
  ).rejects.toThrow("Support designation signing requires protected main");
  expect(observed).toEqual([]);
  const signed = await classification.signSupportDesignation(
    proposal,
    { GITHUB_REF_PROTECTED: "true" },
    sign,
  );
  expect(signed.signature).toEqual({ signed: true });
  expect(observed).toEqual([signed.bytes]);
  expect(JSON.parse(signed.bytes)).toEqual(proposal);
});
