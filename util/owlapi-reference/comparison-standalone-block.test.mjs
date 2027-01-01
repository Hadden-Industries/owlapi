import { jest } from "@jest/globals";
import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PACKAGE_VERSION } from "../../scripts/package-identity.mjs";
import * as host from "../../scripts/comparison-host-lock.mjs";
import * as plan from "../performance/plan.mjs";
import { verifyBlockLaunch } from "../performance/block-host.mjs";

// Exercise the owner through the real immutable start, stopping before
// dispatch. Never issue a controller grant, fetch metadata or invoke npm.
const stop = new Error("Stopped before dispatch");
const reserve = jest.fn((work) => work());
const measure = jest.fn();
jest.unstable_mockModule("../../scripts/comparison-host-lock.mjs", () => ({
  ...host,
  withComparisonHostLock: reserve,
}));
jest.unstable_mockModule("../performance/plan.mjs", () => ({
  ...plan,
  resolveLoads: async () => [],
}));
jest.unstable_mockModule("../performance/runner.mjs", () => ({
  measureBlock: measure,
}));
const { runBlockCampaign, runStandaloneBlock } =
  await import("./compare-java-js.mjs");

const request = {
  action: "run",
  scenario: "direct-load",
  input: "goodrelations",
  profile: "normative-v1",
  parsingMode: "compatible",
  measurements: ["performance"],
};

test("standalone blocks cannot opt into campaign or unprotected controls", async () => {
  const ordinary = {
    registryVersion: PACKAGE_VERSION,
    outputDirectory: join(tmpdir(), "unused"),
    envelopeName: "standard",
  };
  await assert.rejects(runBlockCampaign(request, ordinary));
  await assert.rejects(
    runStandaloneBlock(
      { ...request, suite: "paired-corpus" },
      { campaignAttempt: "example" },
    ),
  );
  for (const change of [
    { envelopeName: "javaRdfLoad" },
    { memoryGuard: false },
    { candidateDirectory: tmpdir() },
    { loadClock: "source-through-load" },
    { campaignRevision: "HEAD" },
    { registryMetadata: {} },
  ])
    await assert.rejects(
      runStandaloneBlock(request, { ...ordinary, ...change }),
    );
  expect(reserve).not.toHaveBeenCalled();
});

const windows = process.platform === "win32" ? test : test.skip;
windows.each([
  ["standard", "direct-load", "PUBLIC_REGISTRY"],
  [undefined, "direct-load", "PUBLIC_REGISTRY"],
  ["constrainedHost", "strict-first", "INSTALLED_CANDIDATE"],
])(
  "binds the ordinary %s %s launch to its own directory",
  async (envelopeName, scenario, mode) => {
    const root = await mkdtemp(join(await realpath(tmpdir()), "standalone-"));
    const outputDirectory = join(root, "attempt");
    try {
      const packed = mode === "INSTALLED_CANDIDATE";
      const environment = {
        outputDirectory,
        envelopeName,
        ...(packed
          ? { candidateDirectory: root, privateCache: root, offline: true }
          : { registryVersion: PACKAGE_VERSION }),
      };
      measure.mockImplementationOnce(async (input) => {
        assert.equal(input.output, outputDirectory);
        assert.equal(input.environment.campaignRevision, undefined);
        const { original, subject, entries } = await verifyBlockLaunch(input);
        assert.equal(subject, mode);
        assert.equal(original.packed, packed);
        assert.equal(original.envelope?.name, envelopeName);
        assert.equal(input.settings.envelopeName, envelopeName);
        assert.equal(input.settings.memoryBudgetMiB, undefined);
        assert.equal(
          original.comparisonMemory.mode,
          envelopeName ? "named" : "diagnostic",
        );
        if (!envelopeName) {
          assert.deepEqual(original.requestedMemory, {
            jobMiB: 3072,
            nodeHeapMiB: 1536,
            javaHeapMiB: null,
          });
          await assert.rejects(
            verifyBlockLaunch({
              ...input,
              settings: { ...input.settings, memoryBudgetMiB: 3072 },
            }),
            /differs from the original request/,
          );
        }
        assert.equal(entries[0].definition.scenario, scenario);
        await assert.rejects(
          verifyBlockLaunch({ ...input, output: join(root, "different") }),
        );
        throw stop;
      });
      await assert.rejects(
        runStandaloneBlock(
          { ...request, scenario },
          environment,
          join(root, "runs"),
        ),
        (error) => error === stop,
      );
      expect(measure).toHaveBeenCalledTimes(1);
    } finally {
      measure.mockReset();
      await rm(root, { recursive: true, force: true });
    }
  },
);
