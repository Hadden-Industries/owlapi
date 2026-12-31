/** Offline protected handoff. Substitute only acquisition, native processes
 * and OS probes. Use a private SQLite gate and real catalogue bytes. */
import { jest } from "@jest/globals";
import {
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir, totalmem } from "node:os";
import * as locks from "../../scripts/comparison-host-lock.mjs";
import * as job from "./comparison-job.mjs";
import * as workers from "./comparison-performance.mjs";
import * as oracle from "./comparison-oracle.mjs";
import * as subject from "../performance/subject.mjs";
import * as runtime from "../performance/runtime-index.mjs";
import { sha256 } from "./comparison-evidence.mjs";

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
const installed = sha256("installed");
const admission = {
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
  jdk: { version: "21" },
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
  verifyCompiledOracle: async () => ({ identity, manifestSha256 }),
  compileComparisonOracle: async () => ({
    identity,
    helperBuild: { manifestSha256 },
    async performanceWorker(request, directory, name) {
      const file = join(directory, name + "-request.json");
      await save(file, request);
      return { file };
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
    if (fault === "worker" && sampleId === "java-cold-1")
      throw Error("worker unavailable");
    if (performance.allocationProfile) {
      for (const suffix of ["-load.heapprofile", ".heapprofile"]) {
        const name = sampleId + suffix;
        await writeFile(join(worker.options.cwd, name), name);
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
function native() {
  const GiB = 1024 ** 3;
  return [
    { kind: "start", intervalMs: 1000 },
    {
      kind: "admission",
      status: "admitted",
      budgetMiB: 4096,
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
jest.unstable_mockModule("./comparison-job.mjs", () => ({
  ...job,
  async runWindowsComparisonJob(request, environment, _, block) {
    const { measurementHostPath, outputDirectory } = environment;
    const events = native();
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
  const run = (loadEngine) =>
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
    const { paths, cases, measurement } = await run(engine);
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
      expect(
        record.workers[0].observation.isolated.materialized.peakRssBytes,
      ).toBe(14);
    }
  });
  test("refuses insufficient reserve before Java admission or dispatch", async () => {
    fault = "reserve";
    await expect(run("java")).rejects.toThrow(
      /Insufficient comparison reserve/,
    );
    expect(calls).toEqual([]);
    expect(await readdir(join(root, "runs"))).toEqual([]);
  });
  test("keeps a failed worker in its original slot without awarding credit", async () => {
    fault = "worker";
    const { paths, cases, measurement } = await run("java");
    expect(cases[0].status).toBe("incomplete");
    expect(measurement.completedWorkers).toBe(1);
    expect((await readRun(paths[0])).workers).toHaveLength(2);
  });
  test.each([
    ["interrupt", /Job interrupted/],
    ["slot", /Measurement worker roster/],
    ["request", /Changed isolated worker request/],
    ["input", /wrong type or length/],
    ["receipt", /observed.json/],
    ["profile", /strictly deep-equal|deepStrictEqual|deep-equal/],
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
      kind === "interrupt" ? "interrupted" : "exited",
    );
  });
});
