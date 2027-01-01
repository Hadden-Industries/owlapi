/** Exercise both command layers. Stop at reference replay before any worker. */
import { jest } from "@jest/globals";
import * as plan from "./plan.mjs";
import * as lock from "../../scripts/comparison-host-lock.mjs";
import * as records from "./records.mjs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const commit = "1".repeat(40);
const directory = join(tmpdir(), "cli fixture");
const references = ["one", "two"].map((id) => ({
  output: join(directory, id),
  pin: { name: "block-private.json", byteLength: 10, sha256: "a".repeat(64) },
  runs: [join(directory, id, "b.jsonl"), join(directory, id, "a.jsonl")],
}));
const args = references.flatMap((item) => [
  "--reference",
  JSON.stringify(item),
]);
let locked = false;
const replay = jest.fn(() => {
  expect(locked).toBe(true);
  if (replay.mock.calls.length === 2) throw Error("Replay refused");
  return [];
});
const controller = jest.fn(() => ({ readProfileReferences: replay }));
jest.unstable_mockModule("../owlapi-reference/compare-java-js.mjs", controller);
jest.unstable_mockModule("./plan.mjs", () => ({
  ...plan,
  measurementMethod: () => ({ code: commit }),
}));
jest.unstable_mockModule("./runner.mjs", () => ({
  requireMeasurementHost: jest.fn(),
}));
jest.unstable_mockModule("../../scripts/comparison-host-lock.mjs", () => ({
  ...lock,
  async withComparisonHostLock(operation) {
    locked = true;
    try {
      return await operation();
    } finally {
      locked = false;
    }
  },
}));
const recoverRuns = jest.fn();
jest.unstable_mockModule("./records.mjs", () => ({
  ...records,
  recoverRuns,
}));

const { performanceCommand } = await import("../performance.mjs");

test("profile forwards repeated reference selections in order and opens the controller only inside replay", async () => {
  await expect(
    performanceCommand(["profile", "--read", "run", ...args]),
  ).rejects.toThrow("Cannot combine profile reading and measurement");
  await expect(
    performanceCommand(["profile", "--reference", ""]),
  ).rejects.toThrow("Empty --reference");
  await expect(performanceCommand(["list", ...args])).rejects.toThrow(
    /Unknown option/u,
  );
  for (const flags of [
    ["--consumer", "packed", "--only", "fixture"],
    ["--part", "application"],
  ])
    await expect(
      performanceCommand(["profile", ...flags, ...args]),
    ).rejects.toThrow(/--reference/u);
  await expect(
    performanceCommand(["profile", "--reference", "[1]"]),
  ).rejects.toThrow(/--reference/u);
  await expect(
    performanceCommand(["profile", "--reference", "{"]),
  ).rejects.toThrow(SyntaxError);
  expect(controller).not.toHaveBeenCalled();
  await expect(
    performanceCommand([
      "profile",
      "--directory",
      directory,
      "--only",
      "fixture",
      ...args,
    ]),
  ).rejects.toThrow("Replay refused");
  expect(locked).toBe(false);
  expect(recoverRuns).not.toHaveBeenCalled();
  expect(replay.mock.calls).toEqual(references.map((item) => [item]));
});
