/** Inspect the actual worker handoff without invoking a JDK or timing a workload. */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { comparisonIdentity, sha256 } from "./comparison-evidence.mjs";
import { readPinnedJavaSettings } from "./comparison-java-handoff.mjs";
import * as clock from "./comparison-clock.mjs";

const jdk = {
  javaPath: "selected-java",
  javacPath: "selected-javac",
  identity: { version: "selected" },
};
const compiler = jest.fn();
const checkpoints = jest.fn(clock.hasMemoryCheckpoints);
const sample = jest.fn(async () => {
  throw Error("interrupted sample");
});
const verifyPinnedFile = jest.fn(async () => true);
let root, fixtures, environment, timedWorker;
jest.unstable_mockModule("node:child_process", () => ({
  ...jest.requireActual("node:child_process"),
  execFile: compiler,
}));
jest.unstable_mockModule("../../scripts/java-toolchain.mjs", () => ({
  javaProcessEnvironment: () => ({ PATH: "clean" }),
  javaToolchainSelection: () => undefined,
  observeSelectedJavaJdk: () => jdk,
}));
jest.unstable_mockModule("./comparison-fixtures.mjs", () => ({
  verifyPinnedFile,
  fetchPinnedBytes: jest.fn(),
  publishPinnedBytes: jest.fn(),
}));
jest.unstable_mockModule("./run-import-closure-contract.mjs", () => ({
  compileOntologyReferenceOracles: async (_, compiledOracleDirectory) => ({
    compiledOracleDirectory,
  }),
}));
jest.unstable_mockModule("./comparison-clock.mjs", () => ({
  ...clock,
  hasMemoryCheckpoints: checkpoints,
}));
jest.unstable_mockModule("./comparison-performance.mjs", () => ({
  measureComparisonWorker: sample,
  summarizeBenchmarkMemory: jest.fn(),
}));
const {
  admitBenchmarkReference,
  admitReleasedClasspath,
  compileComparisonOracle,
  oracleLockPath,
  oracleVersion,
} = await import("./comparison-oracle.mjs");
const lock = await readFile(oracleLockPath);
const paths = JSON.parse(lock).orderedExecutionClasspath;
const profile = "normative-v1";
const input = "group";
const timing = () => ({
  owlapiVersion: oracleVersion,
  javaVersion: jdk.identity.version,
  results: [
    {
      id: input,
      verificationCount: 42,
      firstUseWallMs: 9,
      measurements: [4, 2, 1, 5, 3].map((wallMs) => ({
        wallMs,
        retainedHeapDeltaBytes: 10 - wallMs,
      })),
    },
  ],
});
compiler.mockImplementation((file, args, options, done) => done(null, "", ""));
function unexpectedDispatch() {
  throw Error("Unexpected JVM receipt dispatch");
}
const readRun = jest.fn();
jest.unstable_mockModule("../performance/records.mjs", () => ({
  readRun,
  readSelectedRuns: unexpectedDispatch,
  // This synthetic phase stream has no sealed JVM launch or receipt.
  workerJvmLimits(plan) {
    expect(plan).toMatchObject({ protocol: "api-batch/1", engine: "java" });
    expect(plan.envelope).toBeUndefined();
    expect(plan.comparisonMemory).toBeUndefined();
  },
  batchMemoryDispatch: unexpectedDispatch,
  nativeDispatch: unexpectedDispatch,
  needsNativeJvm: unexpectedDispatch,
  programWorkerIdentity: unexpectedDispatch,
}));
jest.unstable_mockModule("../performance/batch-plan.mjs", () => ({
  batchJavaEnvironment: () => environment,
  batchFixtures: () => fixtures,
}));
jest.unstable_mockModule("./comparison-job.mjs", () => ({
  comparisonNodeHeapFlag: jest.fn(),
}));
jest.unstable_mockModule("../performance/runtime-index.mjs", () => ({
  verifiedRuntimeFiles: async () => [],
  async writeRuntimeIndex(path, directories, runtimeEdges) {
    const bytes = JSON.stringify({ directories, runtimeEdges });
    await writeFile(path, bytes, { flag: "wx" });
    return { path, sha256: sha256(bytes) };
  },
}));
jest.unstable_mockModule("../benchmark-owlapi-java-parity.mjs", () => ({
  BEHAVIOR_PROFILES: [profile],
  BENCHMARK_DEFINITIONS: [{ id: input, category: "Other" }],
  DEFAULT_JAVA_BASELINE_OUTPUT: "",
  benchmarkFixtureSpec: () => ({}),
  loadJavaBaseline: jest.fn(),
  readJavaBaselineBytes: jest.fn(),
  loadBenchmarkApi: () => ({}),
  prepareSharedFixtureDirectory: () => fixtures,
}));
jest.unstable_mockModule("../verify-benchmark-io-semantics.mjs", () => ({
  verifyBenchmarkIoSemantics: jest.fn(),
}));
const verifyBenchmarkApiSemantics = () => ({
  summary: { failed: 0 },
  classpathLockSha256: sha256(lock),
  java: jdk.identity,
  rows: [{ groupId: input, behaviorProfileId: profile }],
});
const runBatchWitness = jest.fn(verifyBenchmarkApiSemantics);
jest.unstable_mockModule("../verify-benchmark-api-semantics.mjs", () => ({
  verifyBenchmarkApiSemantics,
}));
jest.unstable_mockModule("../performance/batch-witness.mjs", () => ({
  runBatchWitness,
}));
const {
  benchmarkBinding,
  benchmarkFixtureDigest,
  memoryProtocol,
  prepareBenchmarkMemory,
  runBenchmarkApiSemanticsComparison,
  runBenchmarkComparison,
} = await import("./comparison-benchmarks.mjs");
const { prepareBatch } = await import("../performance/batch-launch.mjs");
const { readBatchSuite } = await import("../performance/batch-reader.mjs");
const { profileLoad } = await import("./profiling/profile-load-worker.mjs");
beforeEach(async () => {
  jest.clearAllMocks();
  root = await mkdtemp(join(tmpdir(), "worker with spaces-"));
  fixtures = {
    rootDir: join(root, "fixtures"),
    syntaxTexts: {},
    importClosure: { files: {}, rootIRI: "urn:root" },
    cleanup: () => {},
  };
  await mkdir(fixtures.rootDir);
  environment = {
    javaHome: join(root, "jdk"),
    mavenDirectory: join(root, "runtime"),
    javaHeapMiB: 512,
    javaInitialHeapMiB: 128,
    javaCollector: "G1",
    timeoutMs: 4321,
    outputDirectory: join(root, "output"),
    benchmarkMode: "live",
    benchmarkSubject: () => ({ identity: { version: "selected" } }),
  };
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function argumentsFrom(argument) {
  expect(argument.startsWith("@")).toBe(true);
  return (await readFile(argument.slice(1), "utf8"))
    .split("\n")
    .map((line) => JSON.parse(line));
}
const locked = () =>
  paths.map((path) => join(environment.mavenDirectory, path)).join(delimiter);
test("ontology workers keep XML policy and envelope on the direct JVM", async () => {
  const classpath = await admitReleasedClasspath(environment);
  const oracle = await compileComparisonOracle(environment, root, classpath);
  const worker = await oracle.performanceWorker(
    { transport: { kind: "compression" } },
    fixtures.rootDir,
    "trial",
  );
  expect(worker.file).toBe(jdk.javaPath);
  expect(worker.options).toMatchObject({ cwd: root, timeout: 4321 });
  expect(worker.args).toHaveLength(1);
  expect(await argumentsFrom(worker.args[0])).toEqual([
    "-Djava.io.tmpdir=" + root,
    "-XX:ErrorFile=" + join(fixtures.rootDir, "hs_err_pid%p.log"),
    "-Xmx512m",
    "-Xms128m",
    "-XX:+UseG1GC",
    "-Djavax.xml.accessExternalDTD=",
    "-Djavax.xml.accessExternalSchema=",
    "-Duser.timezone=UTC",
    "-cp",
    join(root, "java-classes") + delimiter + locked(),
    "RunOntologyComparisonCase",
    join(fixtures.rootDir, "trial-request.json"),
    join(fixtures.rootDir, "trial-result.pending"),
  ]);
});

test("profile recording is limited to fixed files and flags on the selected JVM", async () => {
  const classpath = await admitReleasedClasspath(environment);
  const { performanceWorker } = await compileComparisonOracle(
    environment,
    root,
    classpath,
  );
  const dir = fixtures.rootDir;
  await expect(
    performanceWorker({}, dir, "profile", "-javaagent:other"),
  ).rejects.toThrow("recording");
  const caseId = sha256("case");
  const executionId = sha256("execution");
  await expect(
    profileLoad(
      {
        oracleVersion,
        caseId,
        executionId,
        document: { byteLength: 1 },
        imports: [],
      },
      dir,
      performanceWorker,
    ),
  ).rejects.toThrow("interrupted sample");
  const [{ file, args, options }, ids, mode, timeout] = sample.mock.calls[0];
  expect(ids).toEqual({ caseId, executionId, sampleId: "profile" });
  expect(mode).toBe("warm");
  expect(timeout).toBe(132000);
  expect(options).not.toHaveProperty("timeout");
  const settings = await readFile(join(dir, "load.jfc"), "utf8");
  expect(
    settings.match(/<setting name="period">2 ms<\/setting>/gu),
  ).toHaveLength(2);
  expect(file).toBe(jdk.javaPath);
  expect(args.slice(0, -1)).toEqual([
    "-Xlog:jfr+startup=off",
    "-XX:FlightRecorderOptions=stackdepth=128",
    "-XX:StartFlightRecording=settings=" +
      join(dir, "load.jfc") +
      ",filename=" +
      join(dir, "profile.jfr") +
      ",dumponexit=true",
  ]);
  expect(await argumentsFrom(args.at(-1))).toContain(
    "RunOntologyComparisonCase",
  );
});

const memoryTest = ["linux", "win32"].includes(process.platform)
  ? test
  : test.skip;
const ids = {
  executionId: "20261231T000000Z-aaaaaaaa",
  caseId: sha256("case"),
  sampleId: "timing",
};
const ready = {
  kind: "ready",
  javaVersion: jdk.identity.version,
  owlapiVersion: oracleVersion,
  maxHeapMiB: 512,
};
const completed = { kind: "sample", status: "completed" };
function observation(phase, index, measurement) {
  return {
    kind: "observation",
    observation: {
      id: input,
      phase,
      index,
      consumed: { unit: "verification-count", count: 42 },
      measurement,
    },
  };
}

test("Java timing refuses direct execution before preparing any worker", async () => {
  const reference = await admitBenchmarkReference(environment, root);
  const spec = { timingProgress: ids, javaObservation: true };
  await expect(reference.runTiming(spec)).rejects.toThrow(
    "guarded sampler preparation",
  );
  for (const invalid of [
    {},
    { ...spec, timingProgress: { ...ids, caseId: "" } },
    { ...spec, javaObservation: false },
    { ...spec, sampleId: "java-cold-0" },
  ])
    await expect(reference.runTiming(invalid, sample)).rejects.toThrow(
      "progress channel and JVM observation",
    );
  for (const file of ["spec.json", "java-arguments.txt"])
    await expect(readFile(join(root, file))).rejects.toMatchObject({
      code: "ENOENT",
    });
  expect(compiler).not.toHaveBeenCalled();
  expect(sample).not.toHaveBeenCalled();
});

async function prepareTiming() {
  const reference = await admitBenchmarkReference(
    environment,
    fixtures.rootDir,
  );
  const subject = {
    version: oracleVersion,
    orderedIdentity: comparisonIdentity(reference.oracle),
    jdkSha256: comparisonIdentity(jdk.identity),
    maxHeapMiB: 512,
  };
  const definition = {
    engine: "java",
    warmupCount: 2,
    runCount: 5,
    workloadIds: [input],
    timeoutMs: 120000,
  };
  const payload = { ...ids, subject, row: { definition } };
  const launch = jest.fn();
  const sampler = ({ batch }) => {
    timedWorker = batch;
    return launch;
  };
  const trial = await prepareBatch(
    { scratch: root, plan: { engine: "java", protocol: "api-batch/1" } },
    payload,
    undefined,
    sampler,
  );
  await trial.check();
  await trial.launch();
  expect(launch).toHaveBeenCalledWith(payload, "warm", 120000, trial.stream);
  return { ...trial, subject, definition };
}

function observeTiming(stream) {
  stream.accept(ready);
  stream.accept(observation("first-use", 0, { wallMs: 9 }));
  for (let i = 0; i < 2; i++) stream.accept(observation("warmup", i, null));
  timing().results[0].measurements.forEach((value, i) =>
    stream.accept(observation("measured", i, value)),
  );
  return stream.accept(completed);
}

test.each(["refresh", "missing"])(
  "%s derives the Java summary from native phases before selecting a baseline",
  async (benchmarkMode) => {
    const stop = Error("stop before updating baseline");
    await expect(
      runBenchmarkComparison(
        { action: "run", profile },
        { ...environment, benchmarkMode, javaBaselinePath: join(root, "base") },
        async ({ entries, mode, baselinePath }) => {
          expect(mode).toBe(benchmarkMode);
          expect(baselinePath).toBe(join(root, "base"));
          expect(entries.map(({ workload }) => workload.id)).toEqual([input]);
          const { stream, subject, definition } = await prepareTiming();
          const run = ids.executionId;
          const digest = sha256("plan");
          const seal = sha256("seal");
          readRun.mockResolvedValueOnce({
            plan: {
              schema: 3,
              mode: "standalone",
              protocol: "api-batch/1",
              engine: "java",
              packages: [subject],
            },
            run: { run, plan: digest },
            cases: [{ definition }],
            end: { state: "complete", sha256: seal },
            workers: [observeTiming(stream)],
          });
          const suite = await readBatchSuite(join(root, run + ".jsonl"), {
            run,
            digest,
            sha256: seal,
            jdk: jdk.identity,
          });
          expect(suite.results).toEqual([
            {
              ...timing().results[0],
              category: "Other",
              median: { wallMs: 3, retainedHeapDeltaBytes: 7 },
            },
          ]);
          throw stop;
        },
      ),
    ).rejects.toBe(stop);
    expect(sample).not.toHaveBeenCalled();
  },
);

test.each([
  [{ ...ready, javaVersion: "other" }],
  [{ ...ready, owlapiVersion: "other" }],
  [ready, completed],
  [ready, observation("first-use", 0, { wallMs: 9 }), completed],
  [ready, { ...timing().results[0], median: {} }],
])(
  "refuses bad Java progress starting with %j before cold sampling",
  async (...messages) => {
    const { stream } = await prepareTiming();
    for (const message of messages.slice(0, -1)) stream.accept(message);
    expect(() => stream.accept(messages.at(-1))).toThrow(
      expect.objectContaining({
        code: "ERR_ASSERTION",
      }),
    );
    expect(sample).not.toHaveBeenCalled();
  },
);

const runGroup = () =>
  runBenchmarkComparison(
    { action: "run", input, profile },
    environment,
    async ({ entries, coldSamples }) => {
      const { stream } = await prepareTiming();
      observeTiming(stream);
      const reference = await admitBenchmarkReference(
        environment,
        fixtures.rootDir,
      );
      const selected = environment.benchmarkSubject();
      const witness = await runBenchmarkApiSemanticsComparison(
        { action: "run", input, profile },
        { ...environment, benchmarkFixtures: fixtures },
      );
      const definitions = entries.map(({ caseId, definition }) => ({
        caseId,
        ...definition,
      }));
      const binding = benchmarkBinding(
        environment,
        selected,
        witness.fixtureSha256,
        {
          kind: "fresh-observation",
          oracle: reference.oracle,
          jdk: reference.jdk,
        },
        definitions,
      );
      const protocol = memoryProtocol(
        coldSamples,
        binding,
        "12345678-1234-1234-1234-123456789abc",
      );
      for await (const trial of prepareBenchmarkMemory({
        environment,
        selected,
        fixtures,
        reference,
        definitions,
        witness,
        protocol,
      }))
        await trial.launch();
      throw Error("Completed cold roster");
    },
  );

memoryTest(
  "an unverified released jar stops the group before compilation or sampling",
  async () => {
    verifyPinnedFile.mockResolvedValueOnce(false);
    await expect(runGroup()).rejects.toThrow(
      "Missing verified Java runtime JAR: " + paths[0],
    );
    expect(compiler).not.toHaveBeenCalled();
    expect(sample).not.toHaveBeenCalled();
  },
);
memoryTest(
  "group memory samples use the same locked jars and leave timeout to the sampler",
  async () => {
    await expect(runGroup()).rejects.toThrow("interrupted sample");
    const dir = fixtures.rootDir;
    const timed = join(root, ids.executionId + "-batch-" + ids.sampleId);
    const { file, args, options, timeout: deadline, maxBuffer } = timedWorker;
    expect([deadline, maxBuffer]).toEqual([120000, 8 * 1024 * 1024]);
    expect(file).toBe(jdk.javaPath);
    expect(options).toEqual({
      killSignal: "SIGKILL",
      env: { PATH: join(environment.javaHome, "bin") + delimiter + "clean" },
    });
    expect(args).toHaveLength(1);
    const spec = join(timed, "spec.json");
    expect(await argumentsFrom(args[0])).toEqual([
      "-Xmx512m",
      "-XX:ErrorFile=" + join(timed, "hs_err_pid%p.log"),
      "-Duser.language=en",
      "-Duser.country=GB",
      "-Duser.timezone=UTC",
      "-Dfile.encoding=UTF-8",
      "-Dstdout.encoding=UTF-8",
      "-Dstderr.encoding=UTF-8",
      "-cp",
      locked(),
      fileURLToPath(
        new URL("./BenchmarkPublicApiSurface.java", import.meta.url),
      ),
      spec,
    ]);
    expect(JSON.parse(await readFile(spec, "utf8"))).toEqual({
      warmupCount: 2,
      runCount: 5,
      filterIds: [input],
      timingProgress: ids,
      javaObservation: true,
    });
    expect(compiler).toHaveBeenCalledTimes(1);
    expect(compiler.mock.calls[0][0]).toBe(jdk.javacPath);
    expect(
      (await argumentsFrom(compiler.mock.calls[0][1].at(-1))).slice(0, 6),
    ).toEqual([
      "-encoding",
      "UTF-8",
      "-cp",
      locked(),
      "-d",
      join(dir, "classes"),
    ]);
    expect(sample).toHaveBeenCalledTimes(1);
    const [worker, identity, kind, timeout] = sample.mock.calls[0];
    expect([identity.sampleId, kind, timeout]).toEqual([
      "java-cold-0",
      "cold",
      4321,
    ]);
    expect(worker.file).toBe(jdk.javaPath);
    expect(worker.options).toEqual({
      cwd: dir,
      env: { PATH: join(environment.javaHome, "bin") + delimiter + "clean" },
    });
    expect(worker.args.slice(1)).toEqual([join(dir, "memory-0.json")]);
    expect(await argumentsFrom(worker.args[0])).toEqual([
      "-Xmx512m",
      "-Duser.language=en",
      "-Duser.country=GB",
      "-Duser.timezone=UTC",
      "-Dfile.encoding=UTF-8",
      "-Djava.io.tmpdir=" + dir,
      "-XX:ErrorFile=" + join(dir, "hs_err_pid%p.log"),
      "-cp",
      join(dir, "classes") + delimiter + locked(),
      "BenchmarkPublicApiSurface",
    ]);
    await expect(
      readFile(join(environment.outputDirectory, "api-batch-links.json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
    await expect(
      readFile(join(environment.outputDirectory, "benchmarks.json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  },
);
memoryTest(
  "a pre-existing JVM argument file cannot be replaced by a grouped trial",
  async () => {
    const path = join(fixtures.rootDir, "java.args");
    await writeFile(path, "earlier invocation");
    await expect(runGroup()).rejects.toMatchObject({ code: "EEXIST", path });
    expect(await readFile(path, "utf8")).toBe("earlier invocation");
    expect(sample).not.toHaveBeenCalled();
  },
);

const coldReading = (worker, identity) => ({
  ...identity,
  kind: "sample",
  status: "completed",
  input,
  verificationCount: 42,
  // The Java sample is complete. JS also requires external and buffer bytes.
  checkpoints: ["before", "after"].map((phase, i) => ({
    phase,
    rssBytes: 100,
    peakRssBytes: i ? 234 : 123,
    heapUsedBytes: 10,
    heapTotalBytes: 20,
  })),
  ...(worker.file === process.execPath
    ? { behaviorProfileId: profile, nodeVersion: process.version }
    : { owlapiVersion: oracleVersion, javaVersion: jdk.identity.version }),
});

memoryTest(
  "grouped JVMs with the same PID and sample ID keep independent receipts",
  async () => {
    const reference = await admitBenchmarkReference(
      environment,
      fixtures.rootDir,
    );
    reference.jdk = { ...jdk.identity, vendor: "Vendor", runtime: "21+1" };
    reference.javaVmName = "VM";
    const selected = installedSelection();
    const definitions = [input, "other"].map((input) => ({
      input,
      behaviorProfileId: profile,
    }));
    const fixtureSha256 = await benchmarkFixtureDigest(fixtures);
    const binding = benchmarkBinding(
      environment,
      selected,
      fixtureSha256,
      {
        kind: "fresh-observation",
        oracle: reference.oracle,
        jdk: reference.jdk,
      },
      definitions,
    );
    const protocol = memoryProtocol(
      1,
      binding,
      "12345678-1234-1234-1234-123456789abc",
    );
    const witness = {
      subject: selected.identity,
      fixtureSha256,
      evidence: {
        summary: { failed: 0 },
        classpathLockSha256: sha256(lock),
        java: reference.jdk,
      },
      cases: definitions.map(({ input }) => ({
        groupId: input,
        behaviorProfileId: profile,
      })),
    };
    const pins = [];
    const pid = 41;
    const settings = {
      maxHeapBytes: 512 * 1024 ** 2,
      initialHeapBytes: 64 * 1024 ** 2,
      collector: "G1",
      regionBytes: 1024 ** 2,
      disableExplicitGC: false,
      explicitGCInvokesConcurrent: false,
    };
    for await (const trial of prepareBenchmarkMemory({
      javaObservation: true,
      environment,
      selected,
      fixtures,
      reference,
      definitions,
      witness,
      protocol,
    })) {
      sample.mockImplementationOnce(async (worker, identity, mode, timeout) => {
        expect([mode, timeout]).toEqual(["cold", 4321]);
        const reading = {
          ...coldReading(worker, identity),
          input: trial.input,
        };
        if (trial.engine === "java") {
          const path = worker.args.at(-1);
          expect(JSON.parse(await readFile(path, "utf8"))).toMatchObject({
            ...identity,
            input: trial.input,
            javaObservation: true,
          });
          await writeFile(
            `${path}.${pid}.jvm.json`,
            JSON.stringify({
              ...identity,
              pid,
              ...reference.jdk,
              vmVersion: reference.jdk.runtime,
              javaVmName: reference.javaVmName,
              ...settings,
              runtimeMaxBytes: settings.maxHeapBytes,
              options: ["-Xmx512m"],
            }),
            { flag: "wx" },
          );
          worker.onWorkerClose(pid);
        } else {
          for (const point of reading.checkpoints)
            Object.assign(point, { externalBytes: 1, arrayBufferBytes: 1 });
        }
        return reading;
      });
      await trial.launch();
      if (trial.engine === "java")
        await trial.takeJava((path, pin) =>
          pins.push({ path, pin, identity: trial.identity }),
        );
    }
    expect(compiler).toHaveBeenCalledTimes(1);
    expect(sample.mock.calls.map(([, identity]) => identity.sampleId)).toEqual([
      "java-cold-0",
      profile + "-cold-0",
      "java-cold-0",
      profile + "-cold-0",
    ]);
    expect(sample.mock.calls[0][0].args[0]).toBe(
      sample.mock.calls[2][0].args[0],
    );
    expect(pins).toHaveLength(2);
    expect(pins[0].path).not.toBe(pins[1].path);
    const replay = ({ identity, pin }, path) =>
      readPinnedJavaSettings(
        path,
        {
          ...identity,
          jdk: reference.jdk,
          javaVmName: reference.javaVmName,
          javaHeapMiB: environment.javaHeapMiB,
        },
        pin,
      );
    for (const entry of pins)
      await expect(replay(entry, entry.path)).resolves.toEqual(settings);
    await expect(replay(pins[0], pins[1].path)).rejects.toThrow(
      "Invalid comparison JVM observation",
    );
  },
);

memoryTest(
  "API memory request drift stops before the next worker or receipt",
  async () => {
    sample.mockImplementationOnce(async (worker, identity) => {
      await writeFile(worker.args.at(-1), "{}");
      return coldReading(worker, identity);
    });
    await expect(runGroup()).rejects.toThrow(
      "Changed API memory worker request",
    );
    expect(sample).toHaveBeenCalledTimes(1);
    expect(sample.mock.calls[0][1].sampleId).toBe("java-cold-0");
    await expect(
      readFile(join(environment.outputDirectory, "memory", input + ".json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  },
);

function installedSelection() {
  const selected = {
    identity: { version: "selected" },
    consumerDirectory: join(root, "consumer"),
    packageDirectory: join(root, "consumer", "node_modules", "owlapi"),
  };
  selected.installation = {
    ...selected,
    plan: { packages: [{ installed: comparisonIdentity([]) }] },
    runtimeEdges: [],
  };
  environment.benchmarkSubject = () => selected;
  environment.nodeHeapMiB = 768;
  return selected;
}

memoryTest(
  "checks the physical installation after each successful cold JS trial",
  async () => {
    const selected = installedSelection();
    sample.mockImplementation((worker, identity) => {
      const reading = coldReading(worker, identity);
      if (worker.file === process.execPath)
        for (const row of reading.checkpoints)
          Object.assign(row, { externalBytes: 3, arrayBufferBytes: 1 });
      return reading;
    });
    try {
      await expect(runGroup()).rejects.toThrow("Completed cold roster");
      expect(runBatchWitness).toHaveBeenCalledWith(
        selected.installation,
        environment.nodeHeapMiB,
        expect.any(Object),
      );
      const calls = sample.mock.calls.filter(
        ([worker]) => worker.file === process.execPath,
      );
      expect(calls.length).toBeGreaterThan(1);
      expect(new Set(calls.map(([worker]) => worker.args.at(-2))).size).toBe(
        calls.length,
      );
    } finally {
      sample.mockImplementation(async () => {
        throw Error("interrupted sample");
      });
    }
  },
);

memoryTest(
  "rotates to the installed JS worker and stops on a bad checkpoint",
  async () => {
    const selected = installedSelection();
    sample
      .mockImplementationOnce(coldReading)
      .mockImplementationOnce(coldReading);
    await expect(runGroup()).rejects.toThrow("Invalid API memory sample");
    expect(runBatchWitness).toHaveBeenCalledWith(
      selected.installation,
      environment.nodeHeapMiB,
      expect.any(Object),
    );
    expect(sample).toHaveBeenCalledTimes(2);
    expect(sample.mock.calls[1][1].sampleId).toBe("normative-v1-cold-0");
    expect(
      checkpoints.mock.calls.map(([, phases, engine]) => [phases, engine]),
    ).toEqual([
      [["before", "after"], "java"],
      [["before", "after"], "js"],
    ]);
    const [worker, identity, mode, timeout] = sample.mock.calls[1];
    expect([worker.file, mode, timeout]).toEqual([
      process.execPath,
      "cold",
      4321,
    ]);
    expect(worker.options.env).not.toHaveProperty("NODE_OPTIONS");
    expect(worker.options.env).not.toHaveProperty("NODE_COMPILE_CACHE");
    expect(worker.args).toContain("--max-old-space-size=768");
    expect(worker.args).toContain("--input-type=module");
    expect(worker.options.cwd).toBe(selected.consumerDirectory);
    expect(worker.args.at(-4)).toBe(
      fileURLToPath(new URL("./run-comparison-js.mjs", import.meta.url)),
    );
    expect(JSON.parse(await readFile(worker.args.at(-2), "utf8"))).toEqual({
      ...identity,
      input,
      filterIds: [input],
      scenario: "api-benchmarks",
      behaviorProfileId: profile,
      consumerDirectory: selected.consumerDirectory,
      packageDirectory: selected.packageDirectory,
    });
    await expect(
      readFile(join(environment.outputDirectory, "memory", input + ".json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  },
);
