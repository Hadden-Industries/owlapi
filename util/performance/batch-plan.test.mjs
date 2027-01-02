import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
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
jest.unstable_mockModule("node:child_process", () => ({
  ...jest.requireActual("node:child_process"),
  execFile(file, ...args) {
    if (/powershell(?:\.exe)?$/iu.test(file))
      throw Error("Unexpected native Job");
    return jest.requireActual("node:child_process").execFile(file, ...args);
  },
}));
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
const subjectModule = await import("./subject.mjs");
jest.unstable_mockModule("./subject.mjs", () => ({
  ...subjectModule,
  installSubject: install,
}));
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
let onScratchRemoval;
jest.unstable_mockModule("node:fs/promises", () => ({
  ...jest.requireActual("node:fs/promises"),
  async rm(path, options) {
    if (
      onScratchRemoval &&
      typeof path === "string" &&
      path.startsWith(join(tmpdir(), "owlapi-measure-"))
    ) {
      try {
        await onScratchRemoval();
      } finally {
        await rm(path, options);
      }
    } else await rm(path, options);
  },
}));
const { performanceCommand, batchSuiteCommand } = await import("./cli.mjs");
const { planDigest } = await import("./records.mjs");
const { benchmarkPolicy, measurementMethod } = await import("./plan.mjs");
beforeEach(async () => {
  jest.clearAllMocks();
  scratch = await realpath(await mkdtemp(join(tmpdir(), "batch-plan-")));
});
afterEach(async () => rm(scratch, { recursive: true, force: true }));

test("timed API capacity precedes recovery, acquisition and fixture work", async () => {
  const { checkBatchSelection } = await import("./batch-plan.mjs");
  const request = {
    action: "run",
    suite: "api-benchmarks",
    input: [second],
    profile: js.profile[0],
  };
  const select = (runCount) =>
    checkBatchSelection(
      request,
      {
        benchmarkMode: "frozen",
        benchmarkParameters: { runCount },
      },
      false,
    );
  // One JS group alone needs 2,048 + 256 + 96 * 11,000 bytes.
  const refused = /Invalid API batch definition or size/u;
  await expect(select(11000)).rejects.toThrow(refused);
  for (const options of [js, java])
    await expect(
      planBatchTrial(
        { ...options, fixture: [second], repetitions: "11000" },
        scratch,
      ),
    ).rejects.toThrow(refused);
  // A malformed partial would fail first if recovery had begun.
  const runs = join(scratch, "runs");
  await mkdir(runs);
  const partial = join(runs, "20270101T000000Z-00000001.partial.jsonl");
  await writeFile(partial, "pending");
  await expect(
    command(
      "--test",
      "api.batch",
      "--fixture",
      second,
      "--source",
      "archive",
      "--archive",
      "local.tgz",
      "--profile",
      js.profile[0],
      "--repetitions",
      "11000",
      "--dry-run",
    ),
  ).rejects.toThrow(refused);
  expect(await readFile(partial, "utf8")).toBe("pending");
  expect(install).not.toHaveBeenCalled();
  expect(reference).not.toHaveBeenCalled();
  await expect(select(10300)).resolves.toMatchObject({
    fixture: [second],
    parameters: { runCount: 10300 },
  });
}, 30_000);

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
const packedModule = await import("./block-packed.mjs");
jest.unstable_mockModule("./block-packed.mjs", () => ({
  ...packedModule,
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
    harnessSha256: method.harness,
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
  expect(() =>
    verifyBatchSubject({ ...trial.plan, harness: sha256("other") }, identity),
  ).toThrow("Different batch harness");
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
  const primary = Error("suite failed");
  jest.unstable_mockModule("./batch-suite.mjs", () => ({
    async runSealedBenchmarkComparison(request, environment, owner) {
      if (request.fail) throw primary;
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
  const cleanup = Error("scratch busy");
  const diagnostic = jest.spyOn(console, "error").mockImplementation(() => {});
  onScratchRemoval = () => {
    throw cleanup;
  };
  try {
    await expect(
      batchSuiteCommand({ fail: true }, {}, { directory, lockPath }),
    ).rejects.toBe(primary);
    expect(diagnostic).toHaveBeenCalledWith(
      "Measurement scratch cleanup failed",
      cleanup,
    );
  } finally {
    onScratchRemoval = undefined;
    diagnostic.mockRestore();
  }
}, 30000);

test("CLI requires the guarded runner before live admission and refuses mixed batch requests", async () => {
  const archive = ["--source", "archive", "--archive", "local.tgz"];
  const profile = ["--profile", "normative-v1"];
  await expect(command(...group, ...archive, ...profile)).rejects.toThrow(
    /Unexpected runner import/u,
  );
  expect(loadRunner).toHaveBeenCalledTimes(1);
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

test("explicit Java locators survive private replay without a Maven cache", async () => {
  const values = { ...java };
  delete values["maven-directory"];
  values["java-selection"] = "25.0.5+1.2";
  values["classpath-file"] = join(scratch, "private-classpath");
  const { plan, cases, requests, subject } = await planBatchTrial(
    values,
    scratch,
  );
  const request = JSON.parse(JSON.stringify({ plan, cases, requests }));
  const settings = await batchJavaEnvironment(request);
  expect(settings).toMatchObject({
    javaSelection: values["java-selection"],
    classpathFile: values["classpath-file"],
  });
  expect(settings).not.toHaveProperty("mavenDirectory");
  const limits = await batchJobSettings(request);
  expect(limits).not.toHaveProperty("classpathFile");
  expect(limits).not.toHaveProperty("javaSelection");
  await subject.verify(request);
  expect(reference.mock.lastCall[0]).toEqual(settings);
  request.requests[0].values["classpath-file"] += ".changed";
  await expect(subject.verify(request)).rejects.toThrow(
    "Batch handoff changed",
  );
}, 30_000);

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
  delete plan.jvmProof;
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
    jvmProof: 1,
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
    let windows, coldRuns;
    const profiles = ["java-owlapi-5.5.1", "normative-v1"];
    const lockPath = join(scratch, "suite.sqlite");
    const directory = join(scratch, ".owlapi", "runs", "current");
    jest.unstable_mockModule("node:os", () => ({
      ...jest.requireActual("node:os"),
      homedir: () => scratch,
    }));
    const outputDirectory = join(scratch, "witness");
    let witness;
    semantics.mockImplementation(async ({ action }, environment) => {
      if (action === "run") {
        expect(witness).toBeUndefined();
        const { identity } = await environment.benchmarkSubject();
        const definitions = benchmarks
          .apiSemanticsComparisonCases(
            { input: second },
            environment.benchmarkParameters,
          )
          .map(({ caseId, definition }) => ({ caseId, ...definition }));
        witness = {
          schemaVersion: 2,
          definitions,
          subject: identity,
          fixtureSha256: definition.fixtureSha256,
          evidence: {
            summary: { failed: 0 },
            harnessSha256: sha256("semantic harness"),
            sinkSha256: sha256("semantic sink"),
            inputSha256: {},
            java: jdk,
            classpathLockSha256: native.lockSha256,
            syntaxCount: 2,
            importClosureCount: 2,
          },
          cases: definitions.map(({ caseId, behaviorProfileId }) => ({
            caseId,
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
        ...(plan.engine === "java" && {
          takeJava: javaTrial(payload, payload.subject.maxHeapMiB ?? undefined),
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
        if (request.batchStage !== "witness")
          expect(request).not.toHaveProperty("javaBuildCacheDirectory");
        stages.push(request.batchStage ?? request.plan.engine);
        const { runInstalledSchedule } = await import("./runner.mjs");
        if (changeJob) environment.nodeHeapMiB++;
        let result;
        // Each mocked launch advances one 3 ms interval. Change only the
        // cross-role wall clock, leaving the real writers and seals intact.
        const controlled = request.batchStage === "memory" && windows;
        const epoch = Date.now();
        const wall = controlled && jest.spyOn(Date, "now");
        const elapsed = controlled && jest.spyOn(performance, "now");
        try {
          if (controlled) {
            wall.mockImplementation(() => epoch + (windows[cold.length] ?? 9));
            elapsed.mockImplementation(() => cold.length * 3);
            coldRuns = request.participants.map(({ header }) => header.run.run);
          }
          await runInstalledSchedule(request, environment, grant, (value) => {
            result = JSON.parse(JSON.stringify(value));
          });
        } finally {
          if (controlled) {
            elapsed.mockRestore();
            wall.mockRestore();
          }
        }
        await expect(
          runInstalledSchedule(request, environment, grant, jest.fn()),
        ).rejects.toThrow("Expired controller grant");
        return result;
      },
    }));
    // The link reader also imports the baseline controller. Load it only once
    // all worker and Job boundaries have been replaced.
    const links = await import("./batch-links.mjs");
    const { readRun: reopenRun } = await import("./records.mjs");
    for (const [engine, ...args] of [
      [
        "java",
        "--source",
        "java-release",
        "--java-home",
        scratch,
        "--maven-directory",
        scratch,
      ],
      [
        "javascript",
        "--source",
        "archive",
        "--archive",
        "local.tgz",
        "--profile",
        "normative-v1",
      ],
    ]) {
      stages.length = 0;
      const path = await command(
        ...group.slice(0, 4),
        ...group.slice(6),
        ...args,
      );
      const record = await reopenRun(path);
      expect(stages).toEqual([engine]);
      expect(record.plan).toMatchObject({
        engine,
        protocol: "api-batch/1",
        mode: "standalone",
      });
      expect(record.end.state).toBe("complete");
      expect(record.workers[0].phases[0]).toMatchObject({
        id: second,
        verificationCount: 7,
      });
    }
    const identity = packedIdentity(await measurementMethod());
    const campaign =
      await import("../owlapi-reference/comparison-campaign.mjs");
    const reportGit =
      await import("../owlapi-reference/comparison-report-git.mjs");
    const cli = await import("./cli.mjs");
    const observed = jest.fn(async () => ({
      identity: identity.candidate,
      packageDirectory: join(scratch, "candidate"),
      consumerDirectory: join(scratch, "consumer"),
    }));
    jest.unstable_mockModule(
      "../owlapi-reference/comparison-campaign.mjs",
      () => ({
        ...campaign,
        campaignSubject: observed,
        campaignEnvironment: async (
          request,
          options,
          repository,
          readHeader,
        ) => {
          if (request.action === "verify") {
            expect((await readHeader(options.outputDirectory)).subject).toEqual(
              identity,
            );
          }
          return {
            ...(await campaign.campaignEnvironment(
              { ...request, action: "list" },
              options,
              repository,
            )),
            campaignBinding: identity.reportCampaign,
          };
        },
      }),
    );
    jest.unstable_mockModule(
      "../owlapi-reference/comparison-report-git.mjs",
      () => ({
        ...reportGit,
        captureHarnessIdentity: async () => identity.harnessSha256,
      }),
    );
    jest.unstable_mockModule("./cli.mjs", () => ({
      ...cli,
      batchSuiteCommand: (request, options, owner) => {
        expect(owner.directory).toBe(directory);
        return batchSuiteCommand(request, options, { ...owner, lockPath });
      },
    }));
    const { runComparison } =
      await import("../owlapi-reference/compare-java-js.mjs");
    const cacheDirectory = join(scratch, "explicit-cache");
    const grouped = { action: "run", suite: "api-benchmarks" };
    // Report all independently repinned claims even if an earlier row passes.
    const unbound = [];
    async function challenge(field, pending, reason) {
      const result = await pending.then(
        () => "accepted",
        (error) => error.message,
      );
      if (!result.includes(reason)) unbound.push({ field, result });
    }
    const javaSelection = "25.0.5+1.2";
    const classpathFile = join(scratch, "private-classpath");
    await writeFile(classpathFile, "wrong-order");
    for (const [option, check, reason] of [
      [
        { javaSelection: "invalid" },
        oracle.comparisonJavaTools,
        "exact Temurin",
      ],
      [{ classpathFile }, oracle.admitReleasedClasspath, "differs in length"],
    ]) {
      stages.length = 0;
      reference.mockImplementationOnce((settings, directory) => {
        expect(settings).toMatchObject(option);
        return option.classpathFile
          ? check(settings)
          : check(settings, directory);
      });
      await expect(
        runComparison(
          { ...grouped, input: [second] },
          {
            benchmarkMode: "live",
            outputDirectory: join(scratch, Object.keys(option)[0]),
            javaHome: scratch,
            mavenDirectory: scratch,
            offline: true,
            candidateDirectory: join(scratch, "candidate"),
            campaignDirectory: scratch,
            campaignRevision: identity.candidate.sourceCommit,
            ...option,
          },
        ),
      ).rejects.toThrow(reason);
      expect(stages).toEqual([]);
    }
    await expect(
      runComparison(grouped, {
        outputDirectory: join(scratch, "rejected"),
        cacheDirectory,
        privateCache: scratch,
      }),
    ).rejects.toThrow("Unsupported benchmark option privateCache");
    for (const [name, options, expectedMaven = scratch] of [
      ["standalone", null],
      ["summary", { javaBaselinePath: join(scratch, "summary.json") }],
      [
        "filled",
        {
          benchmarkMode: "missing",
          javaHome: scratch,
          mavenDirectory: scratch,
          javaBaselinePath: join(scratch, "filled.json"),
        },
      ],
      ["frozen", { cacheDirectory, javaSelection, classpathFile }],
      [
        "classpath",
        { classpathFile, javaHeapMiB: 2048, memoryBudgetMiB: 4096 },
      ],
      ["original", {}, join(scratch, "cache", "maven")],
      [
        "numeric",
        {
          cacheDirectory,
          javaSelection,
          memoryBudgetMiB: 4096,
          nodeHeapMiB: 2048,
          javaHeapMiB: 2048,
        },
        join(cacheDirectory, "maven"),
      ],
      [
        "named",
        {
          envelopeName: "standard",
          cacheDirectory,
          javaBuildCacheDirectory: join(scratch, "selected-helpers"),
          mavenDirectory: scratch,
          javaSelection,
          classpathFile,
        },
      ],
      ["changed", {}],
    ]) {
      const comparison = !!options;
      const summary = name === "summary" || name === "filled";
      const historical = name === "frozen" || summary;
      if (summary)
        await writeFile(
          options.javaBaselinePath,
          JSON.stringify({
            results: [
              {
                id: second,
                verificationCount: 7,
                median: { wallMs: 1, retainedHeapDeltaBytes: 0 },
              },
            ],
          }),
          { flag: "wx" },
        );
      reference.mockClear();
      semantics.mockClear();
      packed.mockClear();
      observed.mockClear();
      witness = undefined;
      stages.length = cold.length = 0;
      changeJob = name === "changed";
      const request = {
        ...grouped,
        input: [second],
      };
      const environment = {
        benchmarkMode: historical ? "frozen" : "live",
        benchmarkParameters: {
          syntaxCount: 2,
          importClosureCount: 2,
          warmupCount: 0,
          runCount: 1,
        },
        performanceProtocol: historical
          ? {}
          : { coldSamples: name === "original" ? 2 : 1 },
        outputDirectory: comparison ? join(scratch, name) : outputDirectory,
        ...(comparison && {
          candidateDirectory: join(scratch, "candidate"),
          campaignDirectory: scratch,
          campaignRevision: identity.candidate.sourceCommit,
        }),
        ...options,
        ...(!historical && { javaHome: scratch }),
        ...(["standalone", "changed"].includes(name) && {
          mavenDirectory: scratch,
        }),
      };
      if (name === "standalone") {
        for (const [label, starts] of [
          ["overlap", [0, 2, 6]],
          ["reversed", [3, 0, 6]],
        ]) {
          windows = starts;
          coldRuns = undefined;
          const store = join(scratch, label + "-runs");
          await expect(
            batchSuiteCommand(
              request,
              { ...environment, outputDirectory: join(scratch, label) },
              {
                directory: store,
                lockPath,
                javascript: { source: "archive", archive: "local.tgz" },
              },
            ),
          ).rejects.toThrow("reversed or overlapping worker clocks");
          expect(cold).toEqual(["java", ...profiles]);
          expect(coldRuns).toHaveLength(3);
          for (const run of coldRuns) {
            await access(join(store, run + ".partial.jsonl"));
            await expect(
              access(join(store, run + ".jsonl")),
            ).rejects.toMatchObject({ code: "ENOENT" });
          }
          reference.mockClear();
          semantics.mockClear();
          packed.mockClear();
          witness = undefined;
          stages.length = cold.length = 0;
        }
      }
      windows = name === "standalone" ? [0, 3, 6] : undefined;
      const pending = comparison
        ? runComparison(request, environment)
        : batchSuiteCommand(request, environment, {
            directory,
            lockPath,
            javascript: { source: "archive", archive: "local.tgz" },
          });
      if (changeJob) {
        await expect(pending).rejects.toThrow("Changed batch Job nodeHeapMiB");
        expect(stages).toEqual(["witness"]);
        expect(witness).toBeUndefined();
        continue;
      }
      let view;
      if (name === "numeric") {
        const cleanup = Error("scratch busy");
        let published;
        onScratchRemoval = jest.fn(async () => {
          const other = new DatabaseSync(lockPath, { timeout: 0 });
          try {
            expect(() => other.exec("BEGIN EXCLUSIVE")).toThrow(/locked/u);
          } finally {
            other.close();
          }
          published = await links.readLinkedHeader(environment.outputDirectory);
          throw cleanup;
        });
        try {
          await expect(pending).rejects.toMatchObject({
            message: "Measurement scratch cleanup failed",
            cause: cleanup,
          });
          expect(onScratchRemoval).toHaveBeenCalledTimes(1);
        } finally {
          onScratchRemoval = undefined;
        }
        const header = await links.readLinkedHeader(
          environment.outputDirectory,
        );
        expect(header).toEqual(published);
        ({ report: view } = await links.reopenLinkedComparison(
          header,
          witness,
        ));
      } else view = await pending;
      if (historical) {
        expect(stages).toEqual(["javascript", "javascript"]);
        expect(view.receipts.cold).toEqual([]);
        expect(view.javaBasis.kind).toBe("historical-baseline");
        const verify = () =>
          runComparison({ ...request, action: "verify" }, environment);
        const header = await links.readLinkedHeader(
          environment.outputDirectory,
        );
        if (summary) {
          expect(header.javaBasis).toEqual({
            kind: "historical-baseline",
            digest: sha256(await readFile(options.javaBaselinePath)),
          });
          expect(
            view.cases.every((row) => row.status === "diagnostic-only"),
          ).toBe(true);
        } else {
          const subject = jest.fn(() => ({ identity: header.subject }));
          const fixtureDigest = jest.fn(() => header.fixtureSha256);
          const verifyHeader = (changed, baselinePath) =>
            links.verifyLinkedComparison(changed, {
              output: environment.outputDirectory,
              entries: benchmarks.benchmarkComparisonCases(
                request,
                environment.benchmarkParameters,
              ),
              environment: {
                ...environment,
                javaBaselinePath: baselinePath,
                benchmarkSubject: subject,
              },
              fixtureDigest,
              mode: "frozen",
              baselinePath,
            });
          const empty = join(scratch, "empty-seed.json");
          const bytes = '{"results":[]}';
          await writeFile(empty, bytes, { flag: "wx" });
          const errors = [];
          for (const [change, path] of [
            [{ javaBasis: { ...header.javaBasis, runtime: "other" } }],
            [{ javaBasis: { ...header.javaBasis, owlapiVersion: "other" } }],
            [{ fixtureGeneratorSha256: sha256("other") }],
            [
              {
                javaBasis: {
                  kind: "historical-baseline",
                  digest: sha256(bytes),
                },
              },
              empty,
            ],
          ])
            errors.push(
              await verifyHeader({ ...header, ...change }, path).then(
                () => "accepted",
                (error) => error.message,
              ),
            );
          expect(subject).not.toHaveBeenCalled();
          expect(fixtureDigest).not.toHaveBeenCalled();
          expect(errors).toEqual([
            expect.stringContaining("Different historical Java basis"),
            expect.stringContaining("Different historical Java basis"),
            expect.stringContaining("Changed API fixture generator"),
            expect.stringContaining("Missing worker observation"),
          ]);
          expect(await readFile(empty, "utf8")).toBe(bytes);
        }
        const foreign = join(directory, "20261231T235959Z-deadbeef.jsonl");
        const original = '{"schema":2}\n';
        observed.mockClear();
        await writeFile(foreign, original, { flag: "wx" });
        try {
          await expect(verify()).rejects.toThrow(
            /Unsupported run version 2.*recorded reader/u,
          );
          expect(observed).not.toHaveBeenCalled();
          expect(await readFile(foreign, "utf8")).toBe(original);
        } finally {
          await rm(foreign);
        }
        expect(await verify()).toEqual({ ...view, action: "verify" });
        expect(observed).toHaveBeenCalled();
        // Keep the packed bytes fixed. A changed dependency pin on only the
        // second profile must disagree even after resealing the entire view.
        const file = join(environment.outputDirectory, "api-batch-links.json");
        const saved = await readFile(file);
        const changed = JSON.parse(saved);
        const link = changed.receipts.timed[1];
        const path = join(directory, link.run + ".jsonl");
        const originalRun = await readFile(path, "utf8");
        const rows = originalRun
          .trimEnd()
          .split("\n")
          .map((line) => JSON.parse(line));
        const [plan, , run] = rows;
        const [subject] = plan.packages;
        subject.dependencies.push({
          slots: ["other"],
          version: "1.0.0",
          integrity: "sha512-" + "A".repeat(86) + "==",
        });
        run.subject = comparisonIdentity(subject);
        rows.find((row) => row.t === "worker").binding.subject = run.subject;
        const bytes = (part) =>
          part.map((row) => JSON.stringify(row) + "\n").join("");
        run.plan = sha256(bytes(rows.slice(0, 2)));
        link.digest = run.plan;
        const end = rows.at(-1);
        delete end.sha256;
        end.sha256 = sha256(bytes(rows.slice(2)));
        link.sha256 = end.sha256;
        changed.viewSha256 = comparisonIdentity({
          ...view,
          receipts: changed.receipts,
        });
        observed.mockClear();
        try {
          await writeFile(path, bytes(rows));
          await writeFile(file, JSON.stringify(changed));
          expect((await reopenRun(path)).end).toEqual(end);
          // Check replay itself before the campaign's older verification
          // record could independently reject the replaced view.
          const { readFrozenBaseline } = await import("./batch-baseline.mjs");
          const { javaSuite } = await readFrozenBaseline({
            directory,
            path: environment.javaBaselinePath,
            digest: changed.javaBasis.digest,
          });
          await expect(
            links.reopenLinkedComparison(changed, undefined, javaSuite),
          ).rejects.toThrow("Different batch plans");
          await expect(verify()).rejects.toThrow("Different batch plans");
          expect(observed).not.toHaveBeenCalled();
        } finally {
          await writeFile(path, originalRun);
          await writeFile(file, saved);
        }
        if (name === "filled") {
          expect(reference).toHaveBeenCalled();
          await expect(
            access(options.javaBaselinePath + ".runs.json"),
          ).rejects.toMatchObject({ code: "ENOENT" });
        } else expect(reference).not.toHaveBeenCalled();
        // Keep both the Java seed and the sealed JS observations fixed.
        // Recompute the complete view as if a refresh had supplied the rows.
        if (summary) {
          const mode = "refresh";
          const benchmarkSubject = jest.fn(() => ({
            identity: header.subject,
          }));
          const fixtureDigest = jest.fn(() => header.fixtureSha256);
          const changed = {
            ...header,
            mode,
            viewSha256: comparisonIdentity({ ...view, mode }),
          };
          await challenge(
            "mode from " + view.mode,
            links.verifyLinkedComparison(changed, {
              output: environment.outputDirectory,
              entries: benchmarks.benchmarkComparisonCases(
                request,
                environment.benchmarkParameters,
              ),
              environment: {
                ...environment,
                benchmarkMode: mode,
                benchmarkSubject,
              },
              fixtureDigest,
              mode,
              baselinePath: environment.javaBaselinePath,
            }),
            "Refresh requires a seedless Java snapshot",
          );
          if (
            benchmarkSubject.mock.calls.length ||
            fixtureDigest.mock.calls.length
          )
            unbound.push({
              field: "mode from " + view.mode,
              result: "premature acquisition",
            });
        }
        continue;
      }
      const runs = semantics.mock.calls.filter(
        ([call]) => call.action === "run",
      );
      expect(runs).toHaveLength(1);
      expect(runs[0][1].javaBuildCacheDirectory).toBe(
        name === "named"
          ? join(scratch, "selected-helpers")
          : comparison
            ? join(scratch, "java-helpers")
            : undefined,
      );
      if (!options?.classpathFile)
        expect(reference.mock.calls[0][0].mavenDirectory).toBe(expectedMaven);
      else expect(reference.mock.calls[0][0].mavenDirectory).toBeUndefined();
      expect(stages).toEqual([
        "witness",
        "java",
        "javascript",
        "javascript",
        "memory",
      ]);
      expect(cold).toEqual(
        name === "original"
          ? ["java", ...profiles, ...profiles, "java"]
          : ["java", ...profiles],
      );
      expect(view.receipts.timed).toHaveLength(3);
      expect(view.receipts.cold).toHaveLength(3);
      if (comparison) {
        const output = environment.outputDirectory;
        const header = await links.readLinkedHeader(output);
        const replay = () => links.reopenLinkedComparison(header, witness);
        const { report, raw } = await replay();
        expect(report).toEqual(view);
        const verify = () =>
          runComparison({ ...request, action: "verify" }, environment);
        expect(await verify()).toEqual({ ...view, action: "verify" });
        for (const [settings] of reference.mock.calls) {
          expect(settings.javaSelection).toBe(options.javaSelection);
          expect(settings.classpathFile).toBe(options.classpathFile);
        }
        expect(JSON.stringify(header)).not.toMatch(
          /selected-helpers|java-helpers/u,
        );
        expect(JSON.stringify(header)).not.toContain("private-classpath");
        expect(JSON.stringify(header)).not.toContain(javaSelection);
        if (name === "original") {
          const copy = join(directory, "identical.jsonl");
          await writeFile(
            copy,
            await readFile(
              join(directory, header.receipts.cold[0].run + ".jsonl"),
            ),
            { flag: "wx" },
          );
          try {
            expect((await replay()).report).toEqual(view);
          } finally {
            await rm(copy);
          }
          const before = observed.mock.calls.length;
          const beforeJava = reference.mock.calls.length;
          const beforeSemantics = semantics.mock.calls.length;
          const untouched = () => {
            expect(observed).toHaveBeenCalledTimes(before);
            expect(reference).toHaveBeenCalledTimes(beforeJava);
            expect(semantics).toHaveBeenCalledTimes(beforeSemantics);
          };
          const subject = jest.fn();
          const fixtures = jest.fn();
          const refusals = [];
          const refuse = async (change, reason, input = request.input) => {
            const result = await benchmarks
              .runBenchmarkComparison(
                { ...request, action: "verify", input },
                { ...environment, ...change, benchmarkSubject: subject },
                undefined,
                undefined,
                {
                  ...links,
                  verifyLinkedComparison: (saved, options) =>
                    links.verifyLinkedComparison(saved, {
                      ...options,
                      fixtureDigest: fixtures,
                    }),
                },
              )
              .then(
                () => "accepted",
                (error) => error.message,
              );
            refusals.push({ reason, result });
            untouched();
          };
          const counts = (syntaxCount) => ({
            benchmarkParameters: {
              ...environment.benchmarkParameters,
              syntaxCount,
            },
          });
          await refuse(counts(3), "Changed grouped parameters");
          await refuse(counts(300_000), "Batch fixtures exceed input limits");
          await refuse({}, "Changed grouped selection", [first]);
          await refuse(
            { performanceProtocol: { coldSamples: 1 } },
            "Changed grouped cold sample count",
          );
          await refuse(
            { memoryBudgetMiB: 4096 },
            "Changed grouped memory options",
          );
          const conflict = /Conflicting unfinished|Conflicting run evidence/u;
          for (const link of [
            header.receipts.timed.at(-1),
            header.receipts.cold.at(-1),
          ]) {
            const sealed = join(directory, link.run + ".jsonl");
            const bytes = await readFile(sealed);
            const partial = join(directory, link.run + ".partial.jsonl");
            await writeFile(partial, bytes, { flag: "wx" });
            try {
              await expect(verify()).rejects.toThrow(conflict);
              await expect(replay()).rejects.toThrow(conflict);
              untouched();
              expect(await readFile(partial)).toEqual(bytes);
              expect(await readFile(sealed)).toEqual(bytes);
            } finally {
              await rm(partial);
            }
          }
          const file = join(output, "api-batch-links.json");
          const originalHeader = await readFile(file);
          try {
            const missing = structuredClone(header);
            missing.receipts.cold.at(-1).run = "20261231T235959Z-deadbeef";
            await writeFile(file, JSON.stringify(missing));
            await expect(verify()).rejects.toThrow(
              /ENOENT|Missing batch receipt/u,
            );
            untouched();
            for (const phase of ["timed", "cold"]) {
              const changed = structuredClone(header);
              changed.receipts[phase].at(-1).sha256 = sha256("changed");
              await writeFile(file, JSON.stringify(changed));
              await expect(verify()).rejects.toThrow(
                "Different batch evidence",
              );
              untouched();
            }
          } finally {
            await writeFile(file, originalHeader);
          }
          await checkBaselineReceipts(
            directory,
            header,
            environment,
            request,
            links,
            conflict,
          );
          for (const row of report.cases) {
            expect(row.java.measurements).toEqual([
              { wallMs: 0.1, retainedHeapDeltaBytes: 21 },
            ]);
            expect(row.js.measurements).toEqual([
              { wallMs: 0.2, sampledHeapDeltaBytes: -14 },
            ]);
          }
          expect(raw.get(second).java[0].checkpoints[1].peakRssBytes).toBe(200);
          // One controller serves the whole live rotation. Preserve each pair's
          // own equality, the independent Java and first JS observations and
          // all sample values. Only agreement across roles can reject this.
          for (const [field, value] of [
            ["cpu", "Other CPU"],
            ["release", "10"],
            ["affinity", "restricted"],
            ["power", "other"],
            ["qos", "power-throttling-control/state=1/1"],
          ]) {
            const changed = JSON.parse(originalHeader);
            const timed = changed.receipts.timed[2];
            const coldLink = changed.receipts.cold[2];
            const originals = new Map();
            try {
              for (const link of [timed, coldLink]) {
                const path = join(directory, link.run + ".jsonl");
                const bytes = await readFile(path, "utf8");
                originals.set(path, bytes);
                const rows = bytes
                  .trimEnd()
                  .split("\n")
                  .map((line) => JSON.parse(line));
                const [, entry, run] = rows;
                expect(run.environment[field]).not.toBe(value);
                run.environment[field] = value;
                if (link === coldLink) {
                  entry.memory.batchSha256 = timed.sha256;
                  for (const row of rows)
                    if (row.t === "worker")
                      row.binding.program = comparisonIdentity(entry);
                }
                const encode = (part) =>
                  part.map((row) => JSON.stringify(row) + "\n").join("");
                run.plan = sha256(encode(rows.slice(0, 2)));
                link.digest = run.plan;
                const end = rows.at(-1);
                delete end.sha256;
                end.sha256 = sha256(encode(rows.slice(2)));
                link.sha256 = end.sha256;
                await writeFile(path, encode(rows));
                expect((await reopenRun(path)).end).toEqual(end);
              }
              changed.viewSha256 = comparisonIdentity({
                ...report,
                receipts: changed.receipts,
              });
              await writeFile(file, JSON.stringify(changed));
              const reason = "Different batch rotation environments";
              await challenge(
                field,
                links.reopenLinkedComparison(changed, witness),
                reason,
              );
              if (!unbound.some((row) => row.field === field)) {
                await expect(verify()).rejects.toThrow(reason);
                untouched();
              }
            } finally {
              for (const [path, bytes] of originals)
                await writeFile(path, bytes);
              await writeFile(file, originalHeader);
            }
          }
          // Round two ends in Java. Reseal the preceding JS window and
          // its view so only the cross-file order can expose the change.
          const [java, , js] = header.receipts.cold;
          const path = join(directory, js.run + ".jsonl");
          const original = await readFile(path, "utf8");
          const last = await reopenRun(join(directory, java.run + ".jsonl"));
          const { start } = last.workers[1];
          try {
            // Change only the cold host, retaining a valid seal and view.
            const rows = original
              .trimEnd()
              .split("\n")
              .map((line) => JSON.parse(line));
            const end = rows.at(-1);
            delete end.sha256;
            rows[2].environment.cpu = "Different CPU";
            const bytes = () => rows.map((row) => JSON.stringify(row));
            end.sha256 = sha256(bytes().slice(2).join("\n") + "\n");
            await writeFile(path, bytes().join("\n") + "\n");
            expect((await reopenRun(path)).end).toEqual(end);
            const changed = structuredClone(header);
            changed.receipts.cold[2].sha256 = end.sha256;
            changed.viewSha256 = comparisonIdentity({
              ...report,
              receipts: changed.receipts,
            });
            await writeFile(file, JSON.stringify(changed));
            await refuse({}, "Different timed and cold environments");
            expect(refusals).toEqual(
              refusals.map(({ reason }) => ({
                reason,
                result: expect.stringContaining(reason),
              })),
            );
            expect(subject).not.toHaveBeenCalled();
            expect(fixtures).not.toHaveBeenCalled();
            await expect(verify()).rejects.toThrow(
              "Different timed and cold environments",
            );
            await expect(
              links.reopenLinkedComparison(
                await links.readLinkedHeader(output),
                witness,
              ),
            ).rejects.toThrow("Different timed and cold environments");
            untouched();
          } finally {
            await writeFile(file, originalHeader);
            await writeFile(path, original);
          }
          try {
            for (const offset of [10, 0]) {
              const lines = original.trimEnd().split("\n");
              const end = JSON.parse(lines.pop());
              delete end.sha256;
              const index = lines.findLastIndex(
                (line) => JSON.parse(line).t === "worker",
              );
              lines[index] = JSON.stringify({
                ...JSON.parse(lines[index]),
                start: start + offset,
                ms: 3,
              });
              const body = [...lines.slice(2), JSON.stringify(end)];
              end.sha256 = sha256(body.join("\n") + "\n");
              await writeFile(
                path,
                [...lines, JSON.stringify(end), ""].join("\n"),
              );
              expect((await reopenRun(path)).end).toEqual(end);
              const sibling = join(directory, "renamed.jsonl");
              await writeFile(sibling, original, { flag: "wx" });
              try {
                await expect(verify()).rejects.toThrow(
                  "Conflicting run copies",
                );
                await expect(replay()).rejects.toThrow(
                  "Conflicting run copies",
                );
                untouched();
                expect(await readFile(sibling, "utf8")).toBe(original);
              } finally {
                await rm(sibling);
              }
              const forged = await links.readLinkedHeader(output);
              forged.receipts.cold[2].sha256 = end.sha256;
              forged.viewSha256 = comparisonIdentity({
                ...report,
                receipts: forged.receipts,
              });
              await expect(
                links.reopenLinkedComparison(forged, witness),
              ).rejects.toThrow("reversed or overlapping worker clocks");
            }
          } finally {
            await writeFile(path, original);
          }
        }
        if (name === "named") {
          const { envelopeName, ...changed } = environment;
          expect(envelopeName).toBe("standard");
          await expect(
            runComparison(
              { ...request, action: "verify" },
              {
                ...changed,
                memoryBudgetMiB: 4096,
                nodeHeapMiB: 2048,
                javaHeapMiB: 2048,
              },
            ),
          ).rejects.toThrow("Changed grouped memory options");
        }
        expect(observed.mock.calls.filter((args) => args[3])).toHaveLength(1);
        for (const [java] of [header.receipts.timed, header.receipts.cold]) {
          const original = java.javaSha256;
          java.javaSha256 = sha256("substituted");
          await expect(replay()).rejects.toThrow("Changed JVM launch pins");
          java.javaSha256 = original;
        }
        await expect(
          access(join(output, "benchmarks.json")),
        ).rejects.toMatchObject({ code: "ENOENT" });
      }
      for (const links of [view.receipts.timed, view.receipts.cold]) {
        const [javaLink, ...jsLinks] = links;
        for (const link of jsLinks)
          expect(link).not.toHaveProperty("javaSha256");
        expect(javaLink.javaSha256).toMatch(/^[a-f0-9]{64}$/u);
        const { reopenBatchJava } = await import("./batch-java.mjs");
        const { readRun } = await import("./records.mjs");
        const record = await readRun(join(directory, javaLink.run + ".jsonl"));
        if (comparison)
          expect(record.plan.comparisonMemory.mode).toBe(
            name === "named" ? "named" : "diagnostic",
          );
        else {
          expect(record.plan.jvmProof).toBe(1);
          expect(record.plan).not.toHaveProperty("comparisonMemory");
          expect(
            JSON.parse(
              await readFile(
                join(directory, javaLink.run + ".java-launch"),
                "utf8",
              ),
            ),
          ).toEqual({ jdk, javaVmName, javaSha256: javaLink.javaSha256 });
        }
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
    expect(unbound).toEqual([]);
  },
  60000,
);

// Reuse an actual linked Java observation. A missing-only baseline may
// contain a seed and a partial roster of additions.
async function checkBaselineReceipts(
  directory,
  header,
  environment,
  request,
  links,
  conflict,
) {
  const { readFrozenBaseline } = await import("./batch-baseline.mjs");
  const { readRun } = await import("./records.mjs");
  const [link] = header.receipts.timed;
  const sealed = join(directory, link.run + ".jsonl");
  const record = await readRun(sealed);
  const path = join(scratch, "partial-seed.json");
  const { platform, arch } = record.run.environment;
  const runtime = {
    platform: platform + "-" + arch,
    provenance: { jdk, classpathLockSha256: native.lockSha256 },
    javaVersion: jdk.version,
    javaVmName,
    owlapiVersion: oracle.oracleVersion,
    parameters: environment.benchmarkParameters,
  };
  // Replay authenticates the exact seed and linked snapshot bytes.
  const seed = JSON.stringify({ ...runtime, results: [] });
  await writeFile(path, seed, { flag: "wx" });
  const snapshot = JSON.stringify({
    schema: "java-batch-links/1",
    runtime,
    subject: record.plan.packages[0],
    comparisonMemory: record.plan.comparisonMemory,
    fixtureSha256: header.fixtureSha256,
    seed: { git: false, digest: sha256(seed) },
    links: [link],
  });
  const digest = sha256(snapshot);
  await writeFile(path + ".runs." + digest + ".json", snapshot, { flag: "wx" });
  await writeFile(
    path + ".runs.json",
    JSON.stringify({ schema: "java-batch-links/1", digest }),
    { flag: "wx" },
  );
  const read = () =>
    readFrozenBaseline({
      directory,
      path,
      mode: "missing",
      intent: { memory: record.plan.comparisonMemory },
    });
  expect((await read()).javaSuite.results.map((row) => row.id)).toEqual([
    second,
  ]);
  // Pin the same substitution in the seed and snapshot. Only the original
  // sealed Java link can disprove the resulting, internally consistent claim.
  for (const key of ["platform", "classpathLockSha256"]) {
    const changed = JSON.parse(snapshot);
    if (key === "platform") changed.runtime.platform = "other-x64";
    else changed.runtime.provenance[key] = sha256("other classpath");
    const replacement = JSON.stringify({
      ...changed.runtime,
      environment: { platform: changed.runtime.platform },
      results: [],
    });
    changed.seed.digest = sha256(replacement);
    const bytes = JSON.stringify(changed);
    const pin = sha256(bytes);
    await writeFile(path + ".runs." + pin + ".json", bytes, { flag: "wx" });
    await writeFile(path, replacement);
    try {
      await expect(
        readFrozenBaseline({ directory, path, digest: pin }),
      ).rejects.toThrow("Different Java baseline " + key);
    } finally {
      await writeFile(path, seed);
    }
  }
  const frozen = await links.readLinkedHeader(join(scratch, "frozen"));
  frozen.javaBasis.digest = digest;
  const outputDirectory = join(scratch, "baseline-replay");
  await mkdir(outputDirectory);
  await writeFile(
    join(outputDirectory, "api-batch-links.json"),
    JSON.stringify(frozen),
  );
  const benchmarkSubject = jest.fn(() => {
    throw Error("unexpected acquisition");
  });
  const partial = join(directory, link.run + ".partial.jsonl");
  const bytes = await readFile(sealed);
  await writeFile(partial, bytes, { flag: "wx" });
  try {
    await expect(read()).rejects.toThrow(conflict);
    await expect(
      benchmarks.runBenchmarkComparison(
        { ...request, action: "verify" },
        {
          outputDirectory,
          benchmarkSubject,
          benchmarkMode: "frozen",
          javaBaselinePath: path,
          benchmarkParameters: environment.benchmarkParameters,
        },
        undefined,
        undefined,
        links,
      ),
    ).rejects.toThrow(conflict);
    expect(benchmarkSubject).not.toHaveBeenCalled();
    expect(await readFile(partial)).toEqual(bytes);
    expect(await readFile(sealed)).toEqual(bytes);
  } finally {
    await rm(partial);
  }
}
