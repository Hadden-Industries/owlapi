/** Inspect the actual worker handoff without invoking a JDK or timing a workload. */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { sha256 } from "./comparison-evidence.mjs";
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
let root, fixtures, environment;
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
compiler.mockImplementation((file, args, options, done) =>
  done(null, file === jdk.javaPath ? JSON.stringify(timing()) : "", ""),
);
const resolveJavaBaselineSuite = jest.fn();
jest.unstable_mockModule("../benchmark-owlapi-java-parity.mjs", () => ({
  BEHAVIOR_PROFILES: [profile],
  BENCHMARK_DEFINITIONS: [{ id: input }],
  DEFAULT_JAVA_BASELINE_OUTPUT: "",
  benchmarkFixtureSpec: () => ({}),
  loadJavaBaseline: jest.fn(),
  readJavaBaselineBytes: jest.fn(),
  resolveJavaBaselineSuite,
  loadBenchmarkApi: () => ({}),
  prepareSharedFixtureDirectory: () => fixtures,
  runJsProfileBenchmarks: () => ({}),
}));
jest.unstable_mockModule("../verify-benchmark-io-semantics.mjs", () => ({
  verifyBenchmarkIoSemantics: jest.fn(),
}));
jest.unstable_mockModule("../verify-benchmark-api-semantics.mjs", () => ({
  verifyBenchmarkApiSemantics: () => ({
    summary: { failed: 0 },
    classpathLockSha256: sha256(lock),
    java: jdk.identity,
    rows: [{ groupId: input, behaviorProfileId: profile }],
  }),
}));
const { runBenchmarkComparison } = await import("./comparison-benchmarks.mjs");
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
const runGroup = () =>
  runBenchmarkComparison({ action: "run", input, profile }, environment);
test.each(["refresh", "missing"])(
  "%s receives a Java summary from native readings before writing",
  async (benchmarkMode) => {
    const stop = Error("stop before updating baseline");
    resolveJavaBaselineSuite.mockImplementationOnce(async (options) => {
      const suite = await options.runJava({
        warmupCount: options.warmupCount,
        runCount: options.runCount,
        filterIds: benchmarkMode === "refresh" ? null : [input],
      });
      expect(suite.results).toEqual([
        {
          ...timing().results[0],
          category: "Other",
          median: { wallMs: 3, retainedHeapDeltaBytes: 7 },
        },
      ]);
      throw stop;
    });
    await expect(
      runBenchmarkComparison(
        { action: "run", profile },
        { ...environment, benchmarkMode, javaBaselinePath: join(root, "base") },
      ),
    ).rejects.toBe(stop);
    expect(sample).not.toHaveBeenCalled();
  },
);
test.each([
  [{ javaVersion: "other" }, "Wrong live Java benchmark oracle"],
  [{ results: [] }, "Incomplete live Java benchmark run"],
  [
    { results: [{ ...timing().results[0], measurements: [] }] },
    "Invalid timing samples",
  ],
  [
    { results: [{ ...timing().results[0], median: {} }] },
    "Unexpected Java worker summary",
  ],
])(
  "refuses a mismatched timing observation %j before sampling",
  async (changes, reason) => {
    compiler.mockImplementationOnce((file, args, options, done) =>
      done(null, JSON.stringify({ ...timing(), ...changes }), ""),
    );
    await expect(runGroup()).rejects.toThrow(reason);
    expect(sample).not.toHaveBeenCalled();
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
    await expect(runGroup()).rejects.toThrow(
      /API memory trial failed.*interrupted sample/u,
    );
    const dir = fixtures.rootDir;
    const [file, args, options] = compiler.mock.calls[0];
    expect(file).toBe(jdk.javaPath);
    expect(options).toMatchObject({
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
      timeout: 120000,
      env: { PATH: join(environment.javaHome, "bin") + delimiter + "clean" },
    });
    expect(args).toHaveLength(1);
    const spec = join(dir, "spec.json");
    expect(await argumentsFrom(args[0])).toEqual([
      "-Xmx512m",
      "-XX:ErrorFile=" + join(dir, "hs_err_pid%p.log"),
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
    });
    expect(compiler.mock.calls[1][0]).toBe(jdk.javacPath);
    expect(
      (await argumentsFrom(compiler.mock.calls[1][1].at(-1))).slice(0, 6),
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
    expect(worker.args.slice(1)).toEqual([join(dir, "memory-request.json")]);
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
  "API memory request drift stops before the next worker or receipt",
  async () => {
    sample.mockImplementationOnce(async (worker, identity) => {
      await writeFile(worker.args.at(-1), "{}");
      return coldReading(worker, identity);
    });
    await expect(runGroup()).rejects.toThrow(
      /API memory trial failed.*java-cold-0.*Changed API memory worker request/u,
    );
    expect(sample).toHaveBeenCalledTimes(1);
    await expect(
      readFile(join(environment.outputDirectory, "memory", input + ".json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  },
);

memoryTest(
  "rotates to the installed JS worker and stops on a bad checkpoint",
  async () => {
    const selected = {
      identity: { version: "selected" },
      consumerDirectory: join(root, "consumer"),
      packageDirectory: join(root, "package"),
    };
    environment.benchmarkSubject = () => selected;
    environment.nodeHeapMiB = 768;
    sample
      .mockImplementationOnce(coldReading)
      .mockImplementationOnce(coldReading);
    await expect(runGroup()).rejects.toThrow(
      /API memory trial failed.*normative-v1-cold-0.*Invalid API memory sample/u,
    );
    expect(sample).toHaveBeenCalledTimes(2);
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
    expect(worker.args[0]).toBe("--max-old-space-size=768");
    expect(worker.args[1]).toBe(
      fileURLToPath(new URL("./run-comparison-js.mjs", import.meta.url)),
    );
    expect(JSON.parse(await readFile(worker.args[2], "utf8"))).toEqual({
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
