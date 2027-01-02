import { jest } from "@jest/globals";
import { createHash } from "node:crypto";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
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
      fixture.id === "foaf"
        ? { ...fixture, aliases: ["alias-former-id"] }
        : fixture.id === "obo-iceo"
          ? { ...fixture, aliases: ["alias-old-witness"] }
          : fixture,
    ),
  },
  resolveComparisonFixture: jest.fn((fixture, environment, prepare) =>
    fixtures.resolveComparisonFixture(
      {
        ...fixture,
        byteLength: Buffer.byteLength(fixture.id),
        sha256: createHash("sha256").update(fixture.id).digest("hex"),
      },
      environment,
      prepare,
    ),
  ),
}));
jest.unstable_mockModule("../owlapi-reference/comparison-oracle.mjs", () => ({
  ...java,
  admitReleasedClasspath: jest.fn(async () => ({ identity: {} })),
}));
const {
  printComparisonCommand,
  runComparison,
  runComparisonWorker,
  selectIsolatedInvocation,
} = await import("../owlapi-reference/compare-java-js.mjs");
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
    "alias-former-id",
    "--seed",
    "alias-former-id=" + file,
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

test("packed profile aliases select the canonical requests and keep witness restrictions", async () => {
  const { profileOptions, profileRequests } =
    await import("./profile-selection.mjs");
  const select = async (only, witness) => {
    const values = {
      consumer: tmpdir(),
      only,
      "iceo-witness-output-mib": witness,
    };
    return profileRequests(values, undefined, profileOptions(values));
  };
  const expected = await select("foaf");
  expect(expected.map(({ fixture }) => fixture)).toEqual(["foaf", "foaf"]);
  expect(await select("alias-former-id")).toEqual(expected);
  expect(await select("alias-old-witness", "1")).toEqual(
    await select("obo-iceo", "1"),
  );
  await expect(select("", "1")).rejects.toThrow(/nonempty profile IDs/u);
  for (const only of ["alias-former-id", "alias-old-witness,obo-iceo"])
    await expect(select(only, "1")).rejects.toThrow(
      "requires --consumer and --only",
    );
});

test("format preparation keeps report aliases separate from verified offline seeds", async () => {
  const cacheDirectory = await mkdtemp(join(tmpdir(), "format-prepare-"));
  const localSeeds = new Map();
  const prepare = (name) =>
    runComparison(
      { action: "prepare", suite: "format-performance", input: ["functional"] },
      {
        cacheDirectory,
        outputDirectory: join(cacheDirectory, name),
        localSeeds,
        offline: true,
      },
    );
  try {
    for (const { id, benchmarkId } of fixtures.admitBenchmarkFixtures()) {
      const file = join(cacheDirectory, id);
      await writeFile(file, id);
      localSeeds.set(benchmarkId, file);
    }
    const file = localSeeds.get("real-small-sosa");
    await writeFile(file, "oops");
    await expect(prepare("wrong")).rejects.toThrow("wrong digest for sosa");
    await expect(access(join(cacheDirectory, "wrong"))).rejects.toMatchObject({
      code: "ENOENT",
    });
    await writeFile(file, "sosa");
    const cold = await prepare("empty");
    expect(cold.fixtures[0].id).toBe("real-small-sosa");
    await writeFile(file, "oops");
    expect(await prepare("cached")).toEqual(cold);
    localSeeds.set("sosa", file);
    await expect(prepare("duplicate")).rejects.toThrow("one --seed");
    await expect(
      access(join(cacheDirectory, "duplicate")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  } finally {
    await rm(cacheDirectory, { recursive: true, force: true });
  }
});

test.each(["list", "prepare"])(
  "isolated %s refuses unresolved imports and unsuccessful engines before acquisition",
  async (action) => {
    const request = {
      action,
      loadOnly: true,
      scenario: "direct-load",
      input: ["gleif-lei/00"],
      imports: "mapped",
      profile: "java-owlapi-5.5.1",
      parsingMode: "strict",
    };
    const { resolveComparisonFixture } =
      await import("../owlapi-reference/comparison-fixtures.mjs");
    const { admitReleasedClasspath } =
      await import("../owlapi-reference/comparison-oracle.mjs");
    resolveComparisonFixture.mockClear();
    admitReleasedClasspath.mockClear();
    const options = { offline: true };
    await expect(runComparison(request, options)).rejects.toThrow(
      /Missing mapped import/,
    );
    await expect(
      runComparison(
        {
          ...request,
          input: ["w3c-skos"],
          imports: "recorded",
          profile: "normative-v1",
          loadEngine: "js",
        },
        options,
      ),
    ).rejects.toThrow(/successful load/);
    expect(resolveComparisonFixture).not.toHaveBeenCalled();
    expect(admitReleasedClasspath).not.toHaveBeenCalled();
  },
);

test.each([
  ["ontovibe", "mapped", "java-owlapi-5.5.1"],
  ["w3c-skos", "recorded", "normative-v1"],
])(
  "isolated list and offline preparation bind the dispatched %s case",
  async (input, imports, profile) => {
    const request = {
      input: [input],
      imports,
      profile,
      parsingMode: "strict",
      loadOnly: true,
      scenario: "direct-load",
      loadEngine: "java",
    };
    const {
      entries: [entry],
    } = await selectIsolatedInvocation(
      { ...request, action: "run" },
      { envelopeName: "standard" },
    );
    const { caseId, definition } = entry;
    const semantic = { ...request, loadOnly: undefined, loadEngine: undefined };
    const [original] = comparisonCases(semantic);
    expect(caseId).not.toBe(original.caseId);
    if (imports === "mapped")
      expect(definition.requiredImportClosure).toHaveLength(2);
    else expect(entry.behaviorControl.caseId).toBe(original.caseId);
    const listed = await runComparison({ ...request, action: "list" });
    expect(listed.cases).toEqual([{ caseId, ...definition }]);
    const ordinary = await runComparison({ ...semantic, action: "list" });
    expect(ordinary.cases).toEqual([
      { caseId: original.caseId, ...original.definition },
    ]);
    const cacheDirectory = await mkdtemp(join(tmpdir(), "isolated-prepare-"));
    const localSeeds = new Map();
    try {
      for (const { id } of [
        entry.input,
        ...entry.imports.map(([, member]) => member),
      ]) {
        const file = join(cacheDirectory, String(localSeeds.size));
        await writeFile(file, id);
        localSeeds.set(id, file);
      }
      const prepared = await runComparison(
        { ...request, action: "prepare" },
        { cacheDirectory, localSeeds, offline: true },
      );
      expect(prepared.cases).toEqual([{ input, caseId, status: "prepared" }]);
    } finally {
      await rm(cacheDirectory, { recursive: true, force: true });
    }
  },
);

test.each(["list", "prepare"])(
  "public %s refuses a missing mapped import before acquisition",
  async (action) => {
    const catalogue = structuredClone(fixtures.comparisonCatalogue);
    catalogue.fixtures = catalogue.fixtures.filter(
      ({ id }) => id !== "ontovibe-imported",
    );
    await expect(
      runComparison(
        {
          action,
          suite: "paired-corpus",
          input: "ontovibe",
          measurements: ["performance"],
        },
        { catalogue, offline: true },
      ),
    ).rejects.toThrow("Missing mapped import ontovibe-imported");
  },
);

test.each(["w3c-time-gregorian", "ontovibe"])(
  "focused preparation caches %s and the separate policy controls and their imports offline",
  checkPreparation,
);

async function checkPreparation(input) {
  const request = {
    action: "prepare",
    suite: "paired-corpus",
    scenario: "direct-load",
    input,
    profile: "normative-v1",
    parsingMode: "compatible",
    measurements: ["performance"],
  };
  const { selected, catalogue } = await selectBlockControls();
  const documents = ({ input, imports }) => [
    input,
    ...imports.map(([, member]) => member),
  ];
  const { publicBlockSelection } = await import("./block-host.mjs");
  const { entries } = publicBlockSelection(
    { ...request, action: "run" },
    { candidateDirectory: tmpdir() },
  );
  const listed = await runComparison({ ...request, action: "list" });
  expect(listed.cases).toEqual(
    entries.map(({ caseId, definition }) => ({ caseId, ...definition })),
  );
  const requested = entries.flatMap(documents);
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
    expect(ordinary.cases[0].caseId).toBe(
      comparisonCases({ ...request, measurements: undefined })[0].caseId,
    );
    expect(prepared.cases).toEqual([
      { input, caseId: entries[0].caseId, status: "prepared" },
    ]);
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
}
