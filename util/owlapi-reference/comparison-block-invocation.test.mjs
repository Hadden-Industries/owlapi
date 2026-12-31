import assert from "node:assert/strict";
import { blockLaunchReceipt, runProtectedBlock } from "./compare-java-js.mjs";
import { comparisonIdentity } from "./comparison-evidence.mjs";

test("block launch receipts bind readings without retaining a second series", () => {
  const identity = {
    caseId: "c".repeat(64),
    executionId: "e".repeat(64),
    sampleId: "js-cold-0",
    status: "completed",
    workerWindow: { startedAtMs: 200, finishedAtMs: 210 },
  };
  const sample = { ...identity, wallNanos: [125], checkpoints: [1, 2] };
  const receipt = blockLaunchReceipt(sample);
  assert.deepEqual(receipt, {
    ...identity,
    sampleSha256: comparisonIdentity(sample),
  });
  assert.notEqual(
    receipt.sampleSha256,
    blockLaunchReceipt({ ...sample, wallNanos: [126] }).sampleSha256,
  );
});

test("controller refuses an unprotected or substituted launch before acquisition", async () => {
  const start = { protectedJob: true, platform: "win32" };
  const input = {
    start,
    grant: { gate: "unused", nonce: "unused" },
    dispatch: { launch: comparisonIdentity(start) },
  };
  for (const change of [
    { grant: undefined },
    { start: { ...start, protectedJob: false } },
    { start: { ...start, launchId: "changed" } },
    { dispatch: {} },
  ])
    await assert.rejects(
      runProtectedBlock({ ...input, ...change }, assert.fail),
      /Expected a protected comparison block launch/u,
    );
});
