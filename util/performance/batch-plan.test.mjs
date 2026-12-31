import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import {
  access,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  comparisonIdentity,
  sha256,
} from "../owlapi-reference/comparison-evidence.mjs";
import { readConsumerControls } from "./runtime-index.mjs";
import * as oracle from "../owlapi-reference/comparison-oracle.mjs";

const first = "manager.createOWLOntologyManager";
const second = "model.IRI.create";
const selection = {
  test: "api.batch",
  fixture: [second, first],
  "syntax-count": "2",
  "import-closure-count": "2",
  warmups: "0",
  repetitions: "1",
};
const js = { ...selection, profile: ["normative-v1"], archive: "local.tgz" };
const java = {
  ...selection,
  source: "java-release",
  "java-home": tmpdir(),
  "maven-directory": tmpdir(),
};
const native = {
  version: oracle.oracleVersion,
  lockSha256: "a".repeat(64),
  jars: Array.from({ length: 64 }, (_, i) => ({ repositoryPath: String(i) })),
};
const jdk = { version: "test" };
const reference = jest.fn(async () => ({ oracle: native, jdk }));
jest.unstable_mockModule("../owlapi-reference/comparison-oracle.mjs", () => ({
  ...oracle,
  admitBenchmarkReference: reference,
}));
const install = jest.fn(async ({ source }, scratch) => {
  const consumerDirectory = join(scratch, "consumer");
  const packageDirectory = join(consumerDirectory, "node_modules", "owlapi");
  await mkdir(packageDirectory, { recursive: true });
  await writeFile(join(scratch, "package.tgz"), "archive");
  await writeFile(join(packageDirectory, "index.js"), "stub");
  for (const file of [
    "package.json",
    "package-lock.json",
    "node_modules/.package-lock.json",
  ])
    await writeFile(join(consumerDirectory, file), "{}");
  const installed = comparisonIdentity([
    ["node_modules/owlapi/index.js", sha256("stub")],
  ]);
  return {
    identity: {
      name: "@hadden-industries/owlapi",
      source,
      version: "0.1.0",
      archive: sha256("archive"),
      installed,
      dependencies: [],
    },
    consumerDirectory,
    packageDirectory,
    controlDigest: (await readConsumerControls(consumerDirectory)).digest,
    runtimeEdges: [],
    verify: async () => installed,
  };
});
jest.unstable_mockModule("./subject.mjs", () => ({ installSubject: install }));
for (const path of ["../../index.js", "./runner.mjs"])
  jest.unstable_mockModule(path, () => {
    throw Error("Unexpected runtime import: " + path);
  });
for (const name of ["api", "io"])
  jest.unstable_mockModule(`../verify-benchmark-${name}-semantics.mjs`, () => {
    throw Error("Unexpected correctness harness");
  });
const {
  planBatchTrial,
  verifyBatchTrial,
  batchFixtures,
  batchJavaEnvironment,
} = await import("./batch-plan.mjs");
const { performanceCommand } = await import("./cli.mjs");
const { planDigest } = await import("./records.mjs");
const { benchmarkPolicy, measurementMethod } = await import("./plan.mjs");
let scratch;
beforeEach(async () => {
  jest.clearAllMocks();
  scratch = await realpath(await mkdtemp(join(tmpdir(), "batch-plan-")));
});
afterEach(async () => rm(scratch, { recursive: true, force: true }));

test("refuse mixed subjects, duplicate groups and invalid counts before acquisition", async () => {
  for (const options of [
    { ...js, profile: [] },
    { ...js, profile: ["normative-v1", "normative-v1"] },
    { ...js, profile: ["wrong"] },
    { ...js, fixture: [first, first] },
    { ...js, fixture: [] },
    { ...js, fixture: ["unknown"] },
    { ...js, warmups: "-1" },
    { ...js, repetitions: "0" },
    { ...js, "syntax-count": "5000000" },
    { ...js, "import-closure-count": "10001" },
    { ...js, version: "0.1.0" },
    { ...js, source: "checkout" },
    { ...js, rounds: "1" },
    { ...java, profile: js.profile },
    { ...java, "java-home": "relative" },
    { ...java, warmups: "2147483648" },
  ])
    await expect(planBatchTrial(options, scratch)).rejects.toThrow();
  expect(install).not.toHaveBeenCalled();
  expect(reference).not.toHaveBeenCalled();
});

// Generated independently with the pre-migration generator at 1e5f3815.
const definition = {
  workloadIds: [first, second],
  syntaxCount: 2,
  importClosureCount: 2,
  warmupCount: 0,
  runCount: 1,
  fixtureSha256:
    "3d821ebba5c97991c44147d084ec02eba550c520dcbf1061293b3cc0115b2be5",
  timeoutMs: 120_000,
};

function command(...args) {
  return performanceCommand(
    ["measure", "--directory", join(scratch, "runs"), ...args],
    join(scratch, "lock.sqlite"),
  );
}

const group = [
  "--test",
  "api.batch",
  "--fixture",
  second,
  "--fixture",
  first,
  "--syntax-count",
  "2",
  "--import-closure-count",
  "2",
  "--warmups",
  "0",
  "--repetitions",
  "1",
];

test.each([
  ["java-release", "--java-home", tmpdir(), "--maven-directory", tmpdir()],
  ["archive", "--archive", "local.tgz", "--profile", "normative-v1"],
  ["npm", "--version", "0.1.0", "--profile", "normative-v1"],
])(
  "CLI previews %s without runtime imports or private handoff data",
  async (source, ...options) => {
    const result = await command(
      "--dry-run",
      ...group,
      "--source",
      source,
      ...options,
    );
    const { plan, cases } = result;
    const isJava = source === "java-release";
    const engine = isJava ? "java" : "javascript";
    expect(plan).toMatchObject({
      protocol: "api-batch/1",
      engine,
      packages: [{ source }],
    });
    expect(cases).toEqual([
      {
        t: "case",
        n: 1,
        share: 1,
        definition: {
          ...definition,
          engine,
          ...(!isJava && {
            behaviorProfileId: "normative-v1",
            node: process.version,
            gc: typeof globalThis.gc === "function",
          }),
        },
      },
    ]);
    expect(result).toStrictEqual({
      plan,
      cases,
      digest: planDigest(plan, cases),
    });
    expect(install).toHaveBeenCalledTimes(isJava ? 0 : 1);
    expect(reference).toHaveBeenCalledTimes(isJava ? 1 : 0);
    const [[, directory]] = (isJava ? reference : install).mock.calls;
    expect(JSON.stringify(result)).not.toContain("owlapi-measure-");
    for (const path of [directory, join(scratch, "runs")])
      await expect(access(path)).rejects.toMatchObject({ code: "ENOENT" });
  },
  30_000,
);

test("CLI refuses live or mixed batch requests before admission", async () => {
  const archive = ["--source", "archive", "--archive", "local.tgz"];
  const profile = ["--profile", "normative-v1"];
  await expect(command(...group, ...archive, ...profile)).rejects.toThrow(
    /require --dry-run/u,
  );
  for (const extra of [
    ["--like", "unused"],
    ["--rounds", "1"],
    ["--cache", scratch],
    ["--metric", "both"],
    ["--java-home", scratch],
  ])
    await expect(
      command("--dry-run", ...group, ...archive, ...profile, ...extra),
    ).rejects.toThrow("Expected api.batch options");
  await expect(command("--dry-run", ...group, ...archive)).rejects.toThrow(
    "Expected one explicit --profile",
  );
  await expect(
    command("--dry-run", ...group, "--archive", "local.tgz", ...profile),
  ).rejects.toThrow("require --source");
  for (const protocol of ["ontology.load", "parser.program"])
    await expect(
      command("--dry-run", "--test", protocol, "--warmups", "0"),
    ).rejects.toThrow("requires --test api.batch");
  expect(install).not.toHaveBeenCalled();
  expect(reference).not.toHaveBeenCalled();
}, 30_000);

test("ordered native Java suite has no JS subject or profile and verifies the original imports", async () => {
  const method = await measurementMethod();
  const { plan, cases, requests, subject } = await planBatchTrial(
    java,
    scratch,
    method,
  );
  expect(install).not.toHaveBeenCalled();
  expect(plan).toEqual({
    t: "plan",
    schema: 3,
    protocol: "api-batch/1",
    engine: "java",
    mode: "standalone",
    envelope: "standard",
    packages: [
      {
        source: "java-release",
        version: oracle.oracleVersion,
        lockSha256: native.lockSha256,
        jars: 64,
        orderedIdentity: comparisonIdentity(native),
        jdkSha256: comparisonIdentity(jdk),
        maxHeapMiB: 2048,
      },
    ],
    rounds: 1,
    shares: 1,
    ...method,
    ...(await benchmarkPolicy()),
  });
  expect(cases).toEqual([
    {
      t: "case",
      n: 1,
      share: 1,
      definition: { ...definition, engine: "java" },
    },
  ]);
  const request = JSON.parse(JSON.stringify({ plan, cases, requests }));
  expect(await batchJavaEnvironment(request)).toMatchObject({
    javaHome: tmpdir(),
    mavenDirectory: tmpdir(),
    javaHeapMiB: 2048,
  });
  expect(await subject.verify()).toBe(subject.identity.orderedIdentity);
  const reversed = JSON.parse(JSON.stringify(request));
  reversed.cases[0].definition.workloadIds.reverse();
  await expect(verifyBatchTrial(reversed)).rejects.toThrow(
    "Batch inputs changed",
  );
  reference.mockResolvedValueOnce({
    oracle: native,
    jdk: { version: "changed" },
  });
  await expect(verifyBatchTrial(request)).rejects.toThrow("Batch plan changed");
  reference.mockResolvedValueOnce({
    oracle: { ...native, jars: native.jars.toReversed() },
    jdk,
  });
  await expect(verifyBatchTrial(request)).rejects.toThrow("Batch plan changed");
  await writeFile(join(scratch, "fixtures", "import-1.ofn"), "different");
  await expect(verifyBatchTrial(request)).rejects.toThrow(
    "Benchmark import fixture",
  );
}, 30_000);

test("refuse a substituted Java classpath before observing a JDK", async () => {
  reference.mockImplementationOnce(oracle.admitBenchmarkReference);
  const jar = join(scratch, "net/sourceforge/owlapi/owlapi-distribution/5.5.1");
  await mkdir(jar, { recursive: true });
  await writeFile(join(jar, "owlapi-distribution-5.5.1.jar"), "wrong");
  await expect(
    planBatchTrial({ ...java, "maven-directory": scratch }, scratch),
  ).rejects.toThrow("wrong type or length");
}, 30_000);

test.each(["archive", "npm"])(
  "one JS profile through %s without Java, rechecked after handoff",
  async (source) => {
    const values =
      source === "archive"
        ? js
        : { ...selection, source, version: "0.1.0", profile: js.profile };
    const { plan, cases, requests, subject } = await planBatchTrial(
      values,
      scratch,
    );
    expect(install).toHaveBeenCalledWith(
      expect.objectContaining({
        source,
        archive: values.archive,
        version: values.version,
      }),
      scratch,
    );
    expect(reference).not.toHaveBeenCalled();
    expect(cases).toEqual([
      {
        t: "case",
        n: 1,
        share: 1,
        definition: {
          ...definition,
          engine: "javascript",
          behaviorProfileId: "normative-v1",
          node: process.version,
          gc: typeof globalThis.gc === "function",
        },
      },
    ]);
    const request = JSON.parse(
      JSON.stringify({ plan, cases, requests, ...subject }),
    );
    expect(await subject.verify(request)).toBe(subject.identity.installed);
    expect(await verifyBatchTrial(request)).toBe(subject.identity.installed);
    const invalid = structuredClone(request);
    invalid.cases[0].definition.workloadIds.push(first);
    await expect(verifyBatchTrial(invalid)).rejects.toThrow(/duplicate/);
    const substituted = structuredClone(request);
    substituted.requests[0].scratch = join(scratch, "other");
    await expect(subject.verify(substituted)).rejects.toThrow(
      "Batch handoff changed",
    );
    await expect(
      verifyBatchTrial({ ...request, runtimeEdges: [{}] }),
    ).rejects.toThrow("binding changed");
    await expect(
      verifyBatchTrial({
        ...request,
        plan: { ...plan, harness: "0".repeat(64) },
      }),
    ).rejects.toThrow("Batch plan changed");
    request.cases[0].definition.runCount++;
    await expect(subject.verify(request)).rejects.toThrow("Batch plan changed");
    await expect(verifyBatchTrial(request)).rejects.toThrow(
      "Batch inputs changed",
    );
    request.cases[0].definition.runCount--;
    await writeFile(
      join(batchFixtures(request).fixturesDir, "functional.txt"),
      "wrong",
    );
    await expect(verifyBatchTrial(request)).rejects.toThrow("fixture differs");
    await writeFile(join(subject.packageDirectory, "index.js"), "changed");
    await expect(verifyBatchTrial(request)).rejects.toThrow(
      "Batch installation changed",
    );
  },
  30_000,
);
