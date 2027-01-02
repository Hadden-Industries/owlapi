/** Offline protected handoff. Substitute only acquisition, native processes
 * and OS probes. Use a private SQLite gate and real catalogue bytes. */
import {
  completeJvm,
  javaVmName,
  jdk,
} from "../../test/comparison-jvm-fixture.mjs";
import { jest } from "@jest/globals";
import {
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import * as os from "node:os";
import * as locks from "../../scripts/comparison-host-lock.mjs";
import * as job from "./comparison-job.mjs";
import * as workers from "./comparison-performance.mjs";
import * as oracle from "./comparison-oracle.mjs";
import * as subject from "../performance/subject.mjs";
import * as runtime from "../performance/runtime-index.mjs";
import { RuntimeResolutionError } from "../performance/runtime-resolution.mjs";
import { comparisonIdentity, sha256 } from "./comparison-evidence.mjs";

const { tmpdir, totalmem } = os;
let root, fault;
const calls = [];
const gate = () => join(root, "lock");
const json = async (path) => JSON.parse(await readFile(path, "utf8"));
const save = (path, value) => writeFile(path, JSON.stringify(value));
jest.unstable_mockModule("../../scripts/comparison-host-lock.mjs", () => ({
  ...locks,
  withComparisonHostLock: (operation) =>
    locks.withComparisonHostLock(operation, gate()),
  dispatchComparisonController: (dispatch, _, options) =>
    locks.dispatchComparisonController(dispatch, gate(), options),
}));
jest.unstable_mockModule("../performance/process-qos.mjs", () => ({
  observeProcessQos: async () => "power-throttling-control/state=0/0",
}));
const installed = comparisonIdentity([]);
const admission = {
  runtimeEdges: [],
  controlDigest: sha256("controls"),
  verify: async () => installed,
};
const coordinate = {
  source: "npm",
  name: "@hadden-industries/owlapi",
  version: "0.1.0",
};
jest.unstable_mockModule("../performance/runtime-index.mjs", () => ({
  ...runtime,
  verifiedRuntimeFiles: async () => [],
  readConsumerControls: async () => ({}),
}));
jest.unstable_mockModule("../performance/subject.mjs", () => ({
  ...subject,
  async installSubject(spec, directory) {
    calls.push("install");
    await writeFile(join(directory, "package.tgz"), "archive");
    const consumerDirectory = join(directory, "consumer");
    return {
      ...admission,
      consumerDirectory,
      packageDirectory: join(consumerDirectory, "node_modules", "owlapi"),
      identity: {
        ...spec,
        installed,
        archive: sha256("archive"),
        dependencies: [],
      },
    };
  },
  admitInstalledCandidate: async () => admission,
}));
const identity = {
  jdk,
  harnessDigests: [sha256("helper")],
  version: "5.5.1.2024-09-07T21:41:32Z",
  jars: Array.from({ length: 64 }, (_, i) => String(i)),
  lockSha256: sha256("lock"),
};
const manifestSha256 = sha256("build");
jest.unstable_mockModule("./comparison-oracle.mjs", () => ({
  ...oracle,
  admitReleasedClasspath: async () => {
    calls.push("classpath");
    return {};
  },
  verifyCompiledOracle: async () => ({ identity, manifestSha256, javaVmName }),
  compileComparisonOracle: async (options) => ({
    javaVmName,
    identity,
    helperBuild: { manifestSha256 },
    async performanceWorker(request, directory, name) {
      const file = join(directory, name + "-request.json");
      await writeFile(file, JSON.stringify(request) + "\n");
      return { file, options };
    },
  }),
}));
jest.unstable_mockModule("./comparison-performance.mjs", () => ({
  ...workers,
  async measureComparisonWorker(worker, { caseId, executionId, sampleId }) {
    calls.push(sampleId);
    const js = sampleId.startsWith("js");
    const request = await json(js ? worker.args.at(-2) : worker.file);
    const { performance } = request;
    if (js) {
      expect(worker.options.env).not.toHaveProperty("NODE_OPTIONS");
      expect(worker.options.env).not.toHaveProperty("NODE_COMPILE_CACHE");
      expect(worker.args).toContain("--max-old-space-size=2048");
      expect(worker.options.cwd).toBe(request.consumerDirectory);
      expect(request).not.toHaveProperty("runtimeIndex");
      expect(request).not.toHaveProperty("runtimeEdges");
      expect(worker.args.includes("--heap-prof")).toBe(
        performance.allocationProfile,
      );
      expect(worker.guard.check).toEqual(expect.any(Function));
      if (fault === "resolution")
        throw new RuntimeResolutionError("Rejected runtime edge");
    } else {
      expect(worker.guard).toBeUndefined();
    }
    if (
      !performance.loadOnly ||
      performance.mode !== "cold" ||
      !performance.materializeAxioms ||
      performance.sampleId !== sampleId ||
      request.executionId !== executionId ||
      (js
        ? !request.packageDirectory
        : request.oracleVersion !== identity.version)
    )
      throw Error("Wrong worker");
    const sample = {
      caseId,
      executionId,
      sampleId,
      kind: "sample",
      status: "completed",
      networkAttempts: 0,
      axioms: 3,
      wallNanos: [17],
      witness: {
        identity: { ontologyIRI: null, versionIRI: null },
        axioms: 3,
        ontologyAnnotations: 1,
        imports: [],
      },
      checkpoints: ["before", "after", "materialized"].map((phase, i) => ({
        phase,
        rssBytes: 11,
        peakRssBytes: 12 + i,
        heapUsedBytes: 6,
        heapTotalBytes: 8,
        ...(js && { externalBytes: 3, arrayBufferBytes: 1 }),
      })),
      ...(js && { sourceTransport: "string" }),
    };
    if (fault === "refusal" && sampleId === "java-cold-1") {
      delete sample.axioms;
      delete sample.networkAttempts;
      return {
        ...sample,
        status: "failed",
        phase: "public-load",
        wallNanos: [],
        category: "MaterializationError",
        message: "private refusal",
      };
    }
    if (fault === "worker" && sampleId === "java-cold-1")
      throw Error("worker unavailable");
    if (!js) {
      expect(request.javaObservation).toBe(true);
      if (fault === "request-bytes") await save(worker.file, request);
      await completeJvm(
        worker.file,
        { caseId, executionId, sampleId },
        worker.onWorkerClose,
        calls.length + 200,
        worker.options.javaHeapMiB,
        worker.options.javaInitialHeapMiB,
      );
    }
    if (performance.allocationProfile) {
      for (const suffix of ["-load.heapprofile", ".heapprofile"]) {
        const name = sampleId + suffix;
        const directory = dirname(worker.args.at(-2));
        expect(worker.args).toContain("--heap-prof-dir=" + directory);
        await writeFile(join(directory, name), name);
        if (suffix.startsWith("-"))
          sample.allocationProfile = {
            name,
            byteLength: name.length,
            sha256: sha256(name),
          };
      }
    }
    return sample;
  },
}));
function native(budgetMiB) {
  const GiB = 1024 ** 3;
  return [
    { kind: "start", intervalMs: 1000 },
    {
      kind: "admission",
      status: "admitted",
      budgetMiB,
      reason: null,
      reserveBytes: Math.max(
        2 * GiB,
        Math.min(6 * GiB, Math.floor(totalmem() / 5)),
      ),
      processor: {
        classification: "performance-only",
        availableLogicalProcessors: 1,
        totalLogicalProcessors: 2,
        appliedMask: "0x1",
        coreClasses: [
          { mask: "0x1", efficiencyClass: 1 },
          { mask: "0x2", efficiencyClass: 0 },
        ],
      },
    },
    { kind: "final", status: "exited", exitCode: 0, reason: null },
  ].map(
    (event, i) =>
      JSON.stringify({
        ...event,
        schemaVersion: 1,
        timestamp: new Date(Date.now() + (i - 1) * 10000).toISOString(),
        availableRamBytes: fault === "reserve" ? 0 : 12 * GiB,
        commitHeadroomBytes: 12 * GiB,
      }) + "\n",
  );
}
jest.unstable_mockModule("node:os", () => ({
  ...os,
  homedir: () => root ?? tmpdir(),
}));
jest.unstable_mockModule("./comparison-job.mjs", () => ({
  ...job,
  async removeComparisonScratch(path, failure) {
    await job.removeComparisonScratch(path, failure);
    if (fault === "cleanup" && !failure) {
      calls.push("cleanup");
      throw Error("interrupted cleanup");
    }
  },
  async runWindowsComparisonJob(request, environment, _, block) {
    const { measurementHostPath, outputDirectory } = environment;
    const events = native(environment.memoryBudgetMiB);
    if (fault === "intent")
      block = {
        ...block,
        binding: {
          ...block.binding,
          settings: { ...block.binding.settings, nodeHeapMiB: 2048 },
        },
      };
    await writeFile(measurementHostPath, events.slice(0, 2).join(""));
    const file = join(root, "request.json");
    await save(file, { request, environment, block });
    const { runComparisonWorker } = await import("./compare-java-js.mjs");
    await runComparisonWorker("--protected-comparison", file);
    if (fault === "interrupt") throw Error("Job interrupted");
    await writeFile(measurementHostPath, events.join(""));
    const reply = await json(join(root, "result.json"));
    const { caseId, sampleId } = reply.samples.at(-1);
    if (fault === "slot") reply.samples.reverse();
    const prefix = join(outputDirectory, caseId, sampleId);
    if (fault === "request") await save(prefix + "-request.json", {});
    if (fault === "jvm") {
      const { pid } = reply.javaPins.at(-1).pin;
      const path = prefix + "-request.json." + pid + ".jvm.json";
      await save(path, { ...(await json(path)), regionBytes: 2 * 1024 ** 2 });
    }
    if (fault === "receipt") await rm(prefix + "-observed.json");
    if (fault === "input")
      await writeFile(
        (await json(prefix + "-request.json")).document.path,
        "wrong",
      );
    if (fault === "profile")
      await writeFile(prefix + ".heapprofile", "changed");
    if (fault === "host")
      await writeFile(measurementHostPath, events.slice(0, 2).join(""));
    return reply;
  },
}));
const owner = await import("./compare-java-js.mjs");
const { performanceCommand } = await import("../performance.mjs");
const { PACKAGE_VERSION } = await import("../../scripts/package-identity.mjs");
const isolated = (action, ...args) =>
  performanceCommand([action, "--test", "isolated-load", ...args]);

test("isolated commands refuse substitutions before acquisition", async () => {
  for (const [args, reason] of [
    [["schedule"], /measure and verify only/],
    [["measure", "--load-engine", "js"], /Select one/],
    [["measure", "--candidate", "relative"], /absolute/],
    [["measure", "--load-engine", "java", "--candidate", "x"], /Java-only/],
    [["measure", "--candidate", "x", "--subject-commit", "y"], /Select one/],
    [["measure", "--no-memory-guard"], /Windows memory job/],
    [
      ["measure", "--registry-version", PACKAGE_VERSION, "--offline"],
      /metadata access/,
    ],
    [["verify", "--output", tmpdir()], /Expected one --pin/],
  ])
    await expect(isolated(...args)).rejects.toThrow(reason);
  await expect(
    owner.runComparison({ action: "run", loadOnly: true }),
  ).rejects.toThrow(/Select one/);
});
const { readRun } = await import("../performance/records.mjs");

const windows = process.platform === "win32" ? describe : describe.skip;
windows("isolated protected owner", () => {
  beforeEach(async () => {
    root = await mkdtemp(join(await realpath(tmpdir()), "isolated-test-"));
    calls.length = 0;
    fault = null;
    jest.replaceProperty(process, "env", {
      ...process.env,
      OWLAPI_COMPARISON_JOB_MIB: "4096",
      OWLAPI_COMPARISON_NODE_HEAP_MIB: "2048",
    });
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  });
  test("refuses a shared isolated output before subject acquisition", async () => {
    const output = join(root, "out");
    await expect(
      isolated(
        "measure",
        "--input",
        "syntax-jsonld",
        "--scenario",
        "direct-load",
        "--load-engine",
        "js",
        "--registry-version",
        PACKAGE_VERSION,
        "--output",
        output,
        "--directory",
        output.toUpperCase() + "/",
        "--cache",
        join(root, "cache"),
        "--envelope",
        "standard",
      ),
    ).rejects.toThrow(/distinct/);
    expect(calls).toEqual([]);
    expect(await readdir(root)).toEqual([]);
  });
  test.each(["performance", "legacy"])(
    "%s preserves the isolated pin on failed cleanup",
    async (route) => {
      const { printPerformanceCommand } =
        await import("../performance/cli.mjs");
      const output = join(root, "out");
      const legacy = route === "legacy";
      const directory = legacy
        ? join(root, ".owlapi", "runs", "current")
        : join(root, "runs");
      const args = [
        "--envelope",
        "standard",
        "--input",
        "syntax-jsonld",
        "--scenario",
        "direct-load",
        "--load-engine",
        "js",
        "--materialize-axioms",
        "--allocation-profile",
        "--registry-version",
        PACKAGE_VERSION,
        "--output",
        output,
        "--cache",
        join(root, "cache"),
        "--cold-samples",
        "2",
      ];
      const original = process.exitCode;
      const stdout = jest.spyOn(process.stdout, "write").mockReturnValue(true);
      const stderr = jest.spyOn(process.stderr, "write").mockReturnValue(true);
      const diagnostic = jest
        .spyOn(console, "error")
        .mockImplementation(() => {});
      fault = "cleanup";
      let archive;
      try {
        process.exitCode = 0;
        if (legacy)
          await owner.printComparisonCommand(["run", "--load-only", ...args]);
        else
          await printPerformanceCommand(
            [
              "measure",
              "--test",
              "isolated-load",
              "--directory",
              directory,
              ...args,
            ],
            performanceCommand,
          );
        expect(process.exitCode).toBe(legacy ? 2 : 1);
        expect(stdout).not.toHaveBeenCalled();
        if (legacy)
          expect(stderr).toHaveBeenCalledWith("interrupted cleanup\n");
        else expect(diagnostic).toHaveBeenCalledWith("interrupted cleanup");
        const reports = diagnostic.mock.calls.filter(
          ([name]) => name === "Private block archive:",
        );
        expect(reports).toHaveLength(1);
        archive = JSON.parse(reports[0][1]);
      } finally {
        stdout.mockRestore();
        stderr.mockRestore();
        diagnostic.mockRestore();
        process.exitCode = original;
      }
      const pin = sha256(await readFile(join(output, "isolated-private.json")));
      const { plan } = await json(join(output, "measurement-start.json"));
      const runs = plan.runs.map((id) => join(directory, id + ".jsonl"));
      expect(archive).toEqual({ output, pin, runs });
      await isolated(
        "verify",
        "--output",
        output,
        "--pin",
        pin,
        ...runs.flatMap((file) => ["--run", file]),
      );
      expect(calls).toEqual(["install", "js-cold-0", "js-cold-1", "cleanup"]);
    },
  );
  const run = (loadEngine, flags = { envelopeName: "standard" }) =>
    owner.measureProtectedIsolated(
      {
        action: "run",
        input: "syntax-jsonld",
        scenario: "direct-load",
        loadOnly: true,
        loadEngine,
        materializeAxioms: true,
        allocationProfile: loadEngine === "js",
      },
      {
        cacheDirectory: join(root, "cache"),
        ...flags,
        outputDirectory: join(root, "out"),
        performanceProtocol: { coldSamples: 2 },
      },
      loadEngine === "java" ? null : coordinate,
      join(root, "runs"),
    );
  test.each([
    ["js", ["install", "js-cold-0", "js-cold-1"]],
    ["java", ["classpath", "java-cold-0", "java-cold-1"]],
    [
      "both",
      [
        "install",
        "classpath",
        "js-cold-0",
        "java-cold-0",
        "js-cold-1",
        "java-cold-1",
      ],
    ],
  ])("seals %s independently after drain", async (engine, expected) => {
    const output = join(root, "out");
    const spelling = output.replaceAll("\\", "/") + "/";
    const { paths, cases, measurement, pin, protocol } = await isolated(
      "measure",
      "--envelope",
      "standard",
      "--input",
      "syntax-jsonld",
      "--scenario",
      "direct-load",
      "--load-engine",
      engine,
      "--materialize-axioms",
      ...(engine === "js" ? ["--allocation-profile"] : []),
      ...(engine === "java" ? [] : ["--registry-version", PACKAGE_VERSION]),
      "--output",
      spelling,
      "--directory",
      join(root, "runs") + "/",
      "--cache",
      join(root, "cache"),
      "--cold-samples",
      "2",
    );
    const verify = (files) =>
      isolated(
        "verify",
        "--output",
        spelling,
        "--pin",
        pin,
        ...files.flatMap((file) => ["--run", file]),
      );
    expect(protocol).toBe("isolated-load/1");
    expect(await verify(paths)).toMatchObject({ protocol, cases });
    if (paths.length === 2) {
      await expect(verify(paths.slice(1))).rejects.toThrow();
      await expect(verify([...paths].reverse())).rejects.toThrow();
    }
    const privatePath = join(output, "isolated-private.json");
    const saved = await json(privatePath);
    expect(saved.version).toBe(4);
    expect(saved).not.toHaveProperty("samples");
    const { samples } = await json(join(root, "result.json"));
    expect(saved.receipts).toEqual(
      samples.map(({ witness: { identity, imports } }) => ({
        witness: { identity, imports },
      })),
    );
    const verifyChanged = async (value) => {
      const bytes = JSON.stringify(value);
      await writeFile(privatePath, bytes);
      return isolated(
        "verify",
        "--output",
        output,
        "--pin",
        sha256(bytes),
        ...paths.flatMap((file) => ["--run", file]),
      );
    };
    const changedAttempt = structuredClone(saved);
    changedAttempt.attempt.behaviorControls = [];
    await expect(verifyChanged(changedAttempt)).rejects.toThrow(
      /Changed isolated attempt/,
    );
    const conflict = structuredClone(saved);
    conflict.receipts[0].wallNanos = [999];
    await expect(verifyChanged(conflict)).rejects.toThrow(
      /Invalid private block receipt/,
    );
    for (const version of [2, 3, 99]) {
      const obsolete = { ...saved, version };
      await expect(verifyChanged(obsolete)).rejects.toThrow(
        privatePath +
          ": Unsupported isolated private evidence version " +
          version +
          ". Reopen with the reader at the recorded revision.",
      );
      expect(await json(privatePath)).toEqual(obsolete);
    }
    await expect(verifyChanged({ ...saved, samples })).rejects.toThrow(
      privatePath + ": Malformed isolated private evidence",
    );
    await save(privatePath, saved);
    if (engine !== "js") {
      const { input } = await json(privatePath);
      const [{ pin }] = input.javaEvidence.pins;
      const file = join(
        output,
        pin.caseId,
        pin.sampleId + "-request.json." + pin.pid + ".jvm.json",
      );
      const original = await readFile(file);
      await save(file, { ...(await json(file)), regionBytes: 2 * 1024 ** 2 });
      await expect(verify(paths)).rejects.toThrow(/Changed private JVM/);
      await writeFile(file, original);
      expect((await verify(paths)).cases).toEqual(cases);
    }
    await save(privatePath, {});
    await expect(verify(paths)).rejects.toThrow(
      /Changed isolated private evidence/,
    );
    expect(calls).toEqual(expected);
    expect(measurement.status).toBe("diagnostic");
    expect(cases[0].status).toBe(
      engine === "js" ? "diagnostic-only" : "observed",
    );
    expect(paths).toHaveLength(engine === "both" ? 2 : 1);
    for (const path of paths) {
      const record = await readRun(path);
      expect(record.run.campaign).toBeNull();
      expect(record.workers).toHaveLength(2);
      expect(record.plan.comparisonMemory).toMatchObject({
        mode: "named",
        protocol: "isolated",
        envelopeName: "standard",
        requestedMemory: { jobMiB: null, nodeHeapMiB: null, javaHeapMiB: null },
      });
      for (const worker of record.workers) {
        if (record.plan.engine === "java")
          expect(worker.jvm).toMatchObject({
            maxHeapBytes: 2048 * 1024 ** 2,
            initialHeapBytes: 512 * 1024 ** 2,
            collector: "G1",
          });
        else expect(worker).not.toHaveProperty("jvm");
      }
      expect(
        record.workers[0].observation.isolated.materialized.peakRssBytes,
      ).toBe(14);
    }
  });
  test.each([
    [{}, 3072, 1536],
    [
      { memoryBudgetMiB: 2304, nodeHeapMiB: 1536, javaHeapMiB: 1024 },
      2304,
      1024,
    ],
  ])("private Job %p retains no budget credit", async (flags, job, heap) => {
    process.env.OWLAPI_COMPARISON_JOB_MIB = String(job);
    process.env.OWLAPI_COMPARISON_NODE_HEAP_MIB = "1536";
    const output = join(root, "out");
    const { paths, cases, pin } = await performanceCommand([
      "measure",
      "--input",
      "syntax-jsonld",
      "--load-engine",
      "java",
      "--test=isolated-load",
      "--materialize-axioms",
      "--output",
      output,
      "--directory",
      join(root, "runs"),
      "--cache",
      join(root, "cache"),
      "--cold-samples",
      "2",
      ...(flags.memoryBudgetMiB
        ? [
            "--memory-budget-mib",
            "2304",
            "--node-heap-mib",
            "1536",
            "--java-heap-mib",
            "1024",
          ]
        : []),
    ]);
    const view = await isolated(
      "verify",
      "--run",
      paths[0],
      "--pin",
      pin,
      "--output",
      output,
    );
    expect(view.cases).toEqual(cases);
    expect(calls).toEqual(["classpath", "java-cold-0", "java-cold-1"]);
    expect(cases[0].budget).toStrictEqual({ status: "unassessed" });
    const record = await readRun(paths[0]);
    expect(record.plan.envelope).toBe("comparisonJob");
    expect(record.plan.comparisonMemory).toMatchObject({
      mode: "diagnostic",
      envelopeName: null,
      requestedMemory: {
        jobMiB: flags.memoryBudgetMiB ?? null,
        nodeHeapMiB: flags.nodeHeapMiB ?? null,
        javaHeapMiB: flags.javaHeapMiB ?? null,
      },
    });
    expect(record.run.environment).toMatchObject({
      jobMiB: job,
      heapMiB: heap,
    });
    for (const row of record.workers)
      expect(row.jvm.maxHeapBytes).toBe(heap * 1024 ** 2);
  });
  test("rejects restated named limits before classpath admission", async () => {
    fault = "intent";
    await expect(run("java")).rejects.toThrow();
    expect(calls).toEqual([]);
    expect(await readdir(join(root, "runs"))).toEqual([]);
  });
  test("refuses insufficient reserve before Java admission or dispatch", async () => {
    fault = "reserve";
    await expect(run("java")).rejects.toThrow(
      /Insufficient comparison reserve/,
    );
    expect(calls).toEqual([]);
    expect(await readdir(join(root, "runs"))).toEqual([]);
  });
  test.each(["worker", "refusal"])(
    "replays %s diagnostics without awarding credit",
    async (kind) => {
      fault = kind;
      const { paths, cases, measurement, pin } = await run("java");
      const output = join(root, "out");
      const path = join(output, "isolated-private.json");
      const saved = await json(path);
      expect(saved.receipts[1].failure.message).toBe(
        kind === "worker" ? "worker unavailable" : "private refusal",
      );
      expect(JSON.stringify(saved.receipts)).not.toMatch(
        /wallNanos|workerWindow|checkpoints/u,
      );
      const verify = (digest) =>
        isolated(
          "verify",
          "--output",
          output,
          "--pin",
          digest,
          "--run",
          paths[0],
        );
      expect((await verify(pin)).cases).toEqual(cases);
      saved.receipts[1].failure.message = "changed";
      await save(path, saved);
      await expect(verify(sha256(await readFile(path)))).rejects.toThrow(
        /Changed native worker receipt/,
      );
      expect(cases[0].status).toBe("incomplete");
      expect(measurement.completedWorkers).toBe(1);
      expect((await readRun(paths[0])).workers).toHaveLength(2);
    },
  );
  test.each([
    ["interrupt", /Job interrupted/],
    ["resolution", /Rejected runtime edge/],
    ["slot", /java-cold-1[\s\S]*js-cold-0/],
    ["request", /Changed isolated worker request/],
    ["request-bytes", /Changed JVM request/],
    ["input", /wrong type or length/],
    ["receipt", /observed.json/],
    ["jvm", /Changed private JVM observation/],
    ["profile", /Invalid isolated load observation/],
    ["host", /strictly equal|strictEqual/],
  ])("withholds publication on %s", async (kind, reason) => {
    fault = kind;
    await expect(run(kind === "profile" ? "js" : "both")).rejects.toThrow(
      reason,
    );
    const files = await readdir(join(root, "runs"));
    expect(files.length).toBe(kind === "profile" ? 1 : 2);
    expect(files.every((file) => file.endsWith(".partial.jsonl"))).toBe(true);
    const host = await json(join(root, "out", "measurement-host.json"));
    expect(host.original.launch).toBe(
      kind === "interrupt" || kind === "request-bytes" || kind === "resolution"
        ? "interrupted"
        : "exited",
    );
  });
});
