import { jest } from "@jest/globals";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as fixtures from "../owlapi-reference/comparison-fixtures.mjs";
import * as java from "../owlapi-reference/comparison-oracle.mjs";

// Keep the real catalogue, control policy and resolver. Substitute tiny
// pinned originals at the byte boundary, without acquiring any public data.
jest.unstable_mockModule("../owlapi-reference/comparison-fixtures.mjs", () => ({
  ...fixtures,
  comparisonCatalogue: {
    ...fixtures.comparisonCatalogue,
    fixtures: fixtures.comparisonCatalogue.fixtures.map((fixture) =>
      fixture.id === "foaf" ? { ...fixture, aliases: ["former-id"] } : fixture,
    ),
  },
  resolveComparisonFixture: (fixture, environment, prepare) =>
    fixtures.resolveComparisonFixture(
      {
        ...fixture,
        byteLength: Buffer.byteLength(fixture.id),
        sha256: createHash("sha256").update(fixture.id).digest("hex"),
      },
      environment,
      prepare,
    ),
}));
jest.unstable_mockModule("../owlapi-reference/comparison-oracle.mjs", () => ({
  ...java,
  admitReleasedClasspath: async () => ({ identity: {} }),
}));
const { printComparisonCommand, runComparison, runComparisonWorker } =
  await import("../owlapi-reference/compare-java-js.mjs");
const { comparisonCases } =
  await import("../owlapi-reference/comparison-cases.mjs");
const { selectBlockControls } = await import("./block-plan.mjs");
const { resolveLoads } = await import("./plan.mjs");

test("prepare binds --seed aliases before acquisition and rejects duplicate inputs", async () => {
  const cache = await mkdtemp(join(tmpdir(), "owlapi-seed-command-"));
  const file = join(cache, "seed");
  const args = [
    "prepare",
    "--offline",
    "--cache",
    cache,
    "--suite",
    "paired-corpus",
    "--profile",
    "normative-v1",
    "--input",
    "former-id",
    "--seed",
    "former-id=" + file,
  ];
  const previous = process.exitCode;
  const stdout = jest.spyOn(process.stdout, "write").mockReturnValue(true);
  const stderr = jest.spyOn(process.stderr, "write").mockReturnValue(true);
  try {
    await writeFile(file, "foaf");
    await printComparisonCommand([...args, "--seed", "foaf=" + file]);
    expect(stderr).toHaveBeenCalledWith("Use one --seed ID=PATH per input\n");
    expect(stdout).not.toHaveBeenCalled();
    await writeFile(file, "oops");
    await printComparisonCommand(args);
    expect(JSON.parse(stdout.mock.calls[0][0]).cases[0].message).toContain(
      "wrong digest for foaf",
    );
    stdout.mockClear();
    await writeFile(file, "foaf");
    process.exitCode = 0;
    await printComparisonCommand(args);
    expect(process.exitCode).toBe(0);
    expect(JSON.parse(stdout.mock.calls[0][0]).cases).toEqual([
      expect.objectContaining({ input: "foaf", status: "prepared" }),
    ]);
  } finally {
    stdout.mockRestore();
    stderr.mockRestore();
    process.exitCode = previous;
    await rm(cache, { recursive: true, force: true });
  }
});

test("focused preparation caches the separate policy controls and their imports offline", async () => {
  const request = {
    action: "prepare",
    suite: "paired-corpus",
    scenario: "direct-load",
    input: "w3c-time-gregorian",
    profile: "normative-v1",
    parsingMode: "compatible",
    measurements: ["performance"],
  };
  const { selected, catalogue } = await selectBlockControls();
  const documents = ({ input, imports }) => [
    input,
    ...imports.map(([, member]) => member),
  ];
  const requested = comparisonCases(request).flatMap(documents);
  const controls = selected.flatMap(({ entry }) => documents(entry));
  const missing = selected
    .flatMap(({ entry }) => entry.imports.map(([, member]) => member))
    .find(({ id }) => !requested.some((item) => item.id === id));
  const cacheDirectory = await mkdtemp(join(tmpdir(), "block-prepare-"));
  const localSeeds = new Map();
  const fetchImpl = jest.fn(() => {
    throw Error("Unexpected acquisition");
  });
  const options = { cacheDirectory, localSeeds, offline: true, fetchImpl };
  const fetch = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  try {
    for (const { id } of [...requested, ...controls]) {
      if (localSeeds.has(id)) continue;
      const file = join(cacheDirectory, String(localSeeds.size));
      await writeFile(file, id);
      localSeeds.set(id, file);
    }
    const path = join(cacheDirectory, "request.json");
    for (const action of ["prepare", "verify", "run"]) {
      await writeFile(
        path,
        JSON.stringify({ request: { ...request, action }, environment: {} }),
      );
      await expect(
        runComparisonWorker("--protected-java-rdf-load", path),
      ).rejects.toThrow(
        action === "run" ? "comparison block" : "Windows memory job",
      );
    }
    const seed = localSeeds.get(missing.id);
    localSeeds.delete(missing.id);
    const ordinary = await runComparison(
      { ...request, measurements: undefined },
      options,
    );
    expect(ordinary.cases).toEqual([
      expect.objectContaining({ input: request.input, status: "prepared" }),
    ]);
    await expect(runComparison(request, options)).rejects.toThrow(
      "offline cache",
    );
    await expect(
      resolveLoads(selected, catalogue, cacheDirectory, false, options),
    ).rejects.toThrow("Missing verified offline object");
    localSeeds.set(missing.id, seed);
    const seeded = await resolveLoads(
      selected,
      catalogue,
      cacheDirectory,
      false,
      { localSeeds: [...localSeeds] },
    );
    expect(
      seeded.flatMap(({ imports }) => imports.map(({ path }) => path)),
    ).toContain(seed);
    const prepared = await runComparison(request, options);
    expect(prepared.cases).toEqual(ordinary.cases);
    const cached = await resolveLoads(
      selected,
      catalogue,
      cacheDirectory,
      false,
    );
    expect(cached).toHaveLength(selected.length);
    expect(fetchImpl).not.toHaveBeenCalled();
  } finally {
    globalThis.fetch = fetch;
    await rm(cacheDirectory, { recursive: true, force: true });
  }
});
