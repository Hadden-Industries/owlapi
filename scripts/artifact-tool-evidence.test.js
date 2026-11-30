import { expect, jest, test } from "@jest/globals";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { isStrictDescendantPath } from "./release-file-utils.mjs";
import { stableJson } from "./canonical-json.mjs";
import { REVIEW_DIGEST_ALGORITHM, reviewFactsDigest } from "./review-facts.mjs";

jest.unstable_mockModule("../util/verify-npm-package-evidence.mjs", () => ({
  verifyRepositoryEvidence: async () => ({ artifactCount: 1 }),
}));
const { artifactToolEvidence } = await import("./artifact-tool-evidence.mjs");

test("an owner review binds the generated facts and survives verification", async () => {
  const root = await mkdtemp(join(tmpdir(), "owlapi-artifact-rights-"));
  expect(isStrictDescendantPath(tmpdir(), root)).toBe(true);
  try {
    const dir = "tooling/artifact-transport";
    const notices =
      ".github/actions/retain-artifact/dist/third-party-licenses.txt";
    for (const path of [
      `${dir}/package.json`,
      `${dir}/package-lock.json`,
      `${dir}/docs/provenance/npm-package-evidence.json`,
      notices,
    ]) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), path);
    }
    const run = (write = false) =>
      artifactToolEvidence({ repositoryRoot: root, write });
    const file = join(root, dir, "rights-review.json");
    await run(true);
    const { reviewStatus, ...facts } = JSON.parse(await readFile(file, "utf8"));
    expect(reviewStatus).toBe("PENDING_HUMAN_REVIEW");
    await expect(run()).resolves.toHaveProperty("humanReview", reviewStatus);
    const review = {
      status: "REVIEWED",
      reviewer: "Fixture reviewer",
      capacity: "Fixture rights owner",
      reviewedOn: "2026-11-30",
      conclusion: "Approved the fixture material.",
      digestAlgorithm: REVIEW_DIGEST_ALGORITHM,
      factsSha256: reviewFactsDigest("artifactTransport", facts),
    };
    for (const invalid of [
      { ...facts, reviewStatus: "REVIEWED" },
      { ...facts, reviewStatus, review },
      { ...facts, review: { ...review, reviewer: null } },
      { ...facts, review: { ...review, factsSha256: "0".repeat(64) } },
    ]) {
      await writeFile(file, stableJson(invalid));
      await expect(run()).rejects.toThrow(/rights evidence/u);
    }
    const approved = stableJson({ ...facts, review });
    await writeFile(file, approved);
    await expect(run()).resolves.toHaveProperty("humanReview", "REVIEWED");
    await expect(run(true)).rejects.toThrow(/explicit reassessment/u);
    expect(await readFile(file, "utf8")).toBe(approved);
    await writeFile(join(root, notices), "Changed fixture notice");
    await expect(run()).rejects.toThrow(
      /Stale isolated artifact-tool rights evidence/u,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
