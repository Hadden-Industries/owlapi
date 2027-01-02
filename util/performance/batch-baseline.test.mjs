import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { batchJavaValues } from "./batch-plan.mjs";
import fixtures from "../generate-owlapi-benchmark-fixtures.cjs";
import {
  BENCHMARK_DEFINITIONS,
  loadJavaBaseline,
} from "../benchmark-owlapi-java-parity.mjs";
import { oracleVersion } from "../owlapi-reference/comparison-oracle.mjs";
import { resolveComparisonMemory } from "../owlapi-reference/comparison-envelopes.mjs";

const roster = BENCHMARK_DEFINITIONS.map(({ id }) => id);
const [first, second] = roster;
const jdk = { version: "21" };
const oracle = { version: oracleVersion, lockSha256: "lock" };
const parameters = {
  syntaxCount: 100,
  importClosureCount: 8,
  warmupCount: 2,
  runCount: 5,
};
const subject = { version: oracleVersion, lockSha256: oracle.lockSha256 };
const settings = {
  engine: "java",
  ...parameters,
  timeoutMs: 120_000,
  fixtureSha256: "fixture",
};
const admission = { oracle, jdk, javaVmName: "Native VM" };
const admit = jest.fn(async () => admission);
const measure = jest.fn(async () => ({
  run: "20261231T000000Z-aaaaaaaa",
  sha256: "seal",
}));
const plan = jest.fn(async ({ fixture }, scratch) => ({
  plan: { packages: [subject] },
  requests: [{ scratch }],
  cases: [{ definition: { ...settings, workloadIds: fixture } }],
  subject: { verify: jest.fn() },
}));
const addedRow = {
  id: second,
  verificationCount: 19,
  median: { wallMs: 1, retainedHeapDeltaBytes: 512 },
};
const replay = jest.fn(async () => ({ results: [addedRow] }));
jest.unstable_mockModule("../owlapi-reference/comparison-oracle.mjs", () => ({
  oracleVersion,
  admitBenchmarkReference: admit,
}));
jest.unstable_mockModule("./batch-plan.mjs", () => ({
  batchJavaValues,
  batchTimeoutMs: 120_000,
  planBatchTrial: plan,
}));
jest.unstable_mockModule("./batch-reader.mjs", () => ({
  readBatchSelection: async (directory, links, cold, reference) =>
    Promise.all(
      links.map(async (link) => ({
        record: {
          plan: { packages: [subject] },
          run: {
            environment: { platform: process.platform, arch: process.arch },
          },
        },
        suite: {
          javaVersion: jdk.version,
          owlapiVersion: oracleVersion,
          ...(await replay(directory, { ...link, ...reference })),
        },
      })),
    ),
}));
jest.unstable_mockModule("./records.mjs", () => ({
  planDigest: () => "digest",
}));
jest.unstable_mockModule("./plan.mjs", () => ({
  releasedJavaIdentity: () => subject,
}));
jest.unstable_mockModule("./runner.mjs", () => ({ measureRun: measure }));
const {
  prepareBaseline,
  withBaselineLock,
  readFrozenBaseline,
  readSelectedBaseline,
} = await import("./batch-baseline.mjs");

let root, path, index;
const retained = {
  id: first,
  verificationCount: 17,
  median: { wallMs: 0, retainedHeapDeltaBytes: -512 },
};
// json-identity-contract: bytes; owner: Java batch baseline; reason: The original seed file must remain byte-identical after replay or update.
const seed = JSON.stringify({
  owlapiRelease: "5.5.1",
  parameters,
  fixtureGeneratorVersion: fixtures.GENERATOR_VERSION,
  provenance: { jdk, classpathLockSha256: "lock" },
  environment: {
    javaVersion: jdk.version,
    javaVmName: admission.javaVmName,
    owlapiVersion: oracleVersion,
    platform: process.platform + "-" + process.arch,
  },
  results: [retained],
});
beforeEach(async () => {
  jest.clearAllMocks();
  root = await mkdtemp(join(tmpdir(), "baseline-test-"));
  path = join(root, "seed.json");
  index = path + ".runs.json";
  await writeFile(path, seed);
});
afterEach(() => rm(root, { force: true, recursive: true }));

function run(
  mode = "missing",
  fail = false,
  implicit = false,
  { intent, fixture = [first, second], tools } = {},
) {
  return withBaselineLock(path, implicit, async (update) => {
    const view = await prepareBaseline(update, {
      mode,
      intent,
      options: { fixture: mode === "refresh" ? roster : fixture },
      environment: {
        javaHome: root,
        mavenDirectory: root,
        benchmarkParameters: parameters,
        ...intent?.options,
        ...tools,
      },
      fixtureSha256: "fixture",
      scratch: await mkdtemp(join(root, "session-")),
      shared: { directory: root },
    });
    if (fail) throw Error("Sibling failed");
    return view;
  });
}

test("implicit missing reuses pinned Git rows without materializing or rewriting the seed", async () => {
  path = join(root, "absent.json");
  const frozen = await readFrozenBaseline({ directory: root });
  const view = await run("missing", false, true);
  expect(view).toEqual(frozen);
  expect(measure).not.toHaveBeenCalled();
  await expect(readFile(path)).rejects.toMatchObject({ code: "ENOENT" });
  await expect(readFile(path + ".runs.json")).rejects.toMatchObject({
    code: "ENOENT",
  });
  await writeFile(path, seed);
  expect(
    await readSelectedBaseline({
      path,
      implicit: true,
      directory: root,
      digest: view.baseline,
    }),
  ).toEqual(frozen.javaSuite);
});

test("grouped baseline replay requires original intent even for numerically identical limits", async () => {
  const options = {
    memoryBudgetMiB: 4096,
    nodeHeapMiB: 2048,
    javaHeapMiB: 2048,
  };
  const memory = await resolveComparisonMemory(
    { suite: "api-benchmarks" },
    options,
    roster,
  );
  const javaSha256 = "a".repeat(64);
  const stub = plan.getMockImplementation();
  plan.mockImplementationOnce(async (...args) => {
    const trial = await stub(...args);
    trial.plan.comparisonMemory = args[3].memory;
    return trial;
  });
  measure.mockResolvedValueOnce({
    ...(await measure.getMockImplementation()()),
    javaSha256,
  });
  const tools = {
    javaSelection: "25.0.5+1.2",
    classpathFile: join(root, "explicit"),
    mavenDirectory: undefined,
  };
  const view = await run("missing", false, false, {
    intent: { options, memory },
    tools,
  });
  expect(admit.mock.calls[0][0]).toMatchObject(tools);
  expect(plan.mock.calls[0][0]).toMatchObject({
    "java-home": root,
    "java-selection": tools.javaSelection,
    "classpath-file": tools.classpathFile,
  });
  expect(plan.mock.calls[0][0]).not.toHaveProperty("maven-directory");
  const read = (memoryOptions) =>
    readSelectedBaseline({
      path,
      directory: root,
      digest: view.baseline,
      parameters,
      fixtureSha256: "fixture",
      reference: admission,
      memoryOptions,
    });
  expect(await read(options)).toEqual(view.javaSuite);
  expect(replay.mock.lastCall[1]).toMatchObject({
    javaSha256,
    javaVmName: admission.javaVmName,
  });
  await expect(read(undefined)).rejects.toThrow("Different baseline limits");
  await expect(read({ envelopeName: "standard" })).rejects.toThrow(
    "original request",
  );
  await expect(read({})).rejects.toThrow("original request");
  expect(await readFrozenBaseline({ path, directory: root })).toEqual(view);
});

test("missing rechecks retained summaries before filling an absent sibling", async () => {
  const damaged = JSON.parse(seed);
  damaged.results[0].median = null;
  await writeFile(path, JSON.stringify(damaged));
  await expect(run()).rejects.toThrow("Invalid timing samples for " + first);
  expect(plan).not.toHaveBeenCalled();
  expect(measure).not.toHaveBeenCalled();
  await expect(readFile(index)).rejects.toMatchObject({ code: "ENOENT" });
});

test.each(["seed", "extension"])(
  "a pinned %s is valid for missing but cannot prove a refresh",
  async (kind) => {
    const view =
      kind === "seed"
        ? await readFrozenBaseline({ path, directory: root })
        : await run();
    const selection = {
      path,
      directory: root,
      digest: view.baseline,
      parameters,
      fixtureSha256: "fixture",
      reference: admission,
    };
    expect(
      await readSelectedBaseline({ ...selection, mode: "missing" }),
    ).toEqual(view.javaSuite);
    await expect(
      readSelectedBaseline({ ...selection, mode: "refresh" }),
    ).rejects.toThrow("Refresh requires a seedless Java snapshot");
  },
);

test("missing measures only absent rows and reopens every seal", async () => {
  const view = await run();
  expect(plan.mock.calls[0][0].fixture).toEqual([second]);
  expect(view.javaSuite.results).toEqual([retained, addedRow]);
  expect(await readFile(path, "utf8")).toBe(seed);
  const bytes = await readFile(index, "utf8");
  expect(bytes).not.toContain("verificationCount");
  expect(JSON.parse(bytes).digest).toBe(view.baseline);
  expect(await readFrozenBaseline({ path, directory: root })).toEqual(view);
  expect(
    await readSelectedBaseline({
      path,
      directory: root,
      digest: view.baseline,
      parameters,
      fixtureSha256: "fixture",
      reference: admission,
    }),
  ).toEqual(view.javaSuite);
  await expect(
    readSelectedBaseline({
      path,
      directory: root,
      digest: view.baseline,
      parameters,
      fixtureSha256: "wrong",
      reference: admission,
    }),
  ).rejects.toThrow("metadata");
  expect(await run()).toEqual(view);
  expect(measure).toHaveBeenCalledTimes(1);
  replay.mockRejectedValueOnce(Error("Changed seal"));
  await expect(run()).rejects.toThrow("Changed seal");
  expect(await readFile(index, "utf8")).toBe(bytes);
});

test("only the missing public API group is acquired and all retained medians survive replay", async () => {
  const absent = "formats.RDFXMLDocumentFormat.prefixes";
  const retainedRows = loadJavaBaseline().results.filter(
    ({ id }) => id !== absent,
  );
  expect(retainedRows).toHaveLength(roster.length - 1);
  // json-identity-contract: bytes; owner: Java batch baseline; reason: Adding a link must preserve every byte of the partial seed.
  const bytes = JSON.stringify({ ...JSON.parse(seed), results: retainedRows });
  await writeFile(path, bytes);
  const added = {
    id: absent,
    verificationCount: 3200,
    firstUseWallMs: 4.5,
    median: { wallMs: 0.75, retainedHeapDeltaBytes: 512000 },
  };
  const expected = [...retainedRows, added];
  for (let i = 0; i < 4; i++)
    replay.mockResolvedValueOnce({ results: [added] });
  const view = await run("missing", false, false, {
    fixture: ["manager.createOWLOntologyManager", absent],
  });
  expect(plan).toHaveBeenCalledTimes(1);
  expect(plan.mock.calls[0][0].fixture).toEqual([absent]);
  expect(measure).toHaveBeenCalledTimes(1);
  expect(measure.mock.calls[0][0].batchReceipt).toBe(true);
  expect(view.javaSuite.results).toEqual(expected);
  const receipt = { path, directory: root, digest: view.baseline };
  const frozen = await readFrozenBaseline(receipt);
  const selected = await readSelectedBaseline({
    ...receipt,
    implicit: false,
    parameters,
    fixtureSha256: "fixture",
    reference: admission,
  });
  expect(frozen.javaSuite.results).toEqual(expected);
  expect(selected.results).toEqual(expected);
  expect(await readFile(path, "utf8")).toBe(bytes);
});

test("refresh requires Java admission before planning or selecting any rows", async () => {
  admit.mockRejectedValueOnce(Error("Unverified Java runtime"));
  await expect(run("refresh")).rejects.toThrow("Unverified Java runtime");
  expect(plan).not.toHaveBeenCalled();
  expect(measure).not.toHaveBeenCalled();
  await expect(readFile(index)).rejects.toMatchObject({ code: "ENOENT" });
  expect(await readFile(path, "utf8")).toBe(seed);
});

test("refresh selects every group and never merges the seed", async () => {
  const results = roster.map((id) => ({ id, verificationCount: 3 }));
  replay.mockResolvedValueOnce({ results }).mockResolvedValueOnce({ results });
  const javaSha256 = "b".repeat(64);
  measure.mockResolvedValueOnce({
    ...(await measure.getMockImplementation()()),
    javaSha256,
  });
  const view = await run("refresh");
  expect(view.javaSuite.results).toEqual(results);
  expect(replay.mock.lastCall[1]).toMatchObject({
    javaSha256,
    javaVmName: admission.javaVmName,
  });
  expect(plan.mock.calls[0][0].fixture).toEqual(roster);
  const { digest } = JSON.parse(await readFile(index, "utf8"));
  expect(
    JSON.parse(await readFile(path + ".runs." + digest + ".json", "utf8")).seed,
  ).toBeNull();
  replay.mockResolvedValueOnce({ results });
  expect(
    await readSelectedBaseline({
      path,
      directory: root,
      digest,
      mode: "refresh",
      parameters,
      fixtureSha256: "fixture",
      reference: admission,
    }),
  ).toEqual(view.javaSuite);
  expect(await readFile(path, "utf8")).toBe(seed);
});

test.each(["javaVersion", "owlapiVersion", "platform", "classpathLockSha256"])(
  "seedless frozen replay checks %s against the sealed suite without Java",
  async (key) => {
    const results = roster.map((id) => ({ id, verificationCount: 3 }));
    for (let i = 0; i < 4; i++) replay.mockResolvedValueOnce({ results });
    const view = await run("refresh");
    admit.mockClear();
    const read = () => readFrozenBaseline({ path, directory: root });
    expect(await read()).toEqual(view);
    const snapshot = JSON.parse(
      await readFile(path + ".runs." + view.baseline + ".json", "utf8"),
    );
    expect(snapshot.seed).toBeNull();
    if (key === "classpathLockSha256")
      snapshot.runtime.provenance[key] = "changed";
    else snapshot.runtime[key] = "changed";
    // json-identity-contract: bytes; owner: Java batch baseline; reason: The replacement pointer must hash exactly the altered snapshot bytes.
    const bytes = JSON.stringify(snapshot);
    const digest = createHash("sha256").update(bytes).digest("hex");
    await writeFile(path + ".runs." + digest + ".json", bytes);
    await writeFile(index, JSON.stringify({ schema: snapshot.schema, digest }));
    await expect(read()).rejects.toThrow("Different Java baseline " + key);
    expect(admit).not.toHaveBeenCalled();
  },
);

test("old digest reopens independently after refresh and corrupt links never select the seed", async () => {
  const original = await readFrozenBaseline({ path, directory: root });
  const view = await run();
  const results = roster.map((id) => ({ id, verificationCount: 5 }));
  replay.mockResolvedValueOnce({ results }).mockResolvedValueOnce({ results });
  await run("refresh");
  expect(
    await readFrozenBaseline({ path, directory: root, digest: view.baseline }),
  ).toEqual(view);
  expect(
    await readFrozenBaseline({
      path,
      directory: root,
      digest: original.baseline,
    }),
  ).toEqual(original);
  const { digest } = JSON.parse(await readFile(index, "utf8"));
  await writeFile(path + ".runs." + digest + ".json", "{}");
  await expect(readFrozenBaseline({ path, directory: root })).rejects.toThrow(
    "Changed Java baseline links",
  );
  await expect(run()).rejects.toThrow("Changed Java baseline links");
});

test("metadata, lock and late failure leave no new selection", async () => {
  admit.mockResolvedValueOnce({ ...admission, javaVmName: "Different VM" });
  await expect(run()).rejects.toThrow("javaVmName");
  await withBaselineLock(path, false, async (update) => {
    await expect(run()).rejects.toMatchObject({ code: "EEXIST" });
    update.commit = jest.fn();
  });
  expect(measure).not.toHaveBeenCalled();
  await expect(run("missing", true)).rejects.toThrow("Sibling failed");
  await expect(readFile(index)).rejects.toMatchObject({ code: "ENOENT" });
  expect(await readFile(path, "utf8")).toBe(seed);
});
