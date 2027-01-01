import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import {
  access,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  comparisonIdentity,
  sha256,
} from "../owlapi-reference/comparison-evidence.mjs";
import { readConsumerControls } from "./runtime-index.mjs";
import * as oracle from "../owlapi-reference/comparison-oracle.mjs";

const first = "manager.createOWLOntologyManager";
let scratch;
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
const jdk = { version: "21", runtime: "21+1", vendor: "Vendor" };
const javaVmName = "OpenJDK 64-Bit Server VM";
const reference = jest.fn(async () => ({ oracle: native, jdk, javaVmName }));

// Replace only the process and its native receipt. Replay uses the retained
// originals and the production direct-launch pin on both sides of the Job.
function javaTrial({ executionId, caseId, sampleId }, javaHeapMiB) {
  return async (retain) => {
    const { javaWorkerObservation } =
      await import("../owlapi-reference/comparison-java-handoff.mjs");
    const identity = { executionId, caseId, sampleId };
    const path = join(scratch, comparisonIdentity(identity));
    const pid = 123;
    const observer = javaWorkerObservation(path, {
      ...identity,
      jdk,
      javaVmName,
      javaHeapMiB,
    });
    const receipt = {
      ...identity,
      pid,
      ...jdk,
      vmVersion: jdk.runtime,
      javaVmName,
      maxHeapBytes: (javaHeapMiB ?? 512) * 1024 ** 2,
      runtimeMaxBytes: (javaHeapMiB ?? 512) * 1024 ** 2,
      initialHeapBytes: 64 * 1024 ** 2,
      collector: "G1",
      regionBytes: 1024 ** 2,
      disableExplicitGC: false,
      explicitGCInvokesConcurrent: false,
      options: javaHeapMiB ? ["-Xmx" + javaHeapMiB + "m"] : [],
    };
    await writeFile(path + "." + pid + ".jvm.json", JSON.stringify(receipt), {
      flag: "wx",
    });
    observer.onWorkerClose(pid);
    return observer.take((pin) => retain(path, pin));
  };
}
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
jest.unstable_mockModule("../../index.js", () => {
  throw Error("Unexpected checkout import");
});
const loadRunner = jest.fn(() => {
  throw Error("Unexpected runner import");
});
jest.unstable_mockModule("./runner.mjs", loadRunner);
for (const name of ["api", "io"])
  jest.unstable_mockModule(`../verify-benchmark-${name}-semantics.mjs`, () => {
    throw Error("Unexpected correctness harness");
  });
const benchmarks =
  await import("../owlapi-reference/comparison-benchmarks.mjs");
const semantics = jest.fn();
const cold = [];
jest.unstable_mockModule(
  "../owlapi-reference/comparison-benchmarks.mjs",
  () => ({
    ...benchmarks,
    runBenchmarkApiSemanticsComparison: semantics,
    async *prepareBenchmarkMemory({
      definitions,
      protocol,
      javaObservation,
      environment,
    }) {
      for (const turn of benchmarks.benchmarkMemoryTrials(
        definitions,
        protocol,
      )) {
        const js = turn.engine !== "java";
        yield {
          ...turn,
          ...(!js &&
            javaObservation && {
              takeJava: javaTrial(turn.identity, environment.javaHeapMiB),
            }),
          check: jest.fn(),
          launch: async () => {
            cold.push(turn.engine);
            return {
              kind: "sample",
              status: "completed",
              ...turn.identity,
              input: turn.input,
              verificationCount: 7,
              ...(js
                ? {
                    behaviorProfileId: turn.engine,
                    nodeVersion: process.version,
                  }
                : {
                    javaVersion: jdk.version,
                    owlapiVersion: oracle.oracleVersion,
                  }),
              checkpoints: ["before", "after"].map((phase) => ({
                phase,
                rssBytes: 100,
                peakRssBytes: 200,
                heapUsedBytes: 20,
                heapTotalBytes: 50,
                ...(js && { externalBytes: 10, arrayBufferBytes: 5 }),
              })),
            };
          },
        };
      }
    },
  }),
);
const {
  comparisonTrialPlanner,
  planBatchTrial,
  verifyBatchTrial,
  batchFixtures,
  batchJavaEnvironment,
  batchJobSettings,
} = await import("./batch-plan.mjs");
const { performanceCommand, batchSuiteCommand } = await import("./cli.mjs");
const { planDigest } = await import("./records.mjs");
const { benchmarkPolicy, measurementMethod } = await import("./plan.mjs");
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
    { ...selection, profile: js.profile, source: "comparison" },
    { ...js, rounds: "1" },
    { ...java, profile: js.profile },
    { ...java, "java-home": "relative" },
    { ...java, warmups: "2147483648" },
  ])
    await expect(planBatchTrial(options, scratch)).rejects.toThrow();
  expect(install).not.toHaveBeenCalled();
  expect(reference).not.toHaveBeenCalled();
});

const packed = jest.fn((options, original, directory) =>
  install({ source: "archive" }, directory),
);
jest.unstable_mockModule("./block-packed.mjs", () => ({
  admitBatchPacked: packed,
}));
function packedIdentity(method) {
  const sourceCommit = "a".repeat(40);
  return {
    candidate: {
      mode: "INSTALLED_CANDIDATE",
      candidate: {
        package: { name: "@hadden-industries/owlapi", version: "0.1.0" },
      },
      tarballSha256: sha256("archive"),
      contentSha256: comparisonIdentity([
        ["node_modules/owlapi/index.js", sha256("stub")],
      ]),
      sourceCommit,
    },
    harnessSha256: sha256("comparison harness"),
    reportCampaign: { sourceCommit, harnessCommit: method.code },
  };
}

test("packed campaign provenance binds a private role without copying a consumer into the plan", async () => {
  const method = await measurementMethod();
  const identity = packedIdentity(method);
  const selected = { identity, consumerDirectory: join(scratch, "original") };
  const options = { campaignLock: "retained-lock.json" };
  const capture = jest.fn();
  const planner = comparisonTrialPlanner(options, selected, capture);
  const trial = await planner(
    { ...selection, source: "comparison", profile: js.profile },
    scratch,
    method,
  );
  expect(packed).toHaveBeenCalledWith(options, selected, scratch, capture);
  expect(trial.plan.comparisonSubjectSha256).toBe(comparisonIdentity(identity));
  expect(JSON.stringify(trial.plan)).not.toContain("retained-lock");
  await trial.subject.verify();
  const { verifyBatchSubject } = await import("./records.mjs");
  for (const change of [
    { harnessSha256: sha256("other") },
    {
      reportCampaign: {
        ...identity.reportCampaign,
        sourceCommit: "b".repeat(40),
      },
    },
  ])
    expect(() =>
      verifyBatchSubject(trial.plan, { ...identity, ...change }),
    ).toThrow();
  const changed = structuredClone(trial.plan);
  changed.packages[0].archive = sha256("other");
  expect(() => verifyBatchSubject(changed, identity)).toThrow();
  changed.packages[0].source = "npm";
  expect(() => planDigest(changed, trial.cases)).toThrow(
    "Invalid API batch package",
  );
  await writeFile(join(trial.subject.packageDirectory, "index.js"), "replaced");
  await expect(trial.subject.verify()).rejects.toThrow(
    "Batch installation changed",
  );
}, 30_000);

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
    expect(loadRunner).not.toHaveBeenCalled();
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

test("internal suite owns the exclusive lock through acquisition and cleanup", async () => {
  const lockPath = join(scratch, "lock.sqlite");
  const directory = join(scratch, "runs");
  let owned;
  jest.unstable_mockModule("./batch-suite.mjs", () => ({
    async runSealedBenchmarkComparison(request, environment, owner) {
      expect(owner).toMatchObject({ lockPath, directory });
      owned = owner.scratch;
      await access(owned);
      const other = new DatabaseSync(lockPath, { timeout: 0 });
      try {
        expect(() => other.exec("BEGIN EXCLUSIVE")).toThrow(/locked/u);
      } finally {
        other.close();
      }
      return "sealed";
    },
  }));
  expect(await batchSuiteCommand({}, {}, { directory, lockPath })).toBe(
    "sealed",
  );
  await expect(access(owned)).rejects.toMatchObject({ code: "ENOENT" });
}, 30000);

test("CLI refuses live or mixed batch requests before admission", async () => {
  const archive = ["--source", "archive", "--archive", "local.tgz"];
  const profile = ["--profile", "normative-v1"];
  await expect(command(...group, ...archive, ...profile)).rejects.toThrow(
    /require --dry-run/u,
  );
  expect(loadRunner).not.toHaveBeenCalled();
  await expect(
    command("--dry-run", ...group, ...archive, ...profile, "--like", "unused"),
  ).rejects.toThrow("--like requires a standalone ontology load");
  for (const extra of [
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

test("the controller refuses changed original options and substituted cold headers", async () => {
  const method = await measurementMethod();
  const planner = comparisonTrialPlanner(
    {},
    { identity: packedIdentity(method) },
    jest.fn(),
  );
  const { plan, cases, requests } = await planner(java, scratch, method);
  const source = { plan, cases, requests };
  const request = {
    plan,
    sources: [source],
    batchStage: "memory",
    participants: [{ header: { plan: { ...plan, protocol: "api-memory/1" } } }],
  };
  expect(await batchJobSettings(request)).toEqual({
    memoryBudgetMiB: 3072,
    nodeHeapMiB: 1536,
    javaHeapMiB: undefined,
    envelopeName: undefined,
  });
  requests[0].memoryOptions.memoryBudgetMiB = 3072;
  await expect(batchJobSettings(request)).rejects.toThrow("original request");
  await expect(verifyBatchTrial(source)).rejects.toThrow("original request");
  delete requests[0].memoryOptions.memoryBudgetMiB;
  request.participants[0].header.plan.envelope = "standard";
  await expect(batchJobSettings(request)).rejects.toThrow();
});

test("grouped JVM defaults remain distinct from explicit heaps on timing and cold replay", async () => {
  const { plan, cases } = await planBatchTrial(java, scratch);
  const { newRunId, validateAppend } = await import("./records.mjs");
  const [subject] = plan.packages;
  const comparisonMemory = {
    protocol: "grouped",
    mode: "diagnostic",
    envelopeName: null,
    requestedMemory: { jobMiB: 3073, nodeHeapMiB: null, javaHeapMiB: null },
    envelope: null,
    limits: {
      windowsJobMiB: 3073,
      nodeHeapMiB: 1536,
      javaHeapMiB: null,
      javaInitialHeapMiB: null,
      javaCollector: null,
    },
  };
  const trial = {
    ...plan,
    envelope: "comparisonJob",
    comparisonMemory,
    packages: [{ ...subject, maxHeapMiB: null }],
  };
  const run = {
    t: "run",
    run: newRunId(),
    plan: planDigest(trial, cases),
    subject: comparisonIdentity(trial.packages[0]),
    campaign: null,
    follows: null,
    share: 1,
    attempt: 1,
    package: 1,
    control: false,
    environment: {
      platform: "win32",
      release: "11",
      arch: "x64",
      cpu: "CPU",
      runtime: process.version,
      heapMiB: 1536,
      jobMiB: 3073,
      affinity: "all",
      power: "balanced",
      qos: "power-throttling-control/state=0/0",
      compileCache: false,
    },
  };
  function replay() {
    const lines = [trial, ...cases, run].map((row) => JSON.stringify(row));
    validateAppend(Buffer.from(lines.join("\n") + "\n"), run.run);
  }
  replay();
  run.environment.heapMiB = 2048;
  expect(replay).toThrow("Invalid controller subject binding");
  run.environment.heapMiB = 1536;
  run.environment.jobMiB = 3072;
  expect(replay).toThrow("Invalid controller subject binding");
  expect(() =>
    planDigest({ ...trial, packages: plan.packages }, cases),
  ).toThrow("Invalid program Java heap");
  expect(() =>
    planDigest({ ...plan, packages: trial.packages }, cases),
  ).toThrow();
  for (const change of [
    { mode: "named" },
    { mode: "balanced" },
    { protocol: "ontology" },
    { budgetEligible: true },
    {
      requestedMemory: {
        ...comparisonMemory.requestedMemory,
        javaHeapMiB: 512,
      },
    },
    { limits: { ...comparisonMemory.limits, javaCollector: "G1" } },
  ])
    expect(() =>
      planDigest(
        { ...trial, comparisonMemory: { ...comparisonMemory, ...change } },
        cases,
      ),
    ).toThrow();
  const cold = {
    ...trial,
    protocol: "api-memory/1",
    comparisonSubjectSha256: sha256("subject"),
  };
  const memory = {
    metric: "cold-process-memory",
    unit: "bytes",
    profiles: ["normative-v1"],
    batchSha256: sha256("batch"),
    witnessSha256: sha256("witness"),
    javaVersion: "21",
    protocol: {
      version: 1,
      boundary: "first-api-workload-invocation",
      platform: "win32",
      arch: "x64",
      coldSamples: 1,
      attemptId: "00000000-0000-0000-0000-000000000001",
      supported: true,
      executionId: sha256("execution"),
    },
  };
  const rows = [{ ...cases[0], memory }];
  expect(planDigest(cold, rows)).toMatch(/^[a-f0-9]{64}$/u);
  expect(() => planDigest({ ...cold, envelope: "standard" }, rows)).toThrow();
});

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

// Replace only native boundaries. Cross the serialized grant, actual timed
// and cold writers, whole-set preflight and receipt replay in one command.
(process.platform === "win32" ? test : test.skip)(
  "sealed suite drains protected stages and keeps both profiles diagnostic",
  async () => {
    jest.unstable_unmockModule("./runner.mjs");
    jest.unstable_unmockModule("./batch-suite.mjs");
    const job = await import("../owlapi-reference/comparison-job.mjs");
    const { batchBinding } = await import("./batch-progress.mjs");
    const stages = [];
    let changeJob = false;
    const profiles = ["java-owlapi-5.5.1", "normative-v1"];
    const lockPath = join(scratch, "suite.sqlite");
    const directory = join(scratch, "runs");
    const outputDirectory = join(scratch, "witness");
    let witness;
    semantics.mockImplementation(async ({ action }, environment) => {
      if (action === "run") {
        expect(witness).toBeUndefined();
        const { identity } = await environment.benchmarkSubject();
        witness = {
          schemaVersion: 2,
          subject: identity,
          fixtureSha256: definition.fixtureSha256,
          evidence: {
            summary: { failed: 0 },
            java: jdk,
            classpathLockSha256: native.lockSha256,
            syntaxCount: 2,
            importClosureCount: 2,
          },
          cases: profiles.map((behaviorProfileId) => ({
            groupId: second,
            behaviorProfileId,
            status: "passed",
            admission: "independently-witnessed",
            semanticMatch: true,
          })),
        };
      }
      return structuredClone(witness);
    });
    jest.unstable_mockModule("./measurement-host.mjs", () => ({
      preserveLoadWorkerFlags: jest.fn(),
      measurementHost: async ({ nodeHeapMiB, memoryBudgetMiB }) => ({
        environment: {
          platform: "win32",
          release: "11",
          arch: process.arch,
          cpu: "CPU",
          runtime: process.version,
          heapMiB: nodeHeapMiB,
          jobMiB: memoryBudgetMiB,
          affinity: "all",
          power: "balanced",
          qos: "power-throttling-control/state=0/0",
          compileCache: false,
        },
        outside: async () => [1, 2, 100],
      }),
    }));
    jest.unstable_mockModule("./batch-launch.mjs", () => ({
      prepareBatch: async ({ plan }, payload) => ({
        ...(plan.engine === "java" &&
          plan.comparisonMemory && {
            takeJava: javaTrial(
              payload,
              plan.comparisonMemory.limits.javaHeapMiB ?? undefined,
            ),
          }),
        check: jest.fn(),
        launch: async () => ({
          status: "completed",
          binding: batchBinding(payload),
          phases: [
            {
              id: second,
              verificationCount: 7,
              firstUseWallMs: 0,
              warmupCount: 0,
              measurements: [
                payload.row.definition.engine === "java"
                  ? { wallMs: 0.1, retainedHeapDeltaBytes: 21 }
                  : { wallMs: 0.2, sampledHeapDeltaBytes: -14 },
              ],
            },
          ],
        }),
      }),
    }));
    jest.unstable_mockModule("../owlapi-reference/comparison-job.mjs", () => ({
      ...job,
      async runWindowsComparisonJob(input, environment) {
        const { grant, ...request } = JSON.parse(JSON.stringify(input));
        stages.push(request.batchStage ?? request.plan.engine);
        const { runInstalledSchedule } = await import("./runner.mjs");
        if (changeJob) environment.nodeHeapMiB++;
        let result;
        await runInstalledSchedule(request, environment, grant, (value) => {
          result = JSON.parse(JSON.stringify(value));
        });
        await expect(
          runInstalledSchedule(request, environment, grant, jest.fn()),
        ).rejects.toThrow("Expired controller grant");
        return result;
      },
    }));
    const identity = packedIdentity(await measurementMethod());
    delete identity.reportCampaign;
    delete identity.candidate.sourceCommit;
    const owners = {
      benchmarkEnvironment: () => ({
        benchmarkSubject: async () => ({ identity }),
      }),
      captureInstalledIdentity: jest.fn(),
    };
    for (const [name, options] of [
      ["standalone", null],
      ["original", {}],
      [
        "numeric",
        { memoryBudgetMiB: 4096, nodeHeapMiB: 2048, javaHeapMiB: 2048 },
      ],
      ["named", { envelopeName: "standard" }],
      ["changed", {}],
    ]) {
      const comparison = !!options;
      packed.mockClear();
      witness = undefined;
      stages.length = cold.length = 0;
      changeJob = name === "changed";
      const pending = batchSuiteCommand(
        { action: "run", suite: "api-benchmarks", input: [second] },
        {
          benchmarkMode: "live",
          benchmarkParameters: {
            syntaxCount: 2,
            importClosureCount: 2,
            warmupCount: 0,
            runCount: 1,
          },
          performanceProtocol: { coldSamples: 1 },
          outputDirectory: comparison ? join(scratch, name) : outputDirectory,
          ...(comparison && { candidateDirectory: join(scratch, "candidate") }),
          ...options,
          javaHome: scratch,
          mavenDirectory: scratch,
        },
        {
          directory,
          lockPath,
          ...(comparison && { owners }),
          javascript: comparison
            ? { source: "comparison" }
            : { source: "archive", archive: "local.tgz" },
        },
      );
      if (changeJob) {
        await expect(pending).rejects.toThrow("Changed batch Job nodeHeapMiB");
        expect(stages).toEqual(["witness"]);
        expect(witness).toBeUndefined();
        continue;
      }
      const view = await pending;
      expect(stages).toEqual([
        "witness",
        "java",
        "javascript",
        "javascript",
        "memory",
      ]);
      expect(cold).toEqual(["java", ...profiles]);
      expect(view.receipts.timed).toHaveLength(3);
      expect(view.receipts.cold).toHaveLength(3);
      for (const links of [view.receipts.timed, view.receipts.cold]) {
        const [javaLink, ...jsLinks] = links;
        for (const link of jsLinks)
          expect(link).not.toHaveProperty("javaSha256");
        if (!comparison) {
          expect(javaLink).not.toHaveProperty("javaSha256");
          continue;
        }
        const { reopenBatchJava } = await import("./batch-java.mjs");
        const { readRun } = await import("./records.mjs");
        const record = await readRun(join(directory, javaLink.run + ".jsonl"));
        expect(record.plan.comparisonMemory.mode).toBe(
          name === "named" ? "named" : "diagnostic",
        );
        expect(record.workers[0].jvm.maxHeapBytes).toBe(
          (name === "original" ? 512 : 2048) * 1024 ** 2,
        );
        expect(record.workers[0].jvm).not.toHaveProperty("pid");
        const admitted = { jdk, javaVmName };
        const reopen = (digest) =>
          reopenBatchJava(directory, record, admitted, digest);
        await expect(reopen(undefined)).rejects.toThrow();
        await expect(
          reopenBatchJava(
            directory,
            record,
            { jdk, javaVmName: "Another VM" },
            javaLink.javaSha256,
          ),
        ).rejects.toThrow("Invalid comparison JVM observation");
        await expect(reopen(sha256("changed"))).rejects.toThrow(
          "Changed JVM launch pins",
        );
        await expect(reopen(javaLink.javaSha256)).resolves.toBeUndefined();
        const original = join(directory, javaLink.run + ".java-1.123.jvm.json");
        await writeFile(original, "{}");
        await expect(reopen(javaLink.javaSha256)).rejects.toThrow();
      }
      if (comparison) {
        expect(view.subject).toEqual(identity);
        expect(witness.subject).toEqual(identity);
        expect(packed).toHaveBeenCalledTimes(2);
        expect(JSON.stringify(view)).not.toContain("batch-plan-");
      }
      expect(view.cases).toMatchObject(
        profiles.map((behaviorProfileId) => ({
          behaviorProfileId,
          status: "diagnostic-only",
          java: { median: { wallMs: 0.1, retainedHeapDeltaBytes: 21 } },
          js: { median: { wallMs: 0.2, sampledHeapDeltaBytes: -14 } },
          memory: { status: "diagnostic-only" },
        })),
      );
      for (const row of view.cases) {
        expect(row).not.toHaveProperty("ratioVsJava");
        expect(row.memory).not.toHaveProperty("peakRssRatio");
      }
    }
  },
  60000,
);
