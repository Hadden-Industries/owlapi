/** Dispatch coverage without acquiring package bytes or starting a controller. */
import assert from "node:assert/strict";
import { jest } from "@jest/globals";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const acquire = jest.fn(async (_request, _environment, owner) => {
  assert.ok(existsSync(owner.scratch));
  return { cases: [{ status: "diagnostic-only" }] };
});
jest.unstable_mockModule("./batch-suite.mjs", () => ({
  runSealedBenchmarkComparison: acquire,
}));
const { performanceCommand } = await import("./cli.mjs");
const base = [
  "measure",
  "--test",
  "api.batch",
  "--source",
  "npm",
  "--version",
  "0.1.0",
];
const mode = "--benchmark-mode";

test.each([
  [[mode, "refresh"], /live or frozen/],
  [[mode, "missing"], /live or frozen/],
  [["--cold-samples", "3"], /live or frozen/],
  [[mode, "live", "--java-baseline", "file"], /Unexpected API suite option/],
  [[mode, "live"], /absolute --java-home/],
  [[mode, "frozen", "--java-home", "jdk"], /Unexpected API suite option/],
  [[mode, "frozen", "--archive", "other.tgz"], /Unexpected API suite option/],
  [[mode, "frozen", "--dry-run"], /Unexpected API suite option/],
  [[mode, "frozen", "--java-baseline", "relative"], /absolute --java-baseline/],
  [[mode, "frozen", "--profile", "a", "--profile", "b"], /one --profile/],
])("rejects mixed or mutating suite controls %j", async (args, reason) => {
  await assert.rejects(performanceCommand([...base, ...args]), reason);
  expect(acquire).not.toHaveBeenCalled();
});

test("oversized live API memory is refused before the host lock or recovery", async () => {
  const root = await mkdtemp(join(tmpdir(), "owlapi-size-"));
  const lock = join(root, "lock.sqlite");
  const directory = join(root, "runs");
  try {
    await assert.rejects(
      performanceCommand(
        [
          ...base,
          mode,
          "live",
          "--directory",
          directory,
          "--java-home",
          root,
          "--maven-directory",
          root,
          "--output",
          join(root, "attempt"),
          "--cold-samples",
          "5",
        ],
        lock,
      ),
      /API memory roster or size/u,
    );
    expect(acquire).not.toHaveBeenCalled();
    assert.equal(existsSync(lock), false);
    assert.equal(existsSync(directory), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test.each(["live", "frozen"])(
  "dispatches %s through sealed acquisition",
  async (basis) => {
    const root = await mkdtemp(join(tmpdir(), "owlapi-dispatch-"));
    try {
      const directory = join(root, "runs");
      const lockPath = join(root, "lock.sqlite");
      const live = basis === "live";
      const output = join(root, "attempt");
      const archive = join(root, "candidate.tgz");
      const args = live
        ? [
            "measure",
            "--test",
            "api.batch",
            "--source",
            "archive",
            "--archive",
            archive,
            "--java-home",
            root,
            "--maven-directory",
            root,
            "--output",
            output,
            "--cold-samples",
            "4",
          ]
        : base;
      const result = await performanceCommand(
        [
          ...args,
          "--directory",
          directory,
          mode,
          basis,
          "--fixture",
          "model.IRI.create",
          "--profile",
          "normative-v1",
          "--warmups",
          "0",
          "--repetitions",
          "3",
        ],
        lockPath,
      );
      expect(acquire).toHaveBeenCalledTimes(1);
      const [request, environment, owner] = acquire.mock.calls[0];
      expect(request).toEqual({
        action: "run",
        suite: "api-benchmarks",
        input: ["model.IRI.create"],
        profile: "normative-v1",
      });
      assert.equal(environment.benchmarkMode, basis);
      expect(environment.benchmarkParameters).toEqual({
        warmupCount: 0,
        runCount: 3,
      });
      assert.equal(environment.outputDirectory, live ? output : directory);
      assert.equal(
        environment.performanceProtocol?.coldSamples,
        live ? 4 : undefined,
      );
      expect(owner.javascript).toEqual(
        live
          ? { source: "archive", archive }
          : { source: "npm", version: "0.1.0" },
      );
      assert.equal(owner.directory, directory);
      assert.equal(owner.lockPath, lockPath);
      assert.equal(existsSync(owner.scratch), false);
      assert.deepEqual(result, { cases: [{ status: "diagnostic-only" }] });
    } finally {
      acquire.mockClear();
      await rm(root, { recursive: true, force: true });
    }
  },
);
